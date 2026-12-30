/* The rounds a refused program is lowered in, each afresh with more switched
 * on. The switches:
 *
 *   OWN_TYPES   the types of the program's own `declare module` blocks are the
 *               program's (types/own-modules.ts, GH #1106)
 *   a lift      a use that was refused is compiled (refusal-lifts.ts)
 *
 * THE RULE: the first round that gives a module is the answer, run-time stops
 * in its JavaScript included. Whatever a switch changes in a program that
 * builds without it can be wrong there, and a module is no proof that it did no
 * harm: a type that has a static form by now is checked where it was not, and a
 * record with a dual method is a stop in JavaScript and empty through a dynamic
 * import() (SEMANTICS.md S178). So no round comes before one that was there
 * first, and what an older round builds never meets a newer switch.
 *
 * The first six rounds have fixed switches (FIXED). They came before the next
 * rule, and stay as they are.
 *
 * AFTER THE SIX A PROGRAM GETS ONLY THE LIFTS IT ASKED FOR. A lift can change a
 * program that has no use for it: the getter's changes a type everywhere, for a
 * literal in a function that is never called. So the round of a later lift has
 * no fixed switches. It lowers the program with one set after another, each
 * with its own lift on and of the older ones (nextSet):
 *   1. those whose refusal STANDS: `takes` said no, and a diagnostic of the
 *      refused program lies at that use;
 *   2. then all that were ASKED FOR: `takes` said no in some lowering. The
 *      refusal of such a use can be missing from the diagnostics (JavaScript
 *      defers it, another choice within the lowering avoids it) and still be
 *      what refuses the program somewhere else.
 * Each refused lowering can bring further lifts into both, as one can uncover
 * the use of another. The sets only grow, so there are at most two for each
 * lift. Code that no lowering reaches asks for nothing.
 * A set that gives a module is made smaller (fewest): each older lift is taken
 * out once, and what builds without it, and does not ask for it either, is the
 * answer. That holds however well 1 guesses, and costs lowerings only in a
 * program that builds with several.
 * A module can come of a lowering that still asked for an older lift. It is
 * the answer all the same, and is not lowered again with that lift. The
 * yardstick: the program behaves as develop does without the line that needs
 * the new lift (the search line, say). There the older use is left out, or
 * stops, in a module that builds. Lifted, it can do harm: a generic function
 * that is missing from an `any` slot would run, and stop (S122); one that holds
 * a getter would have a record come out empty (S178).
 * A lift newer than the round's own is never on in it.
 *
 * TO ADD A LIFT: append its name to LATER, and ask for it where the use is
 * refused (refusal-lifts.ts). A lift that is never asked for is never on. That
 * appends two rounds to ROUNDS, without OWN_TYPES and with it. Both are needed.
 * The types change a program too (types/own-modules.ts), and one that needs
 * only the new lift can be right without them and wrong or stopped with them;
 * so the round without comes first, as the oldest four have it. Several lifts
 * are several names, never one round with all of them on. Never insert or move
 * a name, and lower no program again from outside or inside this list for it:
 * either would put the new lift in front of an older round.
 *
 * WITH --dynamic no round has the types: they are the engine's there. The
 * rounds that have them are left out, whatever another came to.
 *
 * WHAT IS LEFT OUT. A round that would lower the program just as one already
 * refused: an earlier round that ran to its end, had on nothing this one has
 * not, and was asked for nothing this one adds. Each round is asked anew, for
 * the types and for every lift, as one can uncover the use of another. A round
 * that threw, or holds an internal error, may have ended before it asked, and
 * proves nothing. After the six the same goes for each set, and a lift that no
 * lowering asked for does not count as one the earlier round had on.
 * The first round may also stop early (own-module-types.ts): that proves every
 * round without the types refused.
 *
 * REFUSED IN EVERY ROUND, the program says what it always said, or, if it asked
 * for the getter's lift, what a round of that lift says: the uses compiled
 * there are not what is wrong with it (refusal, below). Of the pair, that is the
 * one with the types if the program asked for them too, for the same reason and
 * as the oldest four have it; the one without if it did not, or if the other
 * threw, holds an internal error or was left out.
 * Of the rounds after the six the last set that ended is heard. Where all it
 * says was said without it, only it is: the use it compiled is not what is
 * wrong. A diagnostic that is new with it can be of the lift's making (the
 * search has S125 refuse a copy) or a mistake that the refused use hid; it is
 * added to what the program said without.
 * What the first round throws goes out at once: no use is lifted in a program
 * that was not refused. What the second throws, where the first asked for its
 * lift, goes out once every round is refused. Any other that throws counts as
 * refused.
 *
 * A MODULE CAN FAIL AFTER THE LOWERING (the validator, the emitter, the link).
 * One of the oldest four rounds is the answer all the same: its failure was the
 * program's before there was a newer round. After any other the driver has the
 * program lowered again from the next round on (LowerResult.nextRound,
 * driver/kept-defaults-build.ts buildProgram). It then knows nothing of the
 * rounds before, and learns what is asked for from its own lowerings.
 *
 * Within a round nothing is known of the others: its lowering makes all of its
 * own choices (lowering-choice.ts, keep-default.ts, calls/generic-lowering.ts). */
