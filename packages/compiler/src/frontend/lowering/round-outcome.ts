/* What a round of a refused program's lowering came to, and which later one
 * would only come to the same (lowering-rounds.ts, "WHAT IS LEFT OUT"). */
import type { LowerResult } from "./lower-api.js";
import type { Round, Switch } from "./lowering-rounds.js";

/** A round that ran to its end: its lowering, and what that asked for and did
 * not have. */
export interface Ended {
  readonly on: Round;
  readonly result: LowerResult;
  readonly asked: ReadonlySet<Switch>;
  /** The new forms it had on that changed nothing in it; left out: not known of
   * any. */
  readonly idle?: ReadonlySet<Switch>;
}

/** Does the lowering hold an internal error? */
export const broken = (r: LowerResult): boolean => r.diagnostics.some((d) => d.code === "SC9001");

/** Would the round `on` lower the program as `earlier` did? */
export const repeats = (earlier: Ended, on: Round): boolean =>
  !broken(earlier.result) && earlier.on.every((s) => on.includes(s) || earlier.idle?.has(s) === true) && !on.some((s) => !earlier.on.includes(s) && earlier.asked.has(s));
