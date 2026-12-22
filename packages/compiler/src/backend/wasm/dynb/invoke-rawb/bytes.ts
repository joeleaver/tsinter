/* invokeRaw's BYTES and HANDLE arms (dynb/invoke-raw.ts runs them after num.ts). */
import { BYTES_METHODS, bytesInvoke } from "../../dyn-bytes-invoke.js";
import { dataViewPayloadT } from "../../dyn-typed-ctor.js";
import { DK, DYN_REF } from "../layout.js";
import { DATAVIEW_METHODS, isProtoMethod } from "../names.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeFrame } from "./frame.js";

/** BYTES (its methods, dyn-bytes-invoke.ts; constructor), a node:net
 * HANDLE's members, and the unmodeled-kind fences. */
export function emitBytesAndHandleArms(this: DynBuilder, f: InvokeFrame): void {
  const { method, dynT, c, K, throwNotFn } = f;
  // A name with no arm for one of these kinds stops by name at the end,
  // where the is-not-a-function tail (invokeRaw's end) would be a quiet
  // wrong answer for the names their prototypes really do declare.
  const bytesMethods = this.deps.bytesMethods;
  /** What a DataView, a BYTES value too, answers: a name it does not have
   * is Node's is-not-a-function, and none it has is modeled. In a module
   * with no byte array, sort's stop is catchable. */
  const dataViewStop = (): void => {
    if (bytesMethods !== undefined && !isProtoMethod(method, DATAVIEW_METHODS)) {
      throwNotFn();
    } else if (method === "sort" || method === "toSorted") {
      this.deps.throwError(c, "%Error", "Error", (x) =>
        this.deps.lit(x, `calling '${method}' on a typed array held in a dynamic value is not supported yet`),
      );
      c.refNull(dynT);
    } else {
      this.unmodeledKindFence(c, [DK.BYTES]);
    }
  };
  if (bytesMethods !== undefined && BYTES_METHODS.has(method)) {
    this.arm(c, K, [DK.BYTES], () => {
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refTest(dataViewPayloadT(this));
      c.ifResult(this.dynRef());
      dataViewStop();
      c.else_();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(bytesInvoke(this, bytesMethods, method));
      c.end();
    });
  } else if (method === "sort" || method === "toSorted") {
    // A module with no byte array: only a DataView gets here.
    this.arm(c, K, [DK.BYTES], dataViewStop);
  }
  if (method === "constructor" && this.deps.bytesCtor !== undefined) {
    // Unit I: `a.constructor(...)` on a Uint8Array / Buffer held in
    // a dynamic value — calling the constructor is not modeled (the
    // 32-bit kinds take typedArm's same refusal in prologue.ts); catchable,
    // where the arm below would trap.
    this.arm(c, K, [DK.BYTES], () => {
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "calling 'constructor' on a typed array held in a dynamic value is not supported yet"));
      c.refNull(dynT);
    });
  }
  if (bytesMethods !== undefined) {
    this.arm(c, K, [DK.BYTES], () => {
      if (!isProtoMethod(method, DATAVIEW_METHODS)) {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.refTest(dataViewPayloadT(this));
        c.ifVoid();
        throwNotFn();
        c.return_();
        c.end();
      }
      this.deps.fence(c, (x) => this.deps.lit(x, `calling '${method}' on a typed array held in a dynamic value is not supported yet`));
      c.unreachable();
    });
  }
  const handle = this.deps.handle;
  if (handle !== undefined) {
    // INC-29 U1: a node:net handle's own members (net.ts), or the
    // loud fence for one it does not model.
    this.arm(c, K, [DK.HANDLE], () => {
      const h = handle.invoke(method);
      if (h !== null) {
        c.localGet(0);
        c.localGet(1);
        c.localGet(2);
        c.call(h);
      } else {
        this.handleFence(c, `'${method}'`);
        c.refNull(dynT);
      }
    });
    this.arm(c, K, [DK.BYTES, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.JSVAL]));
  } else {
    this.arm(c, K, [DK.BYTES, DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.HANDLE, DK.JSVAL]));
  }
}
