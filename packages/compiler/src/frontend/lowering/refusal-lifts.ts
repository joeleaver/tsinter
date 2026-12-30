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
 * TO LIFT ANOTHER REFUSAL: add its name to Lift and to NEW_FORMS
 * (lowering-rounds.ts says when that will do), and where the refusal is about
 * to be made, compile the use only `if (L.refusalLifts.takes("name"))`. Ask
 * before anything that leaves a trace in the lowering (mapping a type numbers
 * its unions): the refusing lowering can be the one that is kept.
 *
 * `takes` or `lifted`? `takes` belongs where the refusal is made: where the
 * answer is no, it notes that the use was met, and only a noted use has the
 * program lowered again. `lifted` notes nothing. It is for code that has to
 * know before the use is met, or without knowing whether there is one (how a
 * type maps, any call). Whoever asks `lifted` must still ask `takes` at the
 * refusal, or the lift is never tried.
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
 * module builds, and so nothing is lifted there. */
import type { PhantomScan } from "../types/phantom-fields.js";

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
  | "phantom field";

/** Which refusals one lowering of the program lifts, for every pass of it
 * (LowererMode.refusalLifts), and which others it met. */
export class RefusalLifts {
  private readonly met = new Set<Lift>();
  private readonly had = new Set<Lift>();

  /** A module of this lowering was refused for its phantom fields
   * (phantom-lift.ts). */
  ruledOut = false;

  /** `on`: the refusals lifted. `phantoms`: the program's phantom fields; the
   * lift for them is neither made nor asked for without. */
  constructor(private readonly on: readonly Lift[] = [], readonly phantoms: PhantomScan | null = null) {}

  /** Is the use to be compiled? If not, it is to be refused as ever. */
  takes(lift: Lift): boolean {
    if (this.lifted(lift)) return true;
    this.met.add(lift);
    return false;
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

  /** The lifts whose use was met and refused. */
  get asked(): ReadonlySet<Lift> {
    return this.met;
  }
}
