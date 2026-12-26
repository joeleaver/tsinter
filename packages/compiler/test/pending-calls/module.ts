/* GH #1051: which functions of a finished module can leave an exception
 * pending, by themselves or through the functions they call.
 *
 * Read twice. `direct` takes a call through a reference as harmless: what it
 * finds stands in the code that is certain to be called. `any` takes it as any
 * function of that type whose reference the live code takes: what it finds
 * beyond `direct` may be a function that never gets there, and the analysis
 * can't tell. The host's functions are taken as leaving the cell alone, and
 * its `exit` as never coming back. */
import { IMPORT_EXIT } from "../../src/backend/wasm/abi.js";
import { decodeModule } from "../../src/backend/wasm-decode.js";
import { readBody, refsIn, type Body, type Op } from "./ops.js";
import { KEEPS, NONE, PENDING, walk, type Effect } from "./walk.js";

export type Reading = "direct" | "any";

/** A call that never raises where it stands, though the function called can:
 * known from reading the code, not from this analysis. `from` is a function
 * of the module or a runtime call (whose own code makes the call), `to` the
 * function called; a `*` at the end stands for any rest. `raises` holds the
 * sources (ModuleFacts.sources) that this was read for, and no other. */
export interface Harmless { from: string; to: string; raises: readonly string[]; why: string }

const fits = (pattern: string, name: string): boolean =>
  pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern;

/** The nodes of a function of the program, by name. */
export interface ProgramNodes {
  /** Those that raise by themselves, not through a call. */
  raising: Iterable<string>;
  at(op: Op): string;
}

export interface ModuleFacts {
  bodies: (Body | null)[];
  nameOf(func: number): string;
  effect(reading: Reading, op: Op & { k: "call" | "callRef" }): Effect;
  /** How a call gets to a raise: the functions on a shortest way there. */
  way(reading: Reading, op: Op): string;
  /** The places in the runtime where an exception that the op leaves
   * pending comes from, each with the function that calls it: the narrowest
   * name for what an unchecked call can lose. */
  sources(reading: Reading, op: Op): Set<string>;
  /** The runtime's function that the op calls by its name, if it does. */
  called(op: Op): string | null;
  /** Those of `harmless` that a live call fitted, with the sources that the
   * calls really have. */
  used: Map<Harmless, Set<string>>;
}

/** `kindG`: the index of the cell's kind; `roots`: functions to read besides
 * those the module itself starts from, the program's; `nodesOf`: the nodes
 * of one of them. */
