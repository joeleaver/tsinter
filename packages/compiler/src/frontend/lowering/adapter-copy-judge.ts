/* GH #1055: which function adapters may convert by copying (SEMANTICS.md
 * S125; adapter-copies.ts lowers them with both bodies).
 *
 * The converting bodies are tried in the finished program, all at once, and
 * judged as a plain call's copies are. An adapter keeps its converting body
 * only when
 *   - S125 accepts each of its copies: of an argument, in EVERY function the
 *     program puts behind the slot (by type, when one of them is not known);
 *     of the result, fresh only where every one of them hands out a fresh
 *     value;
 *   - no copy of a copy is involved that something could tell: S125 judges
 *     a chain by its last copy, so where the types an adapter copies between
 *     are copied elsewhere too, nothing in the program may write to, compare
 *     or list any type of the chain;
 *   - nothing the program already did is refused because of it.
 * Every other adapter stops the program by name where it is called. */
import type { IrExpr, IrFunction, IrType } from "../../ir/nodes.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { Lowerer } from "./lowerer.js";
import { judgeRecordsAcross } from "./across-records.js";
import { type AdapterCopy, adapterCopies, choiceOf } from "./adapter-copies.js";
import { judgeDynSites } from "./judge-dyn-sites.js";
import { judgeWidthSites } from "./judge-width-sites.js";
import { collectUses } from "./width-collect.js";
import { isWritten, printDiffer } from "./width-copy-fresh.js";
import { isCopyHelper, tkey } from "./width-copy-tables.js";
import { newWidthCx, type Site, type WidthCx } from "./width-cx.js";
import { buildReachSets, collectValueFns, findCtorLeaks, noteFoldedObservers, pairsOf } from "./width-reach.js";

type Pair = { from: IrType; to: IrType };

/** The pass's state once everything the judgements read is collected, with
 * the copies of the `converting` adapters placed in the functions behind
 * their slots. */
export function collected(L: Lowerer, functions: IrFunction[], byName: Map<string, IrFunction>, converting: readonly AdapterCopy[]): WidthCx {
  const cx = newWidthCx(L, functions, byName);
  collectUses(cx);
  for (const c of converting) placeSites(cx, c);
  markAdapterSites(cx, converting);
  noteFoldedObservers(cx);
  buildReachSets(cx);
  findCtorLeaks(cx);
  collectValueFns(cx);
  return cx;
}

/** The functions the program hands the adapter's factory; null when one of
 * them is not a function written where it is handed over. */
function behindSlot(cx: WidthCx, c: AdapterCopy): IrFunction[] | null {
  const given = cx.adapterArgs.get(c.factory) ?? [];
  const fns = given.map(({ e }) => (e.kind === "closure" ? cx.byName.get(e.fnName) : undefined));
  return fns.length > 0 && fns.every((f) => f !== undefined) ? fns : null;
}

/** An adapter's own copies, one site for each function behind the slot: an
 * argument's copy lands in that function's parameter, and a result's is of
 * that function's result. */
function placeSites(cx: WidthCx, c: AdapterCopy): void {
  const fns = behindSlot(cx, c);
  const sites = cx.sites.splice(0);
  for (const s of sites) {
    if (s.where !== c.impl) {
      cx.sites.push(s);
      continue;
    }
    if (fns === null) {
      cx.sites.push(s);
      continue;
    }
    const slot = s.arg?.kind === "varRef" ? /^a\.(\d+)$/.exec(s.arg.localId) : null;
    for (const f of fns) {
      if (slot === null) {
        const arg: IrExpr = { kind: "call", callee: f.name, args: [], type: f.returnType, loc: s.loc };
        cx.sites.push({ ...s, arg });
        continue;
      }
      const p = f.params[Number(slot[1])];
      cx.sites.push(p === undefined ? s : { ...s, dest: { key: `${f.name}\0${p.localId}`, param: true } });
    }
  }
}

