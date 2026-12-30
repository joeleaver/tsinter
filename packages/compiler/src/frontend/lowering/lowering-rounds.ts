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
 * THE LIST IS CLOSED. A lift that came after it (LATER) has no round of its own:
 * it is on in a SECOND WALK, all of the list's rounds from the first to the last
 * with that lift on in each (tryWalks). There is one only where the first walk
 * builds nothing and some lowering asked for the lift.
 * So with the later lift taken away the second walk's rounds are the list's, in
 * its order: a program that needs that lift gets the round it would get without
 * the line that needs it, and behaves as it does there in all else, wrong
 * answers and stops included. An older lift is on only where the list has it,
 * after every round without it was refused (#1355).
 * The second walk does not lower again what cannot differ: a round that was not
 * asked for the later lift in the first. It starts with none of what the first
 * one's passes kept in module-level tables (types/pass-memory.ts RoundTable).
 *
 * WITH --dynamic no round has the types: they are the engine's there. The
 * rounds that have them are left out, whatever another came to.
 *
 * WHAT IS LEFT OUT. A round that would lower the program just as one already
 * refused: an earlier round that ran to its end, had on nothing this one has
 * not, and was asked for nothing this one adds. Each round is asked anew, for
 * the types and for every lift, as one can uncover the use of another. A round
 * that threw, or holds an internal error, may have ended before it asked, and
 * proves nothing.
 * The first round may also stop early (own-module-types.ts): that proves every
 * round without the types refused.
 *
 * REFUSED IN EVERY ROUND, the program says what it always said, or, if it asked
 * for a lift that came later, what a round of that lift says: the uses compiled
 * there are not what is wrong with it (refusal, below). Of the pair, that is the
 * one with the types if the program asked for them too, for the same reason and
 * as the oldest four have it; the one without if it did not, or if the other
 * threw, holds an internal error or was left out.
 * That is the first walk's answer. The second's, found the same way, is given
 * where it is a part of it: the uses it compiled are then not what is wrong.
 * Anything else it says can be of the lift's own making, and is not given.
 * What the first round throws goes out at once: no use is lifted in a program
 * that was not refused. What the second throws, where the first asked for its
 * lift, goes out once every round is refused. Any other that throws counts as
 * refused. In the second walk what the first round throws ends that walk, and
 * nothing that is thrown goes out.
 *
 * A MODULE CAN FAIL AFTER THE LOWERING (the validator, the emitter, the link).
 * One of the oldest four rounds is the answer all the same: its failure was the
 * program's before there was a newer round. After any other the driver has the
 * program lowered again from the next round on (LowerResult.nextRound,
 * driver/kept-defaults-build.ts buildProgram). It is the same in both walks, and
 * the program lowered again stays in its walk. What the second walk's module
 * says if it fails is the refusal of the first.
 *
 * Within a round nothing is known of the others: its lowering makes all of its
 * own choices (lowering-choice.ts, keep-default.ts, calls/generic-lowering.ts). */
import type * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { lowerAgain } from "../lib-host.js";
import { OwnModules } from "../types/own-modules.js";
import { startRoundMemory } from "../types/pass-memory.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { RefusedWithoutThem } from "./own-module-types.js";
import { type Lift, RefusalLifts } from "./refusal-lifts.js";

const OWN_TYPES = "types of own modules";
const FIELD: Lift = "field of the records left";
const GETTER: Lift = "getter for a method";
const KEYS: Lift = "keys of a spread in a map slot";

export type Switch = typeof OWN_TYPES | Lift;

/** What is on in one round. */
export type Round = readonly Switch[];

/** The rounds of a walk, in the order they came in (the header). */
export const ROUNDS: readonly Round[] = [
  [],
  [FIELD],
  [OWN_TYPES],
  [OWN_TYPES, FIELD],
  [FIELD, GETTER],
  [OWN_TYPES, FIELD, GETTER],
];

/** The lift that came after the rounds. */
export const LATER: Lift = KEYS;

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

/** What the program is refused with, for a module that is kept, should it fail
 * later; undefined where it has no refusal but an exception. */
function diagnosticsOf(refusal: () => LowerResult): ScrDiagnostic[] | undefined {
  let said: ScrDiagnostic[] | undefined;
  // Null: the host imports stay those of the module.
  lowerAgain(() => {
    try {
      said = refusal().diagnostics;
    } catch {
      // The module's own failure will do.
    }
    return null;
  });
  return said;
}

/** Tries `rounds` from number `from` on. `noTypes`: those with the types are
 * left out (--dynamic). */
export function tryRounds(rounds: readonly Round[], from: number, run: RunRound, noTypes = false): Tried {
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
  /** Is the round not to run: left out, or known to be refused or to fail as an
   * earlier one did? */
  const settled = (on: Round): Ended | "left out" | undefined =>
    (on.includes(OWN_TYPES) ? noTypes : stopped) ? "left out" : ran.find((r) => repeats(r, on));
  /** Did a lowering ask for the switch? The first asks for the types by its
   * stop. */
  const askedFor = (s: Switch): boolean => (stopped && s === OWN_TYPES) || ran.some((r) => r.asked.has(s));

  /** What the program says that is refused in every round before place `end`. */
  const refusal = (end: number): LowerResult => {
    const [one, two] = outcomes;
    if (one !== undefined && "result" in one && one.asked.has(FIELD) && two !== undefined && "error" in two) throw two.error;
    for (let i = end - 1; i >= OLDEST; i--) {
      const o = outcomes[i];
      const on = rounds[i]!;
      // Its lift is its last.
      const asked = askedFor(on.at(-1)!) && (!on.includes(OWN_TYPES) || askedFor(OWN_TYPES));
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
  const tried = (built: LowerResult | null): Tried => ({
    built,
    last: ran.at(-1) ?? null,
    // From a later round on the driver has the first build's failure to report.
    refusal: () => (from > 1 && ran.length > 0 ? ran.at(-1)!.result : refusal(rounds.length)),
  });
  for (let i = from - 1; i < rounds.length; i++) {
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
    let next = i + 1;
    while (next < rounds.length && settled(rounds[next]!) !== undefined) next++;
    const before = from === 1 ? diagnosticsOf(() => refusal(i)) : undefined;
    return tried({ ...module, nextRound: next + 1, ...(before !== undefined ? { refusedBefore: before } : {}) });
  }
  return tried(null);
}

const saidIn = (r: LowerResult): Set<string> => new Set(r.diagnostics.map((d) => JSON.stringify([d.code, d.loc, d.message])));

/** Does a number that says where to go on (LowerResult.nextRound) name a round,
 * and not the end of a walk? */
export const leavesRound = (next: number): boolean => next % (ROUNDS.length + 1) !== 0;

/** Tries the walks over `rounds`, the second with `later` on (the header).
 * `from` is a round of the first walk, counted from 1, or one of the second:
 * one more than there are rounds, plus the round. From any but the first, only
 * the rest of that walk is tried. */
export function tryWalks(rounds: readonly Round[], later: Lift, from: number, run: RunRound, noTypes = false): Tried {
  const perWalk = rounds.length + 1;
  const ran: Ended[] = [];
  let stopped = false;
  const second = (first: number): Tried => {
    startRoundMemory();
    const tried = tryRounds(rounds, first, (on, mayStop) => {
      // It stops at the same place whatever is on (own-module-types.ts).
      if (mayStop && stopped) throw new RefusedWithoutThem();
      const same = ran.find((r) => r.on === on && r.result.module === null && !broken(r.result) && !r.asked.has(later));
      return same ?? run([...on, later], mayStop);
    }, noTypes);
    const next = tried.built?.nextRound;
    return next === undefined ? tried : { ...tried, built: { ...tried.built!, nextRound: perWalk + next } };
  };
  if (from > perWalk) return second(from - perWalk);

  const first = tryRounds(rounds, from, (on, mayStop) => {
    try {
      const end = run(on, mayStop);
      ran.push({ on, ...end });
      return end;
    } catch (error) {
      if (error instanceof RefusedWithoutThem) stopped = true;
      throw error;
    }
  }, noTypes);
  if (from > 1 || first.built !== null || !ran.some((r) => r.asked.has(later))) return first;
  let again: Tried;
  try {
    again = second(1);
  } catch {
    return first;
  }
  if (again.built === null) return { ...again, refusal: () => refusalOf(first, again) };
  const before = diagnosticsOf(first.refusal);
  return { ...again, built: { ...again.built, ...(before !== undefined ? { refusedBefore: before } : {}) } };
}

/** What a program says that both walks refused (the header). */
function refusalOf(first: Tried, second: Tried): LowerResult {
  const said = first.refusal();
  try {
    const now = second.refusal();
    const [before, after] = [saidIn(said), saidIn(now)];
    if (after.size > 0 && after.size < before.size && [...after].every((d) => before.has(d))) return now;
  } catch {
    // An exception of the second walk is no answer.
  }
  return said;
}

/** The program as the first round of its walks lowers it that gives a module, from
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
  const settingsOf = (on: Round): RoundSettings => ({
    ownModules: modules.again(on.includes(OWN_TYPES)),
    refusalLifts: new RefusalLifts(on.filter((s) => s !== OWN_TYPES)),
  });
  const tried = tryWalks(ROUNDS, LATER, options.fromRound ?? 1, (on, mayStop) => {
    const settings = settingsOf(on);
    if (mayStop) settings.ownModules.mayStop = refusalsStand;
    const result = lower(settings);
    return { result, asked: new Set<Switch>([...settings.refusalLifts.asked, ...(settings.ownModules.found ? [OWN_TYPES] as const : [])]) };
  }, options.dynamic === true);
  // Here every round is refused, and none has run again for what to say.
  return tried.built ?? tried.refusal();
}
