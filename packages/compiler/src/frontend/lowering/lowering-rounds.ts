/* The rounds a refused program is lowered in, each afresh with more switched
 * on. The switches:
 *
 *   OWN_TYPES   the types of the program's own `declare module` blocks are the
 *               program's (types/own-modules.ts, GH #1106)
 *   FILE_TYPES  the same for such a block whose module a tsconfig path leads
 *               to a file of the program (GH #1107)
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
 * TO ADD A LIFT: append TWO rounds to ROUNDS, each with every switch there is
 * and the new one last: first without OWN_TYPES, then with it. Both are needed. The
 * types change a program too (types/own-modules.ts), and one that needs only
 * the new lift can be right without them and wrong or stopped with them; so the
 * round without comes first, as the oldest four have it. Never insert or move a
 * round, and lower no program again from outside or inside this list for it:
 * either would put the new lift in front of an older round.
 * A program that asks for one lift only gets the older ones with it: a use of
 * theirs that its other rounds leave out silently is compiled there, and can
 * come to a stop of its own at run time (S122).
 *
 * FILE_TYPES came in the same way, as the last two rounds, and not as more of
 * OWN_TYPES: a program that needs the types of an own module, and is right
 * without those of a module that a file implements, can stop with both. A
 * program in which no lowering met a module of that kind has none of the two.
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
 * What the first round throws goes out at once: no use is lifted in a program
 * that was not refused. What the second throws, where the first asked for its
 * lift, goes out once every round is refused. Any other that throws counts as
 * refused.
 *
 * A MODULE CAN FAIL AFTER THE LOWERING (the validator, the emitter, the link).
 * One of the oldest four rounds is the answer all the same: its failure was the
 * program's before there was a newer round. After any other the driver has the
 * program lowered again from the next round on (LowerResult.nextRound,
 * driver/kept-defaults-build.ts buildProgram).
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
 * The step never comes before a round: a module that fails after the lowering
 * is followed by the next round, and by nothing after the last. So the step is
 * made only by a lowering that starts at the first round. A module with the
 * crossing that fails is first built again without it, from the first round
 * (driver/kept-defaults-build.ts). If every round refuses that one, the step is
 * next, but only after the rounds the failed module left
 * (LowerOptions.lastStep).
 * KNOWN LIMIT: a program that closed slots or record families would build, but
 * for which one of the rounds 2 to 8 gives a module that then fails, is refused
 * where no round after it builds. (Unless only the crossing gave that module: the
 * build without it can reach the step.) None is known.
 * If the step's own module fails, the program says what it says refused every
 * way.
 *
 * Within a round nothing is known of the others: its lowering makes all of its
 * own choices (lowering-choice.ts, keep-default.ts, calls/generic-lowering.ts). */
import type * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { lowerAgain } from "../lib-host.js";
import { OwnModules } from "../types/own-modules.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { type Stepped, withHint } from "./last-step.js";
import type { FamilyChoice } from "./record-family-choice.js";
import { RefusedWithoutThem } from "./own-module-types.js";
import { type Lift, RefusalLifts } from "./refusal-lifts.js";

const OWN_TYPES = "types of own modules";
const FILE_TYPES = "types of modules that a file implements";
const FIELD: Lift = "field of the records left";
const GETTER: Lift = "getter for a method";

export type Switch = typeof OWN_TYPES | typeof FILE_TYPES | Lift;

/** What is on in one round. */
export type Round = readonly Switch[];

/** The rounds, in the order they came in (the header). LowerOptions.fromRound
 * and LowerResult.nextRound count them from 1. */
export const ROUNDS: readonly Round[] = [
  [],
  [FIELD],
  [OWN_TYPES],
  [OWN_TYPES, FIELD],
  [FIELD, GETTER],
  [OWN_TYPES, FIELD, GETTER],
  [FIELD, GETTER, FILE_TYPES],
  [OWN_TYPES, FIELD, GETTER, FILE_TYPES],
];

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
  /** By place in the list: the round, or the one it would repeat, if that ran
   * to its end. */
  readonly ended: readonly (Ended | undefined)[];
  /** What a program refused in every round says; it can throw. The first round
   * may have to run once more for it. */
  readonly refusal: () => LowerResult;
}

