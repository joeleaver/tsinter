/* The lowerings with record families (types/record-families.ts, SEMANTICS.md
 * S179) of a program that every other lowering of a round refuses (last-step.ts
 * has the order).
 *
 * Each has the closed slots and shared tuples that lift what the families do
 * not. More than one level of slots may be able to, as far as the refusals
 * tell, and still not build the program: a level counts a call it may have no
 * slot for (sole-literal-gate.ts ofBlocked). `first` takes the first able level
 * only; `later` the others, once `first` was refused in every round
 * (GH #1221). */
import { RecordFamilies } from "../types/record-families.js";
import { AmbientUnions, crossedIfWhole, keptIfWhole } from "./ambient-union-rounds.js";
import { ClosedSlots, type ClosedSlotChoice } from "./closed-slot-choice.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import type { LowerSettings } from "./lowering-choice.js";
import { MissingTests } from "./missing-tests.js";
import { INHERITED } from "./sole-literal-gate.js";
import { atKey, TupleArms } from "./tuple-arms.js";

/** A lowering that was refused, without families. */
export interface RefusedLowering {
  readonly result: LowerResult;
  readonly tupleArms: TupleArms;
  readonly crossing: boolean;
}

/** What gives the lowerings of one round: `lower` lowers the program afresh;
 * `slotsOf`: the levels of closed slots for a refused lowering. */
export interface RoundLowerings {
  readonly lower: (settings: LowerSettings) => LowerResult;
  readonly slotsOf: (plain: LowerResult) => ClosedSlotChoice[];
}

/** What the lowerings of a round leave for the next ones. */
class Known {
  /** The levels ("none": no slots) that were able in a lowering, and those that
   * one was made with, each by the crossing (keyOf). */
  readonly able: Set<string>;
  readonly done: Set<string>;

  /** `found`: the pairs known so far. */
  constructor(public found: RecordFamilies, from?: Known) {
    this.able = new Set(from?.able);
    this.done = new Set(from?.done);
  }

  /** Is an able level left? */
  get more(): boolean {
    return [...this.able].some((k) => !this.done.has(k));
  }
}

/** The lowerings with families of a program every other one refuses
 * (`refused`, the plain one first). `noted`: the pairs they found. */
export class FamilyChoice {
  /** After `first`. */
  private readonly known: Known;
  private lost: string | null = null;

  constructor(
    private readonly options: LowerOptions,
    private readonly refused: readonly RefusedLowering[],
    private readonly noted: RecordFamilies,
    private readonly off: AmbientUnions,
  ) {
    this.known = new Known(noted);
  }

  /** For the refusal, where no lowering is kept: what the closed slots beside
   * the families say of one that was whole but for a value it loses
   * (ClosedSlotChoice.loss). Of several the first one made: those of `first`
   * come before those of `later`. */
  get loss(): string | null {
    return this.lost;
  }

  /** The program with the first able level, or null. */
  first(round: RoundLowerings): LowerResult | null {
    return this.pass(round, this.known);
  }

  /** Is an able level left for `later`, where `first` gave no program? */
  get hasLater(): boolean {
    return this.known.more;
  }

  /** The program with the first of the other able levels that builds it, or
   * null. Each has the pairs that the ones before it found. The round may be
   * another than that of `first`, one that would have repeated it; each has all
   * the other levels. */
  later(round: RoundLowerings): LowerResult | null {
    // (A level can stop being able when more pairs are known.)
    const known = new Known(this.known.found, this.known);
    for (let before = -1; known.more && known.done.size > before; ) {
      before = known.done.size;
      const built = this.pass(round, known);
      if (built !== null) return built;
    }
    return null;
  }

  /** The lowering with the first able level that no pass before had, and with
   * the crossing where the program has one. As wherever the baseline is refused,
   * it then has to be whole by itself. A second one is made where the first found
   * a further pair, or, without the crossing, where the crossed one is not
   * whole. */
  private pass({ lower, slotsOf }: RoundLowerings, known: Known): LowerResult | null {
    const { options, refused, noted, off } = this;
    const plain = refused[0]!.result;
    const mayCross = (): boolean => options.ambientUnions !== false && off.used;
    const before = new Set(known.done);
    const keyOf = (level: ClosedSlotChoice | undefined, crossing: boolean): string => `${level?.level ?? "none"}${crossing ? ", crossed" : ""}`;

    /** The last attempt's lowering, and the kept one's, without the tests for
     * missing values. */
    let again: (() => LowerResult | null) | null = null;
    let baseAgain: (() => LowerResult | null) | null = null;

    /** Null where nothing lifts the rest, or the lowering is not whole. */
    const attempt = (table: RecordFamilies, crossing: boolean, base: LowerResult): LowerResult | null => {
      const rest = refused.map((r) => ({ ...r, result: { ...r.result, diagnostics: r.result.diagnostics.filter((d) => !table.lifts(d.loc, noted)) } }));
      const share = refused.some((r) => r.tupleArms.found);
      const open = rest.some((r) => (crossing || !r.crossing) && r.result.diagnostics.every((d) => d.code === INHERITED || (!r.tupleArms.share && r.tupleArms.places.has(atKey(d.loc)))));
      let level: ClosedSlotChoice | undefined;
      if (!open) {
        const levels = slotsOf(rest[0]!.result);
        for (const r of rest) for (const s of levels) s.note(r.result, r.tupleArms, r.crossing);
        const may = levels.filter((s) => s.mayBuild(crossing));
        for (const s of may) known.able.add(keyOf(s, crossing));
        level = may.find((s) => !before.has(keyOf(s, crossing)));
        if (level === undefined) return null;
      }
      if (before.has(keyOf(level, crossing))) return null;
      known.done.add(keyOf(level, crossing));
      const found = known.found;
      /** This attempt's lowering. One without the tests for missing values is
       * only compared: it has a table of its own and notes nothing. */
      const build = (untested: boolean): LowerResult | null => {
        const families = untested ? new RecordFamilies(found) : table;
        const settings: LowerSettings = {
          ambientUnions: crossing || untested ? new AmbientUnions(crossing) : off,
          tupleArms: new TupleArms(share || !open),
          closedSlots: new ClosedSlots(level?.level ?? "none", level?.literals),
          recordFamilies: families,
          missingTests: new MissingTests(!untested),
          ...(level === undefined ? {} : { judge: level }),
        };
        const result = lower(settings);
        if (families.unsafe !== null) return null;
        const loss = level?.loss ?? null;
        const whole = level === undefined ? settings.tupleArms.isWhole(result, plain) : level.isWhole(result, settings, plain);
        if (!untested) this.lost ??= level?.loss ?? null;
        else if (level !== undefined) level.loss = loss;
        return whole ? { ...result, refusedAs: plain.diagnostics } : null;
      };
      again = () => build(true);
      // (Both answer null where the lowering throws. `plain` is refused, so no
      // comparison asks for it without the tests.)
      return (crossing ? crossedIfWhole : keptIfWhole)(options, base, {
        baseline: () => baseAgain?.() ?? plain,
        crossed: build,
      });
    };

    let crossing = mayCross();
    let kept: LowerResult | null = null;
    for (let left = 2; left > 0; left--) {
      const table = new RecordFamilies(known.found);
      if (!table.on) break;
      const built = attempt(table, crossing, kept ?? plain);
      if (built !== null && (crossing || !mayCross())) return built;
      if (kept === null && built !== null) baseAgain = again;
      kept ??= built;
      if (built === null && table.grew) known.found = table;
      else if (!mayCross()) break;
      else crossing = !crossing;
    }
    return kept;
  }
}
