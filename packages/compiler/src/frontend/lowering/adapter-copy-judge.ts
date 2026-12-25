/* GH #1055 (SEMANTICS.md S125 (Q)): which function adapters convert by
 * copying.
 *
 * Every adapter whose types differ by a copy is lowered with the body that
 * stops by name, and planned (adapter-copies.ts). This runs once, when every
 * function is lowered and before any pass over them: it judges the plans
 * against the program as it is without them, and gives the ones nothing
 * could tell from JavaScript's sharing their converting body. The others are
 * left as they are, so they mean nothing to anything that follows.
 *
 * One walk over the program notes what it does with the values of each type
 * (copy-uses.ts: a closed list of harmless uses, everything else stops), and
 * one graph links the types that are copied into each other, by a plain copy
 * or by any plan. A copy is judged with its whole linked part of that graph:
 *
 *   in every case  no instance of a class is copied there, no array may have
 *                  a hole, and no key order is lost;
 *   an argument    every function behind the slot is known, only reads it,
 *                  and lets go of it (argument-flow.ts), and nothing the call
 *                  can run writes to a linked type (write-reach.ts); or else
 *                  as a result;
 *   a result       every function behind the slot builds it anew, or nothing
 *                  in the program writes to, compares or hands to unknown
 *                  code a linked type. Either way nothing lists or prints it
 *                  where the copy's fields differ, or copies it on into a
 *                  type with more fields.
 *
 * A kept adapter refuses nothing elsewhere: S125's own judgement, whose
 * refusals are the build's, is asked about the program without the converting
 * bodies (withoutAdapterCopies). What it says of the plain copies stays
 * right, as a kept copy is linked to none that could tell. */
import type { IrFunction, IrStmt, IrType } from "../../ir/nodes.js";
import { type AdapterPlan, adapterPlans, copiedParts, type CopiedPart } from "./adapter-copies.js";
import { ArgumentFlow, Mentions } from "./argument-flow.js";
import { armsOf, type CopyUses, copyUses, eachOperand } from "./copy-uses.js";
import { FreshResults } from "./fresh-results.js";
import { KnownClosures } from "./known-closures.js";
import type { Lowerer } from "./lowerer.js";
import { canKeepOrder, withoutOrderNotes } from "./record-order/live.js";
import { orderedShape, orderFields } from "./record-order/shape.js";
import { isCopyHelper, tkey } from "./width-copy-tables.js";
import { WriteReach } from "./write-reach.js";

/** The types copied into each other, linked. */
interface Linked {
  keys: Set<string>;
  /** A copy here has other fields than its original. */
  differs: boolean;
  /** An instance of a class is copied here. */
  classes: boolean;
}

class CopyGraph {
  private readonly parent = new Map<string, string>();
  private readonly into = new Map<string, { to: string; adds: boolean }[]>();
  private readonly differing = new Set<string>();
  private readonly classes = new Set<string>();
  private parts: Map<string, Linked> | null = null;

  constructor(private readonly L: Lowerer) {}

  add(from: IrType, to: IrType): void {
    for (const a of armsOf(this.L, from)) {
      for (const b of armsOf(this.L, to)) {
        if (!COPIED.has(a.kind) || !COPIED.has(b.kind) || tkey(a) === tkey(b)) continue;
        const [ka, kb] = [tkey(a), tkey(b)];
        const look = this.look(a, b);
        const had = this.into.get(ka);
        if (had === undefined) this.into.set(ka, [{ to: kb, adds: look.adds }]);
        else if (!had.some((e) => e.to === kb)) had.push({ to: kb, adds: look.adds });
        if (look.differs) this.differing.add(ka);
        for (const [t, k] of [[a, ka], [b, kb]] as const) if (t.kind === "object") this.classes.add(k);
        this.parent.set(this.root(ka), this.root(kb));
      }
    }
  }

  /** How the keys of a `to` differ from those of the `from` it copies. */
  private look(from: IrType, to: IrType): { differs: boolean; adds: boolean } {
    if (from.kind === "object" || to.kind === "object") return { differs: true, adds: true };
    if (from.kind !== "record" || to.kind !== "record") return { differs: false, adds: false };
    const [f, t] = [from, to].map((r) => this.L.shapes.get(r.shapeId));
    if (f === undefined || t === undefined || f.indexValue !== undefined || t.indexValue !== undefined) return { differs: true, adds: true };
    const had = new Map(f.fields.map((x) => [x.name, x.optional === true]));
    return {
      differs: had.size !== t.fields.length || t.fields.some((x) => had.get(x.name) !== (x.optional === true)),
      adds: t.fields.some((x) => !had.has(x.name)),
    };
  }

  private root(k: string): string {
    let r = k;
    for (let up = this.parent.get(r); up !== undefined && up !== r; up = this.parent.get(r)) r = up;
    if (r !== k) this.parent.set(k, r);
    else if (!this.parent.has(k)) this.parent.set(k, k);
    return r;
  }

