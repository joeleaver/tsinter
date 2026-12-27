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
 * lift. So a program is lowered first with every such use refused, through all
 * of its choices. If a module comes out, that is the answer, whatever the
 * lowerings that were dropped held. If none does, and one of them met such a
 * use, the program is lowered again with the use compiled. It never built, so
 * nothing about it has to stay as it was. A program that meets no such use is
 * lowered as if there were no lifts.
 *
 * This says nothing about which lowerings there are or what each is held to:
 * a new choice between lowerings needs nothing here.
 *
 * TO LIFT ANOTHER REFUSAL: add its name at the END of LIFTS, and where the
 * refusal is about to be made, compile the use only `if
 * (L.refusalLifts.takes("name"))`. Ask before anything that leaves a trace in
 * the lowering (mapping a type numbers its unions): the refusing lowering can
 * be the one that is kept. The order matters, as programs may build by now
 * thanks to an earlier lift: each lift is tried only where the program is
 * refused with all the earlier ones.
 *
 * Where a refusal in JavaScript stops only the statement that runs it, the
 * module builds, and so nothing is lifted there. */
import { lowerAgain } from "../lib-host.js";
import type { LowerResult } from "./lower-api.js";

const LIFTS = [
  /** `r.n` on a union the checker narrowed to its records (GH #1133,
   * exprs/field-read.ts armsRuledOut). */
  "field of the records left",
  /** `out.push(...list)` with a list of another element type (GH #1142,
   * containers/array-method.ts), and the copy of a list that is spread where
   * it is made, judged by its elements (width-copies.ts). */
  "spread of a converted list",
] as const;

export type Lift = (typeof LIFTS)[number];

/** Which refusals one lowering of the program lifts, for every pass of it
 * (LowererMode.refusalLifts), and which others it met. */
export class RefusalLifts<Name extends string = Lift> {
  /** The first refusal met that this lowering does not lift. */
  private met = Infinity;

  /** `count`: how many of `order`, from its start, are lifted. */
  constructor(private readonly order: readonly Name[], private readonly count = 0) {}

  /** Is the use to be compiled? If not, it is to be refused as ever. */
  takes(lift: Name): boolean {
    const at = this.order.indexOf(lift);
    if (at < this.count) return true;
    this.met = Math.min(this.met, at);
    return false;
  }

  /** What to lift where the program was refused with these: null where it met
   * nothing more to lift. */
  next(): RefusalLifts<Name> | null {
    return this.met === Infinity ? null : new RefusalLifts(this.order, this.met + 1);
  }
}

/** No refusal lifted. */
export const noLifts = (): RefusalLifts => new RefusalLifts(LIFTS);

/** The program as `lower` lowers it, by the rule above. `lower` lowers it
 * afresh, with all its choices, and gives a null module for a refused one. A
 * program refused every way says what the last lowering says: the uses lifted
 * there are not what is wrong with it. */
export function liftingRefusals<Name extends string>(first: RefusalLifts<Name>, lower: (lifts: RefusalLifts<Name>) => LowerResult): LowerResult {
  let result = lower(first);
  for (let lifts = first.next(); result.module === null && lifts !== null; lifts = lifts.next()) {
    const more = lifts;
    result = lowerAgain(() => lower(more)) ?? result;
  }
  return result;
}