import type * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { lowerAgain } from "../lib-host.js";
import { OwnModules } from "../types/own-modules.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { RefusedWithoutThem } from "./own-module-types.js";
import { type Lift, RefusalLifts } from "./refusal-lifts.js";

const OWN_TYPES = "types of own modules";
const FIELD: Lift = "field of the records left";
const GETTER: Lift = "getter for a method";
const SEARCH: Lift = "search for a dynamic value";

export type Switch = typeof OWN_TYPES | Lift;

/** What is on in one lowering. */
export type On = readonly Switch[];

/** The two rounds of a lift that came after the six: `own` is on, and of the
 * older ones those the program asked for. */
export interface LaterRound {
  readonly own: Lift;
  readonly types: boolean;
}
export type Round = On | LaterRound;
const isFixed = (r: Round): r is On => Array.isArray(r);

const FIXED: readonly On[] = [
  [],
  [FIELD],
  [OWN_TYPES],
  [OWN_TYPES, FIELD],
  [FIELD, GETTER],
  [OWN_TYPES, FIELD, GETTER],
];

/** The lifts that came after them, in that order. */
const LATER: readonly Lift[] = [SEARCH];

/** The two rounds of each of `lifts`. */
export const laterRounds = (lifts: readonly Lift[]): LaterRound[] => lifts.flatMap((own) => [{ own, types: false }, { own, types: true }]);

/** The rounds, in the order they came in (the header). LowerOptions.fromRound
 * and LowerResult.nextRound count them from 1. */
export const ROUNDS: readonly Round[] = [...FIXED, ...laterRounds(LATER)];

/** The rounds there were before this list, the first four. `refusal` knows them
 * by place, and a module of theirs is final (the header). */
const OLDEST = 4;

/** What a round gives the lowering, for every pass of it (LowererMode). */
export interface RoundSettings {
  readonly ownModules: OwnModules;
  readonly refusalLifts: RefusalLifts;
}

/** A round that ran to its end: its lowering, and what that asked for and did
 * not have. */
export interface Ended {
  readonly on: On;
  readonly result: LowerResult;
  readonly asked: ReadonlySet<Switch>;
  /** Of `asked`, the lifts whose refusal is among the diagnostics. */
  readonly standing: ReadonlySet<Lift>;
}
type Outcome = Ended | { readonly error: unknown };

/** Lowers the program afresh with `on`. With `mayStop` it may leave by
 * RefusedWithoutThem. */
export type RunRound = (on: On, mayStop: boolean) => Omit<Ended, "on">;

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

/** Would the round `on` lower the program as `earlier` did (the header)?
 * `had`: what `earlier` had on that counts. */
const repeats = (earlier: Ended, on: On, had: On = earlier.on): boolean =>
  !broken(earlier.result) && within(had, on) && !on.some((s) => !earlier.on.includes(s) && earlier.asked.has(s));

const within = (some: On, all: On): boolean => some.every((s) => all.includes(s));

/** What a refused program says that said `was` without a later lift and `now`
 * with it (the header). */
function saidWith(was: LowerResult, now: LowerResult): LowerResult {
  const key = (d: ScrDiagnostic): string => JSON.stringify([d.code, d.loc, d.message]);
  const known = new Set(was.diagnostics.map(key));
  const added = now.diagnostics.filter((d) => !known.has(key(d)));
  if (added.length > 0) return { ...was, diagnostics: [...was.diagnostics, ...added] };
  return now.diagnostics.length > 0 ? now : was;
}

