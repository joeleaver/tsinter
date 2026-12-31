/* The rounds a refused program is lowered in, each afresh with more switched
 * on. The switches:
 *
 *   OWN_TYPES   the types of the program's own `declare module` blocks are the
 *               program's (types/own-modules.ts, GH #1106)
 *   FILE_TYPES  the same for such a block whose module a tsconfig path leads
 *               to a file of the program (GH #1107)
 *   a lift      a use that was refused is compiled (refusal-lifts.ts)
 *
 * From the fifth on the rounds are pairs: the same lifts without OWN_TYPES,
 * then with it. The new forms' pair has every lift of the list, the next one
 * FILE_TYPES as well; the two are there only if NEW_FORMS names one. The last
 * pair has FILE_TYPES and no new form.
 *
 * THE RULE: the first round that gives a module is the answer, run-time stops
 * in its JavaScript included. Whatever a switch changes in a program that
 * builds without it can be wrong there, and a module is no proof that it did no
 * harm: a type that has a static form by now is checked where it was not, and a
 * record with a dual method is a stop in JavaScript and empty through a dynamic
 * import() (SEMANTICS.md S178). So no round comes before one that was there
 * first, and what an older round builds never meets a newer switch.
 *
 * THE LIST IS CLOSED. A lift that is neither in BEFORE_FORMS nor in NEW_FORMS
 * has no round. The LATER ones are on in a WALK: all of the list from the first
 * round to the last, then the step after it, with that lift on in every
 * lowering. A walk comes only after everything without its newest lift, the new
 * forms and the step included, built nothing (lowering-walks.ts has the rules
 * and what they cost a program). So a later lift changes no program that builds
 * without it, and what follows here is said of one walk.
 *
 * TO ADD A LIFT: append its name to LATER, and ask for it where the use is
 * refused (refusal-lifts.ts). Never add a round, and lower no program again from
 * outside this file and lowering-walks.ts for it.
 *
 * THE TWO EXCEPTIONS. The first: lists under a tuple type (GH #1318, LISTS). Without the
 * lift such a use lowers to invalid IR, or to an answer, so a walk that meets it
 * can end in a module, and the next would never be tried. The lift is in no
 * round and no walk. The driver builds the whole program without it, and once
 * more with it in every lowering only if that build failed and a lowering asked
 * for it (LowerOptions.tupleLists, driver/kept-defaults-build.ts buildProgram,
 * which says how that goes with the other ways it builds a program again). If
 * both fail, the program says what the first build says.
 * A further lift that needs a second whole build goes on in it together with this
 * one, all that were asked for at once: a build for each, or for each
 * combination, would multiply what a refused program costs.
 * The second exception, the phantom fields (below), has a build of its own after
 * that one, the third and last. In one build with the lists it could change what
 * these build alone, and the other way round. No lift gets another build
 * without the decision of the project's lead (WHOLE_BUILDS there).
 *
 * WHAT THE LATER WALKS AND THE FURTHER BUILDS MAY CHANGE. In the first build no
 * later walk runs for a program that the first walk lowers, also where its module
 * fails afterwards: the driver goes on in the same walk. Where a later walk is
 * refused as well, it can at most choose what the program says, and all it leaves
 * is TupleLists.asked and LowerResult.asksPhantoms, which can only start a
 * further build. (One of lifts together that is dropped leaves not even these.)
 * That one runs only where those before it gave no program at all, so none that
 * is given is ever replaced.
 * A module that no engine loads is not given: it is refused (GH #1399). In a
 * further build a later walk can run also where the first build's first walk had
 * a module.
 *
 * THE RULE FOR ANY NEW FORM: one that was refused, or lowered to invalid IR, is
 * compiled only behind a lift or in such a further build after a failure. With
 * the lift off, the lowering is to the byte what it was before there was the
 * lift. A refusal and invalid IR are not interchangeable: the choices around the
 * place (lowering-choice.ts, arm-rounds.ts, calls/generic-lowering.ts, the rounds
 * and walks) treat them differently.
 * A step that runs after the lowering and asks for types must not register or
 * report anything. It asks the checker, not `mapTypeOf`, which does both: a
 * generic instance first seen there gets no bodies, and refusals in code that is
 * never lowered come out.
 *
 * COST. A program that builds in the first round is lowered once (with the
 * choices within the round). One that the first walk builds takes no lowering
 * more than if there were no later lift. A walk has at most 12 rounds, and where
 * all are refused the step in each of them, its second go, and both again for
 * overloaded members of literals (last-step.ts says how many lowerings the step
 * takes in a round). With n later lifts asked for, a program refused every way
 * takes at most n + 1 walks one by one, one that builds at most 2n: 24 rounds for
 * one lift, 48 and 72 for three, 72 and 120 for five, against 12 without. All that
 * a walk lacks come on together first: a program whose first walk names all n
 * takes 2 where each has shown that it is needed (lift-evidence.ts), and one more
 * for each that has not. One that this way refuses takes the walks it took more. Rounds that
 * would repeat an earlier one are left out (below), so most programs take far
 * fewer. A walk takes nothing over from another. Building again is the
 * driver's, and multiplies this (driver/kept-defaults-build.ts).
 *
 * THE ORDER, AND WHY. 1 to 6: develop's, first and unchanged. 7 and 8: the new
 * forms', as those reach develop before the rest of this list does; from then on
 * they are older for develop's programs than what follows, and a round put in
 * front of them would change what they build. 9 and 10: FILE_TYPES with them.
 * 11 and 12: FILE_TYPES without them. Then the last step, over all of these.
 * So a program that the new forms build has the same rounds up to there as
 * without the rest, and one that builds here only by FILE_TYPES or the
 * step meets the new forms first: it gets another module only where they, all
 * on, change something in it.
 * Why 11 and 12: the forms can refuse what builds without them. IMPLEMENTED
 * does: a link is judged for every name an import has, one that no code reads
 * included, and a file that differs from its block there refuses the program.
 * Such a program with a use of FILE_TYPES built before there were forms, in
 * these two rounds or in their step. Judging fewer links would not do instead:
 * what is read (not in `typeof f`, nor in dead code) is known only once the
 * program is lowered, and the other forms could still refuse.
 *
 * NO FORM IS ADDED to that pair any more: a new lift goes into LATER. The pair
 * has all of its forms on, and nothing keeps them apart: one can change or
 * refuse a program that another builds alone.
 * What the links to implementing files (IMPLEMENTED, GH #1107) mean without the
 * types: an export of a block reads the file's, and one whose type is of the
 * block's own making is refused, as when the file is imported relatively.
 * The two rounds of a pair are both needed. The types change a program too
 * (types/own-modules.ts), and one that needs only a new form can be right
 * without them and wrong or stopped with them; so the round without comes
 * first, as the oldest four have it. Never insert or move a round, and lower no
 * program again from outside or inside this list for a form: either would put
 * it in front of an older round.
 * The early stop (below) leaves out the first round of each pair too, so what
 * own-module-types.ts says of a lift has to hold for each form.
 * A program that asks for one lift only gets the others of its round: a use of
 * theirs that its other rounds leave out silently is compiled there, and can
 * come to a stop of its own at run time (S122).
 *
 * THE PHANTOM FIELDS (GH #1166) are a lift, but no form: no round and no walk has
 * them. The driver first builds the program without them, by all of this file,
 * the last step, the later walks and every build again after a failed module
 * included, and then with the lists, if they were asked for. Only a program that
 * has no module then, and asked for the fields in the first build, is built once
 * more from the start with them on in every lowering, and without the lists
 * (LowerOptions.phantomFields, driver/kept-defaults-build.ts buildProgram): the
 * same rounds, step and walks in the same order. LIST is on in all of these too, as it is where any new form is.
 * So a program that builds without the fields never meets them, and one
 * refused both ways says what it says without them. Once one of the three rules
 * of phantom-lift.ts has refused a module, no later lowering of that walk gives
 * one, and no walk comes after it on its way: one by one the program gets none
 * then, or keeps the module it has; together, the lifts come on one by one
 * instead (lowering-walks.ts).
 *
 * TO TAKE A FORM OUT: its name leaves NEW_FORMS and Lift, and its `takes` and
 * `lifted` calls go. With no name left the pair is not there. It comes back
 * only by reverting that revert: merging its old branch again brings nothing.
 * ANOTHER PAIR OF FORMS AFTER THIS ONE: once develop has the pair, its two
 * rounds move into BEFORE_FORMS and NEW_FORMS starts empty. Added without that,
 * a form would change rounds that are final, and LowerOptions.newForms and
 * LowerResult.refusedBefore would mean the wrong ones.
 *
 * FILE_TYPES AND IMPLEMENTED are both about a module that a file implements.
 * With IMPLEMENTED on, each module whose exports can be linked by name is the
 * program's own, types included (types/own-modules.ts, LINKED). FILE_TYPES
 * takes only what is left: a module that nothing requests at run time and that
 * has no link, as its block takes exports from elsewhere, say. A lowering asks
 * for it only on meeting such a module. In rounds 1 to 6 there are no links, so
 * one with a link asks for both there; 7 and 8 then don't ask, and 9 and 10
 * would repeat them and are left out. FILE_TYPES is not more of OWN_TYPES, and
 * comes in with every form on, like any new lift: a program that needs the
 * types of an own module, and is right without those of the other kind, can
 * stop with both. A program in which no lowering met a module of that kind has
 * none of the rounds 9 to 12.
 *
 * WITH --dynamic no round has the types: they are the engine's there. The
 * rounds that have them are left out, whatever another came to.
 *
 * WITH AN ERROR AT STARTUP (LowerOptions.startupCrash) the rounds with a new
 * form are left out, whatever forms there are. The error can be false (GH
 * #1230): a program refused so far would build and end with it. The other rounds
 * stay, the last pair included, and the step goes through those. No round
 * changes its number by that: the driver counts them.
 *
 * WHAT IS LEFT OUT. A round that would lower the program just as one already
 * refused: an earlier round that ran to its end, had on nothing this one has
 * not, and was asked for nothing this one adds. Each round is asked anew, for
 * the types and for every lift, as one can uncover the use of another. A round
 * that threw, or holds an internal error, may have ended before it asked, and
 * proves nothing. What it asked of the later lifts is nothing that any round of
 * its walk adds, and starts the next walk. (LIST is on in the new forms' pair and never asked for, so that is
 * left out where that alone would change the lowering: the program is refused
 * as before there was one.)
 * An earlier round that did have more on is no other lowering either where all
 * of that is new forms that changed nothing in it (Ended.idle): no link was
 * there, and no use of a form was met. So 11 and 12 run only in a program
 * refused in every round before them that has a use of FILE_TYPES, and in which
 * 9 and 10, or 7 and 8 in their place, had a link or used a form.
 * The first round may also stop early (own-module-types.ts): that proves every
 * round without the types refused.
 *
 * REFUSED IN EVERY ROUND, the program says what it always said, or, if it asked
 * for a lift that came later, what a round of the newest pair says that brought
 * one it asked for: the uses compiled there are not what is wrong with it
 * (refusal, below). Of the pair, that is the one with the types if the program
 * asked for them too, for the same reason and as the oldest four have it; the
 * one without if it did not, or if the other threw, holds an internal error or
 * was left out. (11 and 12 bring no lift, so they say nothing, but where the
 * rounds with a new form are left out: there they brought FILE_TYPES.)
 * What the first round throws goes out at once: no use is lifted in a program
 * that was not refused. What the second throws, where the first asked for its
 * lift, goes out once every round is refused. Any other that throws counts as
 * refused. (That is the first walk; lowering-walks.ts has the others.)
 * A library whose module lacks an export for a use that a later lift takes
 * counts as refused (LowerResult.lacksExports), in the step too, but only the
 * driver knows all that is wrong with it. If the first round that built one is
 * of the oldest four, what the program says is that module, for the driver to
 * refuse; else it is what the rounds before say, as for any module of such a
 * round.
 *
 * A MODULE CAN FAIL AFTER THE LOWERING (the validator, the emitter, the link,
 * the load check below). It is the same in every walk, and the program lowered
 * again stays in its walk. One of the oldest four rounds is the answer all the
 * same: its failure was the program's before there was a newer round. After the first of a pair the driver
 * has the program lowered again in the second (LowerResult.nextRound,
 * driver/kept-defaults-build.ts buildProgram), and there it ends, refused or
 * not: no failed module leads to another pair. Nor does it where the driver
 * then builds the program without what a lowering added to it (the crossing of
 * ambient unions, the kept defaults, and a library's generic values,
 * driver/compile-wasm-library.ts): after a module of a round before the new
 * forms' pair, that build leaves out the rounds with a new form
 * (LowerOptions.newForms), as with an error at startup.
 * If none builds, the program says what it was refused with before the module
 * (LowerResult.refusedBefore): in the rounds before it, or, for either of the
 * new forms' pair or of a later one, in those before the pair. Where that is no
 * refusal but an exception (the second round threw), it says how its own module
 * failed.
 *
 * EVERY MODULE MUST LOAD, whatever round, step or walk gave it. One of the first
 * walk is asked about for its crossing or its kept defaults, and without these
 * last, in the `wasm` lane (GH #1399, driver/module-loads.ts); in the native one
 * the translation refuses it. One that only a later lift gave, or a further
 * whole build, is asked about in every lane (kept-defaults-build.ts
 * addedModuleRuns). A "no" is a failure like any other: the ways that are left
 * are tried. A lift compiles a refused program whole, so it can reach a mistake
 * of the emitter's in lines that have nothing to do with the lift.
 *
 * WHAT IT SAYS WHERE A LATER LIFT'S MODULE FAILS and nothing else builds, for
 * whatever reason: the program is built once more from the start with LATER
 * ending before the newest lift that came on (LowerResult.lift,
 * LowerOptions.laterLifts), and that build is the answer, its text or its
 * exception. No text kept from a walk would do: an older lift's walk may have
 * shortened it, and the driver may have its own to say. One exception: where the
 * first walk is refused only for a module that lacks exports, a refusal of the
 * module with the lift is what is said. It is the driver's word, and names what
 * is left to put right. A failure of the compiler itself is no such word: an
 * exception, an internal error (SC9001), a module that does not load.
 *
 * AFTER THE LAST ROUND, where every one is refused, comes one more step
 * (round-steps.ts, last-step.ts: closed slots, then record families). It goes through the
 * rounds again in their order, each time with the switches of one, and leaves
 * out what the rule above leaves out, by what its own lowerings asked for too:
 * code that only they compile can hold the first use of a lift. It needs what
 * the round refused, so a round that threw has none, nor one that the early
 * stop or --dynamic left out. A use its own lowerings ask for is taken with
 * the switches of the first round here that has them. What throws in the step
 * counts as refused.
 * Once every round here is refused too, the step goes through them once more,
 * for the lowerings with families that it left (last-step.ts 9), by the same
 * rules: a round that repeated an earlier one is taken now if those ask for
 * its switches.
 * If that builds nothing either, all of the step is made again with the
 * overloaded members of literals, in a program that has one (last-step.ts).
 * The step never comes before a round: a module that fails after the lowering
 * is followed by the other round of its pair, if that is left, and by nothing
 * else. So the step is
 * made only by a lowering that starts at the first round. A module with the
 * crossing that fails is first built again without it, from the first round
 * (driver/kept-defaults-build.ts). If every round refuses that one, the step is
 * next, but only after the rounds the failed module left
 * (LowerOptions.lastStep), and the later walks wait with it. So 11 and 12 don't help a program for which a round
 * from 5 to 10 gives a module that then fails.
 * KNOWN LIMIT: a program that closed slots or record families would build, but
 * for which one of the rounds after the first gives a module that then fails,
 * is refused where the other round of its pair does not build. (Unless only the
 * crossing gave that module: the build without it can reach the step.) None is
 * known.
 * If the step's own module fails, the program says what it says refused every
 * way.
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
import { withHint } from "./last-step.js";
import { type RoundSeen, tryWalks, type Walked } from "./lowering-walks.js";
import { RefusedWithoutThem } from "./own-module-types.js";
import { PhantomScan } from "../types/phantom-fields.js";
import { PhantomsRuledOut } from "./phantom-lift.js";
import { type Lift, RefusalLifts } from "./refusal-lifts.js";
import { broken, type Ended, repeats } from "./round-outcome.js";
import { type AllSteps, stepAfter, type StepLowerings, type StepsMade, toldOf } from "./round-steps.js";
import { programStdlibFiles } from "./stdlib-files.js";
import { walkCheck, walkTrace } from "./walk-trace.js";

const OWN_TYPES = "types of own modules";
const FILE_TYPES = "types of modules that a file implements";
const FIELD: Lift = "field of the records left";
const GETTER: Lift = "getter for a method";
const SPREAD: Lift = "spread of a converted list";
const INDEX: Lift = "index record as fixed fields";
const IN: Lift = "in beside a primitive";
const IMPLEMENTED: Lift = "module implemented by a file";
const STRUCTURE: Lift = "class instance as its structure";
const LIST: Lift = "read of a tested list";
/** Each on for a whole build, in no round and no walk (the header). */
const LISTS: Lift = "list under a tuple type";
const PHANTOM: Lift = "phantom field";

