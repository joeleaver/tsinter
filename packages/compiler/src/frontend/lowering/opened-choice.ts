/* The attempt with opened types (types/opened-types.ts, GH #1055 part 3,
 * #1173): ONE more lowering of a program that develop's own rounds (1 to 6 of
 * lowering-rounds.ts) refuse, after the last step.
 *
 * WHEN. Everything refused the program, and a lowering noted a pair. A program
 * that a lowering builds keeps that module, and its stops. Never in a program
 * with JavaScript or --dynamic (a refusal there is a stop at run time), nor in
 * a build that the driver starts again after a module failed.
 *
 * WITH WHOSE SETTINGS.
 * Those of the first round, in the step's order, in which a lowering noted a
 * pair: of its last refused lowering of the step, or of its plain one where the
 * step has none, with all the pairs noted in that round. The step has none
 * where a refusal is left that closed slots cannot lift. Here one that is of a
 * noted pair counts as lifted, by the opening: if closed slots lift every other,
 * the attempt has them, at the first level that may build the program by the
 * step's own test, and with those of literals (S173) only where none without
 * them may. A second go of the step, with those of literals, is part of the
 * step.
 * KNOWN LIMIT: there is no search over rounds. A program that needs opened
 * types and the settings of another round stays refused, as without them.
 *
 * WHAT IS KEPT. The lowering with opened types where it is whole by the terms
 * its settings had, has the members of its unions in the order they had
 * (types/opened-order.ts) and holds no stop of alwaysStops, also none that has
 * nothing to do with the opening: there is no module to compare with, and the
 * program would build and then stop. Else the refusal stands, and says which
 * line dropped the attempt. A checked way back from the opened type (S122) is
 * no such stop: it ends only a program whose value is none of the narrower
 * types.
 *
 * And it has to hold after the lowering. The backend gives up a module that
 * checks a dynamic value into an opened type (OpenedCheck), and after that or
 * any other failure the driver builds the program again without opened types
 * (driver/kept-defaults-build.ts). analyze() has no such build, so it lowers
 * without them: a build may accept a program that it refuses.
 *
 * ORDER OF MEMBERS. The members of a union are sorted by their ids (but for the
 * element union of a tuple that is iterated, for-of.ts and tuple-receivers.ts,
 * which has the tuple's order), and a dynamic value takes the first member that
 * fits. So the record types have the
 * ids they have in the lowering whose settings it has (ShapeRegistry.keepIds),
 * and then each union is compared with that lowering's. */
import type { IrModule, SrcLoc } from "../../ir/nodes.js";
import { OpenedTypes, type PassIds } from "../types/opened-types.js";
import { RecordFamilies } from "../types/record-families.js";
import { AmbientUnions, crossedIfWhole, keptIfWhole } from "./ambient-union-rounds.js";
import { type ClosedSlotChoice, ClosedSlots } from "./closed-slot-choice.js";
import { KeptDefaults, type KeepingSettings } from "./keep-default.js";
import type { SlotsOf } from "./last-step.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import type { RoundSettings } from "./lowering-rounds.js";
import { MissingTests } from "./missing-tests.js";
import { atKey, TupleArms } from "./tuple-arms.js";

/** The stops in `m` that end the program whatever value comes, by place: each
 * has the mark `always` where it is made. A result, or a parameter, that a
 * function slot can't convert (fn-adapters.ts), a record that is no member of
 * the union it goes to (union-retag.ts strandedCoercionTrap). One inside an `if`
 * is not among them: that is the check of one member. */
export function alwaysStops(m: IrModule): Map<string, SrcLoc> {
  const found = new Map<string, SrcLoc>();
  for (const f of m.functions) {
    for (const s of f.body) {
      if (s.kind === "runtimeFence" && s.always === true) found.set(atKey(s.loc), s.loc);
    }
  }
  return found;
}

/** One lowering of the program, with what it noted. */
interface Made {
  readonly settings: KeepingSettings;
  readonly round: RoundSettings;
  /** Is it one of the last step's? */
  readonly inStep: boolean;
  readonly result: LowerResult;
  readonly opened: OpenedTypes;
}

/** Lowers afresh with the settings given. */
type Lower = (settings: KeepingSettings, round: RoundSettings, opened: OpenedTypes) => LowerResult;

export interface OpenedAttempt {
  readonly built: LowerResult | null;
  /** Which line dropped the attempt, if one was made: for a refusal. */
  readonly hint: string | null;
}

const NONE: OpenedAttempt = { built: null, hint: null };

/** The lowerings of one program, and the attempt after them. */
export class OpenedChoice {
  private readonly made: Made[] = [];

  constructor(
    private readonly options: LowerOptions,
    private readonly lowerWith: Lower,
    private readonly slotsIn: (round: RoundSettings, literals: boolean) => SlotsOf,
    /** Has the program members that only `ClosedSlots.literals` covers? */
    private readonly hasLiterals: () => boolean,
    private readonly lineOf: (loc: SrcLoc) => number,
  ) {}

  /** A lowering without opened types, noting the pairs it meets. One without the
   * tests for missing values is only compared with another such one
   * (ambient-union-rounds.ts judgeAsWithoutTests): the attempt knows nothing of
   * it. */
  lower(settings: KeepingSettings, round: RoundSettings, inStep: boolean): LowerResult {
    const opened = new OpenedTypes(null);
    const result = this.lowerWith(settings, round, opened);
    if (settings.missingTests.on) this.made.push({ settings, round, inStep, result, opened });
    return result;
  }

