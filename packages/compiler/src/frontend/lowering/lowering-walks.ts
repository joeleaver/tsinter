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
 *
 * TOGETHER. That is ONE BY ONE, the order that decides. Before it, a program that
 * lacks more than its oldest lift is tried a shorter way:
 *
 *   a. Each further walk has all lifts on that the walk before it lacked: those a
 *      refusal tells of by its place, and those asked for without a place (no
 *      refusal can tell of them) that are older than one of these or than one
 *      that is on, or all of them where a refusal has no such place
 *      (`lackedBy`). If that gives none, the oldest it asked for, as in 2.
 *   b. When one builds, each of its lifts is left out once, to see whether it is
 *      needed. What that comes to is given only where it is what 2 and 3 end
 *      with; else they run:
 *      - They came on in ONE walk, the second. Then 2 has them on in the order
 *        of the list, and stops at the first of them, counted from the oldest,
 *        that build. So the newest goes out as long as the program builds
 *        without it, and then the others are tried, the oldest first, as in 3.
 *      - They came on in more walks, and NONE can go. Then no fewer of them
 *        build, and the order says nothing. (Tried only within THE PRICE.)
 *      - They came on in more walks, and one can go. Then either of two may do,
 *        or one is there only for what another brought about, and which stay
 *        depends on when 2 would have met each. Nothing here tells: 2 and 3 run.
 *
 * So two lifts that cure the same refusal, whether a place tells of them or not,
 * come out as one by one. (Of today's, the search and the NoInfer do: a value is
 * dynamic only because its type has a NoInfer in it. The place of a lift older
 * than one that is needed matters for just that: one by one, it is on before.)
 *
 * If a. ends with every walk refused, 2 and 3 run as if there had been no a.:
 * they go by what their own walks asked for and say, never by what those of a.
 * did. A walk is the same whichever way it was come to (WHAT A WALK LEAVES,
 * below), so one that was made is not made again (`made`), unless it built and
 * another has built since. A walk of a. that
 * throws is a refused one. Where a. goes the way of 2, it is 2, and 3 follows.
 * Where a module of a. fails after the lowering, the driver has the program
 * built again one by one (LowerOptions.liftsTogether), and that is the answer:
 * so no text is ever of a module that a. alone gave.
 * A rule of the phantom fields that refuses a module (lowering-rounds.ts) ends the
 * way whose walk it was: no walk comes after that one. One by one, the program
 * gets no module then, or keeps the one it has. Together, whatever a. and b. had
 * is dropped, and 2 and 3 run: only their own walks end them.
 *
 * THE PRICE: where 2 and 3 have to run after all, the walks of a. and b. come on
 * top. All of them are to be at most three for each lift asked for, where 2 and 3
 * take up to two. So where lifts came on in several walks, b. is tried only if
 * its walks and those of a. are no more than the lifts asked for, or two more
 * where all of these are on. Then either 2 gets to all of them too, and 3 leaves
 * them out in the order b. did, so those walks are made already; or it stops
 * before, and 2 and 3 take two walks less.
 *
 * WITHOUT A WALK. In 3 and in b. a lift stays on, and the walk without it is not
 * made, where the walks there are show that it is needed: in every round up to
 * the module it did nothing, or it compiled the very place at which an earlier walk
 * of the same way was refused for it (lift-evidence.ts has the rule). All that
 * is said here of a walk that leaves out a lift and is refused holds for one that
 * is not made. THE PRICE counts only those that are.
 *
 * WHERE THE LIFTS THAT STAY CAN STILL BE OTHERS than one by one:
 *   - A lift that only code asks for that refuses nothing does not come on. One
 *     by one it does: it stays on where two such can only go together, and the
 *     program stays refused where it does harm.
 *   - A walk one by one, with fewer on, meets an older lift that would do in place
 *     of a newer one, and the first walk did not. (Not with the search and the
 *     NoInfer: they are the two oldest.)
 *   - A lift does harm that a newer one makes good: it builds with A, not with A
 *     and B, and again with A, B and C, all three lacked by the first walk.
 *   - A lift has shown that it is needed, and with the others on the program would
 *     have built without it all the same, by another way around the use. (None is
 *     known; TSINTER_CHECK_WALKS looks for one, walk-trace.ts.)
 *
 * A lift appended to LATER changes no program that built without it: no walk has
 * it on before every older lift asked for is on and builds nothing. A lift that
 * nothing asked for is never on. One that is on and that a lowering could not be
 * given refuses the round, or the step in it (RefusalLifts.heeding).
 * TWO PRICES of one by one. A program that asks for an older lift, does not need it and is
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
import { isNeeded, type RoundEvidence } from "./lift-evidence.js";
import type { Switch } from "./lowering-rounds.js";
import { PhantomsRuledOut } from "./phantom-lift.js";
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
  /** How many refusals it holds. A refused round can have none: a library that
   * lacks exports (LowerResult.lacksExports). */
  readonly refusals: number;
  /** The switches that were asked for and are off. Of a round that was "stopped"
   * or "threw" only the lifts, those it met by then: not the types, and `note`
   * was never told. */
  readonly asked: ReadonlySet<Switch>;
  /** The lifts of them that a refusal is for (RefusalLifts.lacks). Empty for a
   * round that is not "refused", which says nothing of what it lacks. */
  readonly lacked: LiftPlaces;
  /** Is it refused for something that no place in `lacked` tells of? Then
   * nothing says that `lacked` is all it lacks. */
  readonly unexplained: boolean;
  /** The lifts of `asked` with a use that has no place: whether a refusal is for
   * them cannot be told. (Any other lift of `asked` that is not in `lacked` was
   * met only where nothing is refused.) */
  readonly unplaced: ReadonlySet<Lift>;
  readonly ms: number;
  /** What it tells of whether a lift is needed; left out: nothing. */
  readonly evidence?: RoundEvidence;
}

