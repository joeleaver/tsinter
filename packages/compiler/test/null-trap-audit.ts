/* Follows values that may be missing (null) through the emitted wasm, for
 * wasm-missing-values-audit.test.ts (GH #1199).
 *
 * While the emitter runs, each expression the tables say a missing value is
 * answered for (the rule "answers") is noted with its place in the code.
 * Afterwards the function bodies are read as a stack machine that carries
 * those notes along: through locals, blocks and calls into the runtime's own
 * functions. One that reaches an instruction which traps on null, and was
 * never tested for null, is a finding.
 *
 * Not followed: a value stored into the heap or a program's own function,
 * and the order of a test and a use of the same value. */
import { EXPR_RULES, STMT_RULES } from "../src/backend/shared/missing/node-rules.js";
import { isPresent } from "../src/backend/shared/missing/proof.js";
import { NULL_IS_MISSING, type Rule } from "../src/backend/shared/missing/rule.js";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import type { IrExpr } from "../src/ir/nodes.js";

type Node = Record<string, unknown> & { kind: string };
type Sig = { params: { kind: string }[]; results: unknown[]; fields: unknown[] };
/** The ids of the notes a value on the stack carries. */
type Held = readonly string[];
type Bytes = { length: number; [i: number]: number };

interface Builder {
  imports: { typeIndex: number; name: string }[];
  funcs: { typeIndex: number; name: string; body: { locals: unknown[]; code: Bytes } | null; engineBody?: number }[];
  types: Sig[];
}
interface Walker {
  mb: Builder;
  fn?: { code?: { w: { length: number } }; fn?: { name: string } };
  funcIndexByName: Map<string, number>;
}
type Code = { w: { length: number } };
type Note = { off: number; key: string };

const NOTHING: Held = [];
const merge = (a: Held | undefined, b: Held | undefined): Held =>
  !a?.length ? (b ?? NOTHING) : !b?.length || a === b ? a : [...new Set([...a, ...b])];

/** The rule for `child`'s place in `parent`, and that place's name. */
function placeOf(parent: Node, child: unknown): { rule: Rule; place: string } | null {
  const slots = ({ ...EXPR_RULES, ...STMT_RULES } as unknown as Record<string, Record<string, Rule | ((n: unknown, i: number) => Rule)>>)[parent.kind];
  for (const [slot, given] of Object.entries(slots ?? {})) {
    const held = parent[slot];
    const at = Array.isArray(held) ? held.indexOf(child) : held === child ? 0 : -1;
    if (at < 0) continue;
    const op = parent["method"] ?? parent["fn"] ?? parent["op"];
    return { rule: typeof given === "function" ? given(parent, at) : given, place: `${parent.kind}${typeof op === "string" ? `.${op}` : ""} ${slot}[${at}]` };
  }
  return null;
}

export interface Audit {
  /** How many values were followed. */
  followed: number;
  /** "<operation> <operand> : <kind> -> <what traps>", sorted, once each. */
  findings: string[];
}

/** Runs `emit` (which builds one or more modules) under the audit. */
export async function auditNullTraps(emit: () => Promise<void>): Promise<Audit> {
  const notes = new Map<Code, { asm: Walker; fn: string; list: Note[] }>();
  const findings = new Set<string>();
  let followed = 0;
  const parents: Node[] = [];
  const proto = Assembler.prototype as unknown as Record<string, (this: Walker, e: Node, ...rest: unknown[]) => unknown>;
  const undo: (() => void)[] = [];
  for (const method of ["walkExpr", "walkExprValue", "walkStmt"]) {
    const real = proto[method]!;
    undo.push(() => (proto[method] = real));
    proto[method] = function (e, ...rest) {
      // One walker method may hand the same node to another.
      const again = parents.at(-1) === e;
      const parent = again ? undefined : parents.at(-1);
      if (!again) parents.push(e);
      try {
        return real.call(this, e, ...rest);
      } finally {
        if (!again) parents.pop();
        const code = this.fn?.code;
        const type = e["type"] as IrExpr["type"] | undefined;
        if (parent && code && type && NULL_IS_MISSING[type.kind] && !isPresent(e as unknown as IrExpr, new Set())) {
          const at = placeOf(parent, e);
          if (at?.rule === "answers") {
            let of = notes.get(code);
            if (!of) notes.set(code, (of = { asm: this, fn: this.fn?.fn?.name ?? "", list: [] }));
            of.list.push({ off: code.w.length, key: `${at.place} : ${type.kind}` });
          }
        }
      }
    };
  }
  const builder = ModuleBuilder.prototype as unknown as { emit: (this: Builder, ...rest: unknown[]) => unknown };
  const realEmit = builder.emit;
  undo.push(() => (builder.emit = realEmit));
  builder.emit = function (...rest) {
    followed += follow(this, notes, findings);
    return realEmit.call(this, ...rest);
  };
  try {
    await emit();
  } finally {
    for (const f of undo) f();
  }
  return { followed, findings: [...findings].sort() };
}

