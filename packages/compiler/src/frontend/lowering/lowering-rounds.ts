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
 * then with it. The new forms' pair has every lift there is, the next one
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
 * THE ORDER, AND WHY. 1 to 6: develop's, first and unchanged. 7 and 8: the new
 * forms', as those reach develop before the rest of this list does; from then on
 * they are older for develop's programs than what follows, and a round put in
 * front of them would change what they build. 9 and 10: FILE_TYPES with them.
 * 11 and 12: FILE_TYPES without them. Then the last step, over all of these. So a program that the new forms build has the same rounds up to
 * there as without the rest, and one that builds here only by FILE_TYPES or the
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
 * TO ADD A FORM (a lift that shares the new forms' pair): add its name to
 * NEW_FORMS. That adds no round: the pair has all of them on. Appending two
 * rounds, as the getter for a method did, keeps a new lift away from every
 * program an older one builds. In the pair nothing keeps the forms apart: one
 * can change or refuse a program that another builds alone. So a form is added
 * only until develop has the pair, and with the programs of the forms already
 * there run again. From then on the pair is as final as the six rounds before
 * it, and a later lift needs two rounds of its own at the end of the list.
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
 * proves nothing. (LIST is on in the new forms' pair and never asked for, so that is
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
 * WHAT IS PUT OFF. A round after the first is left as soon as it comes to a
 * module constant that none of its lowerings can compile (final-refusal.ts):
 * nothing is said of a round before it has come there itself. The first round
 * runs to its end, as the step after the last one (below) starts with it and
 * reads what it refused. Put off is not left out: a round left like that owes
 * what it asked for, what its step reads and what it says, so it is lowered
 * afresh and to its end, with those before it, as soon as something asks for
 * that: the step, in either of its two goes, once it failed for every round
 * before, or what the program is refused with. All of that comes out as if the
 * rounds had been lowered in turn. So no lowering of the step has a say in what
 * is left out of the rounds.
 * A refusal called final is one of a round, never of the step: with closed slots
 * the constant can compile, and in the second go more members have one. Nothing
 * of it is kept beyond the round's own settings (RoundSettings.refusalLifts).
 * What a round left early asked for and which forms were idle in it is not
 * known, so it has no later round left out: that one is started too, and what
 * is left out is settled once the earlier one has run.
 * Whether a round comes to such a constant is a matter of the source alone, but
 * for the links of IMPLEMENTED in a rare case (final-refusal.ts). So where one
 * does, those after it do; if one does not, NotFinal has the program built once
 * more with nothing put off.
 * Only a build that starts at the first round puts any off: a later start has
 * no step, and says what its last round said.
 * If the step gives a module while rounds are put off, what the program is
 * refused with is not known. Should that module fail, the driver has the
 * program built once more with nothing put off (LowerResult.skipped,
 * driver/kept-defaults-build.ts buildProgram). A caller that cannot build again
 * has every round run to its end, which is the default
 * (LowerOptions.skipRefused).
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
 * forms' pair, that build leaves out the rounds with a new form
 * (LowerOptions.newForms), as with an error at startup.
 * If none builds, the program says what it was refused with before the module
 * (LowerResult.refusedBefore): in the rounds before it, or, for either of the
 * new forms' pair or of a later one, in those before the pair. Where that is no
 * refusal but an exception (the second round threw), it says how its own module
 * failed.
 *
 * AFTER THE LAST ROUND, where every one is refused, comes one more step
 * (last-step.ts: closed slots, then record families). It goes through the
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
 * (LowerOptions.lastStep). So 11 and 12 don't help a program for which a round
 * from 5 to 10 gives a module that then fails.
 * KNOWN LIMIT: a program that closed slots or record families would build, but
 * for which one of the rounds after the first gives a module that then fails,
 * is refused where the other round of its pair does not build. (Unless only the
 * crossing gave that module: the build without it can reach the step.) None is
 * known.
 * If the step's own module is refused after the lowering, the program says what
 * it says refused every way. An exception goes out as it is, unless it is the
 * emitter's own refusal.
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
import { type Stepped, withHint } from "./last-step.js";
import type { FamilyChoice } from "./record-family-choice.js";
import { RefusedWithoutThem } from "./own-module-types.js";
import { NotFinal, RefusedForSure, type SkipRefused } from "./final-refusal.js";
import { type Lift, RefusalLifts } from "./refusal-lifts.js";
import { programStdlibFiles } from "./stdlib-files.js";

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

const NO_FORMS: ReadonlySet<Switch> = new Set<Switch>([...BEFORE_FORMS.flat(), FILE_TYPES]);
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

/** A round that ran to its end: its lowering, and what that asked for and did
 * not have. */
export interface Ended {
  readonly on: Round;
  readonly result: LowerResult;
  readonly asked: ReadonlySet<Switch>;
  /** Did it come to a constant that none of its lowerings compiles
   * (final-refusal.ts)? */
  readonly final?: boolean;
  /** The new forms it had on that changed nothing in it; left out: not known of
   * any. */
  readonly idle?: ReadonlySet<Switch>;
}
type Outcome = Ended | { readonly error: unknown };

/** Where a round may be left: at a refusal that stands without the types
 * (RefusedWithoutThem), or at a constant that it never compiles
 * (RefusedForSure). */
export type MayStop = "without the types" | "for sure" | null;

/** Lowers the program afresh with `on`. */
export type RunRound = (on: Round, mayStop: MayStop) => Omit<Ended, "on">;

export interface Tried {
  /** The answer, or null where every round is refused. */
  readonly built: LowerResult | null;
  /** The last round that ran to its end. */
  readonly last: Ended | null;
  /** By place in the list: the round, or the one it would repeat, if that ran
   * to its end. Lowers it, and those before it, if they were put off. */
  readonly ended: (i: number) => Ended | undefined;
  /** Is a round still put off? */
  readonly putOff: () => boolean;
  /** What a program refused in every round says; it can throw. The first round
   * may have to run once more for it. */
  readonly refusal: () => LowerResult;
}

/** Does the lowering hold an internal error? */
const broken = (r: LowerResult): boolean => r.diagnostics.some((d) => d.code === "SC9001");

/** Would the round `on` lower the program as `earlier` did (the header)? */
const repeats = (earlier: Ended, on: Round): boolean =>
  !broken(earlier.result) && earlier.on.every((s) => on.includes(s) || earlier.idle?.has(s) === true) && !on.some((s) => !earlier.on.includes(s) && earlier.asked.has(s));

/** Tries `rounds` from number `from` on: all from the first, else to the end
 * of the pair. `noTypes`: those with the types are left out (--dynamic).
 * `noForms`: those with a new form are. `noFiles`, asked before each round with
 * FILE_TYPES: has no lowering so far met a module for it? `skip`: what is done
 * with a round that comes to a constant it never compiles. */
export function tryRounds(rounds: readonly Round[], from: number, run: RunRound, noTypes = false, noForms = false, noFiles: () => boolean = () => false, skip: SkipRefused = "off"): Tried {
  const end = Math.min(rounds.length, from > 1 ? pairOf(from - 1) + 2 : rounds.length);
  /** By place: those that ran to their end. */
  const ranAt: (Ended | undefined)[] = [];
  const ranBefore = (place: number): Ended[] => ranAt.slice(0, place).filter((r) => r !== undefined);
  /** By place: what a round came to, or the one it would repeat. */
  const outcomes: (Outcome | undefined)[] = [];
  let stopped = false;
  /** The places of the rounds put off. */
  const pending = new Set<number>();
  /** Round `i` came to `o` and was not left. Holds it to the rule. */
  const held = (i: number, o: Outcome): void => {
    if (from > 1 || skip === "off") return;
    const met = pending.size > 0 || ranBefore(i).some((r) => r.final === true);
    const wrong = skip === "on"
      ? i > 0 && met
      : "result" in o && ((o.final === true && o.result.module !== null) || (ranBefore(i).length > 0 && met !== (o.final === true)));
    if (wrong) throw new NotFinal(`round ${i + 1}`);
  };

  const attempt = (i: number, mayStop: MayStop): Outcome => {
    const on = rounds[i]!;
    try {
      return { on, ...run(on, mayStop) };
    } catch (error) {
      if (error instanceof NotFinal) throw error;
      return { error };
    }
  };
  /** (A round put off was left before its end, and may have such a module after
   * that place: until it is lowered, nothing is known.) */
  const metNoFile = (i: number): boolean => ![...pending].some((p) => p < i) && noFiles();
  const withForm = (on: Round): boolean => noForms && on.some(isForm);
  const leftOut = (i: number): boolean => {
    const on = rounds[i]!;
    return withForm(on) || (on.includes(OWN_TYPES) ? noTypes : stopped) || (on.includes(FILE_TYPES) && (noTypes || metNoFile(i)));
  };
  /** Is the round not to run: left out, or known to be refused or to fail as an
   * earlier one did? */
  const settled = (i: number): Ended | "left out" | undefined =>
    leftOut(i) ? "left out" : ranBefore(i).find((r) => repeats(r, rounds[i]!));
  /** Lowers the rounds put off before place `before`, as if each had been lowered
   * in its turn. */
  const catchUp = (before: number): void => {
    for (const i of [...pending].sort((a, b) => a - b)) {
      if (i >= before) return;
      pending.delete(i);
      const known = settled(i);
      if (known !== undefined) {
        if (known !== "left out") outcomes[i] = known;
        continue;
      }
      // Null: the host imports stay those of the lowering before.
      lowerAgain(() => {
        const o = attempt(i, null);
        outcomes[i] = o;
        if ("error" in o) return null;
        if (o.result.module !== null) throw new NotFinal(`round ${i + 1}`);
        ranAt[i] = o;
        return null;
      });
    }
  };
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
    catchUp(before);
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
      const o = outcomes[i] ?? lowerAgain(() => attempt(i, null))!;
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
        said = refusal(i < BEFORE_FORMS.length ? i : pairOf(i)).diagnostics;
      } catch {
        // The module's own failure will do.
      }
      return null;
    });
    return said;
  };

  const tried = (built: LowerResult | null): Tried => ({
    built,
    last: ranBefore(rounds.length).at(-1) ?? null,
    ended: (i) => {
      catchUp(i + 1);
      const o = outcomes[i];
      return o !== undefined && "result" in o ? o : undefined;
    },
    putOff: () => pending.size > 0,
    // From a later round on the driver has the first build's failure to report.
    refusal: () => ((from > 1 ? ranBefore(rounds.length).at(-1)?.result : undefined) ?? refusal(rounds.length)),
  });
  for (let i = from - 1; i < end; i++) {
    const known = settled(i);
    if (known !== undefined) {
      if (known !== "left out") outcomes[i] = known;
      continue;
    }
    const module = lowerAgain(() => {
      const o = attempt(i, i === 0 ? "without the types" : from === 1 && skip === "on" ? "for sure" : null);
      if ("error" in o && o.error instanceof RefusedWithoutThem) {
        stopped = true;
        return null;
      }
      if ("error" in o && o.error instanceof RefusedForSure) {
        pending.add(i);
        return null;
      }
      held(i, o);
      outcomes[i] = o;
      if ("error" in o) {
        if (i === 0) throw o.error;
        return null;
      }
      ranAt[i] = o;
      return o.result.module === null ? null : o.result;
    });
    if (module === null) continue;
    if (i < OLDEST) return tried(module);
    // Only the second of its pair can be left to try.
    const next = i === pairOf(i) && settled(i + 1) === undefined ? i + 1 : rounds.length;
    const before = from === 1 ? refusedBefore(i) : undefined;
    return tried({
      ...module,
      nextRound: next + 1,
      ...(before !== undefined ? { refusedBefore: before } : {}),
      ...(i >= BEFORE_FORMS.length ? { newForms: true as const } : {}),
    });
  }
  return tried(null);
}

