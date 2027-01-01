/* Uses that were refused and now compile, without a change to any program
 * that built while they were refused.
 *
 * A refusal does not always refuse the program. Where more than one lowering
 * may do, a refused one makes the build keep another: the program without the
 * generic functions of its `any` slots (GH #870, calls/generic-lowering.ts),
 * the one without the crossing of its ambient unions (ambient-union-rounds.ts),
 * an arm round before the last (arm-rounds.ts), a probe's other way
 * (exprs/probes.ts). Compile the use there, and the program runs code it never
 * ran, or runs it another way: a right program can stop (GH #1133).
 *
 * So a use is lifted only in a program that is refused without the lift, in a
 * later round of its lowering, the oldest lift first (lowering-rounds.ts has the
 * rounds and why they are in that order). A program that meets no such use is
 * lowered as if there were no lifts.
 *
 * TWO LIFTS ARE ON FOR A WHOLE BUILD OR NOT AT ALL. "phantom field" is one (the
 * list below). The other is "list under a tuple type" (GH #1318). Without it such a use is not always refused. `list[0]` lowers to
 * IR that is not valid, which only the validator finds, after the lowering;
 * `list.length` is compiled, to the type's length (GH #1385). So the lowering
 * goes on as if the use were fine: a walk of the rounds that meets one can still
 * end in a module, and no later walk would come. Nor can the use be refused
 * instead: the choices named above treat a refusal and invalid IR differently,
 * and a program that builds would come out another. So the program is built
 * without the lift, with every round, walk and fallback there is, and only if
 * all of that fails and a lowering asked for the lift is it built once more with
 * it on (driver/kept-defaults-build.ts buildProgram).
 *
 * TO LIFT ANOTHER REFUSAL: add its name to Lift and to LATER
 * (lowering-rounds.ts says why there), and where the refusal is about to be
 * made, compile the use only `if (L.refusalLifts.takes("name", node))`, `node`
 * being what the refusal will name (RefusalLifts.lacks). Ask before anything
 * that leaves a trace in the lowering (mapping a type numbers its unions): the
 * refusing lowering can be the one that is kept.
 *
 * `takes` or `lifted`? `takes` belongs where the refusal is made: where the
 * answer is no, it notes that the use was met, and only a noted use has the
 * program lowered again with the lift. `lifted` notes nothing. It is for code
 * that has to know before the use is met, or without knowing whether there is
 * one (how a type maps, any call). Whoever asks `lifted` must still ask `takes`
 * at the refusal, or the lift is never on.
 *
 * Where the use is lowered, tell `compiledBy` (lift-evidence.ts) with the nodes
 * `takes` was given, unless `takes` can say yes for a use that would have been
 * compiled without the lift. It saves the program a walk; without it nothing
 * goes wrong.
 *
 * Both note that a lift that is on was used. A round in which the new forms were
 * not used is not repeated without them (lowering-rounds.ts), so no code may
 * lower anything another way for a lift and not note it. `offers` does not: it
 * is for code that asks at any call, say, and must ask `lifted` too as soon as
 * it finds something the lift is for.
 *
 * "read of a tested list" lifts no refusal and asks nothing: it lowers a read
 * another way in the rounds another lift brings, and a program that meets no
 * other lift is lowered and refused as without it.
 *
 * Where a refusal in JavaScript stops only the statement that runs it, the
 * module builds, and so nothing is lifted there.
 *
 * A LIFT THAT DEPENDS ON THE WHOLE LOWERING (GH #1330) can turn out not to be
 * due once the lowering is finished, and the refusal is made after all
 * (`withhold`, `settled`). Such a refusal must not make the build keep another
 * lowering: without the lift the program had none, so what the other one lacks
 * (a generic function that Node has) would be new and silent. The round is
 * refused, and so is the step after the last one in it (`heeding`). */
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { PhantomScan } from "../types/phantom-fields.js";

import { locOf } from "../program.js";
import type * as ts from "../ts7/adapter.js";
import type { SrcLoc } from "../../ir/nodes.js";
import { canBeFor, type RoundEvidence } from "./lift-evidence.js";
import type { LowerResult } from "./lower-api.js";
import type { RoundSeen } from "./lowering-walks.js";

/** Lifts, each with places in the program. */
export type LiftPlaces = ReadonlyMap<Lift, readonly SrcLoc[]>;

export const keyOf = (at: SrcLoc): string => `${at.start}-${at.end} ${at.file}`;

/** Where `node` stands; null for one that stands in no file (made by a factory,
 * not parsed). */
export function placeOf(node: ts.Node): SrcLoc | null {
  const file: ts.SourceFile | undefined = node.getSourceFile();
  return node.pos < 0 || file?.fileName === undefined ? null : locOf(node);
}