/** Tries `rounds` from number `from` on. `noTypes`: those with the types are
 * left out (--dynamic). */
export function tryRounds(rounds: readonly Round[], from: number, run: RunRound, noTypes = false): Tried {
  /** Those that ran to their end, in order. */
  const ran: Ended[] = [];
  /** By place: what a round came to, or the one it would repeat. */
  const outcomes: (Outcome | undefined)[] = [];
  /** The sets tried in the rounds after the six, with the round's place. */
  const sets: { readonly on: On; readonly place: number; readonly outcome: Outcome }[] = [];
  let stopped = false;

  const attempt = (on: On, mayStop: boolean): Outcome => {
    try {
      return { on, ...run(on, mayStop) };
    } catch (error) {
      return { error };
    }
  };
  /** Is the round not to run: left out, or known to be refused or to fail as an
   * earlier one did? */
  const settled = (on: On): Ended | "left out" | undefined =>
    (on.includes(OWN_TYPES) ? noTypes : stopped) ? "left out" : ran.find((r) => repeats(r, on));
  /** Did a lowering ask for the switch? The first asks for the types by its
   * stop. */
  const askedFor = (s: Switch): boolean => (stopped && s === OWN_TYPES) || ran.some((r) => r.asked.has(s));

  /** What a lowering had on, without the lifts nothing asked for. */
  const used = (r: Ended): On => r.on.filter((s) => s === OWN_TYPES || askedFor(s));
  /** Has the set been lowered, or is it known to be refused? */
  const done = (on: On): boolean =>
    sets.some((t) => t.on.length === on.length && within(t.on, on)) || ran.some((r) => repeats(r, on, used(r)));
  /** The set to lower next in the round at place `i`, one of a later lift; null
   * where none is left (the header). */
  const nextSet = (i: number, { own, types }: LaterRound): On | null => {
    if (types ? noTypes : stopped) return null;
    const older = new Set(rounds.slice(0, i).flatMap((r) => (isFixed(r) ? r : [r.own])));
    older.delete(OWN_TYPES);
    older.delete(own);
    const setOf = (has: (s: Switch) => boolean): On => [...(types ? [OWN_TYPES] as const : []), ...[...older].filter(has), own];
    let on = setOf(() => false);
    // The types change nothing where they were not asked for.
    const asWithTypes = (r: Ended): boolean => !broken(r.result) && !r.asked.has(OWN_TYPES);
    for (;;) {
      const same = ran.filter((r) => (r.on.includes(OWN_TYPES) === types || (types && asWithTypes(r))) && within(used(r), on));
      const grown = setOf((s) => on.includes(s) || same.some((r) => (r.standing as ReadonlySet<Switch>).has(s)));
      if (grown.length === on.length) break;
      on = grown;
    }
    if (!done(on)) return on;
    const all = setOf(askedFor);
    return done(all) ? null : all;
  };
  /** Is nothing left to try in the round at place `i`? */
  const over = (i: number): boolean => {
    const round = rounds[i]!;
    return isFixed(round) ? settled(round) !== undefined : nextSet(i, round) === null;
  };

  /** What the program says that is refused in every round before place `end`. */
  const refusal = (end: number): LowerResult => {
    const was = refusalOfFixed(end);
    const now = sets.filter((t) => t.place < end).map((t) => t.outcome).findLast((o): o is Ended => "result" in o && o.result.module === null && !broken(o.result));
    return now === undefined ? was : saidWith(was, now.result);
  };
  const refusalOfFixed = (end: number): LowerResult => {
    const [one, two] = outcomes;
    if (one !== undefined && "result" in one && one.asked.has(FIELD) && two !== undefined && "error" in two) throw two.error;
    for (let i = end - 1; i >= OLDEST; i--) {
      const o = outcomes[i];
      const on = rounds[i]!;
      if (!isFixed(on)) continue;
      // Its lift is its last.
      const asked = askedFor(on.at(-1)!) && (!on.includes(OWN_TYPES) || askedFor(OWN_TYPES));
      if (asked && o !== undefined && "result" in o && o.on === on && !broken(o.result)) return o.result;
    }
    // The oldest four, as when the types were tried around the one lift: a
    // round is heard only where the one before it asked for what it adds, and
    // the ones with the types only if none of them threw.
    const ended = (i: number): Ended => {
      const o = outcomes[i] ?? lowerAgain(() => attempt(rounds[i] as On, false))!;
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
  /** The same for a module of round `i`, should it fail; undefined where the
   * program has no refusal but an exception. */
  const refusedBefore = (i: number): ScrDiagnostic[] | undefined => {
    let said: ScrDiagnostic[] | undefined;
    // Null: the host imports stay those of the module.
    lowerAgain(() => {
      try {
        said = refusal(i).diagnostics;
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
  /** The module of a fixed round, or null. */
  const lowerFixed = (i: number, on: On): LowerResult | null => {
    const known = settled(on);
    if (known !== undefined) {
      if (known !== "left out") outcomes[i] = known;
      return null;
    }
    return lowerAgain(() => {
      const o = attempt(on, i === 0);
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
  };
  /** The module with `on`, or null. One that asked for `without` leaves its use
   * out, and does not count. */
  const lowerSet = (place: number, on: On, without?: Lift): LowerResult | null =>
    lowerAgain(() => {
      const outcome = attempt(on, false);
      sets.push({ on, place, outcome });
      if ("error" in outcome) return null;
      ran.push(outcome);
      return outcome.result.module === null || (without !== undefined && outcome.asked.has(without)) ? null : outcome.result;
    });
  /** `module`, lowered with `on` in the round at place `i`, or the one with the
   * fewest lifts that builds in its stead (the header). */
  const fewest = (i: number, own: Lift, on: On, module: LowerResult): LowerResult => {
    for (const lift of on) {
      if (lift === own || lift === OWN_TYPES) continue;
      const less = on.filter((s) => s !== lift);
      if (done(less)) continue;
      const smaller = lowerSet(i, less, lift);
      if (smaller !== null) return fewest(i, own, less, smaller);
    }
    return module;
  };
  /** The module of a later lift's round, or null. */
  const lowerLater = (i: number, round: LaterRound): LowerResult | null => {
    for (let on = nextSet(i, round); on !== null; on = nextSet(i, round)) {
      const module = lowerSet(i, on);
      if (module !== null) return fewest(i, round.own, on, module);
    }
    return null;
  };

  for (let i = from - 1; i < rounds.length; i++) {
    const round = rounds[i]!;
    const module = isFixed(round) ? lowerFixed(i, round) : lowerLater(i, round);
    if (module === null) continue;
    if (i < OLDEST) return tried(module);
    let next = i + 1;
    while (next < rounds.length && over(next)) next++;
    const before = from === 1 ? refusedBefore(i) : undefined;
    return tried({ ...module, nextRound: next + 1, ...(before !== undefined ? { refusedBefore: before } : {}) });
  }
  return tried(null);
}

/** The program as the first of its rounds lowers it that gives a module, from
 * LowerOptions.fromRound on. `lower` lowers it afresh with all its choices, and
 * gives a null module for a refused one. `refusalsStand`: is a refusal in its
 * code one of the build (no --dynamic, no JavaScript)? */
export function lowerInRounds(
  program: ts.Program,
  options: LowerOptions,
  refusalsStand: () => boolean,
  lower: (settings: RoundSettings) => LowerResult,
): LowerResult {
  const modules = new OwnModules(program, false);
  const settingsOf = (on: On): RoundSettings => ({
    ownModules: modules.again(on.includes(OWN_TYPES)),
    refusalLifts: new RefusalLifts(on.filter((s) => s !== OWN_TYPES)),
  });
  const tried = tryRounds(ROUNDS, options.fromRound ?? 1, (on, mayStop) => {
    const settings = settingsOf(on);
    if (mayStop) settings.ownModules.mayStop = refusalsStand;
    const result = lower(settings);
    const standing = settings.refusalLifts.standing(result.diagnostics);
    return { result, standing, asked: new Set<Switch>([...settings.refusalLifts.asked, ...(settings.ownModules.found ? [OWN_TYPES] as const : [])]) };
  }, options.dynamic === true);
  // Here every round is refused, and none has run again for what to say.
  return tried.built ?? tried.refusal();
}
