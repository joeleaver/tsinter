/* The rounds a refused program is lowered in, each afresh with more switched
 * on. The switches:
 *
 *   OWN_TYPES   the types of the program's own `declare module` blocks are the
 *               program's (types/own-modules.ts, GH #1106)
 *   a lift      a use that was refused is compiled (refusal-lifts.ts)
 *
 * From the fifth on the rounds are pairs: the same lifts without OWN_TYPES,
 * then with it. The last pair is the new forms': it has every lift there is,
 * and is there only if NEW_FORMS names one.
 *
 * THE RULE: the first round that gives a module is the answer, run-time stops
 * in its JavaScript included. Whatever a switch changes in a program that
 * builds without it can be wrong there, and a module is no proof that it did no
 * harm: a type that has a static form by now is checked where it was not, and a
 * record with a dual method is a stop in JavaScript and empty through a dynamic
 * import() (SEMANTICS.md S178). So no round comes before one that was there
 * first, and what an older round builds never meets a newer switch.
 *
 * TO ADD A FORM (a lift that shares the new forms' pair): add its name to
 * NEW_FORMS. That adds no round: the pair has all of them on. Appending two
 * rounds, as the getter for a method did, keeps a new lift away from every
 * program an older one builds. In the pair nothing keeps the forms apart: one
 * can change or refuse a program that another builds alone. So a form is added
 * only until develop has the pair, and with the programs of the forms already
 * there run again. From then on the pair is as final as the six rounds before
 * it, and a later lift needs two rounds of its own behind it.
 * What the links to implementing files (IMPLEMENTED, GH #1107) mean without the
 * types: an export of a block reads the file's, and one whose type is of the
 * block's own making is refused, as when the file is imported relatively.
 * The two rounds of a pair are both needed. The types change a program too
 * (types/own-modules.ts), and one that needs only a new form can be right
 * without them and wrong or stopped with them; so the round without comes
 * first, as the oldest four have it. Never insert or move a round, and lower no
 * program again from outside or inside this list for a form: either would put
 * it in front of an older round.
 * The early stop (below) leaves out the pair's first round too, so what
 * own-module-types.ts says of a lift has to hold for each form.
 * A program that asks for one lift only gets the others of its round: a use of
 * theirs that its other rounds leave out silently is compiled there, and can
 * come to a stop of its own at run time (S122).
 *
 * PHANTOM FIELDS (GH #1166) are a form with three rules of its own, as it changes
 * how types map and not one use, and can refuse what another form builds:
 *  - It is on in a round of the pair only if a lowering before that round asked
 *    for it. A program that needs another form only never meets it.
 *  - Where the pair gives no module with it on, the pair's rounds are lowered
 *    again as if there were no such form. That is no third pair: a program that
 *    only another form builds is built as it was before this one, and one whose
 *    module the rule for dynamic values refused (types/phantom-crossings.ts)
 *    says what it said then. Refused both ways without that rule, it says what
 *    the first try said, like any form.
 *  - With the engine, a round that has it on is lowered first without the getter
 *    lift, if no lowering before asked for that. The lift makes a member dual
 *    for a getter that no code reaches too, and the engine reads a record with
 *    such a member as an empty one, silently (SEMANTICS.md S178, GH #1355). If
 *    that gives no module, or asks for the lift, the round is lowered as listed.
 * To take it out, the second and the third go too (`withoutPhantoms`,
 * `withoutGetter`).
 *
 * TO TAKE A FORM OUT: its name leaves NEW_FORMS and Lift, and its `takes` and
 * `lifted` calls go. With no name left the pair is not there. It comes back
 * only by reverting that revert: merging its old branch again brings nothing.
 * ANOTHER PAIR AFTER THIS ONE: once develop has the pair, its two rounds move
 * into BEFORE_FORMS and NEW_FORMS starts empty. Added without that, a form
 * would change rounds that are final, and LowerOptions.newForms and
 * LowerResult.refusedBefore would mean the wrong ones.
 *
 * WITH --dynamic no round has the types: they are the engine's there. The
 * rounds that have them are left out, whatever another came to.
 *
 * WITH AN ERROR AT STARTUP (LowerOptions.startupCrash) the new forms' pair is
 * left out, whatever forms it has. The error can be false (GH #1230): a program
 * refused so far would build and end with it.
 *
 * WHAT IS LEFT OUT. A round that would lower the program just as one already
 * refused: an earlier round that ran to its end, had on nothing this one has
 * not, and was asked for nothing this one adds. Each round is asked anew, for
 * the types and for every lift, as one can uncover the use of another. A round
 * that threw, or holds an internal error, may have ended before it asked, and
 * proves nothing. (LIST is on in the pair and never asked for, so the pair is
 * left out where that alone would change the lowering: the program is refused
 * as before there was one.)
 * The first round may also stop early (own-module-types.ts): that proves every
 * round without the types refused.
 *
 * REFUSED IN EVERY ROUND, the program says what it always said, or, if it asked
 * for a lift that came later, what a round of the newest pair says that brought
 * one it asked for: the uses compiled there are not what is wrong with it
 * (refusal, below). Of the pair, that is the one with the types if the program
 * asked for them too, for the same reason and as the oldest four have it; the
 * one without if it did not, or if the other threw, holds an internal error or
 * was left out.
 * What the first round throws goes out at once: no use is lifted in a program
 * that was not refused. What the second throws, where the first asked for its
 * lift, goes out once every round is refused. Any other that throws counts as
 * refused.
 *
 * A MODULE CAN FAIL AFTER THE LOWERING (the validator, the emitter, the link).
 * One of the oldest four rounds is the answer all the same: its failure was the
 * program's before there was a newer round. After the first of a pair the driver
 * has the program lowered again in the second (LowerResult.nextRound,
 * driver/kept-defaults-build.ts buildProgram), and there it ends, refused or
 * not: no failed module leads to another pair. Nor does it where the driver
 * then builds the program without what a lowering added to it (the crossing of
 * ambient unions, the kept defaults, and a library's generic values,
 * driver/compile-wasm-library.ts): after a module of a round before the new
 * forms' pair, that build leaves the pair out (LowerOptions.newForms).
 * If none builds, the program says what it was refused with before the module
 * (LowerResult.refusedBefore): in the rounds before it, or, for either of the
 * new forms' pair, in those before the pair. Where that is no refusal but an
 * exception (the second round threw), it says how its own module failed.
 *
 * Within a round nothing is known of the others: its lowering makes all of its
 * own choices (lowering-choice.ts, keep-default.ts, calls/generic-lowering.ts). */
