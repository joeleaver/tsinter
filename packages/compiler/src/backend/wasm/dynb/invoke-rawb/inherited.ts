/* invokeRaw's last arms (dynb/invoke-raw.ts runs them after bytes.ts, before its closing
 * is-not-a-function). */
import { DK, DYN_KIND } from "../layout.js";
import { FN_METHODS } from "../names.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeProtoFrame } from "./frame.js";

/** The names every remaining kind inherits: Object.prototype's, and a FUNC's own
 * member once the object model is live. */
export function emitInheritedArms(this: DynBuilder, o: InvokeProtoFrame): void {
  const { method, dynT, c, K, R, M, bailIfPending, throwNotFn, objProtoCall, objProto } = o;
  // Board #191: the Object.prototype names every remaining kind
  // inherits (OBJ answered them in its own arm).
  if (objProto && method !== "toLocaleString" && method !== "toString") {
    this.arm(c, K, [DK.NUM, DK.BOOL, DK.STR, DK.ARR, DK.FUNC, DK.PROMISE], objProtoCall);
  }

  // String.prototype.toString / Boolean.prototype.toString: the value's text.
  if (method === "toString") {
    this.arm(c, K, [DK.STR, DK.BOOL], () => {
      this.boxStr(c, (x) => {
        x.localGet(0);
        x.call(this.toStr());
      });
    });
  }

  // Units U3 + U4: a FUNC's own member (an ES5 constructor's static,
  // the Object value's non-enumerable statics) called with `this`
  // bound to the function.
  if (this.objModelLive && !FN_METHODS.has(method)) {
    this.arm(c, K, [DK.FUNC], () => {
      c.localGet(0);
      this.deps.lit(c, method);
      c.i32Const(0);
      c.call(this.keyGet());
      c.localSet(M);
      bailIfPending();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.call(this.thisPush());
      c.localGet(M);
      c.localGet(1);
      c.localGet(2);
      c.call(this.callFn());
      c.localSet(R);
      c.call(this.thisPop());
      c.localGet(R);
      c.return_();
      c.end();
      throwNotFn();
    });
  }
}
