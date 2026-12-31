/* A round lowered once more, with what its module gets wrong put right.
 *
 * Some wrong answers show only in a finished lowering, and a program can be
 * right because of one. So a correction never comes first: a program is lowered
 * as before there was the correction, to the byte, and that lowering notes what
 * it gets wrong. The round it built in is then lowered a second time with ALL
 * corrections on, and that one is used only if it stands for the first
 * (stands-for.ts). THERE IS AT MOST ONE such lowering for a program, whatever
 * number of places there are and of corrections: what cannot be put right is
 * told beforehand, by the place, and left out. Where the second is not used the
 * first is the answer, with its wrong answers, and LowerResult.droppedDefaults
 * says why.
 *
 * Both have to build too. The driver sees to that, and else builds the first
 * (LowerResult.uncorrected, driver/corrected-build.ts).
 *
 * This is no lift: a lift is for a program that is refused. It comes after the
 * rounds and the walks of lowering-rounds.ts are done, on the round that is
 * their answer, with that round's switches. So no refused round is lowered twice
 * for it, and what the first asked for is what counts.
 *
 * The other second lowerings are choices within a round (lowering-choice.ts,
 * keep-default.ts, calls/generic-lowering.ts). Both lowerings here make them all
 * anew, each against its own baseline, and have to end with the same ones. */
import { lowerAgain } from "../lib-host.js";
import { hostNames } from "./ambient-union-rounds.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { differs } from "./stands-for.js";

/** Has `r` a module with something that another lowering puts right? */
const wantsCorrection = (r: LowerResult): boolean => r.module !== null && r.droppedDefaults?.some((d) => d.curable) === true;

/** `first`, or the same round lowered by `lower` with the corrections on. */
export function corrected(options: LowerOptions, first: LowerResult, lower: () => LowerResult): LowerResult {
  // (Coverage only reports what is refused, and nothing is refused for this.)
  if (options.coverage === true || !wantsCorrection(first)) return first;
  let why: string | null = null;
  const names = hostNames();
  const second = lowerAgain(() => {
    try {
      const result = lower();
      why = hostNames() === names ? differs(options, first, result) : "it imports another host function";
      return why === null ? result : null;
    } catch (e) {
      // Whatever it died of, the program has its first lowering.
      why = `it threw: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    }
  });
  if (second === null) {
    const droppedDefaults = first.droppedDefaults!.map((d) => (d.curable ? { ...d, why: `the lowering that keeps it is not used: ${why}` } : d));
    return { ...first, droppedDefaults };
  }
  // What the rounds say of the first holds for its round.
  const { nextRound, refusedBefore, lift } = first;
  return {
    ...second,
    uncorrected: first,
    ...(nextRound !== undefined ? { nextRound } : {}),
    ...(refusedBefore !== undefined ? { refusedBefore } : {}),
    ...(lift !== undefined ? { lift } : {}),
  };
}
