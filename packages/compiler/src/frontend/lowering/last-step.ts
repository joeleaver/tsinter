/* The last step of a refused program: closed slots (SEMANTICS.md S173,
 * closed-slot-choice.ts), then record families (S179, record-family-choice.ts).
 *
 * WHEN. After every round of lowering-rounds.ts has refused the program, never
 * inside one: both change the code of a program that builds, and rest on
 * checks that refuse more (S172). So whatever a round builds is the answer.
 *
 * FOR WHICH ROUND. The step goes through the rounds again, in their order, with
 * the switches of each (lowering-rounds.ts stepAfter), and the first module is
 * the answer. Only then, where no round gave one, it goes through them once
 * more for 9 below. The first round is the first here too, for the reason that it is
 * first there: a switch can change a program that builds without it. What the
 * step does in a round rests on what the round's lowerings refused, and it
 * lowers nothing where that holds a refusal it cannot lift. So a round that is
 * refused for want of a lift costs nothing here.
 *
 * WHAT IT LOWERS, in one round, each lowering with shared tuples (S164):
 *
 *   1. closed slots and the crossing (S115), on the crossing's terms
 *   2. closed slots
 *   3. and 4.  1 and 2 at the level "member", or at "kept" where the plain
 *              lowering says that "member" cannot build it
 *   5. and 6.  1 and 2 at the level "forwarded"
 *   7. and 8.  at most two with record families, at the first level that may
 *              build the program with them
 *   9. once 1 to 8 are refused in EVERY round: at most two with record
 *      families at each other level that may, "forwarded" last
 *
 * So 7 and 8 of a later round come before 9 of an earlier one: what 1 to 8
 * build keeps its lowering, whatever 9 could build (GH #1221). Within 9 the
 * rounds come in their order, each with all its levels.
 *
 * OVERLOADED MEMBERS OF LITERALS. Once 1 to 9 are refused in every round, the
 * step is made once more, all of it, in a program where an object literal built
 * for no declared type holds an overloaded function (ClosedSlots.literals; GH
 * #1138). Then every level but "generic" covers those members too. They are no
 * part of 3 to 9 themselves: a program that one of those builds can hold such a
 * literal in code that is never lowered, and a slot for its function changes
 * how the function is read elsewhere.
 *
 * WHAT A ROUND'S REFUSAL SAYS BESIDES. The first value that one of the round's
 * lowerings here, else whole, would lose, in the order they are made. Only where
 * none loses one: the function literal that kept a covered member from being
 * lowered, and what the last lowering with closed slots and no families was
 * refused for. The program's own diagnostics tell of the member alone.
 *
 * Of a pair, the one without the crossing is lowered first and is the baseline
 * of the other. Where it is refused, the one with the crossing only has to be
 * whole by itself. Slots are tried only where every refusal is one they can
 * lift, or one that sharing or the crossing lifts (ClosedSlotChoice.mayBuild),
 * asked for each level. Families are tried where a lowering met two record
 * types that may be one shape. */
import { AmbientUnions, crossedIfWhole } from "./ambient-union-rounds.js";
import { ClosedSlots, type ClosedSlotChoice } from "./closed-slot-choice.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import type { LowerSettings } from "./lowering-choice.js";
import { MissingTests } from "./missing-tests.js";
import { lowerAgain } from "../lib-host.js";
import { FamilyChoice, type RefusedLowering } from "./record-family-choice.js";
import { RecordFamilies } from "../types/record-families.js";
import { TupleArms } from "./tuple-arms.js";

/** What the lowerings of one round leave for the step (chooseLowering). */
export class RefusedRound {
  /** May the step do something: did the plain lowering refuse the program, and
   * holds it no JavaScript? There a refusal is a stop at run time. */
  open = false;
  /** The settings of the plain lowering, with what it noted. */
  readonly uncrossed = new AmbientUnions(false);
  readonly copies = new TupleArms(false);
  readonly noSlots = new ClosedSlots("none");
  /** The lowerings that are not the program, the plain one first, each with the
   * record pairs it noted. One with a module that is not whole can have some
   * too, of a pass before its last; `refusal` is null there. */
  readonly made: { readonly refusal: RefusedLowering | null; readonly crossing: boolean; readonly families: RecordFamilies }[] = [];

  /** Takes in a lowering of the round. */
  note(result: LowerResult, tupleArms: TupleArms, crossing: boolean, families: RecordFamilies): void {
    this.made.push({ refusal: result.module === null ? { result, tupleArms, crossing } : null, crossing, families });
  }
}

/** What the step came to in one round. */
export interface Stepped {
  readonly built: LowerResult | null;
  /** What it adds to the refusal of that round. */
  readonly hint: string | null;
  /** Is `hint` a value that a lowering would lose? */
  readonly lost: boolean;
  /** What the last lowering with closed slots was refused for. */
  readonly refusal?: string | null;
  /** What 9 of the header has left to do in this round, if anything. */
  readonly later: FamilyChoice | null;
}