import type * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { withExportLinks } from "../dts-bridge.js";
import { lowerAgain } from "../lib-host.js";
import { OwnModules } from "../types/own-modules.js";
import { isProgramOwnedDtsFile } from "../types/program-dts.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { RefusedWithoutThem } from "./own-module-types.js";
import { PhantomScan } from "../types/phantom-fields.js";
import { PhantomsRuledOut } from "./phantom-lift.js";
import { type Lift, RefusalLifts } from "./refusal-lifts.js";
import { programStdlibFiles } from "./stdlib-files.js";

const OWN_TYPES = "types of own modules";
const FIELD: Lift = "field of the records left";
const GETTER: Lift = "getter for a method";
const SPREAD: Lift = "spread of a converted list";
const INDEX: Lift = "index record as fixed fields";
const IN: Lift = "in beside a primitive";
const IMPLEMENTED: Lift = "module implemented by a file";
const STRUCTURE: Lift = "class instance as its structure";
const LIST: Lift = "read of a tested list";
const PHANTOM: Lift = "phantom field";

export type Switch = typeof OWN_TYPES | Lift;

/** What is on in one round. */
export type Round = readonly Switch[];

/** The lifts that share the last pair of rounds (the header). */
const NEW_FORMS: readonly Lift[] = [SPREAD, INDEX, IN, IMPLEMENTED, STRUCTURE, LIST, PHANTOM];

/** The rounds before that pair, in the order they came in. */
const BEFORE_FORMS: readonly Round[] = [
  [],
  [FIELD],
  [OWN_TYPES],
  [OWN_TYPES, FIELD],
  [FIELD, GETTER],
  [OWN_TYPES, FIELD, GETTER],
];

/** All rounds, where `forms` are the new ones. */
export const roundsWith = (forms: readonly Lift[]): readonly Round[] =>
  forms.length === 0 ? [...BEFORE_FORMS] : [...BEFORE_FORMS, [FIELD, GETTER, ...forms], [OWN_TYPES, FIELD, GETTER, ...forms]];

