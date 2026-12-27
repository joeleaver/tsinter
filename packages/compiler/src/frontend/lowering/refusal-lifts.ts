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
 * THE RULE: a use is lifted only in a program that is refused without the
 * lift. So a program is lowered
 *  1. first with every such use refused, through all of its choices. If a
 *     module comes out, that is the answer, whatever the lowerings that were
 *     dropped held. A program that meets no such use is lowered only so, as if
 *     there were no lifts;
 *  2. if none does, with the oldest lift on, then with the two oldest, and so
 *     on: the sets in the order they came in. The first that gives a module is
 *     the answer, run-time stops in its JavaScript included.
 * So what an older set builds never meets a newer lift. All lifts at once
 * first would not do, as a module is no proof that the newer lift did no harm.
 * A method that becomes dual makes a use of its record a stop in JavaScript,
 * where nothing refuses the module, and a record read through a dynamic
 * import() comes out empty without a word (SEMANTICS.md S178).
 *
 * A set is left out if the lowering before it never asked for its new lift: it
 * would lower the program the same. That lowering then stands for the set left
 * out as well. Each lowering is asked anew, as a lift can uncover the use of
 * another, older or newer. One that threw, or holds an internal error, may have
 * ended before it asked, so after it no set is left out.
 *
 * A lowering with lifts that throws counts as refused, and a module with lifts
 * that is not valid or fails after the lowering has the next newer set tried
 * (driver/kept-defaults-build.ts buildProgram): a program with a refusal to its
 * name never ends in a crash or an internal error instead.
 *
 * This says nothing about which lowerings there are or what each is held to:
 * a new choice between lowerings needs nothing here.
 *
 * TO LIFT ANOTHER REFUSAL: add its name at the END of LIFTS, and where the
 * refusal is about to be made, compile the use only `if
 * (L.refusalLifts.takes("name"))`. Ask before anything that leaves a trace in
 * the lowering (mapping a type numbers its unions): the refusing lowering can
 * be the one that is kept. The order of LIFTS is the order they came in, and
 * step 2 keeps what each of them built: a new name goes nowhere but to the end,
 * and no name moves.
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
import { lowerAgain } from "../lib-host.js";
import type { LowerResult } from "./lower-api.js";

const LIFTS = [
  /** `r.n` on a union the checker narrowed to its records (GH #1133,
   * exprs/field-read.ts armsRuledOut). */
  "field of the records left",
  /** `get press() { return f; }` for a declared method `press(): number` (GH
   * #1134, types/dual-members.ts declaredMethod). */
  "getter for a method",
] as const;

export type Lift = (typeof LIFTS)[number];

/** Which refusals one lowering of the program lifts, for every pass of it
 * (LowererMode.refusalLifts), and which others it met. */
export class RefusalLifts<Name extends string = Lift> {
  /** The oldest lift whose use was met and refused. */
  private met = Infinity;

  /** `count`: how many of `order`, from its start, are lifted. */
  constructor(private readonly order: readonly Name[], readonly count = 0) {}

  /** Is the use to be compiled? If not, it is to be refused as ever. */
  takes(lift: Name): boolean {
    if (this.lifted(lift)) return true;
    this.met = Math.min(this.met, this.order.indexOf(lift));
    return false;
  }

  /** Does this lowering lift the refusal? It does not note that the use was
   * met: ask `takes` too, at the refusal (see above). */
  lifted(lift: Name): boolean {
    return this.order.indexOf(lift) < this.count;
  }

  /** The set to try after this one (step 2): the smallest whose new lift this
   * lowering was asked for, or, where it was `cut` short, the one with one more
   * lift. Null where none is left. */
  next(cut: boolean): RefusalLifts<Name> | null {
    const count = cut ? this.count + 1 : this.met + 1;
    return count > this.order.length ? null : this.having(count);
  }

  /** The set of the `count` oldest lifts. */
  having(count: number): RefusalLifts<Name> {
    return new RefusalLifts(this.order, count);
  }
}

/** No refusal lifted. */
export const noLifts = (): RefusalLifts => new RefusalLifts(LIFTS);

/** Does the lowering hold an internal error? */
const broken = (r: LowerResult): boolean => r.diagnostics.some((d) => d.code === "SC9001");

/** The program as `lower` lowers it, by the rule above; `least`:
 * LowerOptions.leastLifts. `lower` lowers it afresh, with all its choices, and
 * gives a null module for a refused one. What it throws without lifts is
 * thrown.
 *
 * A program refused every way says what the last lowering that ended with
 * refusals says: the uses lifted there are not what is wrong with it. A module
 * that fails after the lowering is refused as the program was without lifts
 * (LowerResult.refusedAs). */
export function liftingRefusals<Name extends string>(none: RefusalLifts<Name>, least: number | undefined, lower: (lifts: RefusalLifts<Name>) => LowerResult): LowerResult {
  const refused = lower(none);
  if (refused.module !== null) return refused;
  let said = refused;
  let lifts = least === undefined ? none.next(broken(refused)) : none.having(least);
  while (lifts !== null) {
    const on = lifts;
    let cut = true;
    const built = lowerAgain(() => {
      try {
        const again = lower(on);
        cut = broken(again);
        if (again.module !== null) return again;
        if (!cut) said = again;
      } catch {
        // Whatever it died of, the program has its refusal.
      }
      // Not thrown on: lowerAgain puts the host imports back for a null.
      return null;
    });
    lifts = on.next(cut);
    if (built !== null) return { ...built, refusedAs: refused.diagnostics, nextLifts: lifts?.count ?? 0 };
  }
  return said;
}