/** Marks the copies only the converting bodies make: their own, and those of
 * the helpers no other function runs. */
function markAdapterSites(cx: WidthCx, converting: readonly AdapterCopy[]): void {
  const own = new Set(converting.flatMap((c) => [...ownFunctions(cx.byName, c)]));
  if (own.size === 0) return;
  const factories = new Set(converting.map((c) => c.factory));
  const elsewhere = new Set<string>();
  for (const f of cx.functions) if (!own.has(f.name) && !factories.has(f.name)) namesIn(f.body, elsewhere);
  // (A helper one of those runs is run elsewhere too.)
  for (const n of elsewhere) if (own.has(n)) namesIn(cx.byName.get(n)?.body, elsewhere);
  for (const s of cx.sites) if (own.has(s.where) && !elsewhere.has(s.where)) s.adapter = true;
}

/** The names a function body calls or makes a value of. */
function namesIn(body: unknown, out: Set<string>): void {
  if (body === null || typeof body !== "object") return;
  if (Array.isArray(body)) {
    for (const x of body) namesIn(x, out);
    return;
  }
  const r = body as Record<string, unknown>;
  for (const key of ["callee", "fnName", "retag", "name"]) if (typeof r[key] === "string") out.add(r[key]);
  for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") namesIn(r[key], out);
}

/** The adapter and the conversion helpers its body runs. */
function ownFunctions(byName: ReadonlyMap<string, IrFunction>, c: AdapterCopy): Set<string> {
  const own = new Set([c.impl]);
  for (const name of own) {
    const names = new Set<string>();
    namesIn(byName.get(name)?.body, names);
    for (const n of names) if (isConversion(n)) own.add(n);
  }
  return own;
}

const isConversion = (name: string): boolean => isCopyHelper(name) || /^%union\.retag\.\d+$/.test(name);

/** Could something tell a copy of a copy one of the adapter's copies takes
 * part in? (`edges`: every copy the program makes.) */
function chainSeen(cx: WidthCx, own: readonly Pair[], edges: readonly Pair[], rests: ReadonlySet<string>, at: Site): boolean {
  const closure = (t: IrType, next: (p: Pair) => [IrType, IrType]): Map<string, IrType> => {
    const all = new Map([[tkey(t), t]]);
    for (const at of all.keys()) {
      for (const p of edges) {
        const [a, b] = next(p);
        if (tkey(a) === at) all.set(tkey(b), b);
      }
    }
    return all;
  };
  return own.some((p) => {
    const up = closure(p.from, (e) => [e.to, e.from]);
    const down = closure(p.to, (e) => [e.from, e.to]);
    if ([...up.keys()].some((k) => rests.has(k))) return true;
    if (up.size === 1 && down.size === 1) return false;
    // A later copy that gives the object a field back reads it as absent.
    if (edges.some((e) => down.has(tkey(e.from)) && adds(cx, e))) return true;
    if ([...up.values(), ...down.values()].some((t) => isWritten(cx, t, undefined, at) || cx.identity.has(tkey(t)))) return true;
    return [...down.values()].some((d) => cx.reach.has(tkey(d)) && [...up.values()].some((u) => printDiffer(cx, u, d)));
  });
}

/** Does the copy have a field its source's type does not name? */
function adds(cx: WidthCx, { from, to }: Pair): boolean {
  if (from.kind !== "record" || to.kind !== "record") return false;
  const had = new Set(cx.L.shapes.get(from.shapeId)?.fields.map((f) => f.name));
  return cx.L.shapes.get(to.shapeId)?.fields.some((f) => !had.has(f.name)) === true;
}

