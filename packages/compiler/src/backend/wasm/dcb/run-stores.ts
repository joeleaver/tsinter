/* DcBuilder part: runStores (the wrapStoreRun chain over a channel's
 * bound stores), the innermost body's dispatch, and what the traced
 * bodies share: a tracing event's channel, the default context and
 * the catch path.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { Code } from "../code.js";
import { DK } from "../dynb/layout.js";
import { I32 } from "../module.js";
import {
  EV_END,
  EV_ERROR,
  CH_ACTIVE,
  CH_SIDS,
  CH_SFNS,
  B_OP,
  B_FN,
  B_THIS,
  B_ARGS,
  OP_SYNC,
  OP_PROMISE,
  OP_CALLBACK,
  OP_WRAPPED,
} from "./layout.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcRunStoresPart = {
  /* ── runStores ────────────────────────────────────────────────────── */

  newBody(c: Code, op: number, push: { tc?: (c: Code) => void; fn?: (c: Code) => void; ctx?: (c: Code) => void; self?: (c: Code) => void; args?: (c: Code) => void }): void {
    c.i32Const(op);
    if (push.tc) push.tc(c);
    else c.i32Const(-1);
    for (const p of [push.fn, push.ctx, push.self]) {
      if (p) p(c);
      else this.undef(c);
    }
    if (push.args) push.args(c);
    else this.newVec(c);
    c.structNew(this.bodyT());
  },

  /** %w.dc.runStores(i, data, body) → dyn — Channel.runStores /
   * ActiveChannel.runStores over the bound stores read at entry. */
  runStores(): number {
    return this.def("runStores", [I32, this.dynRef, this.bodyRef()], [this.dynRef], (c, local) => {
      const chanT = this.chanT();
      const CH = local(this.chanRef());
      c.localGet(0);
      c.call(this.chanAt());
      c.localTee(CH);
      c.structGet(chanT, CH_ACTIVE);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(2);
      c.call(this.runBody());
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.localGet(CH);
      c.structGet(chanT, CH_SIDS);
      c.localGet(CH);
      c.structGet(chanT, CH_SFNS);
      c.localGet(CH);
      c.structGet(chanT, CH_SIDS);
      c.arrayLen();
      c.localGet(2);
      c.call(this.runStoresAt());
    });
  },

  /** %w.dc.runStoresAt(i, data, ids, fns, k, body) — the wrapStoreRun
   * chain: entry k-1 is the outermost remaining store; k == 0 is
   * `run`'s own body (publish, then the body). */
  runStoresAt(): number {
    return this.def(
      "runStoresAt",
      [I32, this.dynRef, this.i32ArrRef(), this.dynBufRef(), I32, this.bodyRef()],
      [this.dynRef],
      (c, local) => {
        const CHI = 0, DATA = 1, IDS = 2, FNS = 3, K = 4, BODY = 5;
        const ID = local(I32);
        const TF = local(this.dynRef);
        const CTX = local(this.dynRef);
        const PRIOR = local(this.dynRef);
        const ARGS = local(this.vecRef);
        const R = local(this.dynRef);
        const next = (x: Code): void => {
          x.localGet(CHI);
          x.localGet(DATA);
          x.localGet(IDS);
          x.localGet(FNS);
          x.localGet(K);
          x.i32Const(1);
          x.i32Sub();
          x.localGet(BODY);
          x.call(this.runStoresAt());
        };
        c.localGet(K);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(CHI);
        c.localGet(DATA);
        c.call(this.publish());
        c.localGet(BODY);
        c.call(this.runBody());
        c.return_();
        c.end();
        c.localGet(IDS);
        c.localGet(K);
        c.i32Const(1);
        c.i32Sub();
        c.arrayGet(this.i32ArrT());
        c.localSet(ID);
        c.localGet(FNS);
        c.localGet(K);
        c.i32Const(1);
        c.i32Sub();
        c.arrayGet(this.dynBufT());
        c.localSet(TF);
        // transform = defaultTransform when absent (undefined).
        this.kindOf(c, TF);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.ifVoid();
        c.localGet(DATA);
        c.localSet(CTX);
        c.else_();
        this.newVec(c);
        c.localSet(ARGS);
        c.localGet(ARGS);
        c.localGet(DATA);
        c.call(this.deps.vecPush());
        this.callPlain(c, TF, ARGS, "transform");
        c.localSet(CTX);
        this.pending(c);
        c.ifVoid();
        // A throwing transform: re-raised from a nextTick, and the run
        // continues WITHOUT this store (`return next()`).
        c.call(this.deferUncaught());
        next(c);
        c.return_();
        c.end();
        c.end();
        // store.run(context, next)
        c.localGet(ID);
        c.call(this.alsGetI());
        c.localTee(PRIOR);
        c.localGet(CTX);
        c.call(this.dyn.sameValueDyn());
        c.ifVoid();
        next(c);
        c.return_();
        c.end();
        c.localGet(ID);
        c.localGet(CTX);
        c.call(this.alsEnterWithI());
        next(c);
        c.localSet(R);
        c.localGet(ID);
        c.localGet(PRIOR);
        c.call(this.alsEnterWithI());
        c.localGet(R);
      },
    );
  },

  /** %w.dc.runBody(body) → dyn — the innermost closure. */
  runBody(): number {
    return this.def("runBody", [this.bodyRef()], [this.dynRef], (c) => {
      const bodyT = this.bodyT();
      const arm = (op: number, fn: () => number): void => {
        c.localGet(0);
        c.structGet(bodyT, B_OP);
        c.i32Const(op);
        c.i32Eq();
        c.ifVoid();
        c.localGet(0);
        c.call(fn());
        c.return_();
        c.end();
      };
      arm(OP_SYNC, () => this.syncBody());
      arm(OP_PROMISE, () => this.promiseBody());
      arm(OP_CALLBACK, () => this.callbackBody());
      arm(OP_WRAPPED, () => this.wrappedBody());
      c.localGet(0);
      c.structGet(bodyT, B_FN);
      c.localGet(0);
      c.structGet(bodyT, B_THIS);
      c.localGet(0);
      c.structGet(bodyT, B_ARGS);
      c.call(this.apply());
    });
  },

  /** Channel index of event `ev` of the tracing channel in `tcLocal`
   * (an index into the tracing registry). */
  tcCh(c: Code, tcLocal: number, ev: number): void {
    c.globalGet(this.tcsG());
    c.localGet(tcLocal);
    c.arrayGet(this.tcArrT());
    c.structGet(this.tcT(), ev);
  },

  /** `context = {}`: an undefined context argument takes the default
   * (a fresh plain object), as a JS default parameter does. */
  defaultCtx(c: Code, local: number): void {
    this.kindOf(c, local);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    this.dyn.boxObj(c, (x) => this.dyn.pushNewObj(x, false));
    c.localSet(local);
    c.end();
  },

  /** The shared `catch (err) { context.error = err; error.publish(context);
   * throw err; } finally { end.publish(context); }` over a PENDING
   * exception. Leaves the (re-raised) exception pending. A context that
   * cannot take the `error` property throws that TypeError out of the
   * catch instead, end still publishing. */
  catchPath(): number {
    return this.def("catchPath", [I32, this.dynRef], [], (c, local) => {
      const TC = 0, CTX = 1;
      const ERR = local(this.dynRef);
      const S = local(this.snapRef());
      const S2 = local(this.snapRef());
      c.call(this.deps.cellToDyn());
      c.localSet(ERR);
      this.snap(c);
      c.localSet(S);
      c.localGet(CTX);
      this.deps.lit(c, "error");
      c.localGet(ERR);
      c.call(this.dyn.keySet());
      this.pending(c);
      c.ifVoid();
      this.snap(c);
      c.localSet(S2);
      this.tcCh(c, TC, EV_END);
      c.localGet(CTX);
      c.call(this.publish());
      this.restore(c, S2);
      c.return_();
      c.end();
      this.tcCh(c, TC, EV_ERROR);
      c.localGet(CTX);
      c.call(this.publish());
      this.tcCh(c, TC, EV_END);
      c.localGet(CTX);
      c.call(this.publish());
      this.restore(c, S);
    });
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    newBody: (typeof dcRunStoresPart)["newBody"];
    runStores: (typeof dcRunStoresPart)["runStores"];
    runStoresAt: (typeof dcRunStoresPart)["runStoresAt"];
    runBody: (typeof dcRunStoresPart)["runBody"];
    tcCh: (typeof dcRunStoresPart)["tcCh"];
    defaultCtx: (typeof dcRunStoresPart)["defaultCtx"];
    catchPath: (typeof dcRunStoresPart)["catchPath"];
  }
}