  /** Everything linked to the type `k`. */
  linked(k: string): Linked {
    if (this.parts === null) {
      this.parts = new Map();
      for (const x of [...this.parent.keys()]) {
        const r = this.root(x);
        let part = this.parts.get(r);
        if (part === undefined) this.parts.set(r, (part = { keys: new Set(), differs: false, classes: false }));
        part.keys.add(x);
        if (this.differing.has(x)) part.differs = true;
        if (this.classes.has(x)) part.classes = true;
      }
    }
    return this.parts.get(this.root(k)) ?? { keys: new Set([k]), differs: true, classes: true };
  }

  /** The types a `k` may be copied on into, itself first; null when one of
   * them has a field its source does not name, which the copy lost. */
  onward(k: string): ReadonlySet<string> | null {
    const seen = new Set([k]);
    for (const at of seen) {
      for (const e of this.into.get(at) ?? []) {
        if (e.adds) return null;
        seen.add(e.to);
      }
    }
    return seen;
  }
}
const COPIED: ReadonlySet<string> = new Set(["record", "array", "object"]);

interface Kept {
  /** Each kept adapter's function → the body that stops. */
  stops: Map<string, IrStmt[]>;
  /** The functions made for the converting bodies. */
  made: Set<string>;
}
const settled = new WeakMap<Lowerer, Kept>();

/** Gives each planned adapter that may convert its converting body. */
export function settleAdapterCopies(L: Lowerer, functions: readonly IrFunction[]): void {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const plans = adapterPlans(L).flatMap((plan) => {
    const parts = byName.has(plan.impl) ? copiedParts(L, plan) : null;
    return parts === null ? [] : [{ plan, ...parts }];
  });
  if (plans.length === 0) return;
  const graph = new CopyGraph(L);
  for (const f of functions) if (isCopyHelper(f.name) && f.params[0] !== undefined) graph.add(f.params[0].type, f.returnType);
  for (const p of plans) for (const c of [...[...p.params.values()].flat(), ...p.ret]) graph.add(c.from, c.to);
  const judge = new Judge(L, functions, byName, graph, new Set(plans.flatMap((p) => [...p.params.values()].flat().map((c) => tkey(c.from)))));
  const kept = plans.filter((p) => judge.mayConvert(p.plan, p.params, p.ret));
  if (kept.length === 0) return;
  const before = L.liftedFns.length;
  const stops = new Map<string, IrStmt[]>();
  withoutOrderNotes(L, () => {
    for (const { plan } of kept) {
      const f = byName.get(plan.impl)!;
      stops.set(plan.impl, f.body);
      f.body = plan.build();
    }
  });
  settled.set(L, { stops, made: new Set(L.liftedFns.slice(before).map((f) => f.name)) });
}

class Judge {
  private readonly uses: CopyUses;
  private readonly closures: KnownClosures;
  private readonly mentions: Mentions;
  private readonly fresh: FreshResults;
  private readonly behind = new Map<string, readonly string[] | null>();
  private reach: WriteReach | null = null;

  constructor(
    private readonly L: Lowerer,
    private readonly functions: readonly IrFunction[],
    private readonly byName: ReadonlyMap<string, IrFunction>,
    private readonly graph: CopyGraph,
    private readonly given: ReadonlySet<string>,
  ) {
    this.uses = copyUses(L, functions, byName);
    this.closures = new KnownClosures(functions, L.globalsList.map((g) => g.id), byName);
    this.mentions = new Mentions(byName);
    this.fresh = new FreshResults(L, byName);
    const factories = new Set(adapterPlans(L).map((p) => p.factory));
    for (const f of functions) {
      eachOperand(f.body, () => {}, (n) => {
        if (n["kind"] !== "call" || !factories.has(n["callee"] as string)) return;
        const name = n["callee"] as string;
        const fns = this.closures.of((n["args"] as Parameters<KnownClosures["of"]>[0][])[0]!, f.name);
        const had = this.behind.get(name);
        this.behind.set(name, fns === null || had === null ? null : [...(had ?? []), ...fns]);
      });
    }
  }

  mayConvert(plan: AdapterPlan, params: ReadonlyMap<number, CopiedPart[]>, ret: readonly CopiedPart[]): boolean {
    const every = [...[...params.values()].flat(), ...ret];
    if (!every.every((p) => this.exact(p))) return false;
    const fns = this.functionsBehind(plan);
    for (const [i, parts] of params) {
      if (!(fns !== null && this.onlyRead(fns, i, parts)) && !this.untold(parts)) return false;
    }
    if (ret.length === 0) return true;
    const from = new Set(ret.map((p) => tkey(p.from)));
    if (fns !== null && fns.every((fn) => this.fresh.builds(fn, from))) return this.unlisted(ret);
    return this.untold(ret);
  }

  /** The functions called through the slot, or null when one is unknown. */
  private functionsBehind({ factory, fromT }: AdapterPlan): readonly string[] | null {
    const fns = this.behind.get(factory);
    if (fns === undefined || fns === null) return null;
    const plain = fns.every((name) => {
      const f = this.byName.get(name);
      return f !== undefined && f.async !== true && f.generator === undefined && f.params.length <= fromT.params.length &&
        f.params.every((p, i) => tkey(p.type) === tkey(fromT.params[i]!));
    });
    return plain ? fns : null;
  }

