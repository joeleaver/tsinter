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
 * The rule: of a copy and its original, the program never gets to use more
 * than one. Telling them apart takes both, or a look at more of the copy than
 * was copied, so no question a program can ask (a comparison, a Set, a write,
 * a print) has to be known here:
 *
 *   an argument  the function's own source only takes parts of it that are
 *                not copied (source-reads.ts), so the copy is never stored,
 *                passed on or listed, and is gone when the call returns; and
 *                nothing the call can run writes to an object the original
 *                may be (write-reach.ts), so until then the two are equal;
 *   a result     every call through the slot stands in the source, and the
 *                source only takes such parts of it: either at once, before
 *                anything else runs, or, where each function behind the slot
 *                builds the object in its `return`, at any time, as nothing
 *                then holds the original.
 *
 * A function or a call this cannot find in the source keeps the stop.
 *
 * A kept adapter refuses nothing elsewhere: S125's own judgement, whose
 * refusals are the build's, is asked about the program without the converting
 * bodies (withoutAdapterCopies). */
import * as ts from "../ts7/adapter.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { type AdapterPlan, adapterPlans, copiedOf, copiedParts, type CopiedPart } from "./adapter-copies.js";
import { KnownClosures } from "./known-closures.js";
import type { Lowerer } from "./lowerer.js";
import { armsOf, type Asked, askedOf, eachOperand, type TypeUses, typeUses } from "./operand-uses.js";
import { type FunctionNode, SourceNames, SourceReads } from "./source-reads.js";
import { isCopyHelper, tkey } from "./width-copy-tables.js";
import { WriteReach } from "./write-reach.js";

/** The types plain copies link: a write to a value of one may be meant for
 * the original of another. (What an adapter copies is never written to, and
 * goes nowhere.) */
class Links {
  private readonly parent = new Map<string, string>();
  /** The instances of classes copied somewhere, by type. */
  private readonly classes = new Set<string>();
  private parts: Map<string, Set<string>> | null = null;

  constructor(private readonly L: Lowerer) {}

  add(from: IrType, to: IrType): void {
    for (const a of armsOf(this.L, from)) {
      for (const b of armsOf(this.L, to)) {
        if (!COPIED.has(a.kind) || !COPIED.has(b.kind)) continue;
        for (const t of [a, b]) if (t.kind === "object") this.classes.add(tkey(t));
        this.parent.set(this.root(tkey(a)), this.root(tkey(b)));
      }
    }
  }

  private root(k: string): string {
    let r = k;
    for (let up = this.parent.get(r); up !== undefined && up !== r; up = this.parent.get(r)) r = up;
    this.parent.set(k, r);
    return r;
  }

  /** Every type linked to `t`, itself included; null where an instance of a
   * class is among them. */
  of(t: IrType): ReadonlySet<string> | null {
    if (this.parts === null) {
      this.parts = new Map();
      for (const x of [...this.parent.keys()]) {
        const had = this.parts.get(this.root(x));
        if (had === undefined) this.parts.set(this.root(x), new Set([x]));
        else had.add(x);
      }
    }
    const all = this.parts.get(this.root(tkey(t))) ?? new Set([tkey(t)]);
    return [...all].some((k) => this.classes.has(k)) ? null : all;
  }
}
const COPIED: ReadonlySet<string> = new Set(["record", "array", "object"]);

/** The source's functions and calls, by where they stand. */
class SourcePlaces {
  private readonly files = new Map<string, Map<string, { fn?: FunctionNode; call?: ts.CallExpression }>>();

  constructor(private readonly L: Lowerer) {}

