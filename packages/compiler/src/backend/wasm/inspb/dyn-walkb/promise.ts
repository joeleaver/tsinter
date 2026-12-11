/* dynV's PROMISE arm (inspb/dyn-walk.ts runs it after func.ts). */
import { DK } from "../../dynb/layout.js";
import type { InspectBuilder } from "../../inspect.js";
import type { DynWalkFrame } from "./frame.js";

/** PROMISE: refused by name. */
export function emitPromiseArm(this: InspectBuilder, f: DynWalkFrame): void {
  const { c, strT, K } = f;
  this.kindArm(c, K, [DK.PROMISE], () => {
    // Node renders Promise { <pending> } / Promise { value }. The
    // settled-value rendering would have to re-enter this walker
    // through the promise representation's payload, and the frontend
    // has no type for what comes out; fence loudly instead of a
    // silent-wrong shape (S030, the handle stance).
    c.call(this.reset());
    this.deps.fence(c, (x) =>
      this.deps.lit(x, "util.inspect of a promise value is not supported yet"));
    c.refNull(strT);
    c.return_();
  });
}