/** The step after the last round, in the round `on`, by what `as` refused: that
 * round, or the one it would repeat. */
export type RunStep = (on: Round, as: Ended) => Stepped & Pick<Ended, "asked" | "idle">;

/** What the step left for `later` in a round, once every round is refused; the
 * module, or null. */
export type RunLater = (later: FamilyChoice, on: Round, as: Ended) => { readonly built: LowerResult | null } & Pick<Ended, "asked" | "idle">;

/** What the steps came to. */
export interface StepsMade {
  readonly built: LowerResult | null;
  /** By the round's refusal, what the step adds to it (Stepped.hint), and what
   * its last lowering with closed slots was refused for (Stepped.refusal). */
  readonly hints: ReadonlyMap<LowerResult, string>;
  readonly refusals: ReadonlyMap<LowerResult, string>;
  /** The refusals whose hint is a value lost. */
  readonly lost: ReadonlySet<LowerResult>;
}

/** What `made`, the steps in the order they were made, all refused, add to the
 * refusal `r`: the first hint, and the first value lost, or else what the last
 * step was refused for. (The lowering that loses a value is refused for nothing
 * else.) */
export function toldOf(made: readonly StepsMade[], r: LowerResult): string | null {
  const loses = made.find((m) => m.lost.has(r))?.hints.get(r);
  const told = [made.find((m) => m.hints.has(r))?.hints.get(r), loses ?? made.findLast((m) => m.refusals.has(r))?.refusals.get(r)];
  return [...new Set(told)].filter((s) => s !== undefined).join("; ") || null;
}