  at(loc: SrcLoc): { fn?: FunctionNode; call?: ts.CallExpression } {
    let places = this.files.get(loc.file);
    if (places === undefined) {
      this.files.set(loc.file, (places = new Map()));
      const all = places;
      const sf = this.L.program.getSourceFile(loc.file);
      if (sf !== undefined) {
        ts.walkPreorder(sf, (n) => {
          const isFn = ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);
          if (!isFn && !ts.isCallExpression(n)) return;
          const key = `${n.getStart(sf)}:${n.getEnd()}`;
          const had = all.get(key) ?? {};
          all.set(key, isFn ? { ...had, fn: n } : { ...had, call: n });
        });
      }
    }
    return places.get(`${loc.start}:${loc.end}`) ?? {};
  }
}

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
  const judge = new Judge(L, functions, byName, plans.flatMap((p) => [...[...p.params.values()].flat(), ...p.ret]));
  const kept = plans.filter((p) => judge.mayConvert(p.plan, p.params, p.ret));
  if (kept.length === 0) return;
  const before = L.liftedFns.length;
  const stops = new Map<string, IrStmt[]>();
  for (const { plan } of kept) {
    const f = byName.get(plan.impl)!;
    stops.set(plan.impl, f.body);
    f.body = plan.build();
  }
  settled.set(L, { stops, made: new Set(L.liftedFns.slice(before).map((f) => f.name)) });
}

class Judge {
  private readonly links: Links;
  private readonly knows: Asked;
  private readonly closures: KnownClosures;
  private readonly places: SourcePlaces;
  private readonly reads: SourceReads;
  /** The functions each adapter's factory is given; null: any. */
  private readonly behind = new Map<string, readonly string[] | null>();
  /** The calls of each function type, by key. */
  private readonly calls = new Map<string, (IrExpr & { kind: "callValue" })[]>();
  private readonly asked = new Set<string>();
  private reach: WriteReach | null = null;
  private uses: TypeUses | null = null;

  constructor(
    private readonly L: Lowerer,
    private readonly functions: readonly IrFunction[],
    private readonly byName: ReadonlyMap<string, IrFunction>,
    copies: readonly CopiedPart[],
  ) {
    this.links = new Links(L);
    for (const f of functions) if (isCopyHelper(f.name) && f.params[0] !== undefined) this.links.add(f.params[0].type, f.returnType);
    for (const c of copies) for (const k of this.links.of(c.from) ?? []) this.asked.add(k);
    this.knows = askedOf(L, byName);
    this.closures = new KnownClosures(functions, L.globalsList.map((g) => g.id), byName);
    this.places = new SourcePlaces(L);
    this.reads = new SourceReads(new SourceNames(), (id) => this.named(id), (e) => (L.checker.getTypeAtLocation(e).flags & ts.TypeFlags.NumberLike) !== 0);
    const factories = new Set(adapterPlans(L).map((p) => p.factory));
    for (const f of functions) {
      eachOperand(f.body, () => {}, (n) => {
        if (n["kind"] === "callValue") {
          const call = n as unknown as IrExpr & { kind: "callValue" };
          const key = tkey(call.callee.type);
          const had = this.calls.get(key);
          if (had === undefined) this.calls.set(key, [call]);
          else had.push(call);
        }
        if (n["kind"] !== "call" || !factories.has(n["callee"] as string)) return;
        const name = n["callee"] as string;
        const fns = this.closures.of((n["args"] as IrExpr[])[0]!, f.name);
        const had = this.behind.get(name);
        this.behind.set(name, fns === null || had === null ? null : [...(had ?? []), ...fns]);
      });
    }
  }

  mayConvert(plan: AdapterPlan, params: ReadonlyMap<number, CopiedPart[]>, ret: readonly CopiedPart[]): boolean {
    if (![...[...params.values()].flat(), ...ret].every((p) => this.exact(p))) return false;
    const fns = this.functionsBehind(plan);
    if (fns === null) return false;
    for (const [i, parts] of params) {
      const copied = copiedOf(this.L, plan.toT.params[i]!, plan.fromT.params[i]!);
      if (copied === null || copied === "other" || !fns.every((f) => this.reads.parameter(f.source, i, copied))) return false;
      const types = new Set(parts.flatMap((p) => [...this.links.of(p.from)!]));
      this.reach ??= new WriteReach(this.L, this.functions, this.byName, this.closures, this.knows, this.asked);
      const reach = this.reach;
      if (fns.some((f) => reach.mayWrite(f.name, types))) return false;
    }
    if (ret.length === 0) return true;
    const copied = copiedOf(this.L, plan.fromT.ret, plan.toT.ret);
    if (copied === null || copied === "other") return false;
    const calls = this.callsThrough(plan.toT);
    if (calls === null) return false;
    const fresh = fns.every((f) => this.reads.builds(f.source, copied));
    return calls.every((call) => this.reads.result(call, copied, fresh));
  }