/** What a walk came to. */
export interface Walked {
  /** The rounds that were lowered, in order; left out: not known. The one that
   * gave the module is the one that ends "built", not always the last: for what
   * the program is refused with before it the first round can run again after
   * it. */
  readonly seen?: readonly RoundSeen[];
  /** The answer, or null where all of it is refused. */
  readonly built: LowerResult | null;
  /** What a program refused in all of it says; it can throw. The first round may
   * have to run once more for it. */
  readonly refusal: () => LowerResult;
  /** Has a rule refused a module in it, after which no walk is to come (the
   * header)? To be asked once `refusal` has been. */
  readonly ruledOut?: () => boolean;
}

/** One walk from round number `first` on, with the later lifts `on` in every
 * lowering. It tells `note` what each lowering asked for. `together`: it is made
 * for the way that brings lifts on together (for the trace). */
export type RunWalk = (on: readonly Lift[], first: number, note: (asked: ReadonlySet<Switch>) => void, together: boolean) => Walked;

/** Does a number that says where to go on (LowerResult.nextRound) name a round,
 * and not the end of a walk? `rounds`: how many a walk has. */
export const leavesRound = (next: number, rounds: number): boolean => next % (rounds + 1) !== 0;

/** The lifts of a set, the oldest first, each as a set of its own. */
const bitsIn = (lifts: number): number[] => Array.from({ length: 32 - Math.clz32(lifts) }, (_, i) => 1 << i).filter((lift) => within(lift, lifts));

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

/** What a refused walk tells of the lifts it lacked: those that a refusal is for,
 * those with a use that has no place, and whether it is refused for something the
 * first don't explain. */
function lackedBy({ seen = [] }: Walked): { readonly placed: ReadonlySet<Lift>; readonly unplaced: ReadonlySet<Lift>; readonly unexplained: boolean } {
  const refused = seen.filter((round) => round.end === "refused");
  return {
    placed: new Set(refused.flatMap((round) => [...round.lacked.keys()])),
    unplaced: new Set(refused.flatMap((round) => [...round.unplaced])),
    unexplained: refused.some((round) => round.unexplained),
  };
}

/** A walk that was made. */
interface Made {
  /** Null where its first round threw. */
  readonly tried: Walked | null;
  /** All that its lowerings asked for. */
  readonly asked: ReadonlySet<Switch>;
  /** What it says, if it is refused and has a say (UNHEARD). */
  readonly says: (() => LowerResult) | null;
  /** Walked.ruledOut. */
  readonly ends: boolean;
}

/** What is given: a walk that built, and the later lifts that had come on before
 * any was left out. */
interface Given {
  readonly walk: Walked & { readonly built: LowerResult };
  readonly cameOn: number;
}

export interface WalksOptions {
  /** May a walk follow the first? */
  readonly further?: boolean;
  /** LowerOptions.liftsTogether. */
  readonly together?: boolean;
  /** Told what the lowerings asked for of the walks that decide: the first and
   * those one by one. */
  readonly heard?: (asked: ReadonlySet<Switch>) => void;
  /** Makes the walks too that WITHOUT A WALK saves, and is told of each: the lift
   * left out, those on before that, and whether the program builds. */
  readonly check?: (lift: Lift, on: readonly Lift[], builds: boolean) => void;
}

/** Tries the walks, each of `rounds` rounds (the header). `from` is a round of
 * the first walk, counted from 1, or one of a later walk: its set of `later`
 * lifts times one more than there are rounds, plus the round. From any but the
 * first, only the rest of that walk is tried. Sets of later lifts are bits here,
 * by their place in the list. */