/** Does the lowering hold an internal error? */
const broken = (r: LowerResult): boolean => r.diagnostics.some((d) => d.code === "SC9001");

/** Would the round `on` lower the program as `earlier` did (the header)? */
const repeats = (earlier: Ended, on: Round): boolean =>
  !broken(earlier.result) && earlier.on.every((s) => on.includes(s)) && !on.some((s) => !earlier.on.includes(s) && earlier.asked.has(s));

/** Tries `rounds` from number `from` on. `noTypes`: those with the types are
 * left out (--dynamic). `noFiles`, asked before each round with FILE_TYPES:
 * has the program no module for it? */
export function tryRounds(rounds: readonly Round[], from: number, run: RunRound, noTypes = false, noFiles: () => boolean = () => false): Tried {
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
  const leftOut = (on: Round): boolean =>
    (on.includes(OWN_TYPES) ? noTypes : stopped) || (on.includes(FILE_TYPES) && (noTypes || noFiles()));
  /** Is the round not to run: left out, or known to be refused or to fail as an
   * earlier one did? */
  const settled = (on: Round): Ended | "left out" | undefined => (leftOut(on) ? "left out" : ran.find((r) => repeats(r, on)));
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
    ended: rounds.map((_, i) => {
      const o = outcomes[i];
      return o !== undefined && "result" in o ? o : undefined;
    }),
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
    const before = from === 1 ? refusedBefore(i) : undefined;
    return tried({ ...module, nextRound: next + 1, ...(before !== undefined ? { refusedBefore: before } : {}) });
  }
  return tried(null);
}

/** The step after the last round, in the round `on`, by what `as` refused: that
 * round, or the one it would repeat. */
export type RunStep = (on: Round, as: Ended) => Stepped & { readonly asked: ReadonlySet<Switch> };

/** What the step left for `later` in a round, once every round is refused; the
 * module, or null. */
export type RunLater = (later: FamilyChoice, on: Round, as: Ended) => { readonly built: LowerResult | null; readonly asked: ReadonlySet<Switch> };

/** The step after the last round (the header). `ended`: Tried.ended. The first
 * module, or, by the round's refusal, what the step adds to it, or what is
 * left of it where that alone loses a value. */
export function stepAfter(rounds: readonly Round[], ended: Tried["ended"], run: RunStep, runLater: RunLater): { built: LowerResult | null; hints: ReadonlyMap<LowerResult, string> } {
  const made: (Ended & { readonly later: FamilyChoice | null })[] = [];
  const askedIn = (on: Round, ...sets: readonly ReadonlySet<Switch>[]): Set<Switch> => new Set(sets.flatMap((s) => [...s]).filter((s) => !on.includes(s)));
  const hints = new Map<LowerResult, string>();
  /** The refusals for which a step lost a value. */
  const lost = new Set<LowerResult>();
  for (const [i, on] of rounds.entries()) {
    const as = ended[i];
    if (as === undefined || made.some((m) => repeats(m, on))) continue;
    const built = lowerAgain(() => {
      let step: ReturnType<RunStep>;
      try {
        step = run(on, as);
      } catch {
        return null;
      }
      made.push({ on, result: as.result, asked: askedIn(on, as.asked, step.asked), later: step.later });
      if (step.hint !== null && !hints.has(as.result)) hints.set(as.result, step.hint);
      if (step.lost) lost.add(as.result);
      return step.built;
    });
    if (built !== null) return { built, hints };
  }
  const again: Ended[] = [];
  for (const [i, on] of rounds.entries()) {
    const as = ended[i];
    const of = made.find((m) => m.on === on) ?? made.find((m) => repeats(m, on));
    if (as === undefined || of === undefined || again.some((m) => repeats(m, on))) continue;
    const { later } = of;
    const built = lowerAgain(() => {
      let step: ReturnType<RunLater> | null;
      try {
        step = later === null ? null : runLater(later, on, as);
      } catch {
        return null;
      }
      again.push({ on, result: as.result, asked: askedIn(on, of.asked, step?.asked ?? new Set()) });
      // (A value lost here says more than a hint of the steps that is none.)
      const loss = later?.loss ?? null;
      if (loss !== null && !lost.has(as.result)) {
        hints.set(as.result, loss);
        lost.add(as.result);
      }
      return step?.built ?? null;
    });
    if (built !== null) return { built, hints };
  }
  return { built: null, hints };
}

