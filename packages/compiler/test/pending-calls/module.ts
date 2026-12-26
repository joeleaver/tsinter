/* GH #1051: which functions of a finished module can leave an exception
 * pending, by themselves or through the functions they call.
 *
 * Read twice. `direct` takes a call through a reference as harmless: what it
 * finds stands in the code that is certain to be called. `any` takes it as any
 * function of that type whose reference the live code takes: what it finds
 * beyond `direct` may be a function that never gets there, and the analysis
 * can't tell. The host's functions are taken as leaving the cell alone. */
import { decodeModule } from "../../src/backend/wasm-decode.js";
import { readBody, refsIn, type Body, type Op } from "./ops.js";
import { KEEPS, NONE, PENDING, walk, type Effect } from "./walk.js";

export type Reading = "direct" | "any";

/** A call that never raises where it stands, though the function called can:
 * known from reading the code, not from this analysis. `from` is a function
 * of the module or a runtime call (whose own code makes the call), `to` the
 * function called; a `*` at the end stands for any rest. */
export interface Harmless { from: string; to: string; why: string }

const fits = (pattern: string, name: string): boolean =>
  pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern;

export interface ModuleFacts {
  bodies: (Body | null)[];
  nameOf(func: number): string;
  /** `from`: the runtime call whose own code `op` is. */
  effect(reading: Reading, op: Op & { k: "call" | "callRef" }, from: string): Effect;
  /** How a call gets to a raise: the functions on a shortest way there. */
  way(reading: Reading, op: Op): string;
  /** Those of `harmless` that a live call fitted. */
  used: Set<Harmless>;
}

/** `kindG`: the index of the cell's kind; `roots`: functions to read besides
 * those the module itself starts from. */