export function readModule(bytes: Uint8Array, kindG: number, roots: readonly number[], harmless: readonly Harmless[], nodesOf: (body: Body, func: number) => ProgramNodes): ModuleFacts {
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

  const program = new Set(roots);
  const callsOf = new Map<Harmless, Set<number>>();
  const isHarmless = (from: string, op: Op): boolean => {
    if (op.k !== "call") return false;
    const h = harmless.find((x) => fits(x.from, from) && fits(x.to, nameOf(op.func)));
    if (h !== undefined) callsOf.set(h, (callsOf.get(h) ?? new Set()).add(op.func));
    return h !== undefined;
  };
  // Marked once, by the op itself.
  const marked = new Set<Op>();
  bodies.forEach((b, f) => {
    if (b === null) return;
    const calls = b.ops.filter((op) => op.k === "call" && harmless.some((h) => fits(h.to, nameOf(op.func))));
    if (calls.length === 0) return;
    const nodes = program.has(f) ? nodesOf(b, f) : null;
    for (const op of calls) if (isHarmless(nodes === null ? nameOf(f) : nodes.at(op), op)) marked.add(op);
  });

  const readings = { direct: effects("direct"), any: effects("any") };
  const raisers = { direct: new Map<number, Raises>(), any: new Map<number, Raises>() };
  const sourcesOf = { direct: new Map<number, Set<string>>(), any: new Map<number, Set<string>>() };
  return {
    bodies,
    nameOf,
    get used() { return new Map([...callsOf].map(([h, funcs]) => [h, new Set([...funcs].flatMap((f) => [...sourcesFrom("any", f)]))])); },
    sources: (reading, op) => (op.k === "call" ? sourcesFrom(reading, op.func) : op.k === "callRef" ? sourcesOfType(reading, op.type) : new Set(["its own code"])),
    called: (op) => (op.k === "call" && !program.has(op.func) ? lasting(op.func) : null),
    effect: (reading, op) => readings[reading](op),
    way: (reading, op) => (op.k === "call" ? wayFrom(reading, op.func) : op.k === "callRef" ? ANY_FUNCTION : "the call's own code"),
  };

  function effects(reading: Reading): (op: Op & { k: "call" | "callRef" }) => Effect {
    const known: Effect[] = m.funcTypes.map((_, f) => (f < imports && m.imports[f]!.name !== IMPORT_EXIT ? KEEPS : { none: 0, pending: 0 }));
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

  /** What in `f` can leave an exception pending when it returns. */
  function raisesOf(reading: Reading, f: number): Raises {
    const known = raisers[reading].get(f);
    if (known !== undefined) return known;
    const ops = bodies[f]?.ops ?? [];
    const effect = readings[reading];
    /** With only `one` of the calls raising. */
    const gets = (one: Op | null): boolean =>
      (walk(ops, NONE, (o) => (o === one || effect(o).none === 0 ? effect(o) : KEEPS)) & PENDING) !== 0;
    const alone = gets(null);
    const calls = ops.filter((o) => (o.k === "call" || o.k === "callRef") && (effect(o).none & PENDING) !== 0 && (alone || gets(o)));
    const r = { alone, calls };
    raisers[reading].set(f, r);
    return r;
  }

  /** A function of the program has no name that lasts. */
  function lasting(f: number): string {
    const name = nameOf(f);
    if (program.has(f) && !name.startsWith("%errv.")) return PROGRAM;
    return name.replace(/^%w\./, "").replace(/\.\d+$/, ".*").replace(/:r\d+/g, ":r*").replace(/(\.emit\.[a-z]+)\d+$/, "$1*");
  }

  /** What a call by reference made by the program itself reaches is looked
   * into; one that the runtime makes is a source of its own. */
  function sourcesFrom(reading: Reading, func: number): Set<string> {
    const known = sourcesOf[reading].get(func);
    if (known !== undefined) return known;
    const found = new Set<string>();
    sourcesOf[reading].set(func, found);
    const seen = new Set<string>();
    /** `where`: the node of the program that calls into the runtime here. */
    const visit = (by: number | null, f: number, where: string): void => {
      const { alone, calls } = raisesOf(reading, f);
      const name = where + (by === null ? "" : `${lasting(by)} > `) + lasting(f);
      // The compiled view of the program's Error classes: what stands in it
      // differs from program to program.
      if (lasting(f).startsWith("%errv.")) { found.add(name); return; }
      if (alone && !program.has(f)) found.add(name);
      if (seen.has(where + f)) return;
      seen.add(where + f);
      const nodes = program.has(f) ? nodesOf(bodies[f]!, f) : null;
      if (alone && nodes !== null) for (const what of nodes.raising) found.add(`${PROGRAM}'s ${what}`);
      for (const o of calls) {
        if (nodes === null) {
          if (o.k === "call") visit(f, o.func, where); else found.add(`${where}${lasting(f)} > ${ANY_FUNCTION}`);
        } else if (o.k === "callRef") for (const t of raising(reading, o.type)) visit(null, t, "");
        else if (o.k === "call") visit(null, o.func, program.has(o.func) ? "" : `${PROGRAM}'s ${nodes.at(o)}: `);
      }
    };
    visit(null, func, "");
    return found;
  }

  function raising(reading: Reading, type: number): number[] {
    return (targets.get(type) ?? []).filter((t) => t >= imports && (readings[reading]({ k: "call", pos: 0, func: t }).none & PENDING) !== 0);
  }

  function sourcesOfType(reading: Reading, type: number): Set<string> {
    return new Set(raising(reading, type).flatMap((t) => [...sourcesFrom(reading, t)]));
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

interface Raises { alone: boolean; calls: Op[] }
const PROGRAM = "the program";
const ANY_FUNCTION = "(through a reference)";