export type Switch = typeof OWN_TYPES | typeof FILE_TYPES | Lift;

/** What is on in one round. */
export type Round = readonly Switch[];

/** The lifts that share one pair of rounds (the header). */
const NEW_FORMS: readonly Lift[] = [SPREAD, INDEX, IN, IMPLEMENTED, STRUCTURE, LIST];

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
export const roundsWith = (forms: readonly Lift[]): readonly Round[] => {
  const lifts: Round = [FIELD, GETTER, ...forms];
  const both = (round: Round): Round[] => [round, [OWN_TYPES, ...round]];
  return [...BEFORE_FORMS, ...(forms.length === 0 ? [] : [...both(lifts), ...both([...lifts, FILE_TYPES])]), ...both([FIELD, GETTER, FILE_TYPES])];
};

/** The rounds. LowerOptions.fromRound and LowerResult.nextRound count them
 * from 1. */
export const ROUNDS: readonly Round[] = roundsWith(NEW_FORMS);

/** The lifts that came after the rounds, each on in walks of its own. */
export const LATER: readonly Lift[] = ["search for a dynamic value", "type inside a NoInfer", "keys of a spread in a map slot", "map result that fills a tuple", "run-time key in a record of fixed fields", "list of Sets or Maps", "loop over Sets and Maps of different types", "merges and null tests beside a copy"];