type Notes = Map<Code, { asm: Walker; fn: string; list: Note[] }>;

function follow(mb: Builder, notes: Notes, findings: Set<string>): number {
  const imported = mb.imports.length;
  const sigOf = (f: number): Sig => mb.types[f < imported ? mb.imports[f]!.typeIndex : mb.funcs[f - imported]!.typeIndex]!;
  const own = new Set<number>();
  const marked: { f: number; list: Note[] }[] = [];
  for (const [code, { asm, fn, list }] of notes) {
    if (asm.mb !== mb) continue;
    for (const f of asm.funcIndexByName.values()) own.add(f);
    const f = asm.funcIndexByName.get(fn);
    const body = f === undefined ? undefined : mb.funcs[f - imported]?.body;
    // (The body is the walked code behind a prologue.)
    if (body) marked.push({ f: f!, list: list.map((n) => ({ ...n, off: n.off + body.code.length - code.w.length })) });
  }
  const summaries = new Map<number, (string | undefined)[]>();
  /** What a runtime function does with each parameter: "tested", the name of
   * the instruction that traps, or nothing. */
  const summary = (f: number): (string | undefined)[] => {
    const known = summaries.get(f);
    if (known) return known;
    summaries.set(f, []);
    if (f < imported || !mb.funcs[f - imported]!.body) return [];
    const { params } = sigOf(f);
    const fate = run(f, params.map((p, i) => (p.kind === "ref" ? [`P${i}`] : NOTHING)), []);
    const out = params.map((_, i) => fate.get(`P${i}`));
    summaries.set(f, out);
    return out;
  };
  const run = (f: number, params: Held[], list: Note[]): Map<string, string> => {
    const decl = mb.funcs[f - imported]!;
    return readBody(decl.body!, params, list, { types: mb.types, results: sigOf(f).results.length, sigOf, summary: (g) => (own.has(g) ? [] : summary(g)), nameOf: (g) => (g < imported ? mb.imports[g]!.name : mb.funcs[g - imported]!.name) });
  };
  let count = 0;
  for (const { f, list } of marked) {
    count += list.length;
    const fate = run(f, sigOf(f).params.map(() => NOTHING), list.sort((a, b) => a.off - b.off));
    for (const [id, what] of fate) if (what !== "tested") findings.add(`${id.slice(id.indexOf("|") + 1)} -> ${what}`);
  }
  return count;
}

interface Around {
  types: Sig[];
  results: number;
  sigOf(f: number): Sig;
  summary(f: number): (string | undefined)[];
  nameOf(f: number): string;
}

type Frame = { height: number; results: number; out: Held[]; loop: boolean; before: Held[] | null; then: Held[] | null };