/** The program as the first of its rounds lowers it that gives a module, from
 * LowerOptions.fromRound on. `lower` lowers it afresh with all its choices, and
 * gives a null module for a refused one. `refusalsStand`: is a refusal in its
 * code one of the build (no --dynamic, no JavaScript)? `step`: the step after
 * the last round, with the switches of one, and what that left for `later`;
 * `as`: the settings of the round whose refusal it goes by. */
export function lowerInRounds(
  program: ts.Program,
  options: LowerOptions,
  refusalsStand: () => boolean,
  lower: (settings: RoundSettings) => LowerResult,
  step?: {
    readonly first: (settings: RoundSettings, as: RoundSettings) => Stepped;
    readonly later: (later: FamilyChoice, settings: RoundSettings, as: RoundSettings) => LowerResult | null;
  },
): LowerResult {
  const modules = new OwnModules(program, false);
  const settingsOf = (on: Round): RoundSettings => ({
    ownModules: modules.again(on.includes(OWN_TYPES), on.includes(FILE_TYPES)),
    refusalLifts: new RefusalLifts(on.filter((s): s is Lift => s !== OWN_TYPES && s !== FILE_TYPES)),
  });
  const askedBy = ({ refusalLifts, ownModules }: RoundSettings): Set<Switch> =>
    new Set<Switch>([...refusalLifts.asked, ...(ownModules.found ? [OWN_TYPES] as const : []), ...(ownModules.foundFile ? [FILE_TYPES] as const : [])]);
  const settingsBy = new Map<LowerResult, RoundSettings>();
  const from = options.fromRound ?? 1;
  // (A build that failed names one of their rounds only where it met one.)
  const noFiles = (): boolean => !ROUNDS[from - 1]?.includes(FILE_TYPES) && !modules.metFile;
  const tried = tryRounds(ROUNDS, from, (on, mayStop) => {
    const settings = settingsOf(on);
    if (mayStop) settings.ownModules.mayStop = refusalsStand;
    const result = lower(settings);
    settingsBy.set(result, settings);
    return { result, asked: askedBy(settings) };
  }, options.dynamic === true, noFiles);
  if (tried.built !== null) return tried.built;
  // Here every round is refused, and none has run again for what to say.
  if (step === undefined || from > 1 || options.lastStep === false) return tried.refusal();
  /** The settings for `on`, and those of the round `as` refused. */
  const inStep = (on: Round, as: Ended): [RoundSettings, RoundSettings] => {
    const own = settingsBy.get(as.result)!;
    return [on === as.on ? own : settingsOf(on), own];
  };
  const { built, hints } = stepAfter(ROUNDS, tried.ended, (on, as) => {
    const [settings, own] = inStep(on, as);
    return { ...step.first(settings, own), asked: askedBy(settings) };
  }, (later, on, as) => {
    const [settings, own] = inStep(on, as);
    return { built: step.later(later, settings, own), asked: askedBy(settings) };
  });
  if (built === null) {
    const refused = tried.refusal();
    const hint = hints.get(refused);
    return hint === undefined ? refused : withHint(refused, hint);
  }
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