const NO_FORMS: ReadonlySet<Switch> = new Set<Switch>([...BEFORE_FORMS.flat(), FILE_TYPES, ...LATER]);
const isForm = (s: Switch): boolean => !NO_FORMS.has(s);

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

type Outcome = Ended | { readonly error: unknown };

/** Lowers the program afresh with `on`. With `mayStop` it may leave by
 * RefusedWithoutThem. */
export type RunRound = (on: Round, mayStop: boolean) => Omit<Ended, "on">;

/** What is seen in a round that was not refused. */
const nothingLacked = (): Pick<RoundSeen, "lacked" | "unexplained" | "unplaced"> => ({ lacked: new Map(), unexplained: false, unplaced: new Set() });

/** What the rounds of a walk came to. */
export interface Tried extends Walked {
  /** The last round that ran to its end. */
  readonly last: Ended | null;
  /** By place in the list: the round, or the one it would repeat, if that ran
   * to its end. */
  readonly ended: readonly (Ended | undefined)[];
}

/** What the program is refused with, for a module that is kept, should it fail
 * later; undefined where it has no refusal but an exception, or a module that
 * lacks exports. */
function diagnosticsOf(refusal: () => LowerResult): ScrDiagnostic[] | undefined {
  let said: ScrDiagnostic[] | undefined;
  // Null: the host imports stay those of the module.
  lowerAgain(() => {
    try {
      const refused = refusal();
      if (refused.module === null) said = refused.diagnostics;
    } catch {
      // The module's own failure will do.
    }
    return null;
  });
  return said;
}