  /** The functions called through the slot with their source, or null when
   * one is unknown. */
  private functionsBehind({ factory, fromT }: AdapterPlan): readonly { name: string; source: FunctionNode }[] | null {
    const names = this.behind.get(factory);
    if (names === undefined || names === null) return null;
    const out: { name: string; source: FunctionNode }[] = [];
    for (const name of names) {
      const f = this.byName.get(name);
      // (A helper may stand where the function it was made for does.)
      if (f === undefined || (name.startsWith("%") && !/^%fn\d+(_|$)/.test(name))) return null;
      const source = this.places.at(f.loc).fn;
      if (source === undefined || f.params.length > fromT.params.length || f.params.length !== source.parameters.length) return null;
      const same = f.params.every((p, i) => {
        const own = source.parameters[i]!.name;
        return tkey(p.type) === tkey(fromT.params[i]!) && (!ts.isIdentifier(own) || own.text === p.name);
      });
      if (!same) return null;
      out.push({ name, source });
    }
    return out;
  }

  /** The source of every call of a function of type `t`, or null when one
   * cannot be found: made by a helper, or by whatever such a function is
   * handed to. */
  private callsThrough(t: IrType): readonly ts.CallExpression[] | null {
    this.uses ??= typeUses(this.L, this.functions, this.knows);
    if (this.uses.lost.has(tkey(t))) return null;
    const out = new Set<ts.CallExpression>();
    for (const n of this.calls.get(tkey(t)) ?? []) {
      const { call } = this.places.at(n.loc);
      // (A helper's call may stand where the call that needs it does.)
      if (call === undefined || call.expression.getStart() !== n.callee.loc.start || call.expression.getEnd() !== n.callee.loc.end) return null;
      out.add(call);
    }
    return [...out];
  }

  /** The function `id` always names: a declared one, or a constant's. */
  private named(id: ts.Identifier): FunctionNode | null {
    const { checker } = this.L;
    const symbol = checker.getSymbolAtLocation(id);
    const d = symbol === undefined ? undefined : checker.valueDeclarationOf(symbol);
    if (d === undefined) return null;
    if (ts.isFunctionDeclaration(d)) return d;
    if (!ts.isVariableDeclaration(d) || (d.parent.flags & ts.NodeFlags.Const) === 0 || d.initializer === undefined) return null;
    return ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer) ? d.initializer : null;
  }

  /** Is the copy equal to its original when it is made, and are both plain
   * data? (An array with a hole stops in the copy's own body;
   * nothing can ask a copied record for the order of its keys.) */
  private exact({ from, to }: CopiedPart): boolean {
    const { L } = this;
    const linked = this.links.of(from);
    if (linked === null) return false;
    for (const t of [from, to]) {
      if (t.kind !== "record") continue;
      const shape = L.shapes.get(t.shapeId)!;
      // (A generic function the literal holds, which the shape does not say.)
      if ((L.genericShapes.get(t.shapeId)?.size ?? 0) > 0) return false;
      if (shape.fields.some((x) => x.added === true || x.name === "then")) return false;
      if (shape.tuple !== true) continue;
      // A tuple something lengthened (S164) has elements its type does not
      // name (written through the array it was passed as, too), one with an
      // optional element may be shorter.
      this.uses ??= typeUses(L, this.functions, this.knows);
      const { written, lost } = this.uses;
      if (shape.fields.some((x) => x.optional === true) || [...linked].some((k) => written.has(k) || lost.has(k))) return false;
    }
    return true;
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
