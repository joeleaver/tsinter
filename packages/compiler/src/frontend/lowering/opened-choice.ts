/* The attempt with opened types (types/opened-types.ts, GH #1055 part 3,
 * #1173): ONE more lowering of a program that develop's own rounds (1 to 6 of
 * lowering-rounds.ts) refuse, after the last step.
 *
 * WHEN.
 *   (a) Everything refused the program, and a lowering noted a pair.
 *   (b) The module to be kept, one of a round after those six or of the last
 *       step, holds a stop of alwaysStops at a noted place. It is not final
 *       then. (The stop for a parameter alone notes no place without opened
 *       types, as they do not remove it. With them it notes one, where the
 *       parameter is of an opened type: it ends every call as well.)
 * Never in a program with JavaScript or --dynamic (a refusal there is a stop
 * at run time), nor in a build that the driver starts again after a module
 * failed.
 *
 * WITH WHOSE SETTINGS.
 *   (b) exactly those of the lowering that made the module, with the types it
 *       noted opened.
 *   (a) the first round, in the step's order, in which a lowering noted a pair:
 *       those of its last refused lowering of the step, or of its plain one
 *       where the step has none, with all the pairs noted in that round.
 *       The step has none where a refusal is left that closed slots cannot
 *       lift. Here one that is of a noted pair counts as lifted, by the
 *       opening: if closed slots lift every other, the attempt has them, at the
 *       first level that may build the program by the step's own test, and
 *       with those of literals (S173) only where none without them may. A
 *       second go of the step, with those of literals, is part of the step.
 * KNOWN LIMIT: there is no search over rounds. A program that needs opened
 * types and the settings of another round stays refused, or keeps its stop, as
 * without them. Nor is a module opened that was made against another one (the
 * crossing beside a baseline that builds, kept defaults).
 *
 * WHAT IS KEPT. The lowering with opened types where it is whole by the terms
 * its settings had, has the members of its unions in the order they had
 * (types/opened-order.ts), holds no stop of alwaysStops at a noted place, and none at
 * a place where the module before it had none; none at all where everything was
 * refused before it. Places are compared, not counts:
 * one helper serves several lines, with the position of the first. Else the
 * module, or the refusal, before it stands. A refusal says which line dropped
 * the attempt; a built module has no place to say it. A checked way back from
 * the opened type (S122) is no such stop: it ends only a program whose value is
 * none of the narrower types.
 *
 * With everything refused before it, any stop of alwaysStops drops it, also one
 * that has nothing to do with the opening: there is no module to compare with,
 * and the program would build and then stop.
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
 * and then each union is compared with that lowering's.
 *
 * An opened module takes the place of the one before it for the driver too:
 * its nextRound, refusedBefore and refusedAs are that one's. */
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

  /** The attempt. `before`: the module to be kept, null where all are refused.
   * `placeOf`: the place of a round in the list; `again`: runs a lowering with
   * fresh settings of the round. */
  attempt(before: LowerResult | null, placeOf: (round: RoundSettings) => number, again: (round: RoundSettings, run: (fresh: RoundSettings) => OpenedAttempt) => OpenedAttempt): OpenedAttempt {
    const notes = new OpenedTypes(null);
    let from: Made | undefined;
    let ids: PassIds | null;
    if (before?.module) {
      from = this.made.find((m) => m.result.module === before.module);
      if (from === undefined || !from.opened.found || from.settings.keptDefaults.on || before.module.crossingOnly !== undefined) return NONE;
      const { places } = from.opened;
      if (![...alwaysStops(before.module).keys()].some((at) => places.has(at))) return NONE;
      notes.absorb(from.opened);
      ids = from.opened.idsIn(before.module);
    } else {
      const noted = this.made.filter((m) => m.opened.found).sort((a, b) => placeOf(a.round) - placeOf(b.round))[0];
      if (noted === undefined) return NONE;
      const own = this.made.filter((m) => placeOf(m.round) === placeOf(noted.round));
      for (const m of own) notes.absorb(m.opened);
      const [plain, ...others] = own.filter((m) => !m.inStep && m.result.module === null);
      from = own.filter((m) => m.inStep && m.result.module === null).at(-1) ?? (plain && (this.withSlots(plain, others, notes) ?? plain));
      if (from === undefined) return NONE;
      ids = from.opened.idsIn(null) ?? noted.opened.idsIn(null);
    }
    const { openedTypes } = this.options;
    if (openedTypes === false) return NONE;
    if (openedTypes !== undefined) return { built: null, hint: this.dropped(notes, openedTypes.why, openedTypes.loc) };
    const chosen = from;
    return again(chosen.round, (round) => this.open(chosen, round, notes, ids, before));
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

  private open({ settings: s, result: refused }: Made, round: RoundSettings, notes: OpenedTypes, ids: PassIds | null, before: LowerResult | null): OpenedAttempt {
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
    const base = before ?? refused;
    let hint: string | null = null;
    const drop = (why: string, loc?: SrcLoc): null => {
      hint = this.dropped(notes, why, loc);
      return null;
    };
    const nothing = refused.module === null ? refused : { ...refused, module: null };
    // (Null too where the lowering throws. `nothing` has no module, so no
    // comparison asks for either of the two without the tests for missing
    // values.)
    const built = (settings.ambientUnions.on ? crossedIfWhole : keptIfWhole)(this.options, nothing, { baseline: () => nothing, crossed: () => {
      const result = this.lowerWith(settings, round, opened);
      if (result.module === null) return drop(result.diagnostics[0]?.message ?? "refused", result.diagnostics[0]?.loc);
      const unsafe = opened.unsafe ?? (settings.recordFamilies.on ? settings.recordFamilies.unsafe : null);
      if (unsafe !== null) return drop(unsafe);
      if (!opened.ordered.has(result.module)) return drop("a union there could take a dynamic value as another of its members");
      const had = before?.module ? alwaysStops(before.module) : null;
      for (const [at, loc] of alwaysStops(result.module)) {
        if (notes.places.has(at) || opened.places.has(at) || had?.has(at) !== true) return drop("the value still has no place there", loc);
      }
      const whole = s.judge?.isWhole(result, settings, base) ?? settings.tupleArms.isWhole(result, base);
      return whole ? result : drop(s.judge?.loss ?? "it would change something else in the program");
    } });
    if (built === null) return { built, hint: hint ?? drop("the lowering failed") ?? hint };
    const { nextRound, refusedBefore, newForms, refusedAs = refused.diagnostics } = before ?? {};
    return { built: { ...built, openedTypes: true, refusedAs, ...(nextRound !== undefined ? { nextRound } : {}), ...(refusedBefore !== undefined ? { refusedBefore } : {}), ...(newForms !== undefined ? { newForms } : {}) }, hint: null };
  }

  private dropped(notes: OpenedTypes, why: string, loc?: SrcLoc): string {
    return `tried with '${notes.wide.join("', '")}' as a union of the record types that pass through it, and dropped${loc === undefined ? "" : ` for ${this.line(loc)}`}: ${why}`;
  }

  private line(loc: SrcLoc): string {
    return `${loc.file}:${this.lineOf(loc)}`;
  }
}
