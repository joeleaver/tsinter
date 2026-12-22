/* A build whose module the backend refuses, built again with less of what
 * generic function values in `any` slots add to it (GH #870,
 * frontend/lowering/calls/generic-any-value.ts). The instance such a slot
 * takes compiles a body no static call reached, and a literal that holds
 * one has a field its static type leaves out, so what refuses may be only
 * those, and a program that never calls the function must build. The
 * lowering gives up what it can refuse itself; this is for what only the
 * backend, or library mode's checks of the lowered module, can. */
import type { GenericGiveUp } from "../frontend/lowering/calls/generic-rounds.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import type { CompileResult } from "./options.js";

/** One build's part in the retry: what it gives up, and what its lowering
 * said of the values. */
export interface GenericAnyRound {
  readonly giveUp: GenericGiveUp;
  lowered(result: LowerResult): void;
}

/** `build`'s result, or, where it fails after a lowering that gave generic
 * functions to `any` slots, that of the first build that succeeds with their
 * instances stopped, then also with their literals built statically. */
export async function withGenericAnyRetry(build: (round: GenericAnyRound) => Promise<CompileResult>): Promise<CompileResult> {
  let values = false;
  const first = await build({ giveUp: "none", lowered: (r) => { values = r.genericAnyValues === true; } });
  if (first.ok || !values) return first;
  for (const giveUp of ["instances", "literals"] as const) {
    const less = await build({ giveUp, lowered: () => {} });
    if (less.ok) return less;
  }
  return first;
}
