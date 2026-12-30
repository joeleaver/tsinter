/* Which lowering of a program the build keeps, where more than one may do
 * (lower-entry.ts lowerToIr). The settings:
 *
 *   crossing  the ambient unions cross (ambient-union-rounds.ts, GH #1001)
 *   shared    a tuple in a union arm or under a `??` is the array it enters
 *             (tuple-arms.ts, S164)
 *
 * In this order, each lowering with its generic function values settled:
 *
 *   1. crossing            if it loses nothing against the baseline
 *   2. neither             the plain lowering
 *   3. crossing and shared where 2 is refused, on 1's terms
 *   4. shared              where 2 is refused
 *
 * The BASELINE is the program without the crossing: 2, or 4 where 2 is refused
 * and 4 is whole. It is lowered first, so a program without such an ambient
 * union is lowered as if there were no crossing. Against 4, 1 always loses:
 * it copies the tuples 4 shares. So it is not lowered there, and 3 is next.
 *
 * Where 2 is refused, its diagnostics are the program's: a shared lowering is
 * judged against 2, with the crossing or not (TupleArms.isWhole), and a
 * program refused every way says what 2 says.
 *
 * These are the lowerings of one round of lowering-rounds.ts. What a refused
 * one says is noted for the step after the last round (last-step.ts), whose
 * lowerings have closed slots or record families on: here neither ever is.
 *
 * A lowering that is not kept leaves nothing: each has its own Lowerer and
 * settings, lowerAgain puts the host imports back, and the module order and
 * the cycle diagnostics are settled by the first and the same in all. */
import { lowerAgain } from "../lib-host.js";
import { AmbientUnions, crossedIfWhole } from "./ambient-union-rounds.js";
import { type ClosedSlotChoice, ClosedSlots } from "./closed-slot-choice.js";
import { RefusedRound } from "./last-step.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { MissingTests } from "./missing-tests.js";
import { RecordFamilies } from "../types/record-families.js";
import { TupleArms } from "./tuple-arms.js";

/** What is on in one lowering, for every pass of it (LowererMode). */
export interface LowerSettings {
  readonly ambientUnions: AmbientUnions;
  readonly tupleArms: TupleArms;
  readonly closedSlots: ClosedSlots;
  readonly recordFamilies: RecordFamilies;
  readonly missingTests: MissingTests;
  /** What judges the lowering besides its tuples, where it has closed slots. */
  readonly judge?: ClosedSlotChoice;
}

/** `lower` lowers the program afresh with the settings given; `hasJs`: does
 * it hold JavaScript? There a refusal is a stop at run time, so 2 does not
 * say that the program was refused, and tuples are never shared. `round` takes
 * what the refused ones say. */
export function chooseLowering(
  options: LowerOptions,
  hasJs: () => boolean,
  lower: (settings: LowerSettings) => LowerResult,
  round: RefusedRound = new RefusedRound(),
): LowerResult {
  const { uncrossed: off, copies } = round;
  /** One of the four. Record families are only noted, each lowering's apart. */
  const one = (ambientUnions: AmbientUnions, tupleArms: TupleArms, closedSlots = new ClosedSlots("none")): LowerResult => {
    const recordFamilies = new RecordFamilies(null);
    const result = lower({ ambientUnions, tupleArms, closedSlots, recordFamilies, missingTests: new MissingTests(true) });
    round.note(result, tupleArms, ambientUnions.on, recordFamilies);
    return result;
  };
  /** One without the tests for missing values, only to be compared with
   * another such one: nothing of it is noted. */
  const untestedOne = (ambientUnions: AmbientUnions, tupleArms: TupleArms): LowerResult =>
    lower({ ambientUnions, tupleArms, closedSlots: new ClosedSlots("none"), recordFamilies: new RecordFamilies(null), missingTests: new MissingTests(false) });
  const plain = one(off, copies, round.noSlots);
  /** 3 or 4; null where that is not whole. */
  const shared = (ambientUnions: AmbientUnions, untested = false): LowerResult | null => {
    const tupleArms = new TupleArms(true);
    const result = untested ? untestedOne(ambientUnions, tupleArms) : one(ambientUnions, tupleArms);
    return tupleArms.isWhole(result, plain) ? { ...result, refusedAs: plain.diagnostics } : null;
  };
  const mayShare = plain.module === null && !hasJs();
  round.open = mayShare;
  const baseline = (mayShare && copies.found ? lowerAgain(() => shared(off)) : null) ?? plain;
  if (options.ambientUnions === false || !off.used) return baseline;

  // The code only the crossing compiles can hold a tuple to share too.
  const crossedCopies = new TupleArms(false);
  const crossed = baseline !== plain ? null
    : crossedIfWhole(options, baseline, {
      baseline: () => untestedOne(new AmbientUnions(false), new TupleArms(false)),
      crossed: (untested) => untested ? untestedOne(new AmbientUnions(true), new TupleArms(false)) : one(new AmbientUnions(true), crossedCopies),
    });
  if (crossed !== null) return crossed;
  if (!mayShare || !(copies.found || crossedCopies.found)) return baseline;
  return crossedIfWhole(options, baseline, {
    // (Not whole without the tests: refused, and the crossing with it.)
    baseline: (untested) => shared(new AmbientUnions(false), untested) ?? plain,
    crossed: (untested) => shared(new AmbientUnions(true), untested),
  }) ?? baseline;
}
