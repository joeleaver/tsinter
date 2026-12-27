/* Which lowering of a program the build keeps, where more than one may do
 * (lower-entry.ts lowerToIr). The settings:
 *
 *   crossing  the ambient unions cross (ambient-union-rounds.ts, GH #1001)
 *   shared    a tuple in a union arm or under a `??` is the array it enters
 *             (tuple-arms.ts, S164)
 *   closed    an interface member one literal implements has a slot
 *             (closed-slot-choice.ts, S173), at the level "generic", or at
 *             "member", "kept" or "forwarded", which cover more members
 *
 * In this order, each lowering with its generic function values settled:
 *
 *   1. crossing            if it loses nothing against the baseline
 *   2. none                the plain lowering
 *   3. crossing and shared where 2 is refused, on 1's terms
 *   4. shared              where 2 is refused
 *   5. all three           where 1 to 4 are, on 1's terms
 *   6. closed and shared   where 1 to 4 are
 *   7. and 8.             5 and 6 at the level "member", or at "kept" where 2 says
 *                        that "member" cannot build it, where 1 to 6 are
 *   9. and 10.           5 and 6 at the level "forwarded", where 1 to 8 are
 *
 * The BASELINE is the program without the crossing: 2, or 4 where 2 is refused
 * and 4 is whole, or 6 (8, 10) where all before 5 (7, 9) are refused and it is whole. It is lowered
 * first, so a program without such an ambient union is lowered as if there
 * were no crossing. Against 4, 1 always loses: it copies the tuples 4 shares.
 * So it is not lowered there, and 3 is next. Where the baseline is refused, a
 * lowering with the crossing only has to be whole by itself. At most ten
 * lowerings are made, and a program that 2 builds needs none of 3 to 10.
 *
 * Closed slots come last because they change the code of a program that
 * builds, and rest on checks that refuse more (S172). They are tried only
 * where every refusal is one they can lift, or one that sharing or the
 * crossing lifts (ClosedSlotChoice.mayBuild), asked for each level. Where 2 is refused at a covered
 * member itself, no lowering without them builds (nor one at "generic",
 * where only "member" or "kept" covers it): 1, 3 and 4 are then left
 * out, or lowered only to see what they lift. ("forwarded" has no say in
 * this: it is for a program that every other lowering refused.)
 *
 * After all of these, where each is refused and one of them met two record
 * types that may be one shape, at most two lowerings with record families
 * (record-family-choice.ts, S176). None of the eight is left out for that,
 * whatever refused the program: sharing can lift the refusal of a read, by
 * putting its variable on the dynamic arm.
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
import { RecordFamilies } from "../types/record-families.js";
import { type RefusedLowering, withFamilies } from "./record-family-choice.js";
import { TupleArms } from "./tuple-arms.js";

/** What is on in one lowering, for every pass of it (LowererMode). */
export interface LowerSettings {
  readonly ambientUnions: AmbientUnions;
  readonly tupleArms: TupleArms;
  readonly closedSlots: ClosedSlots;
  readonly recordFamilies: RecordFamilies;
}

/** `lower` lowers the program afresh with the settings given; `hasJs`: does
 * it hold JavaScript? There a refusal is a stop at run time, so 2 does not
 * say that the program was refused, and tuples are never shared nor slots
 * closed. `slotsOf`: what closed slots can do for the program that 2, given
 * with what it found of its tuples and left out of its literals, refused, by
 * level. */
export function chooseLowering(
  options: LowerOptions,
  hasJs: () => boolean,
  lower: (settings: LowerSettings) => LowerResult,
  slotsOf: (plain: LowerResult, copies: TupleArms, leftOut: ClosedSlots["leftOut"]) => ClosedSlotChoice[],
): LowerResult {
  const off = new AmbientUnions(false);
  const copies = new TupleArms(false);
  const none = new ClosedSlots("none");
  // No family in any of the eight: they only note the pairs that make one.
  const recordFamilies = new RecordFamilies(null);
  const plain = lower({ ambientUnions: off, tupleArms: copies, closedSlots: none, recordFamilies });
  const refused: RefusedLowering[] = [{ result: plain, tupleArms: copies, crossing: false }];
  const slots = plain.module === null && !hasJs() ? slotsOf(plain, copies, none.leftOut) : [];
  const note = (result: LowerResult, tupleArms: TupleArms, crossing: boolean): void => {
    for (const s of slots) s.note(result, tupleArms, crossing);
    if (result.module === null) refused.push({ result, tupleArms, crossing });
  };
  /** 3 or 4; null where that is not whole. */
  const shared = (ambientUnions: AmbientUnions): LowerResult | null => {
    const tupleArms = new TupleArms(true);
    const result = lower({ ambientUnions, tupleArms, closedSlots: new ClosedSlots("none"), recordFamilies });
    note(result, tupleArms, ambientUnions.on);
    return tupleArms.isWhole(result, plain) ? { ...result, refusedAs: plain.diagnostics } : null;
  };
  const mayCross = (): boolean => options.ambientUnions !== false && off.used;
  /** Is a lowering without closed slots worth it: could it build, or show
   * what closed slots with the same crossing need to know? */
  const worth = (crossing: boolean): boolean => !slots.some((s) => s.level !== "forwarded" && s.needed && s.mayBuild(crossing));

  const baseline = (slots.length > 0 && copies.found && worth(false) ? lowerAgain(() => shared(off)) : null) ?? plain;
  if (mayCross() && worth(true)) {
    // The code only the crossing compiles can hold a tuple to share too.
    const crossedCopies = new TupleArms(false);
    const alone = (): LowerResult => {
      const result = lower({ ambientUnions: new AmbientUnions(true), tupleArms: crossedCopies, closedSlots: new ClosedSlots("none"), recordFamilies });
      note(result, crossedCopies, true);
      return result;
    };
    const crossed = (baseline === plain ? crossedIfWhole(options, baseline, alone) : null)
      ?? (slots.length > 0 && (copies.found || crossedCopies.found) ? crossedIfWhole(options, baseline, () => shared(new AmbientUnions(true))) : null);
    if (crossed !== null) return crossed;
  }
  if (slots.length === 0 || baseline !== plain) return baseline;

  for (const level of slots) {
    const closed = withSlots(level);
    if (closed !== null) return closed;
  }
  const families = withFamilies(options, refused, recordFamilies, off, lower, (rest) => slotsOf(rest, copies, none.leftOut));
  if (families !== null) return families;
  return (slots.find((s) => s.loss !== null) ?? slots.find((s) => s.needed) ?? slots[0]!).refused();

  /** 5 and 6, or 7 and 8: the one to keep, or null where neither is whole. */
  function withSlots(level: ClosedSlotChoice): LowerResult | null {
    /** `base`: what the lowering is judged by. */
    const closed = (ambientUnions: AmbientUnions, base: LowerResult): LowerResult | null => {
      const settings = { ambientUnions, tupleArms: new TupleArms(true), closedSlots: new ClosedSlots(level.level), recordFamilies };
      const result = lower(settings);
      return level.isWhole(result, settings, base) ? { ...result, refusedAs: plain.diagnostics } : null;
    };
    const uncrossed = level.mayBuild(false) ? lowerAgain(() => closed(off, plain)) : null;
    // (Code only closed slots compile can hold the first use that would cross.)
    // A value lost to void without the crossing is lost with it.
    const crossed = mayCross() && level.mayBuild(true) && level.loss === null
      ? crossedIfWhole(options, uncrossed ?? plain, () => closed(new AmbientUnions(true), uncrossed ?? plain)) : null;
    return crossed ?? uncrossed;
  }
}