/** The rounds. LowerOptions.fromRound and LowerResult.nextRound count them
 * from 1. */
export const ROUNDS: readonly Round[] = roundsWith(NEW_FORMS);

/** The rounds there were before this list, the first four. `refusal` knows them
 * by place, and a module of theirs is final (the header). */
const OLDEST = 4;

/** The place of the first round of the pair that the one at place `i` is in,
 * from the fifth round on (the header). */
const pairOf = (i: number): number => i - (i % 2);

/** What a round gives the lowering, for every pass of it (LowererMode). */
export interface RoundSettings {
  readonly ownModules: OwnModules;
  readonly refusalLifts: RefusalLifts;
}

/** A round that ran to its end: its lowering, and what that asked for and did
 * not have. */
export interface Ended {
  readonly on: Round;
  readonly result: LowerResult;
  readonly asked: ReadonlySet<Switch>;
}
type Outcome = Ended | { readonly error: unknown };

/** Lowers the program afresh with `on`. With `mayStop` it may leave by
 * RefusedWithoutThem. */
export type RunRound = (on: Round, mayStop: boolean) => Omit<Ended, "on">;

export interface Tried {
  /** The answer, or null where every round is refused. */
  readonly built: LowerResult | null;
  /** The last round that ran to its end. */
  readonly last: Ended | null;
  /** What a program refused in every round says; it can throw. The first round
   * may have to run once more for it. */
  readonly refusal: () => LowerResult;
}

/** Does the lowering hold an internal error? */
const broken = (r: LowerResult): boolean => r.diagnostics.some((d) => d.code === "SC9001");

/** Would the round `on` lower the program as `earlier` did (the header)? */
const repeats = (earlier: Ended, on: Round): boolean =>
  !broken(earlier.result) && earlier.on.every((s) => on.includes(s)) && !on.some((s) => !earlier.on.includes(s) && earlier.asked.has(s));

/** Tries `rounds` from number `from` on: all from the first, else to the end
 * of the pair. `noTypes`: those with the types are left out (--dynamic).
 * `noForms`: the new forms' pair is. `phantomsAsked`: a lowering before these
 * asked for the phantom fields. */