export function readModule(bytes: Uint8Array, kindG: number, roots: Iterable<number>, harmless: readonly Harmless[]): ModuleFacts {
  const m = decodeModule(bytes);
  const imports = m.imports.length;
  const nameOf = (f: number): string => (f < imports ? `import ${m.imports[f]!.name}` : m.names.get(f) ?? `function ${f}`);

  // The live functions, and those of them a reference can name.
  const bodies: (Body | null)[] = m.funcTypes.map(() => null);
  const referred = new Set<number>();
  const todo: number[] = [];
  const seen = new Set<number>();
  const reach = (f: number): void => { if (f >= 0 && !seen.has(f)) { seen.add(f); todo.push(f); } };
  const refer = (f: number): void => { if (f >= 0) { referred.add(f); reach(f); } };
  for (const f of m.exports.keys()) reach(f);
  if (m.start !== null) reach(m.start);
  for (const f of roots) reach(f);
  for (const g of m.globals) for (const f of refsIn(g.initCode)) refer(f);
  for (const e of m.elems) if (e.mode !== "declare") for (const f of e.funcs) refer(f);
  while (todo.length > 0) {
    const f = todo.pop()!;
    if (f < imports) continue;
    const body = readBody(m.bodies[f - imports]!.code, kindG);
    bodies[f] = body;
    for (const r of body.refs) refer(r);
    for (const op of body.ops) if (op.k === "call") reach(op.func);
  }

  const targets = new Map<number, number[]>();
  for (const f of referred) {
    const add = (t: number): void => {
      const l = targets.get(t);
      if (l === undefined) targets.set(t, [f]); else if (!l.includes(f)) l.push(f);
      for (const s of m.types[t]!.supers) add(s);
    };
    add(m.funcTypes[f]!);
  }

  const used = new Set<Harmless>();
  const isHarmless = (from: string, op: Op): boolean => {
    if (op.k !== "call") return false;
    const h = harmless.find((x) => fits(x.from, from) && fits(x.to, nameOf(op.func)));
    if (h !== undefined) used.add(h);
    return h !== undefined;
  };
  // Marked once, by the op itself.
  const marked = new Set<Op>();
  bodies.forEach((b, f) => { for (const op of b?.ops ?? []) if (isHarmless(nameOf(f), op)) marked.add(op); });

  const readings = { direct: effects("direct"), any: effects("any") };
  return {
    bodies,
    nameOf,
    used,
    effect: (reading, op, from) => (isHarmless(from, op) ? KEEPS : readings[reading](op)),
    way: (reading, op) => (op.k === "call" ? wayFrom(reading, op.func) : op.k === "callRef" ? ANY_FUNCTION : "the call's own code"),
  };

  function effects(reading: Reading): (op: Op & { k: "call" | "callRef" }) => Effect {
    const known: Effect[] = m.funcTypes.map((_, f) => (f < imports ? KEEPS : { none: 0, pending: 0 }));
    const byType = new Map<number, Effect>();
    const effectOf = (op: Op & { k: "call" | "callRef" }): Effect =>
      marked.has(op) ? KEEPS : op.k === "call" ? known[op.func]! : reading === "direct" ? KEEPS : byType.get(op.type) ?? { none: 0, pending: 0 };
    const callers = new Map<number, Set<number>>();
    const refCallers = new Map<number, Set<number>>();
    const note = (at: Map<number, Set<number>>, key: number, f: number): void => { const s = at.get(key); if (s === undefined) at.set(key, new Set([f])); else s.add(f); };
    const queue: number[] = [];
    const queued = new Set<number>();
    const enqueue = (f: number): void => { if (!queued.has(f)) { queued.add(f); queue.push(f); } };
    bodies.forEach((b, f) => {
      if (b === null) return;
      for (const op of b.ops) if (op.k === "call") note(callers, op.func, f); else if (op.k === "callRef") note(refCallers, op.type, f);
      enqueue(f);
    });
    const typesOf = new Map<number, number[]>();
    for (const [t, fs] of targets) for (const f of fs) {
      const l = typesOf.get(f);
      if (l === undefined) typesOf.set(f, [t]); else l.push(t);
      if (f < imports) byType.set(t, KEEPS);
    }
    while (queue.length > 0) {
      const f = queue.pop()!;
      queued.delete(f);
      const { ops } = bodies[f]!;
      const was = known[f]!;
      const now = { none: walk(ops, NONE, effectOf), pending: walk(ops, PENDING, effectOf) };
      if (now.none === was.none && now.pending === was.pending) continue;
      known[f] = now;
      for (const c of callers.get(f) ?? []) enqueue(c);
      if (reading === "direct") continue;
      for (const t of typesOf.get(f) ?? []) {
        const old = byType.get(t) ?? { none: 0, pending: 0 };
        const sum = { none: old.none | now.none, pending: old.pending | now.pending };
        if (sum.none === old.none && sum.pending === old.pending) continue;
        byType.set(t, sum);
        for (const c of refCallers.get(t) ?? []) enqueue(c);
      }
    }
    return effectOf;
  }

  function wayFrom(reading: Reading, func: number): string {
    const from = new Map<number, number>([[func, -1]]);
    const next = [func];
    for (const f of next) {
      const ops = bodies[f]?.ops ?? [];
      const trail = (): string => { const names: string[] = []; for (let x = f; x !== -1; x = from.get(x)!) names.unshift(nameOf(x)); return names.join(" > "); };
      const alone = walk(ops, NONE, (o) => (readings[reading](o).none === 0 ? readings[reading](o) : KEEPS));
      if ((alone & PENDING) !== 0) return trail();
      for (const o of ops) {
        if (o.k !== "call" && o.k !== "callRef") continue;
        if ((readings[reading](o).none & PENDING) === 0) continue;
        if (o.k === "callRef") return `${trail()} > ${ANY_FUNCTION}`;
        if (!from.has(o.func)) { from.set(o.func, f); next.push(o.func); }
      }
    }
    return nameOf(func);
  }
}

const ANY_FUNCTION = "(through a reference)";
