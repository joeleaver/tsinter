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
 * TO LIFT ANOTHER REFUSAL: add its name to Lift, what LIFTS asks about it, and
 * its rounds to ROUNDS (lowering-rounds.ts says how), and where the refusal is about to be made,
 * compile the use only `if (L.refusalLifts.takes("name"))`. Ask before anything
 * that leaves a trace in the lowering (mapping a type numbers its unions): the
 * refusing lowering can be the one that is kept.
 *
 * `takes` or `lifted`? `takes` belongs where the refusal is made: where the
 * answer is no, it notes that the use was met, and only a noted use has the
 * program lowered again. `lifted` notes nothing. It is for code that has to
 * know before the use is met, or without knowing whether there is one (how a
 * type maps, any call). Whoever asks `lifted` must still ask `takes` at the
 * refusal, or the lift is never tried.
 *
 * Where a refusal in JavaScript stops only the statement that runs it, the
 * module builds, and so nothing is lifted there. */

export type Lift =
  /** `r.n` on a union the checker narrowed to its records (GH #1133,
   * exprs/field-read.ts armsRuledOut). */
  | "field of the records left"
  /** `get press() { return f; }` for a declared method `press(): number` (GH
   * #1134, types/dual-members.ts declaredMethod). */
  | "getter for a method";

/** What has to be known of each lift. The type check fails until a new one has
 * its answer, and the test of the answer is the setting "check"
 * (final-refusal.ts) over the lift's own programs. */
export const LIFTS: Readonly<Record<Lift, {
  /** Does a refusal called final (final-refusal.ts) stand with the lift on? So
   * it does if the lift gives no form to a method with several signatures,
   * makes no member of an interface `any`, does not change which module
   * constants are registered, and lets no refused one pass. If not, a round
   * with the lift is lowered and judged by itself. */
  readonly keepsConstants: boolean;
}>> = {
  // Acts on reads in bodies.
  "field of the records left": { keepsConstants: true },
  // Adds hidden slots to a record that has a form, for methods with one
  // signature.
  "getter for a method": { keepsConstants: true },
};

/** Which refusals one lowering of the program lifts, for every pass of it
 * (LowererMode.refusalLifts), and which others it met. */
export class RefusalLifts {
  private readonly met = new Set<Lift>();
  /** Was a constant refused that no lowering without closed slots compiles,
   * whatever lifts it has on (final-refusal.ts)? */
  final = false;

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

  /** The lifts whose use was met and refused. */
  get asked(): ReadonlySet<Lift> {
    return this.met;
  }
}