export function tryRounds(rounds: readonly Round[], from: number, run: RunRound, noTypes = false, noForms = false, phantomsAsked = false): Tried {
  const end = Math.min(rounds.length, from > 1 ? pairOf(from - 1) + 2 : noForms ? BEFORE_FORMS.length : rounds.length);
  /** Those that ran to their end, in order. */
  const ran: Ended[] = [];
  /** By place: what a round came to, or the one it would repeat. */
  let outcomes: (Outcome | undefined)[] = [];
  /** By place: what was on in the round, once it was its turn. */
  let ons: Round[] = [...rounds];
  let stopped = false;
  /** The place of the first round lowered with the phantom fields; whether the
   * rule for dynamic values refused a module; and whether they are off now. */
  let phantomsFrom = -1, ruledOut = false, withoutPhantoms = false;

  const attempt = (i: number, mayStop: boolean): Outcome => {
    const on = ons[i]!;
    try {
      return { on, ...run(on, mayStop) };
    } catch (error) {
      return { error };
    }
  };
  /** Is the round not to run: left out, or known to be refused or to fail as an
   * earlier one did? */
  const settled = (on: Round): Ended | "left out" | undefined =>
    (on.includes(OWN_TYPES) ? noTypes : stopped) ? "left out" : ran.find((r) => repeats(r, on));
  /** Did a lowering of a round before place `before` ask for the switch? The
   * first asks for the types by its stop. */
  const askedFor = (s: Switch, before: number): boolean =>
    (stopped && s === OWN_TYPES) || outcomes.slice(0, before).some((o) => o !== undefined && "asked" in o && o.asked.has(s));
  /** What is on in the round at place `i`, all before it being done. */
  const onAt = (i: number): Round => {
    const on = rounds[i]!;
    return !withoutPhantoms && (phantomsAsked || askedFor(PHANTOM, i)) ? on : on.filter((s) => s !== PHANTOM);
  };
  /** The module of the round at place `i`, `on`, without the getter lift, where
   * that is to be tried first (the header) and is enough. Of a try that is not
   * enough nothing is kept: the round is lowered as if there had been none. */
  const withoutGetter = (i: number, on: Round): LowerResult | null => {
    if (!noTypes || !on.includes(PHANTOM) || !on.includes(GETTER) || askedFor(GETTER, i)) return null;
    ons[i] = on.filter((s) => s !== GETTER);
    const module = lowerAgain(() => {
      const o = attempt(i, false);
      if ("error" in o || o.result.module === null || o.asked.has(GETTER)) return null;
      outcomes[i] = o;
      ran.push(o);
      return o.result;
    });
    if (module === null) ons[i] = on;
    return module;
  };
  /** The lifts that came with the pair of the round at place `i`. */
  const broughtBy = (i: number): Round => ons[i]!.filter((s) => s !== OWN_TYPES && !rounds.slice(0, pairOf(i)).some((r) => r.includes(s)));

  /** What the program says that is refused in every round before place
   * `before`. */
  const refusal = (before: number): LowerResult => {
    const [one, two] = outcomes;
    if (one !== undefined && "result" in one && one.asked.has(FIELD) && two !== undefined && "error" in two) throw two.error;
    for (let i = before - 1; i >= OLDEST; i--) {
      const o = outcomes[i];
      const on = ons[i]!;
      // No newer pair has a say in what this one does.
      const asks = (s: Switch): boolean => askedFor(s, pairOf(i) + 2);
      const asked = broughtBy(i).some(asks) && (!on.includes(OWN_TYPES) || asks(OWN_TYPES));
      if (asked && o !== undefined && "result" in o && o.on === on && !broken(o.result)) return o.result;
    }
    // The oldest four, as when the types were tried around the one lift: a
    // round is heard only where the one before it asked for what it adds, and
    // the ones with the types only if none of them threw.
    const ended = (i: number): Ended => {
      const o = outcomes[i] ?? lowerAgain(() => attempt(i, false))!;
      if ("error" in o) throw o.error;
      return o;
    };
    const withLift = (o: Ended, i: number): Ended => (o.asked.has(FIELD) ? ended(i) : o);
    const withTypes = (): Ended | null => {
      try {
        return withLift(ended(2), 3);
      } catch {
        return null;
      }
    };
    const heard = stopped ? withTypes() : null;
    if (heard !== null) return heard.result;
    const first = ended(0);
    const without = withLift(first, 1);
    const asked = !stopped && !noTypes && (first.asked.has(OWN_TYPES) || without.asked.has(OWN_TYPES));
    return ((asked ? withTypes() : null) ?? without).result;
  };
  /** The same for a module of the round at place `i`, should it fail;
   * undefined where the program has no refusal but an exception. */
  const refusedBefore = (i: number): ScrDiagnostic[] | undefined => {
    let said: ScrDiagnostic[] | undefined;
    // Null: the host imports stay those of the module.
    lowerAgain(() => {
      try {
        said = refusal(Math.min(i, BEFORE_FORMS.length)).diagnostics;
      } catch {
        // The module's own failure will do.
      }
      return null;
    });
    return said;
  };

  const tried = (built: LowerResult | null): Tried => ({
    built,
    last: ran.at(-1) ?? null,
    // From a later round on the driver has the first build's failure to report.
    refusal: () => (from > 1 && ran.length > 0 ? ran.at(-1)!.result : refusal(rounds.length)),
  });
  /** The first module from place `start` on. */
  const lowerFrom = (start: number): Tried | null => {
    for (let i = start; i < end; i++) {
      const on = (ons[i] = onAt(i));
      const known = settled(on);
      if (known !== undefined) {
        if (known !== "left out") outcomes[i] = known;
        continue;
      }
      if (phantomsFrom < 0 && on.includes(PHANTOM)) phantomsFrom = i;
      const module = withoutGetter(i, on) ?? lowerAgain(() => {
        const o = attempt(i, i === 0);
        if ("error" in o && o.error instanceof RefusedWithoutThem) {
          stopped = true;
          return null;
        }
        outcomes[i] = o;
        if ("error" in o) {
          if (i === 0) throw o.error;
          ruledOut ||= o.error instanceof PhantomsRuledOut;
          return null;
        }
        ran.push(o);
        return o.result.module === null ? null : o.result;
      });
      if (ruledOut && !withoutPhantoms) return null;
      if (module === null) continue;
      if (i < OLDEST) return tried(module);
      // Only the second of its pair can be left to try.
      const next = i === pairOf(i) && settled(onAt(i + 1)) === undefined ? i + 1 : rounds.length;
      const before = from === 1 ? refusedBefore(i) : undefined;
      return tried({
        ...module,
        nextRound: next + 1,
        ...(before !== undefined ? { refusedBefore: before } : {}),
        ...(i >= BEFORE_FORMS.length ? { newForms: true as const } : {}),
        ...(on.includes(PHANTOM) ? { phantomFields: true as const } : {}),
      });
    }
    return null;
  };
  const found = lowerFrom(from - 1);
  if (found !== null || phantomsFrom < 0) return found ?? tried(null);
  // Again as if there were no phantom fields (the header).
  const first = { outcomes, ons, ran: [...ran] };
  withoutPhantoms = true;
  outcomes = outcomes.slice(0, phantomsFrom);
  ons = [...ons];
  ran.splice(0, ran.length, ...ran.filter((r) => !r.on.includes(PHANTOM)));
  const again = lowerFrom(phantomsFrom);
  if (again === null && !ruledOut) {
    ({ outcomes, ons } = first);
    ran.splice(0, ran.length, ...first.ran);
  }
  return again ?? tried(null);
}