/** Tries `rounds` from number `from` on: all from the first, else to the end
 * of the pair. `noTypes`: those with the types are left out (--dynamic).
 * `noForms`: those with a new form are. `noFiles`, asked before each round with
 * FILE_TYPES: has the program no module for it? */
export function tryRounds(rounds: readonly Round[], from: number, run: RunRound, noTypes = false, noForms = false, noFiles: () => boolean = () => false): Tried {
  const end = Math.min(rounds.length, from > 1 ? pairOf(from - 1) + 2 : rounds.length);
  /** Those that ran to their end, in order. */
  const ran: Ended[] = [];
  /** By place: what a round came to, or the one it would repeat. */
  const outcomes: (Outcome | undefined)[] = [];
  let stopped = false;

  const attempt = (i: number, mayStop: boolean): Outcome => {
    const on = rounds[i]!;
    try {
      return { on, ...run(on, mayStop) };
    } catch (error) {
      return { error };
    }
  };
  const withForm = (on: Round): boolean => noForms && on.some(isForm);
  const leftOut = (on: Round): boolean =>
    withForm(on) || (on.includes(OWN_TYPES) ? noTypes : stopped) || (on.includes(FILE_TYPES) && (noTypes || noFiles()));
  /** Is the round not to run: left out, or known to be refused or to fail as an
   * earlier one did? */
  const settled = (on: Round): Ended | "left out" | undefined => (leftOut(on) ? "left out" : ran.find((r) => repeats(r, on)));
  /** Did a lowering of a round before place `before` ask for the switch? The
   * first asks for the types by its stop. */
  const askedFor = (s: Switch, before: number): boolean =>
    (stopped && s === OWN_TYPES) || outcomes.slice(0, before).some((o) => o !== undefined && "asked" in o && o.asked.has(s));
  /** The lifts that came with the pair of the round at place `i`, of the rounds
   * this program has. */
  const broughtBy = (i: number): Round => rounds[i]!.filter((s) => s !== OWN_TYPES && !rounds.slice(0, pairOf(i)).some((r) => !withForm(r) && r.includes(s)));

  /** What the program says that is refused in every round before place
   * `before`. */
  const refusal = (before: number): LowerResult => {
    const [one, two] = outcomes;
    if (one !== undefined && "result" in one && one.asked.has(FIELD) && two !== undefined && "error" in two) throw two.error;
    for (let i = before - 1; i >= OLDEST; i--) {
      const o = outcomes[i];
      const on = rounds[i]!;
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
  /** The rounds whose refusal is said for a module of the round at place `i`
   * end before this place. */
  const saidBefore = (i: number): number => (i < BEFORE_FORMS.length ? i : pairOf(i));
  /** The refusal before place `before`, for the driver where a module lacks
   * exports (the header). */
  const says = (before: number): LowerResult => {
    const lacking = outcomes.findIndex((o, i) => i < before && o !== undefined && "result" in o && o.result.lacksExports !== undefined);
    if (lacking === -1) return refusal(before);
    return lacking < OLDEST ? (outcomes[lacking] as Ended).result.lacksExports! : refusal(saidBefore(lacking));
  };

  const tried = (built: LowerResult | null): Tried => ({
    built,
    last: ran.at(-1) ?? null,
    ended: rounds.map((_, i) => {
      const o = outcomes[i];
      return o !== undefined && "result" in o ? o : undefined;
    }),
    // From a later round on the driver has the first build's failure to report.
    refusal: () => (from > 1 && ran.length > 0 ? ran.at(-1)!.result : says(rounds.length)),
  });
  for (let i = from - 1; i < end; i++) {
    const known = settled(rounds[i]!);
    if (known !== undefined) {
      if (known !== "left out") outcomes[i] = known;
      continue;
    }
    const module = lowerAgain(() => {
      const o = attempt(i, i === 0);
      if ("error" in o && o.error instanceof RefusedWithoutThem) {
        stopped = true;
        return null;
      }
      outcomes[i] = o;
      if ("error" in o) {
        if (i === 0) throw o.error;
        return null;
      }
      ran.push(o);
      return o.result.module === null ? null : o.result;
    });
    if (module === null) continue;
    if (i < OLDEST) return tried(module);
    // Only the second of its pair can be left to try.
    const next = i === pairOf(i) && settled(rounds[i + 1]!) === undefined ? i + 1 : rounds.length;
    const before = from === 1 ? diagnosticsOf(() => says(saidBefore(i))) : undefined;
    return tried({
      ...module,
      nextRound: next + 1,
      ...(before !== undefined ? { refusedBefore: before } : {}),
      ...(i >= BEFORE_FORMS.length ? { newForms: true as const } : {}),
    });
  }
  return tried(null);
}

/** The program as its walks lower it, or what LowerOptions.fromRound and newForms
 * leave of them. `lower` lowers it afresh with all its choices, and gives a null
 * module for a refused one. `refusalsStand`: is a refusal in its code one of the
 * build (no --dynamic, no JavaScript)? `step`: the step after the last round,
 * with the switches of one, and what that left for `later`; `as`: the settings of
 * the round whose refusal it goes by. */
export function lowerInRounds(
  program: ts.Program,
  options: LowerOptions,
  refusalsStand: () => boolean,
  lower: (settings: RoundSettings) => LowerResult,
  step?: AllSteps,
  rounds: readonly Round[] = ROUNDS,
): LowerResult {
  const lists = options.tupleLists;
  const from = options.fromRound ?? 1;
  const mayStep = from === 1 && options.lastStep !== false;
  let files: ReadonlyMap<string, ts.SourceFile> | null = null;
  /** The program's modules implemented in files of its own (IMPLEMENTED). With
   * the embedded engine every block's module stays the engine's. */
  const implemented = (modules: OwnModules): ReadonlyMap<string, ts.SourceFile> => {
    if (files !== null) return files;
    const stdlib = programStdlibFiles(program);
    return (files = options.dynamic === true ? new Map() : modules.linkable((sf) => isProgramOwnedDtsFile(sf, stdlib)));
  };

  const phantoms = new PhantomScan(program);
  // Without a name the lowerings would only repeat those without the fields.
  if (options.phantomFields === true && phantoms.names.size === 0) throw new PhantomsRuledOut();
  /** What every lowering of the build has on (the header). */
  const always: readonly Lift[] = [...(lists?.on === true ? [LISTS] : []), ...(options.phantomFields === true ? [PHANTOM, LIST] : [])];
  /** Did a lowering of a walk that decides (`heard`) ask for the phantom fields? */
  let asksPhantoms = false;

  /** One walk, from round `first` on, with the later lifts `later`. */
  const walkOnce = (later: readonly Lift[], first: number, note: (asked: ReadonlySet<Switch>) => void, seen: RoundSeen[]): Walked => {
    /** Has a rule of phantom-lift.ts refused a module? (tryWalks ends the
     * walks that come after this one on its way.) */
    let ruledOut = false;
    // (Each walk its own: what the ones before met is not known to it.)
    const modules = new OwnModules(program, false);
    const settingsOf = (on: Round): RoundSettings => ({
      ownModules: modules.again(on.includes(OWN_TYPES), on.includes(FILE_TYPES), on.includes(IMPLEMENTED) ? implemented(modules) : undefined),
      refusalLifts: new RefusalLifts([...on.filter((s): s is Lift => s !== OWN_TYPES && s !== FILE_TYPES), ...later, ...always], phantoms),
    });
    /** What a lowering with `settings`, those of `on`, says of its switches. */
    const noted = (on: Round, { ownModules, refusalLifts }: RoundSettings): Pick<Ended, "asked" | "idle"> => {
      const asked = new Set<Switch>([...refusalLifts.asked, ...(ownModules.found ? [OWN_TYPES] as const : []), ...(ownModules.foundFile ? [FILE_TYPES] as const : [])]);
      note(asked);
      return { asked, idle: new Set(on.filter((s) => isForm(s) && (s === IMPLEMENTED ? ownModules.links.size === 0 : !refusalLifts.used.has(s as Lift)))) };
    };
    /** Runs lowerings with `settings`: the links are there only inside. One of
     * several may have been given up for another, so the rules are asked here. */
    const linked = <T>({ ownModules, refusalLifts }: RoundSettings, run: () => T): T => {
      if (ruledOut) throw new PhantomsRuledOut();
      try {
        const made = withExportLinks(program, ownModules.links, run);
        if (!refusalLifts.ruledOut) return made;
      } catch (error) {
        if (!refusalLifts.ruledOut) throw error;
      } finally {
        // (Also where it threw: `noted` is not asked then.)
        const further = [LISTS, PHANTOM].filter((lift) => refusalLifts.asked.has(lift));
        if (further.length > 0) note(new Set(further));
      }
      ruledOut = true;
      throw new PhantomsRuledOut();
    };
    const settingsBy = new Map<LowerResult, RoundSettings>();
    // (A build that failed names one of their rounds only where it met one.)
    const noFiles = (): boolean => !rounds[first - 1]?.includes(FILE_TYPES) && !modules.metFile;
    const tried = tryRounds(rounds, first, (on, mayStop) => {
      const settings = settingsOf(on);
      const start = performance.now();
      const saw = (one: Omit<RoundSeen, "round" | "ms">): void => void seen.push({ round: rounds.indexOf(on) + 1, ms: performance.now() - start, ...one });
      if (mayStop) settings.ownModules.mayStop = refusalsStand;
      let result: LowerResult;
      try {
        result = settings.refusalLifts.heeding(() => linked(settings, () => lower(settings)), (made, refusals) => (made.module === null ? made : { ...made, module: null, diagnostics: [...refusals] }));
      } catch (error) {
        saw({ end: error instanceof RefusedWithoutThem ? "stopped" : "threw", refusals: 0, asked: settings.refusalLifts.asked, ...nothingLacked() });
        throw error;
      }
      // Asked for once the program is refused, and not where a use is met: a
      // lowering without the links takes no notice of them.
      if (result.module === null && !on.includes(IMPLEMENTED) && implemented(modules).size > 0) settings.refusalLifts.takes(IMPLEMENTED);
      settingsBy.set(result, settings);
      const says = noted(on, settings);
      const refused = result.module === null;
      saw({ end: refused ? "refused" : "built", refusals: refused ? result.diagnostics.length : 0, asked: says.asked, ...(refused ? settings.refusalLifts.lacks(result.diagnostics) : nothingLacked()), evidence: settings.refusalLifts.evidenceOf(result) });
      return { result, ...says };
    }, options.dynamic === true, options.newForms === false || (options.startupCrash ?? null) !== null, noFiles);
    // Below every round is refused, and none has run again for what to say.
    if (tried.built !== null || step === undefined || !mayStep) return { ...tried, ruledOut: () => ruledOut };
    /** The settings for `on`, and those of the round `as` refused. */
    const inStep = (on: Round, as: Ended): [RoundSettings, RoundSettings] => {
      const own = settingsBy.get(as.result)!;
      return [on === as.on ? own : settingsOf(on), own];
    };
    const make = (of: StepLowerings): StepsMade => stepAfter(rounds, tried.ended, (on, as) => {
      const [settings, own] = inStep(on, as);
      const step = settings.refusalLifts.heeding(() => linked(settings, () => of.first(settings, own)), (made) => ({ ...made, built: null }));
      return { ...step, ...noted(on, settings) };
    }, (left, on, as) => {
      const [settings, own] = inStep(on, as);
      return { built: settings.refusalLifts.heeding(() => linked(settings, () => of.later(left, settings, own)), () => null), ...noted(on, settings) };
    });
    const made = [make(step)];
    const withLiterals = made[0]!.built === null ? (step.withLiterals?.() ?? null) : null;
    if (withLiterals !== null) made.push(make(withLiterals));
    const built = made.at(-1)!.built;
    if (built === null) {
      return {
        built,
        ruledOut: () => ruledOut,
        refusal: () => {
          const refused = tried.refusal();
          // (A module that lacks exports is the driver's to word.)
          const hint = refused.module === null ? toldOf(made, refused) : null;
          return hint === null ? refused : withHint(refused, hint);
        },
      };
    }
    // The refusal its own round gave will do where there is no other.
    const said = diagnosticsOf(tried.refusal) ?? built.refusedAs;
    return { built: said === undefined ? built : { ...built, refusedAs: said }, refusal: tried.refusal, ruledOut: () => ruledOut };
  };

  const trace = walkTrace(program, options.phantomFields === true ? PHANTOM : lists?.on === true ? LISTS : null);
  /** The same, with what its rounds came to. */
  const walk = (later: readonly Lift[], first: number, note: (asked: ReadonlySet<Switch>) => void, together: boolean): Walked => {
    const seen: RoundSeen[] = [];
    const told = trace?.([...later, ...always], first, together);
    const asked = new Set<Switch>();
    try {
      const walked = walkOnce(later, first, (met) => {
        for (const s of met) asked.add(s);
        note(met);
      }, seen);
      // (A copy: what the program says can take one more round.)
      const all = { ...walked, seen: [...seen] };
      told?.(all.seen, walked.built === null ? "refused" : "built", asked);
      return all;
    } catch (error) {
      told?.(seen, "threw", asked);
      throw error;
    }
  };

  const check = walkCheck();
  // (Where the step has to wait, the walks after it do.)
  const { built, refusal } = tryWalks(rounds.length, LATER.slice(0, options.laterLifts), from, walk, {
    further: mayStep,
    together: options.liftsTogether !== false,
    ...(check !== null ? { check } : {}),
    heard: (asked) => {
      if (lists !== undefined && asked.has(LISTS)) lists.asked = true;
      asksPhantoms ||= asked.has(PHANTOM);
    },
  });
  const answer = built ?? refusal();
  return asksPhantoms && (options.startupCrash ?? null) === null ? { ...answer, asksPhantoms } : answer;
}