/** What S125 refuses with the `converting` adapters in the program. */
function trial(L: Lowerer, functions: IrFunction[], converting: readonly AdapterCopy[]): { cx: WidthCx; refused: Site[]; said: string[] } {
  const sink = L.diagSink;
  const said: ScrDiagnostic[] = [];
  const arms = [L.dynArmSoft, L.dynArmRetry].map((set) => ({ set, had: new Set(set) }));
  L.diagSink = said;
  try {
    judgeRecordsAcross(L, functions);
    const cx = collected(L, functions, new Map(functions.map((f) => [f.name, f])), converting);
    const refused: Site[] = (cx.trial = []);
    judgeWidthSites(cx);
    judgeDynSites(cx);
    return { cx, refused, said: said.map((d) => `${d.loc.file}:${d.loc.start}:${d.message}`) };
  } finally {
    L.diagSink = sink;
    for (const { set, had } of arms) for (const k of [...set]) if (!had.has(k)) set.delete(k);
  }
}

const siteKey = (s: Site): string => `${s.where}\0${s.callee}\0${s.loc.file}:${s.loc.start}`;

/** Leaves each adapter lowered with both bodies the one it runs, and answers
 * those that convert. */
export function settleAdapterCopies(L: Lowerer, functions: IrFunction[]): AdapterCopy[] {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const all = adapterCopies(L).filter((c) => byName.has(c.impl));
  if (all.length === 0) return [];
  const bodies = new Map(all.map((c) => [c, choiceOf(byName.get(c.impl)!)]));
  const own = new Map(all.map((c) => [c, ownFunctions(byName, c)]));
  const use = (converting: readonly AdapterCopy[]): void => {
    for (const c of all) byName.get(c.impl)!.body = bodies.get(c)![converting.includes(c) ? "wide" : "stop"];
  };
  let live = all;
  // The program without them: a refusal it has anyway is not theirs. (A
  // helper only their bodies call is not part of it yet.)
  use([]);
  const base = trial(L, withoutUnused(functions, all), []);
  const before = new Set([...base.refused.map(siteKey), ...base.said]);
  while (live.length > 0) {
    use(live);
    const { cx, refused, said } = trial(L, withoutUnused(functions, all), live);
    const added = refused.filter((s) => !before.has(siteKey(s)));
    const pairs = (sites: readonly Site[]): Pair[] => {
      const acc = new Map<string, Pair>();
      for (const s of sites) pairsOf(cx, s.callee, acc);
      return [...acc.values()];
    };
    const edges = pairs(cx.sites);
    const rests = new Set([...cx.recordRests.map((r) => tkey(r.from)), ...cx.classRests.map((r) => tkey(r.lit.type))]);
    const kept = live.filter((c) => {
      const mine = own.get(c)!;
      const copies = cx.sites.filter((s) => mine.has(s.where));
      return !added.some((s) => mine.has(s.where)) &&
        copies.every((s) => !chainSeen(cx, pairs([s]), edges, rests, s));
    });
    if (kept.length < live.length) live = kept;
    else if (added.length > 0 || said.some((d) => !before.has(d))) live = [];
    else break;
  }
  use(live);
  const left = withoutUnused(functions, all);
  if (left.length < functions.length) functions.splice(0, functions.length, ...left);
  // The local only a converting body reads.
  for (const c of all) {
    const f = byName.get(c.impl)!;
    if (!live.includes(c)) f.locals = f.locals.filter((l) => l.id !== "r.0");
  }
  return live;
}

/** `functions` without the conversion helpers first made for an adapter's
 * converting body that nothing runs. */
function withoutUnused(functions: IrFunction[], all: readonly AdapterCopy[]): IrFunction[] {
  const theirs = new Set(all.flatMap((c) => [...c.helpers].filter(isConversion)));
  const byName = new Map(functions.map((f) => [f.name, f]));
  const used = new Set<string>();
  const scan = (f: IrFunction): void => {
    const names = new Set<string>();
    namesIn(f.body, names);
    for (const n of names) {
      if (!theirs.has(n) || used.has(n)) continue;
      used.add(n);
      const g = byName.get(n);
      if (g !== undefined) scan(g);
    }
  };
  for (const f of functions) if (!theirs.has(f.name)) scan(f);
  return functions.filter((f) => !theirs.has(f.name) || used.has(f.name));
}
