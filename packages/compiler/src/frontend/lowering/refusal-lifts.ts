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
 *  2. if none does, and one of them met such a use, once more with ALL lifts
 *     on: it may need several;
 *  3. if that is refused too, with the lifts there were before the newest came,
 *     then with those before that one, and so on. A newer lift can refuse a
 *     program the older ones build (a method that becomes dual, in a program
 *     that lists its interface's values), and that program has to go on
 *     building. A set with none of the uses that step 1 met is left out: with
 *     it alone, the program never built.
 * A lowering with lifts that throws, or makes a module that does not validate
 * or fails after the lowering (driver/kept-defaults-build.ts buildProgram),
 * counts as refused in 2 and 3 as well: a program with a refusal to its name
 * never ends in a crash or an internal error instead.
 *
 * This says nothing about which lowerings there are or what each is held to:
 * a new choice between lowerings needs nothing here.
 *
 * TO LIFT ANOTHER REFUSAL: add its name at the END of LIFTS, and where the
 * refusal is about to be made, compile the use only `if
 * (L.refusalLifts.takes("name"))`. Ask before anything that leaves a trace in
 * the lowering (mapping a type numbers its unions): the refusing lowering can
 * be the one that is kept. The order of LIFTS is the order they came in, which
 * step 3 goes back through: a new name goes nowhere but to the end.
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
import { wholeValid } from "./pass-valid.js";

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

  /** The sets to lift, in turn, where the program was refused with none (steps
   * 2 and 3): of at most `most` lifts, each with a use that was met. */
  sets(most = this.order.length): RefusalLifts<Name>[] {
    const sets: RefusalLifts<Name>[] = [];
    for (let count = Math.min(most, this.order.length); count > this.met; count--) sets.push(new RefusalLifts(this.order, count));
    return sets;
  }
}

/** No refusal lifted. */
export const noLifts = (): RefusalLifts => new RefusalLifts(LIFTS);

/** The program as `lower` lowers it, by the rule above; `most`:
 * LowerOptions.mostLifts. `lower` lowers it afresh, with all its choices, and
 * gives a null module for a refused one. What it throws without lifts is
 * thrown.
 *
 * A program refused every way says what the last lowering that ended with
 * refusals says: the uses lifted there are not what is wrong with it, and a
 * newer lift may have added refusals of its own. A module that fails after the
 * lowering is refused as the program was without lifts (LowerResult.refusedAs). */
export function liftingRefusals<Name extends string>(none: RefusalLifts<Name>, most: number | undefined, lower: (lifts: RefusalLifts<Name>) => LowerResult): LowerResult {
  const refused = lower(none);
  if (refused.module !== null) return refused;
  let said = refused;
  const sets = none.sets(most);
  for (const [i, lifts] of sets.entries()) {
    const built = lowerAgain(() => {
      try {
        const again = lower(lifts);
        // The whole module, not passValid: that leaves out the stops for keyed
        // writes, so that a lowering with one gives way to another. Here the
        // others were refused, and a stop by name is what such a write gets.
        if (wholeValid(again)) return again;
        if (again.module === null && !again.diagnostics.some((d) => d.code === "SC9001")) said = again;
      } catch {
        // Whatever it died of, the program has its refusal.
      }
      // Not thrown on: lowerAgain puts the host imports back for a null.
      return null;
    });
    if (built !== null) return { ...built, refusedAs: refused.diagnostics, fewerLifts: sets[i + 1]?.count ?? 0 };
  }
  return said;
}