export type Lift =
  /** `r.n` on a union the checker narrowed to its records (GH #1133,
   * exprs/field-read.ts armsRuledOut). */
  | "field of the records left"
  /** `get press() { return f; }` for a declared method `press(): number` (GH
   * #1134, types/dual-members.ts declaredMethod). */
  | "getter for a method"
  /** `out.push(...list)` with a list of another element type (GH #1142,
   * containers/array-method.ts), and the copy of a list that is spread where
   * it is made, judged by its elements (width-copies.ts). */
  | "spread of a converted list"
  /** An index record in a slot typed with fixed fields (GH #1135,
   * index-targets.ts). */
  | "index record as fixed fields"
  /** `"k" in v` where v's union has a primitive arm (GH #1104,
   * exprs/in-beside-primitive.ts). */
  | "in beside a primitive"
  /** A module that a `declare module` block of the program declares and a file
   * of its own implements (GH #1107, ../implemented-modules.ts): in such a round
   * the exports of the block lead to the file's. It is not asked for at a
   * refusal: any refused program with such a module asks (lowering-rounds.ts). */
  | "module implemented by a file"
  /** A class instance passed to a parameter that names only its structure (GH
   * #1137, calls/structural-class.ts). The refusal is that of any instance at
   * a record, wherever it stands (lowererb/boundary.ts): no call is known
   * there. */
  | "class instance as its structure"
  /** `const e: T | undefined = xs[i]` and `xs.length` on a readonly list after
   * `Array.isArray(xs)`: read off the typed list, not off its dynamic view
   * (isarray-static-read.ts). Never asked for (see above). */
  | "read of a tested list"
  /** An optional field typed by a type parameter that nothing writes (GH
   * #1166, ../types/phantom-fields.ts): one slot in every instantiation of its
   * type. Asked for by a refused lowering with two shapes that differ in
   * nothing else (phantom-lift.ts), and on only in one more build of a program
   * that has none without it (driver/kept-defaults-build.ts). */
  | "phantom field"
  /** `list.includes(x)` and `indexOf(x)` for a dynamic `x` (GH #1321,
   * containers/dyn-needle-search.ts). It has the items cross into dynamic
   * code and compares them there, which S125 judges the whole program by. */
  | "search for a dynamic value"
  /** A type with a `NoInfer` in it, which is the type inside (GH #1136,
   * ts7/no-infer.ts). It is asked where such a type finds no mapping
   * (types/map-type.ts); a lowering that lifts it never meets one. */
  | "type inside a NoInfer"
  /** `c ? { ...v } : {}` in the slot of a map, `v` being `unknown` (GH #1323,
   * exprs/slot-map.ts). Asked for at the slot, before it is known whether the
   * program is refused for it. */
  | "keys of a spread in a map slot"
  /** `t.map(f) as T`, T a tuple type of as many positions as `t` has items (GH
   * #1318, containers/map-fills.ts). */
  | "map result that fills a tuple"
  /** `k in r` for a run-time key `k` and a record `r` of fixed fields (GH
   * #1317, exprs/in-fixed-record.ts). Not asked for in JavaScript. */
  | "run-time key in a record of fixed fields"
  /** `Set<T>[]` and `Map<K, V>[]` (GH #1176). It is how a type maps, so it is
   * asked where such a list finds no mapping (types/array-core.ts), and where
   * `.map` makes one (containers/hof.ts). Not asked for in a program that is
   * all JavaScript. */
  | "list of Sets or Maps"
  /** `for (const c of [aSet, aMap]) c.clear();`, the elements' types differing
   * (GH #1176, stmts/for-of-collections.ts). Not asked for in JavaScript. */
  | "loop over Sets and Maps of different types"
  /** `{ ...p }` into a record with an index signature, and `v === null` on a
   * dynamic `v`, in a program with a copy that S125 judges (GH #1330,
   * width-unseen.ts). Asked for after the judgement, which is of the finished
   * lowering. */
  | "merges and null tests beside a copy"
  /** A list under a tuple type, by a cast or a type guard, read, written or
   * measured (GH #1318, exprs/narrowing.ts listUnderTupleRecv). No round and no
   * walk has it: it is on for a whole build (the header). */
  | "list under a tuple type";

/** Which refusals one lowering of the program lifts, for every pass of it
 * (LowererMode.refusalLifts), and which others it met. */
export class RefusalLifts {
  private readonly met = new Set<Lift>();
  private readonly had = new Set<Lift>();
  /** Where those of `met` were met, as text positions: a node would keep its
   * program in memory. */
  private readonly places = new Map<Lift, Map<string, SrcLoc>>();
  /** Those of `met` with a use that has no place. */
  private readonly nowhere = new Set<Lift>();
  private readonly unlifted = new Set<ScrDiagnostic>();
  private refusedWith: readonly ScrDiagnostic[] | null = null;

  /** A module of this lowering was refused for its phantom fields
   * (phantom-lift.ts). */
  ruledOut = false;

  /** `on`: the refusals lifted. `phantoms`: the program's phantom fields; the
   * lift for them is neither made nor asked for without. */
  constructor(private readonly on: readonly Lift[] = [], readonly phantoms: PhantomScan | null = null) {}

  /** Is the use to be compiled? If not, it is to be refused as ever. `at`: what
   * the refusal will name, or all that it may; left out where there is none (the
   * type mapper knows no node). It has no say in the answer. */
  takes(lift: Lift, at?: ts.Node | readonly (ts.Node | SrcLoc)[]): boolean {
    if (this.lifted(lift)) return true;
    this.met.add(lift);
    this.noteAt(lift, at === undefined ? [] : "kind" in at ? [at] : at);
    return false;
  }