  /** Is the copy equal to its original when it is made, and are both plain
   * data? */
  private exact({ from, to }: CopiedPart): boolean {
    const { L, uses } = this;
    const { keys, classes } = this.graph.linked(tkey(from));
    if (classes) return false;
    for (const k of keys) if (uses.holed.has(k) || (uses.dynamicWrites && uses.unknown.has(k))) return false;
    if (from.kind !== "record") return true;
    const f = L.shapes.get(from.shapeId)!;
    // (A generic function the literal holds, which the shape does not say.)
    if ((L.genericShapes.get(from.shapeId)?.size ?? 0) > 0) return false;
    // A tuple something lengthened (S164) has elements its type does not name,
    // one with an optional element may be shorter. (Neither gets here today:
    // the one stops where it is read, the other has no lift.)
    if (f.tuple === true && (f.fields.some((x) => x.optional === true) || [...keys].some((k) => uses.written.has(k) || uses.unknown.has(k)))) return false;
    if (to.kind !== "record") return true;
    const t = L.shapes.get(to.shapeId)!;
    if ([...f.fields, ...t.fields].some((x) => x.added === true || x.name === "then")) return false;
    if (!canKeepOrder(t) || orderedShape(L, t.id) !== null) return true;
    const at = orderFields(f).map((x) => orderFields(t).findIndex((y) => y.name === x.name)).filter((i) => i >= 0);
    return orderedShape(L, f.id) === null && at.every((v, i) => i === 0 || v > at[i - 1]!);
  }

  /** An argument's copy dies with the call, unwritten on either side. */
  private onlyRead(fns: readonly string[], param: number, parts: readonly CopiedPart[]): boolean {
    const linked = parts.map((p) => this.graph.linked(tkey(p.from)));
    const differs = linked.some((l) => l.differs);
    const copies = new Set(parts.map((p) => tkey(p.to)));
    if (differs && [...copies].some((k) => this.uses.traceless.has(k))) return false;
    const types = new Set(linked.flatMap((l) => [...l.keys]));
    const flow = new ArgumentFlow(this.L, this.byName, this.closures, this.mentions, copies, differs);
    this.reach ??= new WriteReach(this.L, this.functions, this.byName, this.closures, this.askedKeys());
    const reach = this.reach;
    return fns.every((name) => {
      const p = this.byName.get(name)!.params[param];
      return p === undefined || (flow.letsGo(name, p.localId) && !reach.mayWrite(name, types));
    });
  }

  private askedKeys(): ReadonlySet<string> {
    const out = new Set<string>();
    for (const k of this.given) if (!out.has(k)) for (const x of this.graph.linked(k).keys) out.add(x);
    return out;
  }

  /** Does nothing in the program write to, compare or hand on a value of a
   * linked type? */
  private untold(parts: readonly CopiedPart[]): boolean {
    const { written, compared, unknown } = this.uses;
    for (const p of parts) {
      for (const k of this.graph.linked(tkey(p.from)).keys) if (written.has(k) || compared.has(k) || unknown.has(k)) return false;
    }
    return this.unlisted(parts);
  }

  /** Does nothing show that the copy lacks what its type does not name? */
  private unlisted(parts: readonly CopiedPart[]): boolean {
    return parts.every((p) => {
      const onward = this.graph.onward(tkey(p.to));
      if (onward === null) return false;
      const { differs } = this.graph.linked(tkey(p.from));
      return ![...onward].some((k) => this.uses.unknown.has(k) || (differs && this.uses.listed.has(k)));
    });
  }
}

/** Runs `judge` over the program as it is without its converting bodies: the
 * adapters stop there, and the functions made for them are not there. */
export function withoutAdapterCopies(L: Lowerer, functions: IrFunction[], judge: (functions: IrFunction[]) => void): void {
  const kept = settled.get(L);
  if (kept === undefined) {
    judge(functions);
    return;
  }
  // (A helper a pass has since used for something else is the program's.)
  const made = new Set(kept.made);
  const byName = new Map(functions.map((f) => [f.name, f]));
  const callees = (f: IrFunction): string[] => {
    const out: string[] = [];
    eachOperand(f.body, () => {}, (n) => {
      if (n["kind"] === "call") out.push(n["callee"] as string);
    });
    return out;
  };
  const queue = functions.filter((f) => !made.has(f.name) && !kept.stops.has(f.name));
  for (let f = queue.pop(); f !== undefined; f = queue.pop()) {
    for (const name of callees(f)) if (made.delete(name)) queue.push(byName.get(name)!);
  }
  const wide = new Map<IrFunction, IrStmt[]>();
  for (const [name, stop] of kept.stops) {
    const f = byName.get(name);
    if (f === undefined) continue;
    wide.set(f, f.body);
    f.body = stop;
  }
  try {
    judge(functions.filter((f) => !made.has(f.name)));
  } finally {
    for (const [f, body] of wide) f.body = body;
  }
}
