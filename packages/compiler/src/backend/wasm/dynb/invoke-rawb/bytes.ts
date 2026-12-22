/* invokeRaw's BYTES and HANDLE arms (dynb/invoke-raw.ts runs them after num.ts). */
import type { Code } from "../../code.js";
import { DK, BYTES_PAYLOAD_IS_BUFFER } from "../layout.js";
import { bufferToJson, pushIsBuffer } from "../bytes-members.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeFrame } from "./frame.js";

/** BYTES (slice / at, valueOf, toJSON, sort, constructor), a node:net HANDLE's members, and the
 * unmodeled-kind fences. */
export function emitBytesAndHandleArms(this: DynBuilder, f: InvokeFrame): void {
  const { method, dynT, c, K, N, I, E, F0, F1, J, B, bailIfPending, throwNotFn } = f;
  // BYTES, HANDLE and JSVAL boxes are UNCONSTRUCTIBLE on this tier
  // (their producers are libCalls the backend refuses), so their
  // arms cannot be reached — and a trap says so, where the
  // is-not-a-function tail (invokeRaw's end) would be a quiet wrong answer for
  // the names their prototypes really do declare.
  const bytesMethods = this.deps.bytesMethods;
  if (bytesMethods !== undefined && (method === "slice" || method === "at")) {
    // INC-29 U1: Buffer.prototype.slice (a VIEW: adjustOffset's
    // clamps, the bytes shared) or TypedArray.prototype.slice (a
    // copy) by the payload's Buffer flag, and
    // TypedArray.prototype.at. Index arguments are numbers (idxArg
    // fences any other kind, loudly).
    this.arm(c, K, [DK.BYTES], () => {
      const bt = this.deps.bytesTypeU8();
      const bufT = bytesMethods.bufType();
      const bytes = (x: Code): void => this.bytesPayloadBytes(x, (y) => y.localGet(0));
      this.bytesLenI32(c, bytes);
      c.localSet(N);
      c.localGet(1);
      c.i32Const(0);
      c.f64Const(0);
      c.f64Const(0);
      c.f64Const(0);
      c.localGet(2);
      c.call(this.idxArg());
      c.localSet(F0);
      bailIfPending();
      if (method === "at") {
        c.localGet(F0);
        c.f64Const(0);
        c.f64Lt();
        c.ifVoid();
        c.localGet(N);
        c.f64ConvertI32U();
        c.localGet(F0);
        c.f64Add();
        c.localSet(F0);
        c.end();
        c.localGet(F0);
        c.f64Const(0);
        c.f64Lt();
        c.localGet(F0);
        c.localGet(N);
        c.f64ConvertI32U();
        c.f64Ge();
        c.i32Or();
        c.ifVoid();
        c.globalGet(this.undefinedGlobal());
        c.return_();
        c.end();
        this.boxNum(c, (x) => {
          bytes(x);
          x.localGet(F0);
          x.call(this.deps.bytesGet());
        });
        return;
      }
      c.localGet(1);
      c.i32Const(1);
      c.localGet(N);
      c.f64ConvertI32U();
      c.localGet(N);
      c.f64ConvertI32U();
      c.f64Const(0);
      c.localGet(2);
      c.call(this.idxArg());
      c.localSet(F1);
      bailIfPending();
      c.localGet(F0);
      c.localGet(N);
      c.call(this.relIdx());
      c.localSet(I);
      c.localGet(F1);
      c.localGet(N);
      c.call(this.relIdx());
      c.localSet(J);
      c.localGet(J);
      c.localGet(I);
      c.i32Sub();
      c.localTee(B);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(B);
      c.end();
      this.bytesPayload(c, (x) => x.localGet(0));
      c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
      c.ifResult(this.dynRef());
      // A Buffer: the view.
      this.boxBytes(c, (x) => {
        this.pushNewBytesPayload(
          x,
          (y) => {
            bytes(y);
            y.structGet(bt, 0);
            bytes(y);
            y.structGet(bt, 1);
            y.localGet(I);
            y.i32Add();
            y.localGet(B);
            y.structNew(bt);
          },
          (y) => y.i32Const(1),
        );
      });
      c.else_();
      // No Buffer flag: a Uint8Array, so TypedArray.prototype.slice,
      // a copy. A Buffer that crossed the generic path is a
      // Uint8Array on this side (SEMANTICS.md S037), so it slices as
      // one too — a copy where Node's Buffer slice is a view (S037's
      // INC-29 U1 amendment registers it).
      this.boxBytes(c, (x) => {
        this.pushNewBytesPayload(
          x,
          (y) => {
            y.localGet(B);
            y.arrayNewDefault(bufT);
            y.refAsNonNull();
            y.i32Const(0);
            y.localGet(B);
            y.structNew(bt);
          },
          (y) => y.i32Const(0),
        );
      });
      c.localTee(E);
      this.bytesPayloadBytes(c, (x) => x.localGet(E));
      c.structGet(bt, 0);
      c.i32Const(0);
      bytes(c);
      c.structGet(bt, 0);
      bytes(c);
      c.structGet(bt, 1);
      c.localGet(I);
      c.i32Add();
      c.localGet(B);
      c.arrayCopy(bufT, bufT);
      c.end();
    });
  }
  if (method === "valueOf") this.arm(c, K, [DK.BYTES], () => c.localGet(0));
  if (method === "toJSON") {
    // Buffer.prototype.toJSON; no other byte array has one.
    this.arm(c, K, [DK.BYTES], () => {
      pushIsBuffer(this, c, 0);
      c.ifResult(this.dynRef());
      c.localGet(0);
      c.call(bufferToJson(this));
      c.else_();
      throwNotFn();
      c.end();
    });
  }
  if (method === "sort" || method === "toSorted") {
    // Sorting a typed array through a dynamic value, where the static
    // lowering's element type is out of reach.
    this.arm(c, K, [DK.BYTES], () => {
      this.deps.throwError(c, "%Error", "Error", (x) =>
        this.deps.lit(x, `calling '${method}' on a typed array held in a dynamic value is not supported yet`),
      );
      c.refNull(dynT);
    });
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
