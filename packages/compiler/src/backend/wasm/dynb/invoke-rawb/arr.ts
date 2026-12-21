/* invokeRaw's ARR arm and the Array / String fences (dynb/invoke-raw.ts runs them after func.ts). */
import { emitArrInvoke } from "../../dyn-arr-invoke.js";
import { DK } from "../layout.js";
import { ARR_METHODS, STR_UNSUPPORTED } from "../names.js";
import { DYN_ARRAY_UNSUPPORTED } from "../../../../ir/nodes.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeFrame } from "./frame.js";

/** ARR: the Array.prototype methods (dyn-arr-invoke.ts); then the named fences for the
 * Array and String names with no implementation here. */
export function emitArrArms(this: DynBuilder, f: InvokeFrame): void {
  const {
    method, dynT, vecT, concat, c, K, A, N, I, ARGC, OUT, E, R, CB, MSG, S, F0, F1, M, J, B, A2, R2S, argAt,
    bailIfPending, throwUnsupported, loadArr, forLoop,
  } = f;
  if (ARR_METHODS.has(method)) {
    this.arm(c, K, [DK.ARR], () =>
      emitArrInvoke({
        b: this, c, method, dynT, vecT, concat,
        A, N, I, ARGC, OUT, E, R, CB, MSG, S, F0, F1, M, J, B, A2, R2S,
        argAt, bailIfPending, forLoop, loadArr,
      }),
    );
  }

  if (DYN_ARRAY_UNSUPPORTED.has(method)) {
    this.arm(c, K, [DK.ARR], () => throwUnsupported("Array"));
  }
  if (STR_UNSUPPORTED.has(method)) {
    this.arm(c, K, [DK.STR], () => throwUnsupported("String"));
  }
}
