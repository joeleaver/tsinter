/* A build whose module the backend refuses, built once more with every
 * generic function value an `any` slot holds stopped (GH #870,
 * frontend/lowering/calls/generic-any-value.ts). The instance such a slot
 * takes compiles a body no static call reached, so what refuses may be only
 * that body, and a program that never calls the function must build. The
 * lowering stops what it can refuse itself; this is for what only the
 * backend, or library mode's checks of the lowered module, can. */
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import type { CompileResult } from "./options.js";

/** One build's part in the retry: whether it stops the values, and what its
 * lowering said of them. */
export interface GenericAnyRound {
  readonly stop: boolean;
  lowered(result: LowerResult): void;
}

/** `build`'s result, or, where it fails after a lowering that gave generic
 * functions to `any` slots, that of a build with them stopped if it
 * succeeds. */
export async function withGenericAnyRetry(build: (round: GenericAnyRound) => Promise<CompileResult>): Promise<CompileResult> {
  let values = false;
  const first = await build({ stop: false, lowered: (r) => { values = r.genericAnyValues === true; } });
  if (first.ok || !values) return first;
  const stopped = await build({ stop: true, lowered: () => {} });
  return stopped.ok ? stopped : first;
}
