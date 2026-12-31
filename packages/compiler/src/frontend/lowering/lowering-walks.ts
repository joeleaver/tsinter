/* The WALKS over the rounds of lowering-rounds.ts, for the lifts that came after
 * its list was closed (LATER there). A walk is all that is done for a program
 * without them: every round from the first to the last, the step after the last
 * and that step's second go. One later lift, or some, are on in all of it.
 *
 *   1. The first walk has no later lift on. What it builds is the answer.
 *   2. If it builds nothing, the next has one later lift on: the oldest the
 *      program asked for (`takes` said no in some lowering, one of the step's
 *      included). If that builds nothing, one more walk has the next oldest on
 *      too that any lowering asked for, and so on.
 *   3. When one builds, each lift that came on before the last one is left out
 *      once, the oldest first, and stays out where the walk without it builds
 *      too. For the program may have asked for it at a use that refuses nothing:
 *      JavaScript defers the refusal, or another choice within the lowering
 *      avoids it. Compiled, that use runs code it would not have run.
 * A lift appended to LATER changes no program that built without it: no walk has
 * it on before every older lift asked for is on and builds nothing. A lift that
 * nothing asked for is never on.
 * TWO PRICES. A program that asks for an older lift, does not need it and is
 * refused with it on stays refused. And lifts are left out one at a time: where
 * the program builds without either of two only if both are out, both stay on.
 * So with the later lifts taken away a walk is the first one. The yardstick this
 * gives: a program that needs a later lift gets the round it would get without
 * the line that needs it, and behaves as it does there in all else, wrong
 * answers and stops included. A walk that chose among the older lifts, for
 * whatever good reason, would break it: a program can be right only because of
 * an older lift that nothing visibly asked for, or because the types came before
 * a lift.
 *
 * THE NEW FORMS COME BEFORE EVERY LATER LIFT, and that has a price of its own.
 * Where a program can be built by either, the first walk builds it with the
 * forms. It can stop there although it is right with the later lift alone:
 * the forms can keep a generic function in an `any` slot (GH #870) that is left
 * out where one use in it is refused. The other way round, walks before the
 * forms' rounds, would do the same to programs that the forms build right.
 *
 * WHAT A WALK LEAVES FOR THE NEXT: nothing. The passes keep some answers in
 * module-level tables (types/pass-memory.ts WalkTable), such as the types too
 * large to map. They last from round to round within a walk, and are empty when
 * a further walk starts, as they are when the first does; what the rounds know
 * of the program's modules (types/own-modules.ts) starts anew with them. So a
 * further walk comes out as the first would for a program whose later uses were
 * never refused. That a round can be refused for what an earlier one left is a
 * part of it: a type too large to map only with the types on is refused in the
 * later rounds without them too, in every walk.
 *
 * WHERE THE STEP HAS TO WAIT (LowerOptions.lastStep) there is no further walk
 * either: the step is a part of the first walk and comes before the second. The
 * build that then has the step has the walks too.
 *
 * REFUSED IN EVERY WALK, the program says what the first walk says. A later
 * walk's answer, found the same way, is given where it is a part of it: the uses
 * it compiled are then not what is wrong. Anything else it says can be of the
 * lift's own making (the search has S125 refuse a copy), and is not given. Nor
 * is what a walk with the fill says (UNHEARD): whether a cast may fill its tuple
 * is told from the whole program, and a statement that is refused is not in it.
 * `t.map(g) as P3` with a refused `f.call(null, t)` beside it that shortens `t`
 * looks fine until that is written as `f(t)`. So the cast is named from the
 * start.
 * What a walk says is worked out before the next one starts, while the tables
 * hold what its own rounds left: it can take one more lowering of the first
 * round. In a later walk what the first round throws ends that walk, and nothing
 * that is thrown goes out. */
import { startWalkMemory } from "../types/pass-memory.js";
import { lowerAgain } from "../lib-host.js";
import type { LowerResult } from "./lower-api.js";
import type { Switch } from "./lowering-rounds.js";
import type { Lift, LiftPlaces } from "./refusal-lifts.js";

/** The lifts whose walks have no say in what a refused program says (the
 * header). */
const UNHEARD: readonly Lift[] = ["map result that fills a tuple"];

/** What a round of a walk came to. (No lowering and no node in it: it may be
 * kept from walk to walk.) */
export interface RoundSeen {
  /** Its number, from 1. */
  readonly round: number;
  /** "stopped": the early stop (own-module-types.ts). */
  readonly end: "built" | "refused" | "stopped" | "threw";
  /** How many refusals it holds. */
  readonly refusals: number;
  /** The lifts that were asked for and are off. */
  readonly asked: ReadonlySet<Switch>;
  /** Those of them that a refusal is for (RefusalLifts.lacked). */
  readonly lacked: LiftPlaces;
  readonly ms: number;
}

/** What a walk came to. */
export interface Walked {
  /** The rounds that were lowered, in order; left out: not known. */
  readonly seen?: readonly RoundSeen[];
  /** The answer, or null where all of it is refused. */
  readonly built: LowerResult | null;
  /** What a program refused in all of it says; it can throw. The first round may
   * have to run once more for it. */
  readonly refusal: () => LowerResult;
}

/** One walk from round number `first` on, with the later lifts `on` in every
 * lowering. It tells `note` what each lowering asked for. */
export type RunWalk = (on: readonly Lift[], first: number, note: (asked: ReadonlySet<Switch>) => void) => Walked;

/** Does a number that says where to go on (LowerResult.nextRound) name a round,
 * and not the end of a walk? `rounds`: how many a walk has. */
export const leavesRound = (next: number, rounds: number): boolean => next % (rounds + 1) !== 0;

const within = (some: number, all: number): boolean => (some & ~all) === 0;

const saidIn = (r: LowerResult): Set<string> => new Set(r.diagnostics.map((d) => JSON.stringify([d.code, d.loc, d.message])));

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

/** Tries the walks, each of `rounds` rounds (the header). `from` is a round of
 * the first walk, counted from 1, or one of a later walk: its set of `later`
 * lifts times one more than there are rounds, plus the round. From any but the
 * first, only the rest of that walk is tried. Sets of later lifts are bits here,
 * by their place in the list. `further`: may a walk follow the first? */
export function tryWalks(rounds: number, later: readonly Lift[], from: number, run: RunWalk, further = true): Walked {
  const perWalk = rounds + 1;
  /** The later lifts that any lowering asked for. */
  let asked = 0;
  const note = (met: ReadonlySet<Switch>): void => {
    later.forEach((lift, i) => {
      if (met.has(lift)) asked |= 1 << i;
    });
  };

  const walk = (lifts: number, first: number): Walked => {
    if (lifts !== 0) startWalkMemory();
    const tried = run(later.filter((_, i) => within(1 << i, lifts)), first, note);
    if (tried.built === null || lifts === 0) return tried;
    const next = tried.built.nextRound;
    return { ...tried, built: { ...tried.built, lift: { older: newest(lifts), driverSays: false }, ...(next !== undefined ? { nextRound: lifts * perWalk + next } : {}) } };
  };
  if (from > 1) return walk(Math.floor(from / perWalk), from % perWalk);

  const first = walk(0, 1);
  if (first.built !== null || asked === 0 || !further) return first;
  const refusal = settledNow(first.refusal);
  /** What the further walks say that are refused, the unheard left out. */
  const others: (() => LowerResult)[] = [];
  /** The walk with `lifts`, or null where its first round throws. */
  const again = (lifts: number): Walked | null => {
    let tried: Walked | null = null;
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