/** What closed slots can do for the program that the plain lowering, given with
 * what it found of its tuples and left out of its literals, refused, by level. */
export type SlotsOf = (plain: LowerResult, copies: TupleArms, leftOut: ClosedSlots["leftOut"]) => ClosedSlotChoice[];

/** The step in one round, 1 to 8 of the header. `lower` lowers the program
 * afresh with the settings given and the round's switches. */
export function lastStep(
  options: LowerOptions,
  round: RefusedRound,
  lower: (settings: LowerSettings) => LowerResult,
  slotsOf: SlotsOf,
): Stepped {
  const [first, ...others] = round.made;
  const refusal = first?.refusal ?? null;
  if (!round.open || first === undefined || refusal === null) return { built: null, hint: null, lost: false, later: null };
  const { uncrossed: off, copies, noSlots } = round;
  const plain = refusal.result;
  const slots = slotsOf(plain, copies, noSlots.leftOut);
  const noted = new RecordFamilies(null);
  noted.absorb(first.families);
  const refused: RefusedLowering[] = [refusal];

  // Where the plain lowering is refused at a covered member itself, none
  // without closed slots builds, and what another one says is no measure of
  // what they can do, once they may build the program. ("forwarded" has no say
  // in this: it is for a program that every other lowering refused.)
  const counts = (crossing: boolean): boolean => !slots.some((s) => s.level !== "forwarded" && s.needed && s.mayBuild(crossing));
  let crossed: boolean | null = null;
  for (const r of others) {
    if (!(r.crossing ? (crossed ??= counts(true)) : counts(false))) continue;
    noted.absorb(r.families);
    if (r.refusal === null) continue;
    for (const s of slots) s.note(r.refusal.result, r.refusal.tupleArms, r.crossing);
    refused.push(r.refusal);
  }

  const mayCross = (): boolean => options.ambientUnions !== false && off.used;
  for (const level of slots) {
    const built = withSlots(level);
    if (built !== null) return { built, hint: null, lost: false, later: null };
  }
  const families = new FamilyChoice(options, refused, noted, off);
  const built = families.first({ lower, slotsOf: (rest) => slotsOf(rest, copies, noSlots.leftOut) });
  if (built !== null) return { built, hint: null, lost: false, later: null };
  // (A slot's own loss comes first: what it needs is without families.)
  const loss = slots.find((s) => s.loss !== null)?.loss ?? families.loss;
  return { built: null, later: families.hasLater ? families : null, lost: loss !== null, refusal: slots.findLast((s) => (s.refusal ?? null) !== null)?.refusal ?? null, hint: loss ?? (slots.find((s) => s.needed) ?? slots[0])?.hint() ?? null };

  /** 1 and 2 at one level: the one to keep, or null where neither is whole. */
  function withSlots(level: ClosedSlotChoice): LowerResult | null {
    /** `base`: what the lowering is judged by. */
    const closed = (ambientUnions: AmbientUnions, base: LowerResult, untested = false): LowerResult | null => {
      // (One without the tests for missing values is only compared: it notes
      // nothing, in the record pairs or in the level.)
      const settings = { ambientUnions, tupleArms: new TupleArms(true), closedSlots: new ClosedSlots(level.level, level.literals), recordFamilies: untested ? new RecordFamilies(null) : noted, missingTests: new MissingTests(!untested), judge: level };
      const result = lower(settings);
      const { loss, refusal } = level;
      const whole = level.isWhole(result, settings, base);
      if (untested) Object.assign(level, { loss, refusal });
      return whole ? { ...result, refusedAs: plain.diagnostics } : null;
    };
    const uncrossed = level.mayBuild(false) ? lowerAgain(() => closed(off, plain)) : null;
    // (Code only closed slots compile can hold the first use that would cross.)
    // A value lost to void without the crossing is lost with it.
    const crossed = mayCross() && level.mayBuild(true) && level.loss === null
      ? crossedIfWhole(options, uncrossed ?? plain, {
        // (`plain` is refused, so no comparison asks for it without the tests.)
        baseline: (untested) => (uncrossed === null ? null : closed(new AmbientUnions(false), plain, untested)) ?? plain,
        crossed: (untested, base) => closed(new AmbientUnions(true), base, untested),
      }) : null;
    return crossed ?? uncrossed;
  }
}

/** 9 of the header in one round. `round`, `lower`, `slotsOf`: as for lastStep;
 * `later`: what it left. */
export function laterStep(later: FamilyChoice, round: RefusedRound, lower: (settings: LowerSettings) => LowerResult, slotsOf: SlotsOf): LowerResult | null {
  return later.later({ lower, slotsOf: (rest) => slotsOf(rest, round.copies, round.noSlots.leftOut) });
}

/** The refusal `r` of the program, with the step's hint beside its first
 * diagnostic. */
export function withHint(r: LowerResult, hint: string): LowerResult {
  return { ...r, diagnostics: r.diagnostics.map((d, i) => (i === 0 ? { ...d, hint: d.hint === undefined ? hint : `${d.hint}; ${hint}` } : d)) };
}
