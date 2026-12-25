/* Which lowering of a program the build keeps, where more than one may do
 * (lower-entry.ts lowerToIr). The settings:
 *
 *   crossing  the ambient unions cross (ambient-union-rounds.ts, GH #1001)
 *   shared    a tuple in a union arm or under a `??` is the array it enters
 *             (tuple-arms.ts, S164)
 *   closed    a generic interface member one literal implements has a slot
 *             (closed-slot-choice.ts, S173)
 *
 * In this order, each lowering with its generic function values settled:
 *
 *   1. crossing            if it loses nothing against the baseline
 *   2. none                the plain lowering
 *   3. crossing and shared where 2 is refused, on 1's terms
 *   4. shared              where 2 is refused
 *   5. all three           where 1 to 4 are, on 1's terms
 *   6. closed and shared   where 1 to 4 are
 *
 * The BASELINE is the program without the crossing: 2, or 4 where 2 is refused
 * and 4 is whole, or 6 where 1 to 4 are refused and 6 is whole. It is lowered
 * first, so a program without such an ambient union is lowered as if there
 * were no crossing. Against 4, 1 always loses: it copies the tuples 4 shares.
 * So it is not lowered there, and 3 is next. Where the baseline is refused, a
 * lowering with the crossing only has to be whole by itself.
 *
 * Closed slots come last because they change the code of a program that
 * builds, and rest on checks that refuse more (S172). They are tried only
 * where every refusal is one they can lift, or one that sharing or the
 * crossing lifts (ClosedSlotChoice.mayBuild). Where 2 is refused at a covered
 * member itself, no lowering without them builds: 1, 3 and 4 are then left
 * out, or lowered only to see what they lift.
 *
 * Where 2 is refused, its diagnostics are the program's: a shared or closed
 * lowering is judged against 2, with the crossing or not, and a program
 * refused every way says what 2 says.
 *
 * A lowering that is not kept leaves nothing: each has its own Lowerer and
 * settings, lowerAgain puts the host imports back, and the module order and
 * the cycle diagnostics are settled by the first and the same in all. */
import { lowerAgain } from "../lib-host.js";
import { AmbientUnions, crossedIfWhole } from "./ambient-union-rounds.js";
import { ClosedSlots, type ClosedSlotChoice } from "./closed-slot-choice.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { TupleArms } from "./tuple-arms.js";

/** What is on in one lowering, for every pass of it (LowererMode). */
export interface LowerSettings {
  readonly ambientUnions: AmbientUnions;
  readonly tupleArms: TupleArms;
  readonly closedSlots: ClosedSlots;
}

/** `lower` lowers the program afresh with the settings given; `hasJs`: does
 * it hold JavaScript? There a refusal is a stop at run time, so 2 does not
 * say that the program was refused, and tuples are never shared nor slots
 * closed. `slotsOf`: what closed slots can do for the program that 2, given
 * with what it found of its tuples, refused. */
export function chooseLowering(
  options: LowerOptions,
  hasJs: () => boolean,
  lower: (settings: LowerSettings) => LowerResult,
  slotsOf: (plain: LowerResult, copies: TupleArms) => ClosedSlotChoice,
): LowerResult {
  const off = new AmbientUnions(false);
  const copies = new TupleArms(false);
  const plain = lower({ ambientUnions: off, tupleArms: copies, closedSlots: new ClosedSlots(false) });
  const slots = plain.module === null && !hasJs() ? slotsOf(plain, copies) : null;
  /** 3 or 4; null where that is not whole. */
  const shared = (ambientUnions: AmbientUnions): LowerResult | null => {
    const tupleArms = new TupleArms(true);
    const result = lower({ ambientUnions, tupleArms, closedSlots: new ClosedSlots(false) });
    slots?.note(result, tupleArms, ambientUnions.on);
    return tupleArms.isWhole(result, plain) ? { ...result, refusedAs: plain.diagnostics } : null;
  };
  const mayCross = (): boolean => options.ambientUnions !== false && off.used;
  /** Is a lowering without closed slots worth it: could it build, or show
   * what closed slots with the same crossing need to know? */
  const worth = (crossing: boolean): boolean => slots === null || !slots.needed || !slots.mayBuild(crossing);

  const baseline = (slots !== null && copies.found && worth(false) ? lowerAgain(() => shared(off)) : null) ?? plain;
  if (mayCross() && worth(true)) {
    // The code only the crossing compiles can hold a tuple to share too.
    const crossedCopies = new TupleArms(false);
    const alone = (): LowerResult => {
      const result = lower({ ambientUnions: new AmbientUnions(true), tupleArms: crossedCopies, closedSlots: new ClosedSlots(false) });
      slots?.note(result, crossedCopies, true);
      return result;
    };
    const crossed = (baseline === plain ? crossedIfWhole(options, baseline, alone) : null)
      ?? (slots !== null && (copies.found || crossedCopies.found) ? crossedIfWhole(options, baseline, () => shared(new AmbientUnions(true))) : null);
    if (crossed !== null) return crossed;
  }
  if (slots === null || baseline !== plain) return baseline;

  /** 5 or 6; null where that is not whole. `base`: what it is judged by. */
  const closed = (ambientUnions: AmbientUnions, base: LowerResult): LowerResult | null => {
    const settings = { ambientUnions, tupleArms: new TupleArms(true), closedSlots: new ClosedSlots(true) };
    const result = lower(settings);
    return slots.isWhole(result, settings, base) ? { ...result, refusedAs: plain.diagnostics } : null;
  };
  const uncrossed = (slots.mayBuild(false) ? lowerAgain(() => closed(off, plain)) : null) ?? plain;
  // (Code only closed slots compile can hold the first use that would cross.)
  // A value lost to void without the crossing is lost with it.
  const crossed = mayCross() && slots.mayBuild(true) && slots.loss === null
    ? crossedIfWhole(options, uncrossed, () => closed(new AmbientUnions(true), uncrossed)) : null;
  return crossed ?? (uncrossed === plain ? slots.refused() : uncrossed);
}
