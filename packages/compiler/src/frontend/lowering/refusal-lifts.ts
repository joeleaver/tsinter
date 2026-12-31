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
 * ONE LIFT IS ON FOR A WHOLE BUILD OR NOT AT ALL: "list under a tuple type"
 * (GH #1318). Without it such a use is not always refused. `list[0]` lowers to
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
 * made, compile the use only `if (L.refusalLifts.takes("name"))`. Ask before
 * anything that leaves a trace in the lowering (mapping a type numbers its unions): the
 * refusing lowering can be the one that is kept.
 *
 * `takes` or `lifted`? `takes` belongs where the refusal is made: where the
 * answer is no, it notes that the use was met, and only a noted use has the
 * program lowered again with the lift. `lifted` notes nothing. It is for code
 * that has to know before the use is met, or without knowing whether there is
 * one (how a type maps, any call). Whoever asks `lifted` must still ask `takes`
 * at the refusal, or the lift is never on.
 *
 * Where a refusal in JavaScript stops only the statement that runs it, the
 * module builds, and so nothing is lifted there.
 *
 * A LIFT THAT DEPENDS ON THE WHOLE LOWERING (GH #1330) can turn out not to be
 * due once the lowering is finished, and the refusal is made after all
 * (`withhold`, `settled`). Such a refusal must not make the build keep another
 * lowering: without the lift the program had none, so what the other one lacks
 * (a generic function that Node has) would be new and silent. The round is
 * refused. */

import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";

export type Lift =
  /** `r.n` on a union the checker narrowed to its records (GH #1133,
   * exprs/field-read.ts armsRuledOut). */
  | "field of the records left"
  /** `get press() { return f; }` for a declared method `press(): number` (GH
   * #1134, types/dual-members.ts declaredMethod). */
  | "getter for a method"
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
  /** `b.push(...a)` as a use that writes to none of the elements of `a` (GH
   * #1456). S125 asks for it after the lowering, where nothing else makes a
   * copy observable (width-cx.ts ReachSet). Not asked for in a program that is
   * all JavaScript. */
  | "spread push that only reads"
  /** A list under a tuple type, by a cast or a type guard, read, written or
   * measured (GH #1318, exprs/narrowing.ts listUnderTupleRecv). No round and no
   * walk has it: it is on for a whole build (the header). */
  | "list under a tuple type";

/** Which refusals one lowering of the program lifts, for every pass of it
 * (LowererMode.refusalLifts), and which others it met. */
export class RefusalLifts {
  private readonly met = new Set<Lift>();
  private readonly unlifted = new Set<ScrDiagnostic>();
  private refusedWith: readonly ScrDiagnostic[] | null = null;

  /** `on`: the refusals lifted. */
  constructor(private readonly on: readonly Lift[] = []) {}

  /** Is the use to be compiled? If not, it is to be refused as ever. */
  takes(lift: Lift): boolean {
    if (this.lifted(lift)) return true;
    this.met.add(lift);
    return false;
  }

  /** Does this lowering lift the refusal? It does not note that the use was
   * met: ask `takes` too, at the refusal (see above). */
  lifted(lift: Lift): boolean {
    return this.on.includes(lift);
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

  /** What the round is refused with whatever it built, or null. */
  get withheld(): readonly ScrDiagnostic[] | null {
    return this.refusedWith;
  }

  /** The lifts whose use was met and refused. */
  get asked(): ReadonlySet<Lift> {
    return this.met;
  }
}