/** The step after the last round (the header). `ended`: Tried.ended. The first
 * module, or, by the round's refusal, what the step adds to it, or what is
 * left of it where that alone loses a value. */
export function stepAfter(rounds: readonly Round[], ended: Tried["ended"], run: RunStep, runLater: RunLater): StepsMade {
  const made: (Ended & { readonly later: FamilyChoice | null })[] = [];
  const askedIn = (on: Round, ...sets: readonly ReadonlySet<Switch>[]): Set<Switch> => new Set(sets.flatMap((s) => [...s]).filter((s) => !on.includes(s)));
  /** What was idle in both. */
  const idleIn = (a: Pick<Ended, "idle">, b: Pick<Ended, "idle">): Set<Switch> => new Set([...(a.idle ?? [])].filter((s) => b.idle?.has(s) === true));
  const hints = new Map<LowerResult, string>();
  const refusals = new Map<LowerResult, string>();
  /** The refusals for which a step lost a value. */
  const lost = new Set<LowerResult>();
  for (const [i, on] of rounds.entries()) {
    // (Asked in this order: a round put off is lowered only for its step.)
    if (made.some((m) => repeats(m, on))) continue;
    const as = ended(i);
    if (as === undefined) continue;
    const built = lowerAgain(() => {
      let step: ReturnType<RunStep>;
      try {
        step = run(on, as);
      } catch {
        return null;
      }
      made.push({ on, result: as.result, asked: askedIn(on, as.asked, step.asked), idle: idleIn(as, step), later: step.later });
      if (step.hint !== null && !hints.has(as.result)) hints.set(as.result, step.hint);
      if (step.lost) lost.add(as.result);
      if (step.refusal != null) refusals.set(as.result, step.refusal);
      return step.built;
    });
    if (built !== null) return { built, hints, refusals, lost };
  }
  const again: Ended[] = [];
  for (const [i, on] of rounds.entries()) {
    const of = made.find((m) => m.on === on) ?? made.find((m) => repeats(m, on));
    if (of === undefined || again.some((m) => repeats(m, on))) continue;
    const as = ended(i);
    if (as === undefined) continue;
    const { later } = of;
    const built = lowerAgain(() => {
      let step: ReturnType<RunLater> | null;
      try {
        step = later === null ? null : runLater(later, on, as);
      } catch {
        return null;
      }
      again.push({ on, result: as.result, asked: askedIn(on, of.asked, step?.asked ?? new Set()), idle: idleIn(of, step ?? of) });
      // (A value lost here says more than a hint of the steps that is none.)
      const loss = later?.loss ?? null;
      if (loss !== null && !lost.has(as.result)) {
        hints.set(as.result, loss);
        lost.add(as.result);
      }
      return step?.built ?? null;
    });
    if (built !== null) return { built, hints, refusals, lost };
  }
  return { built: null, hints, refusals, lost };
}

