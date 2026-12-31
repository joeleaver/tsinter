/* The step after the last round of a walk, over the rounds (lowering-rounds.ts,
 * "AFTER THE LAST ROUND"). What it lowers in one round: last-step.ts. */
import { lowerAgain } from "../lib-host.js";
import type { Stepped } from "./last-step.js";
import type { LowerResult } from "./lower-api.js";
import type { Round, RoundSettings, Switch } from "./lowering-rounds.js";
import type { FamilyChoice } from "./record-family-choice.js";
import { type Ended, repeats } from "./round-outcome.js";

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

/** The step after the last round. `ended`: Tried.ended
 * (lowering-rounds.ts). The first
 * module, or, by the round's refusal, what the step adds to it, or what is
 * left of it where that alone loses a value. */
export function stepAfter(rounds: readonly Round[], ended: readonly (Ended | undefined)[], run: RunStep, runLater: RunLater): StepsMade {
  const made: (Ended & { readonly later: FamilyChoice | null })[] = [];
  const askedIn = (on: Round, ...sets: readonly ReadonlySet<Switch>[]): Set<Switch> => new Set(sets.flatMap((s) => [...s]).filter((s) => !on.includes(s)));
  /** What was idle in both. */
  const idleIn = (a: Pick<Ended, "idle">, b: Pick<Ended, "idle">): Set<Switch> => new Set([...(a.idle ?? [])].filter((s) => b.idle?.has(s) === true));
  const hints = new Map<LowerResult, string>();
  const refusals = new Map<LowerResult, string>();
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

/** All that the steps lower. */
export interface AllSteps extends StepLowerings {
  /** The step with the overloaded members of literals, or null: there are none. */
  readonly withLiterals?: () => StepLowerings | null;
}
