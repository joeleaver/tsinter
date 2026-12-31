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
 *   a. Each further walk has all lifts on that the walk before it lacked
 *      (`wantedBy`: what its refusals tell). If they tell none, the oldest it
 *      asked for, as in 2.
 *   b. When one builds, lifts are left out as in 3, but the last one too, and it
 *      first: the one that came on last (of some that came on together, the
 *      newest) goes out as long as the program builds without it, then the others
 *      are tried, the oldest first. So of two that came on one after the other
 *      and of which either would do, the first stays, as one by one, which never
 *      gets to the other.
 *
 * If a. ends with every walk refused, 2 and 3 run as if there had been no a.:
 * they go by what their own walks asked for and say, never by what those of a.
 * did. A walk is the same whichever way it was come to (WHAT A WALK LEAVES,
 * below), so one that was made is not made again (`made`). A walk of a. that
 * throws is a refused one. Where a. goes the way of 2, it is 2, and 3 follows.
 * Where a module of a. fails after the lowering, the driver has the program
 * built again one by one (LowerOptions.liftsTogether), and that is the answer:
 * so no text is ever of a module that a. alone gave.
 * A rule of the phantom fields that refuses a module (lowering-rounds.ts) ends the
 * way whose walk it was: no walk comes after that one. One by one, the program
 * gets no module then, or keeps the one it has. Together, whatever a. and b. had
 * is dropped, and 2 and 3 run: only their own walks end them.
 * What a. can change is which lifts stay on. A lift that only code asks for that
 * refuses nothing does not come on. One by one it does: it stays on where two such
 * can only go together, and the program stays refused where it does harm.
 * The program is then built by fewer lifts. Where either of two would do beside a
 * third, the other of them can stay than one by one: which one does depends there
 * on which was asked for first. And where a lift helps only beside another (it builds
 * with A, not with A and B, and again with A, B and C), a. can end with more.
 *
 * A lift appended to LATER changes no program that built without it: no walk has
 * it on before every older lift asked for is on and builds nothing. A lift that
 * nothing asked for is never on.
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

/** The lifts that a refused walk is to be walked again with: those it lacked, and
 * where a round is refused for something these don't explain, also those with a
 * use that has no place. One that nothing needs is left out again; one that was
 * met only where nothing is refused never comes on for it. */
function wantedBy({ seen = [] }: Walked): ReadonlySet<Lift> {
  const wanted = new Set<Lift>();
  for (const round of seen) {
    if (round.end !== "refused") continue;
    for (const lift of round.lacked.keys()) wanted.add(lift);
    if (round.unexplained) for (const lift of round.unplaced) wanted.add(lift);
  }
  return wanted;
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
}

/** Tries the walks, each of `rounds` rounds (the header). `from` is a round of
 * the first walk, counted from 1, or one of a later walk: its set of `later`
 * lifts times one more than there are rounds, plus the round. From any but the
 * first, only the rest of that walk is tried. Sets of later lifts are bits here,
 * by their place in the list. */
export function tryWalks(rounds: number, later: readonly Lift[], from: number, run: RunWalk, { further = true, together = true, heard = () => {} }: WalksOptions = {}): Walked {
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
   * refused, and the one that may be given. Nothing but its lifts tells one from
   * another (the header). */
  const made = new Map<number, Made>([[0, { tried: first, asked: askedFirst, says: refusal, ends: first.ruledOut?.() === true }]]);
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
    const says = ended === null || ended.built !== null || unheard ? null : settledNow(ended.refusal);
    const one: Made = { tried: ended, asked, says, ends: threwByRule || ended?.ruledOut?.() === true };
    made.set(lifts, one);
    return one;
  };
  const builtBy = ({ tried }: Made): Given["walk"] | null => (tried !== null && tried.built !== null ? { ...tried, built: tried.built } : null);

  /** `best`, which has `came` on, in the order they came on, without the lifts
   * that it builds without: all but the last one, the oldest first. If not
   * `keepsLast`, that one is the last that has to stay, and those after it go
   * before the others are tried. `each` is told of the walks. After one that
   * ends the way (Made.ends) there is none, and the lifts left stay on. */
  const leaveOut = (best: Given["walk"], came: readonly number[], keepsLast: boolean, each: (one: Made) => void): Given => {
    const cameOn = came.reduce((bits, lift) => bits | lift, 0);
    let on = cameOn;
    let given = best;
    let over = made.get(on)!.ends;
    const goes = (lift: number): boolean => {
      if (over) return false;
      const one = walkWith(on & ~lift, !keepsLast);
      each(one);
      over = one.ends;
      const without = builtBy(one);
      if (without === null) return false;
      // (Its module is not needed any more.)
      made.delete(on);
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

  /** The way of a. and b. Null where it builds nothing, where it is the way of 2,
   * and where a rule ended it. */
  const allLacked = (): Given | null => {
    let one = made.get(0)!;
    let asked = bitsOf(one.asked);
    let on = 0;
    const came: number[] = [];
    let differs = false;
    let over = one.ends;
    for (let missing = asked; missing !== 0 && !over; missing = asked & ~on) {
      const oldest = missing & -missing;
      const wanted = one.tried === null ? 0 : bitsOf(wantedBy(one.tried)) & ~on;
      if (wanted !== 0 && wanted !== oldest) differs = true;
      const next = wanted || oldest;
      for (let lift = 1; lift <= next; lift <<= 1) if (within(lift, next)) came.push(lift);
      on |= next;
      one = walkWith(on, true);
      over = one.ends;
      asked |= bitsOf(one.asked);
      const built = builtBy(one);
      if (built === null) continue;
      if (!differs) return null;
      const left = leaveOut(built, came, false, (tried) => (over ||= tried.ends));
      if (!over) return left;
      // (The host imports go with the last module made: one that the way of 2
      // comes to is made again.)
      for (const [lifts, one] of made) if (builtBy(one) !== null) made.delete(lifts);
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
    let over = made.get(0)!.ends;
    for (let missing = asked; missing !== 0 && !over; missing = asked & ~on) {
      // The lowest bit: the oldest.
      const oldest = missing & -missing;
      came.push(oldest);
      on |= oldest;
      const one = walkWith(on, false);
      over = one.ends;
      heard(one.asked);
      asked |= bitsOf(one.asked);
      const built = builtBy(one);
      if (built !== null) return leaveOut(built, came, true, ({ asked }) => heard(asked));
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