/** The step in one round, and what that left for later. */
export interface StepLowerings {
  readonly first: (settings: RoundSettings, as: RoundSettings) => Stepped;
  readonly later: (later: FamilyChoice, settings: RoundSettings, as: RoundSettings) => LowerResult | null;
}

/** The program as the first of its rounds lowers it that gives a module, of
 * those LowerOptions.fromRound and newForms leave. `lower` lowers it afresh with all its choices, and
 * gives a null module for a refused one. `refusalsStand`: is a refusal in its
 * code one of the build (no --dynamic, no JavaScript)? `step`: the step after
 * the last round, with the switches of one, and what that left for `later`;
 * `as`: the settings of the round whose refusal it goes by. */
export function lowerInRounds(
  program: ts.Program,
  options: LowerOptions,
  refusalsStand: () => boolean,
  lower: (settings: RoundSettings) => LowerResult,
  step?: StepLowerings & {
    /** The step with the overloaded members of literals, or null: there are none. */
    readonly withLiterals?: () => StepLowerings | null;
  },
  rounds: readonly Round[] = ROUNDS,
): LowerResult {
  const modules = new OwnModules(program, false);
  let files: ReadonlyMap<string, ts.SourceFile> | null = null;
  /** The program's modules implemented in files of its own (IMPLEMENTED). With
   * the embedded engine every block's module stays the engine's. */
  const implemented = (): ReadonlyMap<string, ts.SourceFile> => {
    if (files !== null) return files;
    const stdlib = programStdlibFiles(program);
    return (files = options.dynamic === true ? new Map() : modules.linkable((sf) => isProgramOwnedDtsFile(sf, stdlib)));
  };
  /** `forStep`: a module that only the step meets brings no round put off its
   * turn (WHAT IS PUT OFF). */
  const settingsOf = (on: Round, forStep = false): RoundSettings => ({
    ownModules: modules.again(on.includes(OWN_TYPES), on.includes(FILE_TYPES), on.includes(IMPLEMENTED) ? implemented() : undefined, forStep),
    refusalLifts: new RefusalLifts(on.filter((s): s is Lift => s !== OWN_TYPES && s !== FILE_TYPES), refusalsStand),
  });
  const askedBy = ({ refusalLifts, ownModules }: RoundSettings): Set<Switch> =>
    new Set<Switch>([...refusalLifts.asked, ...(ownModules.found ? [OWN_TYPES] as const : []), ...(ownModules.foundFile ? [FILE_TYPES] as const : [])]);
  /** What a lowering with `settings`, those of `on`, says of its switches. */
  const noted = (on: Round, settings: RoundSettings): Pick<Ended, "asked" | "idle"> => ({
    asked: askedBy(settings),
    idle: new Set(on.filter((s) => isForm(s) && (s === IMPLEMENTED ? settings.ownModules.links.size === 0 : !settings.refusalLifts.used.has(s as Lift)))),
  });
  /** Runs a lowering with `settings`: the links are there only inside. */
  const linked = <T>({ ownModules }: RoundSettings, run: () => T): T => withExportLinks(program, ownModules.links, run);
  const settingsBy = new Map<LowerResult, RoundSettings>();
  const from = options.fromRound ?? 1;
  // (A build that failed names one of their rounds only where it met one.)
  const noFiles = (): boolean => !rounds[from - 1]?.includes(FILE_TYPES) && !modules.metFile;
  const tried = tryRounds(rounds, from, (on, mayStop) => {
    const settings = settingsOf(on);
    if (mayStop === "without the types") settings.ownModules.mayStop = refusalsStand;
    settings.refusalLifts.mayStop = mayStop === "for sure";
    const result = linked(settings, () => lower(settings));
    // Asked for once the program is refused, and not where a use is met: a
    // lowering without the links takes no notice of them.
    if (result.module === null && !on.includes(IMPLEMENTED) && implemented().size > 0) settings.refusalLifts.takes(IMPLEMENTED);
    settingsBy.set(result, settings);
    return { result, ...noted(on, settings), final: settings.refusalLifts.final };
  }, options.dynamic === true, options.newForms === false || (options.startupCrash ?? null) !== null, noFiles, options.skipRefused);
  if (tried.built !== null) return tried.built;
  // Here every round is refused, and none has run again for what to say.
  if (step === undefined || from > 1 || options.lastStep === false) return tried.refusal();
  /** The settings for `on`, and those of the round `as` refused. */
  const inStep = (on: Round, as: Ended): [RoundSettings, RoundSettings] => {
    const own = settingsBy.get(as.result)!;
    // Its own, in the round it goes by too: what the step asks for is not what
    // the round asked for.
    return [settingsOf(on, true), own];
  };
  const make = (of: StepLowerings): StepsMade => stepAfter(rounds, tried.ended, (on, as) => {
    const [settings, own] = inStep(on, as);
    return { ...linked(settings, () => of.first(settings, own)), ...noted(on, settings) };
  }, (later, on, as) => {
    const [settings, own] = inStep(on, as);
    return { built: linked(settings, () => of.later(later, settings, own)), ...noted(on, settings) };
  });
  const made = [make(step)];
  const withLiterals = made[0]!.built === null ? (step.withLiterals?.() ?? null) : null;
  if (withLiterals !== null) made.push(make(withLiterals));
  const built = made.at(-1)!.built;
  if (built === null) {
    const refused = tried.refusal();
    const hint = toldOf(made, refused);
    return hint === null ? refused : withHint(refused, hint);
  }
  if (tried.putOff()) return { ...built, skipped: true };
  let said = built.refusedAs;
  // Null: the host imports stay those of the module.
  lowerAgain(() => {
    try {
      said = tried.refusal().diagnostics;
    } catch {
      // The refusal its own round gave will do.
    }
    return null;
  });
  return said === undefined ? built : { ...built, refusedAs: said };
}