  /** The attempt, where all are refused. `placeOf`: the place of a round in the
   * list; `again`: runs a lowering with fresh settings of the round. */
  attempt(placeOf: (round: RoundSettings) => number, again: (round: RoundSettings, run: (fresh: RoundSettings) => OpenedAttempt) => OpenedAttempt): OpenedAttempt {
    const noted = this.made.filter((m) => m.opened.found).sort((a, b) => placeOf(a.round) - placeOf(b.round))[0];
    if (noted === undefined) return NONE;
    const notes = new OpenedTypes(null);
    const own = this.made.filter((m) => placeOf(m.round) === placeOf(noted.round));
    for (const m of own) notes.absorb(m.opened);
    const [plain, ...others] = own.filter((m) => !m.inStep && m.result.module === null);
    const from = own.filter((m) => m.inStep && m.result.module === null).at(-1) ?? (plain && (this.withSlots(plain, others, notes) ?? plain));
    if (from === undefined) return NONE;
    const ids = from.opened.lastIds ?? noted.opened.lastIds;
    const { openedTypes } = this.options;
    if (openedTypes === false) return NONE;
    if (openedTypes !== undefined) return { built: null, hint: this.dropped(notes, openedTypes.why, openedTypes.loc) };
    return again(from.round, (round) => this.open(from, round, notes, ids));
  }

  /** `plain`, with the closed slots that lift every refusal of it and of the
   * round's `others` but those that opening `notes` lifts, by the test of
   * last-step.ts; null where none do. */
  private withSlots(plain: Made, others: readonly Made[], notes: OpenedTypes): Made | null {
    return this.withSlotsOf(false, plain, others, notes) ?? (this.hasLiterals() ? this.withSlotsOf(true, plain, others, notes) : null);
  }

  /** withSlots, without or with the members of literals. */
  private withSlotsOf(literals: boolean, plain: Made, others: readonly Made[], notes: OpenedTypes): Made | null {
    const { ambientUnions, tupleArms, closedSlots } = plain.settings;
    const left = (r: LowerResult): LowerResult => ({ ...r, diagnostics: r.diagnostics.filter((d) => !notes.lifts(atKey(d.loc))) });
    const slots = this.slotsIn(plain.round, literals)(left(plain.result), tupleArms, closedSlots.leftOut);
    if (!slots.some((s) => s.level !== "forwarded" && s.needed && s.mayBuild(true))) {
      for (const { result, settings } of others) for (const s of slots) s.note(left(result), settings.tupleArms, settings.ambientUnions.on);
    }
    const mayCross = this.options.ambientUnions !== false && ambientUnions.used;
    const at = (judge: ClosedSlotChoice, crossing: boolean): Made =>
      ({ ...plain, settings: { ...plain.settings, ambientUnions: new AmbientUnions(crossing), tupleArms: new TupleArms(true), closedSlots: new ClosedSlots(judge.level, judge.literals), judge } });
    for (const s of slots) {
      if (s.mayBuild(false)) return at(s, false);
      if (mayCross && s.mayBuild(true)) return at(s, true);
    }
    return null;
  }

  private open({ settings: s, result: refused }: Made, round: RoundSettings, notes: OpenedTypes, ids: PassIds | null): OpenedAttempt {
    const settings: KeepingSettings = {
      ambientUnions: new AmbientUnions(s.ambientUnions.on),
      tupleArms: new TupleArms(s.tupleArms.share),
      closedSlots: new ClosedSlots(s.closedSlots.level, s.closedSlots.literals),
      recordFamilies: new RecordFamilies(s.recordFamilies.on ? s.recordFamilies : null),
      keptDefaults: new KeptDefaults(false),
      missingTests: new MissingTests(true),
    };
    const opened = new OpenedTypes(notes);
    opened.keptIds = ids;
    let hint: string | null = null;
    const drop = (why: string, loc?: SrcLoc): null => {
      hint = this.dropped(notes, why, loc);
      return null;
    };
    // (Null too where the lowering throws. `refused` has no module, so no
    // comparison asks for either of the two without the tests for missing
    // values.)
    const built = (settings.ambientUnions.on ? crossedIfWhole : keptIfWhole)(this.options, refused, { baseline: () => refused, crossed: () => {
      const result = this.lowerWith(settings, round, opened);
      if (result.module === null) return drop(result.diagnostics[0]?.message ?? "refused", result.diagnostics[0]?.loc);
      const unsafe = opened.unsafe ?? (settings.recordFamilies.on ? settings.recordFamilies.unsafe : null);
      if (unsafe !== null) return drop(unsafe);
      if (!opened.ordered.has(result.module)) return drop("a union there could take a dynamic value as another of its members");
      const [stop] = alwaysStops(result.module).values();
      if (stop !== undefined) return drop("the value still has no place there", stop);
      const whole = s.judge?.isWhole(result, settings, refused) ?? settings.tupleArms.isWhole(result, refused);
      return whole ? result : drop(s.judge?.loss ?? "it would change something else in the program");
    } });
    if (built === null) return { built, hint: hint ?? drop("the lowering failed") ?? hint };
    return { built: { ...built, openedTypes: true }, hint: null };
  }

  private dropped(notes: OpenedTypes, why: string, loc?: SrcLoc): string {
    return `tried with '${notes.wide.join("', '")}' as a union of the record types that pass through it, and dropped${loc === undefined ? "" : ` for ${this.line(loc)}`}: ${why}`;
  }

  private line(loc: SrcLoc): string {
    return `${loc.file}:${this.lineOf(loc)}`;
  }
}
