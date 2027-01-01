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
 * it is on in a WALK, all of the list's rounds from the first to the last with
 * that lift on in each (tryWalks).
 *   1. The first walk has no later lift on. What it builds is the answer.
 *   2. If it builds nothing, the next has one later lift on: the oldest the
 *      program asked for (`takes` said no in some lowering). If that builds
 *      nothing, one more walk has the next oldest on too that any lowering asked
 *      for, and so on.
 *   3. When one builds, each lift that came on before the last one is left out
 *      once, the oldest first, and stays out where the walk without it builds
 *      too. For the program may have asked for it at a use that refuses nothing:
 *      JavaScript defers the refusal, or another choice within the lowering
 *      avoids it. Compiled, that use runs code it would not have run.
 * A lift appended to LATER changes no program that built without it: no walk has
 * it on before every older lift asked for is on and builds nothing.
 * TWO PRICES. A program that asks for an older lift, does not need it and is
 * refused with it on stays refused. And lifts are left out one at a time: where
 * the program builds without either of two only if both are out, both stay on.
 * So with the later lifts taken away a walk's rounds are the list's, in its
 * order. The yardstick this gives: a program that needs a later lift gets the
 * round it would get without the line that needs it, and behaves as it does
 * there in all else, wrong answers and stops included. A walk that chose among
 * the older lifts, for whatever good reason, would break it: a program can be
 * right only because of an older lift that nothing visibly asked for, or
 * because the types came before a lift.
 * A lift that nothing asked for is never on. One that a lowering of the round
 * could not be given refuses the round (RefusalLifts.withhold).
 *
 * TO ADD A LIFT: append its name to LATER, and ask for it where the use is
 * refused (refusal-lifts.ts). Never add a round, and lower no program again from
 * outside this file for it.
 *
 * THE ONE EXCEPTION: lists under a tuple type (GH #1318, LISTS). Without the
 * lift such a use lowers to invalid IR, or to an answer, so a walk that meets it
 * can end in a module, and the next would never be tried. The lift is in no
 * round and no walk. The driver builds the whole program without it, and once
 * more with it in every round only if that build failed and a lowering asked for
 * it (LowerOptions.tupleLists, driver/kept-defaults-build.ts buildProgram). Its
 * module must load, as one of a later lift must (below). If both fail, the
 * program says what the first build says, its last answer included where that
 * was built without the newest lift (below).
 * There is at most ONE second whole build. A further lift that needs one goes on
 * in it together with this one, all that were asked for at once: a build for
 * each, or for each combination, would multiply what a refused program costs.
 * (The builds without the newest lift, below, are apart from this and can come
 * in both.)
 *
 * WHAT THE LATER WALKS AND THE SECOND BUILD MAY CHANGE. In the first build no
 * later walk runs for a program that the first walk lowers, also where its module
 * fails afterwards: the driver goes on in the same walk (tryWalks). Where a later
 * walk is refused as well, it can at most choose what the program says
 * (refusalOf), and all it leaves is TupleLists.asked, which can only start the
 * second build. That one runs only where the first gave no program at all, so none
 * that is given is ever replaced. A module that no engine loads is not given: it
 * is refused (GH #1399). In the second build a later walk can run also where the
 * first build's first walk had a module.
 *
 * THE RULE FOR ANY NEW FORM: one that was refused, or lowered to invalid IR, is
 * compiled only behind a lift or in such a second build after a failure. With
 * the lift off, the lowering is to the byte what it was before there was the
 * lift. A refusal and invalid IR are not interchangeable: the choices around the
 * place (lowering-choice.ts, arm-rounds.ts, calls/generic-lowering.ts, the walks
 * here) treat them differently.
 * A step that runs after the lowering and asks for types must not register or
 * report anything. It asks the checker, not `mapTypeOf`, which does both: a
 * generic instance first seen there gets no bodies, and refusals in code that is
 * never lowered come out.
 *
 * COST: with n later lifts asked for, a refused program takes at most n + 1
 * walks of six rounds, one that builds at most 2n: 12 and 12 lowerings for one
 * lift, 54 and 96 for the eight there are. A walk takes nothing over from
 * another: it lowers each of its rounds itself, and stops its first one early
 * itself. Only a program that the first walk refuses pays for any of it. One
 * whose module fails after the lowering, where a later lift gave it, is built
 * again without the newest lift (below): one more build for each such lift at
 * most. One that asked for the lists and fails without them is built twice, so
 * it can take all of that twice.
 * So each later lift asked for costs a refused program at most 6 more rounds a
 * build (one that builds 12) and one more whole build, and twice that with the
 * second build.
 *
 * WHAT A ROUND LEAVES FOR THE NEXT. The passes keep some answers in module-level
 * tables (types/pass-memory.ts WalkTable), such as the types too large to map.
 * They last from round to round within a walk, and are empty when a further walk
 * starts, as they are when the first does. So the first walk knows of no other,
 * and a further one comes out as the first would for a program whose later uses
 * were never refused. That a round can be refused for what an earlier one left
 * is a part of it: a type too large to map only with the types on is refused in
 * the later rounds without them too, in every walk.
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
 * That is the first walk's answer. A later walk's, found the same way, is given
 * where it is a part of it: the uses it compiled are then not what is wrong.
 * Anything else it says can be of the lift's own making (the search has S125
 * refuse a copy), and is not given. Nor is what a walk with the fill says
 * (UNHEARD): whether a cast may fill its tuple is told from the whole program,
 * and a statement that is refused is not in it. `t.map(g) as P3` with a refused
 * `f.call(null, t)` beside it that shortens `t` looks fine until that is written
 * as `f(t)`. So the cast is named from the start.
 * A library whose module lacks an export for a use that a later lift takes
 * counts as refused (LowerResult.lacksExports), but only the driver knows all
 * that is wrong with it. If the first round that built one is of the oldest
 * four, what the program says is that module, for the driver to refuse; else
 * it is what the rounds before that one say, as for any module of such a round.
 * What a walk says is worked out before the next one starts, while the tables
 * hold what its own rounds left: it can take one more lowering of the first
 * round (tryRounds).
 * What the first round throws goes out at once: no use is lifted in a program
 * that was not refused. What the second throws, where the first asked for its
 * lift, goes out once every round is refused. Any other that throws counts as
 * refused. In a later walk what the first round throws ends that walk, and
 * nothing that is thrown goes out.
 *
 * A MODULE CAN FAIL AFTER THE LOWERING (the validator, the emitter, the link,
 * the load check below). One of the oldest four rounds is the answer all the
 * same: its failure was the program's before there was a newer round. After any
 * other the driver has the program lowered again from the next round on
 * (LowerResult.nextRound, driver/kept-defaults-build.ts buildProgram). It is the
 * same in every walk, and the program lowered again stays in its walk.
 *
 * A MODULE THAT ONLY A LATER LIFT GAVE MUST LOAD. The driver asks the engine
 * (WebAssembly.validate, kept-defaults-build.ts addedModuleRuns), and a "no" is
 * a failure like any other: the ways that are left are tried, and then the
 * program is refused as it was before there was the lift. A lift compiles a
 * refused program whole, so it can reach a mistake of the emitter's in lines
 * that have nothing to do with the lift. In the first whole build a module of
 * the first walk is asked about for its crossing or its kept defaults; without
 * these it is asked about last (GH #1399), and a "no" is its refusal, as one of
 * the emitter's. In the second whole build every module must load.
 *
 * WHAT IT SAYS WHERE SUCH A MODULE FAILS and nothing else builds, for whatever
 * reason: the program is built once more from the start with LATER ending before
 * the newest lift that came on (LowerResult.lift, LowerOptions.laterLifts), and
 * that build is the answer, its text or its exception. No text kept from a walk
 * would do: an older lift's walk may have shortened it, and the driver may have
 * its own to say. One exception: where the first walk is refused only for a
 * module that lacks exports, a refusal of the module with the lift is what is
 * said. It is the driver's word, and names what is left to put right. A failure
 * of the compiler itself is no such word: an exception, an internal error
 * (SC9001), a module that does not load.
 *
 * Within a round the lowering makes all of its own choices (lowering-choice.ts, keep-default.ts, calls/generic-lowering.ts).
 * The round that is the answer may be lowered once more, to put right what its
 * module gets wrong (correct-lowering.ts). No round or walk hears of that. */
import type * as ts from "../ts7/adapter.js";
import type { IrModule } from "../../ir/nodes.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { lowerAgain } from "../lib-host.js";
import { OwnModules } from "../types/own-modules.js";
import { startWalkMemory } from "../types/pass-memory.js";
import { corrected } from "./correct-lowering.js";
import { InstanceCount } from "./instance-count.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { RefusedWithoutThem } from "./own-module-types.js";
import { type Lift, RefusalLifts } from "./refusal-lifts.js";

const OWN_TYPES = "types of own modules";
const FIELD: Lift = "field of the records left";
const GETTER: Lift = "getter for a method";
const SEARCH: Lift = "search for a dynamic value";
const KEYS: Lift = "keys of a spread in a map slot";
const MAP_FILL: Lift = "map result that fills a tuple";
const MERGES: Lift = "merges and null tests beside a copy";
/** On for a whole build, in no round (the header). */
const LISTS: Lift = "list under a tuple type";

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

/** The lifts that came after the rounds. */
export const LATER: readonly Lift[] = [SEARCH, "type inside a NoInfer", KEYS, MAP_FILL, "run-time key in a record of fixed fields", "list of Sets or Maps", "loop over Sets and Maps of different types", MERGES];

/** The lifts whose walks have no say in what a refused program says (the
 * header). */
const UNHEARD: readonly Lift[] = [MAP_FILL];

/** The rounds there were before this list, the first four. `refusal` knows them
 * by place, and a module of theirs is final (the header). */
const OLDEST = 4;

/** What a round gives the lowering, for every pass of it (LowererMode). */
export interface RoundSettings {
  readonly ownModules: OwnModules;
  readonly refusalLifts: RefusalLifts;
  /** Is this the round lowered once more (correct-lowering.ts)? */
  readonly wideDefaults: boolean;
  readonly instanceCount: InstanceCount;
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
  /** The same, for the driver where a module lacks exports (the header). */
  const says = (end: number): LowerResult => {
    const lacking = outcomes.findIndex((o, i) => i < end && o !== undefined && "result" in o && o.result.lacksExports !== undefined);
    if (lacking === -1) return refusal(end);
    return lacking < OLDEST ? (outcomes[lacking] as Ended).result.lacksExports! : refusal(lacking);
  };
  const tried = (built: LowerResult | null): Tried => ({
    built,
    last: ran.at(-1) ?? null,
    // From a later round on the driver has the first build's failure to report.
    refusal: () => (from > 1 && ran.length > 0 ? ran.at(-1)!.result : says(rounds.length)),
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
    const before = from === 1 ? diagnosticsOf(() => says(i)) : undefined;
    return tried({ ...module, nextRound: next + 1, ...(before !== undefined ? { refusedBefore: before } : {}) });
  }
  return tried(null);
}

const within = (some: number, all: number): boolean => (some & ~all) === 0;

const saidIn = (r: LowerResult): Set<string> => new Set(r.diagnostics.map((d) => JSON.stringify([d.code, d.loc, d.message])));

/** Does a number that says where to go on (LowerResult.nextRound) name a round,
 * and not the end of a walk? */
export const leavesRound = (next: number): boolean => next % (ROUNDS.length + 1) !== 0;

/** `refusal` worked out now: what it gives or throws, to be heard later. */
function settledNow(refusal: () => LowerResult): () => LowerResult {
  try {
    const said = refusal();
    return () => said;
  } catch (error) {
    return () => {
      throw error;
    };
  }
}

/** The place in the list of the newest of some later lifts. */
const newest = (lifts: number): number => 31 - Math.clz32(lifts);

/** Is what a program is refused with a module that lacks exports? */
function isDrivers(refusal: () => LowerResult): boolean {
  try {
    return refusal().module !== null;
  } catch {
    return false;
  }
}

/** Tries the walks over `rounds` (the header). `from` is a round of the first
 * walk, counted from 1, or one of a later walk: its set of `later` lifts times
 * one more than there are rounds, plus the round. From any but the first, only
 * the rest of that walk is tried. Sets of later lifts are bits here, by their
 * place in the list. */
export function tryWalks(rounds: readonly Round[], later: readonly Lift[], from: number, lower: RunRound, noTypes = false): Tried {
  const perWalk = rounds.length + 1;
  /** The later lifts that any lowering asked for. */
  let asked = 0;

  const walk = (lifts: number, first: number): Tried => {
    const on = later.filter((_, i) => within(1 << i, lifts));
    if (lifts !== 0) startWalkMemory();
    const tried = tryRounds(rounds, first, (round, mayStop) => {
      const end = lower([...round, ...on], mayStop);
      later.forEach((lift, i) => {
        if (end.asked.has(lift)) asked |= 1 << i;
      });
      return end;
    }, noTypes);
    if (tried.built === null || lifts === 0) return tried;
    const next = tried.built.nextRound;
    return { ...tried, built: { ...tried.built, lift: { older: newest(lifts), driverSays: false }, ...(next !== undefined ? { nextRound: lifts * perWalk + next } : {}) } };
  };
  if (from > 1) return walk(Math.floor(from / perWalk), from % perWalk);

  const first = walk(0, 1);
  if (first.built !== null || asked === 0) return first;
  const refusal = settledNow(first.refusal);
  /** What the further walks say that are refused, the unheard left out. */
  const others: (() => LowerResult)[] = [];
  /** The walk with `lifts`, or null where its first round throws. */
  const again = (lifts: number): Tried | null => {
    let tried: Tried | null = null;
    // Null: the host imports stay those of the module there is.
    lowerAgain(() => {
      try {
        tried = walk(lifts, 1);
        return tried.built;
      } catch {
        return null;
      }
    });
    return tried;
  };
  let best = first;
  /** The later lifts that are on. */
  let on = 0;
  let last = 0;
  while (best.built === null) {
    const missing = asked & ~on;
    if (missing === 0) break;
    // The lowest bit: the oldest.
    last = missing & -missing;
    on |= last;
    const tried = again(on);
    if (tried === null) continue;
    best = tried;
    if (tried.built === null && !later.some((lift, i) => within(1 << i, on) && UNHEARD.includes(lift))) others.push(settledNow(tried.refusal));
  }
  // Of all that came on: one that is left out below is not one the program had
  // before.
  const older = newest(on);
  for (let lift = 1; best.built !== null && lift <= on; lift <<= 1) {
    if (lift === last || !within(lift, on)) continue;
    const without = again(on & ~lift);
    if (without === null || without.built === null) continue;
    best = without;
    on &= ~lift;
  }
  if (best.built === null) return { ...best, refusal: () => refusalOf(refusal, others) };
  return { ...best, built: { ...best.built, lift: { older, driverSays: isDrivers(refusal) } } };
}

/** What a program says that every walk refused (the header). */
function refusalOf(first: () => LowerResult, others: readonly (() => LowerResult)[]): LowerResult {
  let said = first();
  for (const refusal of others) {
    try {
      const now = refusal();
      const [before, after] = [saidIn(said), saidIn(now)];
      if (after.size > 0 && after.size < before.size && [...after].every((d) => before.has(d))) said = now;
    } catch {
      // An exception of a later walk is no answer.
    }
  }
  return said;
}

/** `lowered`, or its refusal where a lift it was made with withholds it
 * (RefusalLifts.withhold). */
function unlessWithheld(lowered: LowerResult, settings: RoundSettings): LowerResult {
  const { withheld } = settings.refusalLifts;
  return withheld === null || lowered.module === null ? lowered : { ...lowered, module: null, diagnostics: [...withheld] };
}

/** The program as its walks lower it, from LowerOptions.fromRound on. `lower`
 * lowers it afresh with all its choices, and gives a null module for a refused
 * one. `refusalsStand`: is a refusal in its code one of the build (no
 * --dynamic, no JavaScript)? */
export function lowerInRounds(
  program: ts.Program,
  options: LowerOptions,
  refusalsStand: () => boolean,
  lower: (settings: RoundSettings) => LowerResult,
): LowerResult {
  const modules = new OwnModules(program, false);
  const lists = options.tupleLists;
  /** The switches each module was lowered with, and the instances made. */
  const roundOf = new Map<IrModule, { readonly on: readonly Switch[]; readonly instances: InstanceCount }>();
  const settingsOf = (on: readonly Switch[], instanceCount: InstanceCount, wideDefaults = false): RoundSettings => ({
    wideDefaults,
    instanceCount,
    ownModules: modules.again(on.includes(OWN_TYPES)),
    refusalLifts: new RefusalLifts([...on.filter((s) => s !== OWN_TYPES), ...(lists?.on === true ? [LISTS] : [])]),
  });
  const tried = tryWalks(ROUNDS, LATER.slice(0, options.laterLifts), options.fromRound ?? 1, (on, mayStop) => {
    const settings = settingsOf(on, InstanceCount.unbounded());
    if (mayStop) settings.ownModules.mayStop = refusalsStand;
    let lowered: LowerResult;
    try {
      lowered = lower(settings);
    } finally {
      if (lists !== undefined && settings.refusalLifts.asked.has(LISTS)) lists.asked = true;
    }
    const result = unlessWithheld(lowered, settings);
    if (result.module !== null) roundOf.set(result.module, { on, instances: settings.instanceCount });
    return { result, asked: new Set<Switch>([...settings.refusalLifts.asked, ...(settings.ownModules.found ? [OWN_TYPES] as const : [])]) };
  }, options.dynamic === true);
  const { built } = tried;
  // Without it, every round is refused, and none has run again for what to say.
  if (built === null) return tried.refusal();
  const { on, instances } = roundOf.get(built.module!)!;
  // What the lowering with the corrections asks for is not heard: it is the same
  // round. What it withholds is: it stands for the first only if it builds.
  return corrected(options, built, instances, (count) => {
    const settings = settingsOf(on, count, true);
    return unlessWithheld(lower(settings), settings);
  });
}
