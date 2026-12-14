/* DcBuilder part: the traced bodies runStores runs: traceSync's,
 * traceCallback's and its wrapped callback's, and tracePromise's with
 * its resolve and reject handlers.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { Code } from "../code.js";
import { DK } from "../dynb/layout.js";
import { I32 } from "../module.js";
import { EV_END, EV_ASYNC_START, EV_ASYNC_END, EV_ERROR, B_TC, B_FN, B_CTX, B_THIS, B_ARGS } from "./layout.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcTraceBodiesPart = {
  /** traceSync's body. */
  syncBody(): number {
    return this.def("syncBody", [this.bodyRef()], [this.dynRef], (c, local) => {
      const bodyT = this.bodyT();
      const TC = local(I32);
      const CTX = local(this.dynRef);
      const R = local(this.dynRef);
      c.localGet(0);
      c.structGet(bodyT, B_TC);
      c.localSet(TC);
      c.localGet(0);
      c.structGet(bodyT, B_CTX);
      c.localSet(CTX);
      c.localGet(0);
      c.structGet(bodyT, B_FN);
      c.localGet(0);
      c.structGet(bodyT, B_THIS);
      c.localGet(0);
      c.structGet(bodyT, B_ARGS);
      c.call(this.apply());
      c.localSet(R);
      this.pending(c);
      c.i32Eqz();
      c.ifVoid();
      // context.result = result (still inside the try).
      c.localGet(CTX);
      this.deps.lit(c, "result");
      c.localGet(R);
      c.call(this.dyn.keySet());
      c.end();
      this.pending(c);
      c.ifVoid();
      c.localGet(TC);
      c.localGet(CTX);
      c.call(this.catchPath());
      this.nullDyn(c);
      c.return_();
      c.end();
      this.tcCh(c, TC, EV_END);
      c.localGet(CTX);
      c.call(this.publish());
      c.localGet(R);
    });
  },

  /** traceCallback's body. */
  callbackBody(): number {
    return this.def("callbackBody", [this.bodyRef()], [this.dynRef], (c, local) => {
      const bodyT = this.bodyT();
      const TC = local(I32);
      const CTX = local(this.dynRef);
      const R = local(this.dynRef);
      c.localGet(0);
      c.structGet(bodyT, B_TC);
      c.localSet(TC);
      c.localGet(0);
      c.structGet(bodyT, B_CTX);
      c.localSet(CTX);
      c.localGet(0);
      c.structGet(bodyT, B_FN);
      c.localGet(0);
      c.structGet(bodyT, B_THIS);
      c.localGet(0);
      c.structGet(bodyT, B_ARGS);
      c.call(this.apply());
      c.localSet(R);
      this.pending(c);
      c.ifVoid();
      c.localGet(TC);
      c.localGet(CTX);
      c.call(this.catchPath());
      this.nullDyn(c);
      c.return_();
      c.end();
      this.tcCh(c, TC, EV_END);
      c.localGet(CTX);
      c.call(this.publish());
      c.localGet(R);
    });
  },

  /** wrappedCallback's inner body: the original callback with the
   * wrapper's own this and arguments, then asyncEnd (finally). */
  wrappedBody(): number {
    return this.def("wrappedBody", [this.bodyRef()], [this.dynRef], (c, local) => {
      const bodyT = this.bodyT();
      const TC = local(I32);
      const R = local(this.dynRef);
      c.localGet(0);
      c.structGet(bodyT, B_TC);
      c.localSet(TC);
      c.localGet(0);
      c.structGet(bodyT, B_FN);
      c.localGet(0);
      c.structGet(bodyT, B_THIS);
      c.localGet(0);
      c.structGet(bodyT, B_ARGS);
      c.call(this.apply());
      c.localSet(R);
      this.tcCh(c, TC, EV_ASYNC_END);
      c.localGet(0);
      c.structGet(bodyT, B_CTX);
      c.call(this.publishKeeping());
      c.localGet(R);
    });
  },

  /** A fulfilled promise of a dyn value, boxed (PromiseResolve of a
   * non-promise). */
  resolvedBox(c: Code, valueLocal: number, promLocal: number): void {
    c.call(this.deps.mint());
    c.localTee(promLocal);
    c.i32Const(this.deps.excRef);
    c.f64Const(0);
    c.localGet(valueLocal);
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.deps.settle());
    c.i32Const(DK.PROMISE);
    c.f64Const(0);
    c.localGet(promLocal);
    c.structNew(this.dyn.dynT());
  },

  /** Named fence: an object with a callable `then` where Node adopts. */
  thenableFence(c: Code, valueLocal: number, mLocal: number, message: string): void {
    this.kindOf(c, valueLocal);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    this.dyn.objPayload(c, (x) => x.localGet(valueLocal));
    this.deps.lit(c, "then");
    c.call(this.dyn.objGet());
    c.localTee(mLocal);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    this.kindOf(c, mLocal);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, message));
    this.nullDyn(c);
    c.return_();
    c.end();
    c.end();
    c.end();
  },

  /** tracePromise's body: the traced call, a non-promise resolved,
   * `.then(resolve, reject)` through the dyn reaction trio, end (finally).
   * Answers the derived PROMISE box. */
  promiseBody(): number {
    return this.def("promiseBody", [this.bodyRef()], [this.dynRef], (c, local) => {
      const bodyT = this.bodyT();
      const TC = local(I32);
      const CTX = local(this.dynRef);
      const R = local(this.dynRef);
      const M = local(this.dynRef);
      const P = local(this.deps.promRef());
      const H = local(this.vecRef);
      const D = local(this.dynRef);
      const env = this.tpEnv();
      c.localGet(0);
      c.structGet(bodyT, B_TC);
      c.localSet(TC);
      c.localGet(0);
      c.structGet(bodyT, B_CTX);
      c.localSet(CTX);
      c.localGet(0);
      c.structGet(bodyT, B_FN);
      c.localGet(0);
      c.structGet(bodyT, B_THIS);
      c.localGet(0);
      c.structGet(bodyT, B_ARGS);
      c.call(this.apply());
      c.localSet(R);
      this.pending(c);
      c.ifVoid();
      c.localGet(TC);
      c.localGet(CTX);
      c.call(this.catchPath());
      this.nullDyn(c);
      c.return_();
      c.end();
      this.kindOf(c, R);
      c.i32Const(DK.PROMISE);
      c.i32Ne();
      c.ifVoid();
      this.thenableFence(c, R, M, "tracePromise over a function returning a non-promise thenable is not supported yet");
      this.resolvedBox(c, R, P);
      c.localSet(R);
      c.end();
      // PromisePrototypeThen(promise, resolve, reject)
      this.newVec(c);
      c.localSet(H);
      for (const which of ["tpResolve", "tpReject"] as const) {
        c.localGet(H);
        this.dyn.boxFn(
          c,
          (x) => {
            x.localGet(TC);
            x.localGet(CTX);
            x.structNew(env);
          },
          (x) => x.refFunc(which === "tpResolve" ? this.tpResolve() : this.tpReject()),
          -1,
          (x) => this.deps.lit(x, which === "tpResolve" ? "resolve" : "reject"),
          1,
        );
        c.call(this.deps.vecPush());
      }
      c.localGet(R);
      c.localGet(H);
      c.i32Const(this.deps.thenMode);
      c.call(this.deps.thenGo());
      c.localSet(D);
      this.tcCh(c, TC, EV_END);
      c.localGet(CTX);
      c.call(this.publish());
      c.localGet(D);
    });
  },

  tpEnv(): number {
    return this.thunkEnv("tp", [I32, this.dynRef]);
  },

  /** tracePromise's `resolve(result)` handler (a native FUNC thunk). */
  tpResolve(): number {
    return this.defTyped("tpResolve", this.dyn.thunkSig(), 2, (c, local) => {
      const env = this.tpEnv();
      const TC = local(I32);
      const CTX = local(this.dynRef);
      const V = local(this.dynRef);
      c.localGet(0);
      c.refCast(env);
      c.structGet(env, 0);
      c.localSet(TC);
      c.localGet(0);
      c.refCast(env);
      c.structGet(env, 1);
      c.localSet(CTX);
      this.argAt(c, 1, 0);
      c.localSet(V);
      c.localGet(CTX);
      this.deps.lit(c, "result");
      c.localGet(V);
      c.call(this.dyn.keySet());
      this.returnIfPending(c, (x) => this.nullDyn(x));
      this.tcCh(c, TC, EV_ASYNC_START);
      c.localGet(CTX);
      c.call(this.publish());
      this.tcCh(c, TC, EV_ASYNC_END);
      c.localGet(CTX);
      c.call(this.publish());
      c.localGet(V);
    });
  },

  /** tracePromise's `reject(err)` handler: answers PromiseReject(err). */
  tpReject(): number {
    return this.defTyped("tpReject", this.dyn.thunkSig(), 2, (c, local) => {
      const env = this.tpEnv();
      const TC = local(I32);
      const CTX = local(this.dynRef);
      const V = local(this.dynRef);
      const P = local(this.deps.promRef());
      c.localGet(0);
      c.refCast(env);
      c.structGet(env, 0);
      c.localSet(TC);
      c.localGet(0);
      c.refCast(env);
      c.structGet(env, 1);
      c.localSet(CTX);
      this.argAt(c, 1, 0);
      c.localSet(V);
      c.localGet(CTX);
      this.deps.lit(c, "error");
      c.localGet(V);
      c.call(this.dyn.keySet());
      this.returnIfPending(c, (x) => this.nullDyn(x));
      for (const ev of [EV_ERROR, EV_ASYNC_START, EV_ASYNC_END]) {
        this.tcCh(c, TC, ev);
        c.localGet(CTX);
        c.call(this.publish());
      }
      c.call(this.deps.mint());
      c.localTee(P);
      c.i32Const(this.deps.excRef);
      c.f64Const(0);
      c.localGet(V);
      c.i32Const(-1);
      c.i32Const(2);
      c.call(this.deps.settle());
      c.i32Const(DK.PROMISE);
      c.f64Const(0);
      c.localGet(P);
      c.structNew(this.dyn.dynT());
    });
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    syncBody: (typeof dcTraceBodiesPart)["syncBody"];
    callbackBody: (typeof dcTraceBodiesPart)["callbackBody"];
    wrappedBody: (typeof dcTraceBodiesPart)["wrappedBody"];
    resolvedBox: (typeof dcTraceBodiesPart)["resolvedBox"];
    thenableFence: (typeof dcTraceBodiesPart)["thenableFence"];
    promiseBody: (typeof dcTraceBodiesPart)["promiseBody"];
    tpEnv: (typeof dcTraceBodiesPart)["tpEnv"];
    tpResolve: (typeof dcTraceBodiesPart)["tpResolve"];
    tpReject: (typeof dcTraceBodiesPart)["tpReject"];
  }
}
