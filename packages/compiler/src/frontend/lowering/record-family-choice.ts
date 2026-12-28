/* The lowering with record families (types/record-families.ts, SEMANTICS.md
 * S179) of a program that every other lowering of a round refuses (last-step.ts
 * has the order). */
import { RecordFamilies } from "../types/record-families.js";
import { AmbientUnions, crossedIfWhole, keptIfWhole } from "./ambient-union-rounds.js";
import { ClosedSlots, type ClosedSlotChoice } from "./closed-slot-choice.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import type { LowerSettings } from "./lowering-choice.js";
import { INHERITED } from "./sole-literal-gate.js";
import { atKey, TupleArms } from "./tuple-arms.js";

/** A lowering that was refused, without families. */
export interface RefusedLowering {
  readonly result: LowerResult;
  readonly tupleArms: TupleArms;
  readonly crossing: boolean;
}

/** The lowering with families that may be a program every other one refuses
 * (`refused`, the plain one first), or null. `noted`: the pairs they found;
 * `slotsOf`: the levels of closed slots for a refused lowering.
 *
 * One lowering: with the closed slots and shared tuples that lift what the
 * families do not, and with the crossing where the program has one. As
 * wherever the baseline is refused, it then has to be whole by itself. A
 * second one is made where the first found a further pair, or, without the crossing, where
 * the crossed one is not whole.
 *
 * `loss`, for the refusal where neither is kept: what the closed slots beside
 * the families say of a lowering that was whole but for a value it loses
 * (ClosedSlotChoice.loss), the first one's before the second's. */
export function withFamilies(
  options: LowerOptions,
  refused: readonly RefusedLowering[],
  noted: RecordFamilies,
  off: AmbientUnions,
  lower: (settings: LowerSettings) => LowerResult,
  slotsOf: (plain: LowerResult) => ClosedSlotChoice[],
): { readonly built: LowerResult | null; readonly loss: string | null } {
  const plain = refused[0]!.result;
  const mayCross = (): boolean => options.ambientUnions !== false && off.used;
  let loss: string | null = null;

  /** Null where nothing lifts the rest, or the lowering is not whole. */
  const attempt = (table: RecordFamilies, crossing: boolean, base: LowerResult): LowerResult | null => {
    const rest = refused.map((r) => ({ ...r, result: { ...r.result, diagnostics: r.result.diagnostics.filter((d) => !table.lifts(d.loc, noted)) } }));
    const share = refused.some((r) => r.tupleArms.found);
    const open = rest.some((r) => (crossing || !r.crossing) && r.result.diagnostics.every((d) => d.code === INHERITED || (!r.tupleArms.share && r.tupleArms.places.has(atKey(d.loc)))));
    let level: ClosedSlotChoice | undefined;
    if (!open) {
      const levels = slotsOf(rest[0]!.result);
      for (const r of rest) for (const s of levels) s.note(r.result, r.tupleArms, r.crossing);
      level = levels.find((s) => s.mayBuild(crossing));
      if (level === undefined) return null;
    }
    const build = (): LowerResult | null => {
      const settings: LowerSettings = {
        ambientUnions: crossing ? new AmbientUnions(true) : off,
        tupleArms: new TupleArms(share || !open),
        closedSlots: new ClosedSlots(level?.level ?? "none"),
        recordFamilies: table,
      };
      const result = lower(settings);
      if (table.unsafe !== null) return null;
      const whole = level === undefined ? settings.tupleArms.isWhole(result, plain) : level.isWhole(result, settings, plain);
      loss ??= level?.loss ?? null;
      return whole ? { ...result, refusedAs: plain.diagnostics } : null;
    };
    // (Both answer null where the lowering throws.)
    return (crossing ? crossedIfWhole : keptIfWhole)(options, base, build);
  };

  let found = noted;
  let crossing = mayCross();
  let kept: LowerResult | null = null;
  for (let left = 2; left > 0; left--) {
    const table = new RecordFamilies(found);
    if (!table.on) break;
    const built = attempt(table, crossing, kept ?? plain);
    if (built !== null && (crossing || !mayCross())) return { built, loss };
    kept ??= built;
    if (built === null && table.grew) found = table;
    else if (!mayCross()) break;
    else crossing = !crossing;
  }
  return { built: kept, loss };
}