  private noteAt(lift: Lift, at: readonly (ts.Node | SrcLoc)[]): void {
    const stands = at.map((one) => ("kind" in one ? placeOf(one) : one)).filter((place) => place !== null);
    if (stands.length === 0) {
      this.nowhere.add(lift);
      return;
    }
    let places = this.places.get(lift);
    if (places === undefined) this.places.set(lift, (places = new Map()));
    for (const place of stands) places.set(keyOf(place), place);
  }

  /** What the refused lowering lacked, as far as `refusals`, those of the finished
   * one, tell. `lacked`: the lifts for want of which it is refused: a refusal is
   * where the use was met. A use met only in a trial, a probe or an earlier pass
   * that was dropped has none, nor has a refusal that JavaScript defers.
   * `unexplained`: there is a refusal that is at no such place, or none at all.
   * `unplaced`: the lifts asked for without a place. They are in `lacked` only for
   * another use, though they may be lacked. */
  lacks(refusals: readonly { readonly loc: SrcLoc }[]): Pick<RoundSeen, "lacked" | "unexplained" | "unplaced"> {
    if (this.places.size === 0) return { lacked: new Map(), unexplained: true, unplaced: this.nowhere };
    const refused = new Set(refusals.map((r) => keyOf(r.loc)));
    const explained = new Set<string>();
    const lacked = new Map<Lift, readonly SrcLoc[]>();
    for (const [lift, places] of this.places) {
      const at = [...places].filter(([key]) => refused.has(key));
      if (at.length === 0) continue;
      lacked.set(lift, at.map(([, place]) => place));
      for (const [key] of at) explained.add(key);
    }
    return { lacked, unexplained: refused.size === 0 || explained.size < refused.size, unplaced: this.nowhere };
  }

  /** What the finished lowering `result` tells of the lifts (lift-evidence.ts). */
  evidenceOf(result: LowerResult): RoundEvidence {
    return { used: new Set(this.had), compiled: result.lifted ?? new Map(), refusedFor: result.module === null ? this.refusedFor(result.diagnostics) : new Map() };
  }

  /** Where the finished lowering was refused for a lift and for nothing else
   * (lift-evidence.ts): only that lift was asked for at the place, and every
   * refusal there can be for it. */
  private refusedFor(refusals: readonly { readonly loc: SrcLoc; readonly code: string }[]): LiftPlaces {
    if (this.places.size === 0) return new Map();
    const codes = new Map<string, string[]>();
    for (const { loc, code } of refusals) codes.set(keyOf(loc), [...(codes.get(keyOf(loc)) ?? []), code]);
    const all = [...this.places];
    const found = new Map<Lift, readonly SrcLoc[]>();
    for (const [lift, places] of all) {
      const at = [...places].filter(([key]) => codes.get(key)?.every((code) => canBeFor(lift, code)) === true && !all.some(([other, its]) => other !== lift && its.has(key)));
      if (at.length > 0) found.set(lift, at.map(([, place]) => place));
    }
    return found;
  }

  /** Does this lowering lift the refusal? It does not note that the use was
   * met: ask `takes` too, at the refusal (see above). */
  lifted(lift: Lift): boolean {
    const on = this.offers(lift);
    if (on) this.had.add(lift);
    return on;
  }

  /** The same, without a note that the lift was used: ask `lifted` too before
   * anything is lowered another way (see above). */
  offers(lift: Lift): boolean {
    return this.on.includes(lift);
  }

  /** The lifts that are on and may have changed this lowering. */
  get used(): ReadonlySet<Lift> {
    return this.had;
  }

  /** A lift that is on was not given to one pass, which made `refusals`. */
  withhold(refusals: readonly ScrDiagnostic[]): void {
    for (const d of refusals) this.unlifted.add(d);
  }

  /** `lowered`, a lowering with all its passes behind it. Refused with a
   * refusal of `withhold`, it refuses the round. (A pass refused so is no
   * reason: the next may do without the copy, arm-rounds.ts.) */
  settled<R extends { readonly module: unknown; readonly diagnostics: readonly ScrDiagnostic[] }>(lowered: R): R {
    if (lowered.module === null && lowered.diagnostics.some((d) => this.unlifted.has(d))) this.refusedWith ??= lowered.diagnostics;
    return lowered;
  }

  /** `lower`, all the lowerings of one round or of the step in it. Where one of
   * them was refused with a refusal of `withhold`, `refuse` is given what they
   * came to, to refuse it whatever was built. */
  heeding<T>(lower: () => T, refuse: (made: T, refusals: readonly ScrDiagnostic[]) => T): T {
    this.refusedWith = null;
    const made = lower();
    const refusals = this.withheld;
    return refusals === null ? made : refuse(made, refusals);
  }

  private get withheld(): readonly ScrDiagnostic[] | null {
    return this.refusedWith;
  }

  /** The lifts whose use was met and refused. */
  get asked(): ReadonlySet<Lift> {
    return this.met;
  }
}