/** The program as the first of its rounds lowers it that gives a module, of
 * those LowerOptions.fromRound and newForms leave. `lower` lowers it afresh
 * with all its choices, and gives a null module for a refused one.
 * `refusalsStand`: is a refusal in its code one of the build (no --dynamic, no
 * JavaScript)? */
export function lowerInRounds(
  program: ts.Program,
  options: LowerOptions,
  refusalsStand: () => boolean,
  lower: (settings: RoundSettings) => LowerResult,
  rounds: readonly Round[] = ROUNDS,
): LowerResult {
  const modules = new OwnModules(program, false);
  let files: ReadonlyMap<string, ts.SourceFile> | null = null;
  /** The program's modules implemented in files of its own (IMPLEMENTED). With
   * the embedded engine every block's module stays the engine's. */
  const implemented = (): ReadonlyMap<string, ts.SourceFile> => {
    if (files !== null) return files;
    const stdlib = programStdlibFiles(program);
    return (files = options.dynamic === true ? new Map() : modules.implementingFiles((sf) => isProgramOwnedDtsFile(sf, stdlib)));
  };
  const phantoms = new PhantomScan(program);
  // All new forms at once: the header says why.
  const noForms = options.newForms === false || (options.startupCrash ?? null) !== null;
  const settingsOf = (on: Round): RoundSettings => ({
    ownModules: modules.again(on.includes(OWN_TYPES), on.includes(IMPLEMENTED) ? implemented() : undefined),
    refusalLifts: new RefusalLifts(on.filter((s) => s !== OWN_TYPES), phantoms),
  });
  const tried = tryRounds(rounds, options.fromRound ?? 1, (on, mayStop) => {
    const settings = settingsOf(on);
    if (mayStop) settings.ownModules.mayStop = refusalsStand;
    let result: LowerResult;
    try {
      result = withExportLinks(program, settings.ownModules.files, () => lower(settings));
    } catch (error) {
      throw settings.refusalLifts.ruledOut ? new PhantomsRuledOut() : error;
    }
    // One of several lowerings may have been given up for another.
    if (settings.refusalLifts.ruledOut) throw new PhantomsRuledOut();
    // Asked for once the program is refused, and not where a use is met: a
    // lowering without the links takes no notice of them.
    if (result.module === null && !on.includes(IMPLEMENTED) && implemented().size > 0) settings.refusalLifts.takes(IMPLEMENTED);
    return { result, asked: new Set<Switch>([...settings.refusalLifts.asked, ...(settings.ownModules.found ? [OWN_TYPES] as const : [])]) };
  }, options.dynamic === true, noForms, options.phantomFields === true);
  // Here every round is refused, and none has run again for what to say.
  return tried.built ?? tried.refusal();
}