export function tryWalks(rounds: number, later: readonly Lift[], from: number, run: RunWalk, { further = true, together = true, heard = () => {}, check }: WalksOptions = {}): Walked {
  const perWalk = rounds + 1;
  const bitsOf = (met: ReadonlySet<Switch>): number => later.reduce((bits, lift, i) => (met.has(lift) ? bits | (1 << i) : bits), 0);

  const walk = (lifts: number, first: number, note: (met: ReadonlySet<Switch>) => void, joint: boolean): Walked => {
    if (lifts !== 0) startWalkMemory();
    const tried = run(later.filter((_, i) => within(1 << i, lifts)), first, note, joint);
    if (tried.built === null || lifts === 0) return tried;
    const next = tried.built.nextRound;
    return { ...tried, built: { ...tried.built, lift: { older: newest(lifts), driverSays: false }, ...(next !== undefined ? { nextRound: lifts * perWalk + next } : {}) } };
  };
  if (from > 1) return walk(Math.floor(from / perWalk), from % perWalk, heard, false);

  const askedFirst = new Set<Switch>();
  const first = walk(0, 1, (met) => {
    for (const s of met) askedFirst.add(s);
    heard(met);
  }, together);
  if (first.built !== null || bitsOf(askedFirst) === 0 || !further) return first;
  const refusal = settledNow(first.refusal);

  /** The walks made from the first round on, by their lifts: all that are
   * refused, and of those that built the last. The host imports are that one's:
   * an earlier one is made again if it is come to again. Nothing but its lifts
   * tells one from another (the header). */
  const made = new Map<number, Made>([[0, { tried: first, asked: askedFirst, says: refusal, ends: first.ruledOut?.() === true }]]);
  const builtBy = ({ tried }: Made): Given["walk"] | null => (tried !== null && tried.built !== null ? { ...tried, built: tried.built } : null);
  const walkWith = (lifts: number, joint: boolean): Made => {
    const before = made.get(lifts);
    if (before !== undefined) return before;
    const asked = new Set<Switch>();
    let tried: Walked | null = null;
    let threwByRule = false;
    // Null: the host imports stay those of the module there is.
    lowerAgain(() => {
      try {
        tried = walk(lifts, 1, (met) => {
          for (const s of met) asked.add(s);
        }, joint);
        return tried.built;
      } catch (error) {
        threwByRule = error instanceof PhantomsRuledOut;
        return null;
      }
    });
    const ended = tried as Walked | null;
    const unheard = later.some((lift, i) => within(1 << i, lifts) && UNHEARD.includes(lift));
    let says: Made["says"] = null;
    // (What it says can take one more lowering.)
    if (ended !== null && ended.built === null && !unheard) {
      lowerAgain(() => {
        says = settledNow(ended.refusal);
        return null;
      });
    }
    const one: Made = { tried: ended, asked, says, ends: threwByRule || ended?.ruledOut?.() === true };
    if (builtBy(one) !== null) for (const [others, other] of made) if (builtBy(other) !== null) made.delete(others);
    made.set(lifts, one);
    return one;
  };

  const liftsOf = (lifts: number): Lift[] => later.filter((_, i) => within(1 << i, lifts));
  /** Has `lift` shown that `best`, which has it on, needs it (WITHOUT A WALK)?
   * `way`: the walks made on this way that can show it. */
  const shown = (best: Walked, lift: number, way: readonly number[]): boolean => {
    const refused = way.flatMap((lifts) => {
      const one = within(lift, lifts) ? undefined : made.get(lifts);
      return one === undefined || one.tried === null || builtBy(one) !== null ? [] : [one.tried];
    });
    return isNeeded(later[newest(lift)]!, best, refused);
  };
  /** The same, for one that then stays on: with `check` its walk is made and dropped. */
  const staysOn = (best: Walked, on: number, lift: number, way: readonly number[], joint: boolean): boolean => {
    if (!shown(best, lift, way)) return false;
    if (check !== undefined) {
      let builds = false;
      lowerAgain(() => {
        try {
          builds = walk(on & ~lift, 1, () => {}, joint).built !== null;
        } catch {
          // Refused.
        }
        return null;
      });
      check(later[newest(lift)]!, liftsOf(on), builds);
    }
    return true;
  };

  /** `best`, which has `came` on, in the order they came on, without the lifts
   * that it builds without: all but the last one, the oldest first. If not
   * `keepsLast`, that one is the last that has to stay, and those after it go
   * before the others are tried. `way`: the walks that led to `best`. `each` is
   * told of the walks made. After one that
   * ends the way (Made.ends) there is none, and the lifts left stay on. */
  const leaveOut = (best: Given["walk"], came: readonly number[], way: readonly number[], keepsLast: boolean, each: (one: Made) => void): Given => {
    const cameOn = came.reduce((bits, lift) => bits | lift, 0);
    let on = cameOn;
    let given = best;
    let over = made.get(on)!.ends;
    const goes = (lift: number): boolean => {
      if (over || staysOn(given, on, lift, way, !keepsLast)) return false;
      const one = walkWith(on & ~lift, !keepsLast);
      each(one);
      over = one.ends;
      const without = builtBy(one);
      if (without === null) return false;
      given = without;
      on &= ~lift;
      return true;
    };
    // (It ends: without any lift the program is refused.)
    let at = came.length - 1;
    while (!keepsLast && goes(came[at]!)) at--;
    const stays = came[at];
    for (let lift = 1; lift <= on; lift <<= 1) if (lift !== stays && within(lift, on)) goes(lift);
    return { walk: given, cameOn };
  };

  /** Is the program refused without any one of the lifts `on`, none of whose
   * walks ends the way? The oldest is tried first, as in 3 (THE PRICE). */
  const allNeeded = (best: Walked, on: number, way: readonly number[]): boolean =>
    bitsIn(on).every((lift) => {
      if (staysOn(best, on, lift, way, true)) return true;
      const one = walkWith(on & ~lift, true);
      return !one.ends && builtBy(one) === null;
    });

  /** Are the walks that tell whether the lifts `on` are all needed to be made (THE
   * PRICE)? `asked`: all lifts asked for; `way`: the walks that led to `best`. */
  const worthTrying = (best: Walked, on: number, asked: number, way: readonly number[]): boolean => {
    const walks = bitsIn(on).filter((lift) => !shown(best, lift, [0, ...way])).length;
    return way.length + walks <= bitsIn(asked).length + (asked === on ? 2 : 0);
  };

  /** The way of a. and b. Null where it builds nothing, where it is the way of 2,
   * where that has to say which lifts stay, and where a rule ended it. */
  const allLacked = (): Given | null => {
    let one = made.get(0)!;
    let asked = bitsOf(one.asked);
    let unplaced = 0;
    let on = 0;
    /** The walks that brought them on. */
    const way: number[] = [];
    let differs = false;
    for (let missing = asked; missing !== 0 && !one.ends; missing = asked & ~on) {
      const oldest = missing & -missing;
      const lacked = one.tried === null ? null : lackedBy(one.tried);
      const placed = lacked === null ? 0 : bitsOf(lacked.placed) & ~on;
      if (lacked !== null) unplaced |= bitsOf(lacked.unplaced);
      // Those older than the newest there is then, or all.
      const upTo = lacked?.unexplained === true ? ~0 : (on | placed) === 0 ? 0 : (1 << newest(on | placed)) - 1;
      const next = placed | (unplaced & upTo & ~on) || oldest;
      if (next !== oldest) differs = true;
      on |= next;
      way.push(on);
      one = walkWith(on, true);
      asked |= bitsOf(one.asked);
      const built = builtBy(one);
      if (built === null) continue;
      if (!differs) return null;
      let over = one.ends;
      if (!over && way.length === 1) {
        const left = leaveOut(built, bitsIn(on), [0], false, (tried) => (over ||= tried.ends));
        if (!over) return left;
      } else if (!over && worthTrying(built, on, asked | on, way) && allNeeded(built, on, [0, ...way])) return { walk: built, cameOn: on };
      return null;
    }
    return null;
  };

  /** What the walks one by one say that are refused, the unheard left out. */
  const others: (() => LowerResult)[] = [];
  /** The way of 2 and 3. */
  const oneByOne = (): Given | null => {
    let asked = bitsOf(askedFirst);
    let on = 0;
    const came: number[] = [];
    /** The walks before this one: no other has a say here. */
    const way: number[] = [];
    let over = made.get(0)!.ends;
    for (let missing = asked; missing !== 0 && !over; missing = asked & ~on) {
      // The lowest bit: the oldest.
      const oldest = missing & -missing;
      came.push(oldest);
      way.push(on);
      on |= oldest;
      const one = walkWith(on, false);
      over = one.ends;
      heard(one.asked);
      asked |= bitsOf(one.asked);
      const built = builtBy(one);
      if (built !== null) return leaveOut(built, came, way, true, ({ asked }) => heard(asked));
      if (one.says !== null) others.push(one.says);
    }
    return null;
  };

  const joint = together ? allLacked() : null;
  const given = joint ?? oneByOne();
  if (given === null) return { ...first, refusal: () => refusalOf(refusal, others) };
  // `older` goes by all that came on: one that is left out is not one the program
  // had before.
  const lift = { older: newest(given.cameOn), driverSays: isDrivers(refusal), ...(joint !== null ? { together: true as const } : {}) };
  return { ...given.walk, built: { ...given.walk.built, lift } };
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