/** One body: the fate of each id seen. */
function readBody(body: { locals: unknown[]; code: Bytes }, params: Held[], list: Note[], around: Around): Map<string, string> {
  const b = body.code;
  const fate = new Map<string, string>();
  const tested = new Set<string>();
  let pc = 0;
  let locals: Held[] = [...params, ...body.locals.map(() => NOTHING)];
  const stack: Held[] = [];
  const frames: Frame[] = [{ height: 0, results: around.results, out: [], loop: false, before: null, then: null }];
  const uleb = (): number => {
    let r = 0, s = 0, x: number;
    do { x = b[pc++]!; r += (x & 127) * 2 ** s; s += 7; } while (x & 128);
    return r;
  };
  const sleb = (): number => {
    let r = 0, s = 0, x: number;
    do { x = b[pc++]!; r += (x & 127) * 2 ** s; s += 7; } while (x & 128);
    return x & 64 ? r - 2 ** s : r;
  };
  const memarg = (): void => { if (uleb() & 0x40) uleb(); uleb(); };
  const top = (): Frame => frames.at(-1)!;
  const push = (v: Held = NOTHING): void => void stack.push(v);
  const pop = (): Held => (stack.length > top().height ? stack.pop()! : NOTHING);
  const drop = (n: number): void => { for (let i = 0; i < n; i++) pop(); };
  /** `n` operands in, one plain value out. */
  const plain = (n: number): void => { drop(n); push(); };
  const uses = (v: Held, what: string): void => {
    for (const id of v) if (tested.has(id)) fate.set(id, fate.get(id) ?? "tested"); else if ((fate.get(id) ?? "tested") === "tested") fate.set(id, what);
  };
  const tests = (v: Held): void => { for (const id of v) { tested.add(id); fate.set(id, fate.get(id) ?? "tested"); } };
  const leave = (t: Frame): void => {
    const values = stack.slice(Math.max(top().height, stack.length - t.results));
    values.forEach((v, i) => { const at = t.results - values.length + i; t.out[at] = merge(t.out[at], v); });
  };
  const branch = (depth: number): void => { const t = frames.at(-1 - depth); if (t && !t.loop) leave(t); };
  const dead = (): void => { stack.length = top().height; };
  const blockResults = (): number => {
    const x = b[pc]!;
    if (x === 0x40) return pc++, 0;
    if (x === 0x63 || x === 0x64) return pc++, sleb(), 1;
    if (x >= 0x68) return pc++, 1;
    return around.types[sleb()]!.results.length;
  };
  const call = (f: number, tail: boolean): void => {
    const sig = around.sigOf(f);
    const args = sig.params.map(() => pop()).reverse();
    if (args.some((v) => v.length > 0)) {
      const does = around.summary(f);
      args.forEach((v, i) => { if (does[i] === "tested") tests(v); else if (does[i] !== undefined) uses(v, `${around.nameOf(f)}: ${does[i]!.split(": ").at(-1)!}`); });
    }
    if (tail) dead(); else for (const _ of sig.results) push();
  };
  const gc = (): void => {
    const s = uleb();
    if (s === 0x00) return drop(around.types[uleb()]!.fields.length), push();
    if (s === 0x01) return uleb(), push();
    if (s <= 0x04) return uleb(), uleb(), uses(pop(), "struct.get"), push();
    if (s === 0x05) return uleb(), uleb(), pop(), uses(pop(), "struct.set");
    if (s === 0x06) return uleb(), plain(2);
    if (s === 0x07) return uleb(), plain(1);
    if (s === 0x08) return uleb(), plain(uleb());
    if (s === 0x09 || s === 0x0a) return uleb(), uleb(), plain(2);
    if (s >= 0x0b && s <= 0x0d) return uleb(), pop(), uses(pop(), "array.get"), push();
    if (s === 0x0e) return uleb(), drop(2), uses(pop(), "array.set");
    if (s === 0x0f) return uses(pop(), "array.len"), push();
    if (s === 0x10) return uleb(), drop(3), uses(pop(), "array.fill");
    if (s === 0x11) { uleb(); uleb(); drop(2); uses(pop(), "array.copy"); drop(1); return uses(pop(), "array.copy"); }
    if (s === 0x14 || s === 0x15) return sleb(), tests(pop()), push();
    if (s === 0x16) { sleb(); const v = pop(); uses(v, "ref.cast"); return push(v); }
    if (s === 0x17) return sleb(), push(pop());
    throw new Error(`null-trap audit: instruction fb ${s.toString(16)}`);
  };
  let next = 0;
  while (pc < b.length) {
    for (; next < list.length && list[next]!.off <= pc; next++) {
      if (list[next]!.off === pc && stack.length > top().height) push(merge(pop(), [`${next}|${list[next]!.key}`]));
    }
    const o = b[pc++]!;
    if (o === 0x00) dead();
    else if (o === 0x01) continue;
    else if (o === 0x02 || o === 0x03 || o === 0x04) {
      if (o === 0x04) pop();
      const results = blockResults();
      frames.push({ height: stack.length, results, out: [], loop: o === 0x03, before: o === 0x04 ? [...locals] : null, then: null });
    } else if (o === 0x05) {
      const t = top();
      leave(t);
      stack.length = t.height;
      t.then = locals;
      locals = [...t.before!];
      t.before = null;
    } else if (o === 0x0b) {
      const t = top();
      leave(t);
      frames.pop();
      if (frames.length === 0) break;
      stack.length = t.height;
      for (let i = 0; i < t.results; i++) push(t.out[i]);
      const other = t.then ?? t.before;
      if (other) locals = locals.map((v, i) => merge(v, other[i]));
    } else if (o === 0x0c) { branch(uleb()); dead(); }
    else if (o === 0x0d) { pop(); branch(uleb()); }
    else if (o === 0x0e) { pop(); for (let n = uleb(); n >= 0; n--) branch(uleb()); dead(); }
    else if (o === 0x0f) dead();
    else if (o === 0x10 || o === 0x12) call(uleb(), o === 0x12);
    else if (o === 0x14 || o === 0x15) {
      const sig = around.types[uleb()]!;
      uses(pop(), "call_ref");
      drop(sig.params.length);
      if (o === 0x15) dead(); else for (const _ of sig.results) push();
    } else if (o === 0x1a) pop();
    else if (o === 0x1b) { pop(); const y = pop(); push(merge(pop(), y)); }
    else if (o === 0x1c) { for (let n = uleb(); n > 0; n--) { const x = b[pc]!; if (x === 0x63 || x === 0x64) { pc++; sleb(); } else pc++; } pop(); const y = pop(); push(merge(pop(), y)); }
    else if (o === 0x20) push(locals[uleb()]);
    else if (o === 0x21) { const v = pop(); locals[uleb()] = v; }
    else if (o === 0x22) { const v = pop(); locals[uleb()] = v; push(v); }
    else if (o === 0x23) { uleb(); push(); }
    else if (o === 0x24) { uleb(); pop(); }
    else if (o >= 0x28 && o <= 0x35) { memarg(); plain(1); }
    else if (o >= 0x36 && o <= 0x3e) { memarg(); drop(2); }
    else if (o === 0x3f) { uleb(); push(); }
    else if (o === 0x40) { uleb(); plain(1); }
    else if (o === 0x41 || o === 0x42) { while (b[pc++]! & 128); push(); }
    else if (o === 0x43) { pc += 4; push(); }
    else if (o === 0x44) { pc += 8; push(); }
    else if (o === 0x45 || o === 0x50) plain(1);
    else if (o >= 0x46 && o <= 0x66) plain(2);
    else if ((o >= 0x67 && o <= 0x69) || (o >= 0x79 && o <= 0x7b) || (o >= 0x8b && o <= 0x91) || (o >= 0x99 && o <= 0x9f) || (o >= 0xa7 && o <= 0xc4)) plain(1);
    else if (o >= 0x6a && o <= 0xa6) plain(2);
    else if (o === 0xd0) { sleb(); push(); }
    else if (o === 0xd1) { tests(pop()); push(); }
    else if (o === 0xd2) { uleb(); push(); }
    else if (o === 0xd3) plain(2);
    else if (o === 0xd4) { const v = pop(); uses(v, "ref.as_non_null"); push(v); }
    else if (o === 0xd5) { const v = pop(); tests(v); branch(uleb()); push(v); }
    else if (o === 0xd6) { const v = pop(); tests(v); push(v); branch(uleb()); pop(); }
    else if (o === 0xfc) {
      const s = uleb();
      if (s < 8) plain(1);
      else if (s === 8 || s === 10) { uleb(); uleb(); drop(3); }
      else if (s === 11) { uleb(); drop(3); }
      else throw new Error(`null-trap audit: instruction fc ${s.toString(16)}`);
    } else if (o === 0xfb) gc();
    else throw new Error(`null-trap audit: instruction ${o.toString(16)}`);
  }
  return fate;
}
