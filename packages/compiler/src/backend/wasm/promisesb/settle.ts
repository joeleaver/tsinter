/* PromiseBuilder part: settling a promise (first settle wins, the
 * waiters move to the queue, a rejection joins the ledger), copying
 * one promise's outcome into another, and the prologue and epilogue
 * hooks the emitter's finalization puts around settle and subscribe.
 *
 * Installed on PromiseBuilder.prototype by installPart (promises.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import {
  PROM_STATE,
  PROM_KIND,
  PROM_F64,
  PROM_REF,
  P_WAIT_HEAD,
  P_WAIT_TAIL,
  P_NEXT,
  PROM_PRE,
  W_NEXT,
} from "./fields.js";
import type { PromiseBuilder } from "../promises.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const promiseSettlePart = {
  /** %w.async.settleFrom(dst, src) — copy a settled promise's WHOLE
   * outcome (payload triple and state alike) into `dst`. Both combinators
   * settle their result this way on a rejection, and race does it on a
   * fulfilment too whenever no payload conversion is needed;
   * first-settle-wins needs no guard of its own because settle already
   * ignores a non-pending destination. */
  settleFrom(): number {
    return this.cached("settleFrom", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.promRef(), this.promRef()], []),
        "%w.async.settleFrom",
      );
      const settle = this.settle();
      const c = new Code();
      const DST = 0, SRC = 1;
      c.localGet(DST);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_KIND);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_F64);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_REF);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_PRE);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_STATE);
      c.call(settle);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.async.settle(p, kind, f64, ref, pre, state) — FIRST SETTLE WINS: a
   * second call on the same promise is a no-op (JS's resolve/reject
   * idempotence). `state` is 1 (fulfilled) or 2 (rejected); a rejection
   * additionally joins the ledger. The parked waiters move to the
   * microtask queue's TAIL with their order preserved. */
  settle(): number {
    return this.cached("settle", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.promRef(), I32, F64, this.deps.anyRef, I32, I32], []),
        "%w.async.settle",
      );
      const q = this.q();
      const led = this.led();
      const c = new Code();
      const P = 0, KIND = 1, VAL = 2, REF = 3, PRE = 4, STATE = 5;
      c.localGet(P);
      c.structGet(this.promT, PROM_STATE);
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(P);
      c.localGet(KIND);
      c.structSet(this.promT, PROM_KIND);
      c.localGet(P);
      c.localGet(VAL);
      c.structSet(this.promT, PROM_F64);
      c.localGet(P);
      c.localGet(REF);
      c.structSet(this.promT, PROM_REF);
      c.localGet(P);
      c.localGet(PRE);
      c.structSet(this.promT, PROM_PRE);
      c.localGet(P);
      c.localGet(STATE);
      c.structSet(this.promT, PROM_STATE);
      // A rejection is maybe-unhandled until something observes it.
      c.localGet(STATE);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.globalGet(led.tail);
      c.refIsNull();
      c.ifVoid();
      c.localGet(P);
      c.globalSet(led.head);
      c.else_();
      c.globalGet(led.tail);
      c.localGet(P);
      c.structSet(this.promT, P_NEXT);
      c.end();
      c.localGet(P);
      c.globalSet(led.tail);
      // Board #139 (INC-26 B1): a rejection joining the ledger is term
      // (ii) of reportInvoked()'s fixed-point loop condition (design-139-
      // v2 §B) — bump the generation counter, but ONLY for a module that
      // will ever call reportInvoked() at all (deps.needsListenerLoopTerm,
      // a TypeScript-level BUILD-TIME check, same discipline as
      // needsRejectionHandled just below): settle() is called by EVERY
      // rejection, listener or not, so an unconditional increment here
      // would move settle()'s own bytecode for every module that ever
      // rejects a promise, breaking §C's byte-identity guarantee for the
      // common (no listener) case.
      if (this.deps.needsListenerLoopTerm()) {
        c.globalGet(this.ledgerGenerationGlobal());
        c.i32Const(1);
        c.i32Add();
        c.globalSet(this.ledgerGenerationGlobal());
      }
      c.end();
      // Splice the whole waiter list onto the queue in one go — order
      // preserved, which is what makes two frames awaiting one promise
      // resume in subscription order.
      c.localGet(P);
      c.structGet(this.promT, P_WAIT_HEAD);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(q.tail);
      c.refIsNull();
      c.ifVoid();
      c.localGet(P);
      c.structGet(this.promT, P_WAIT_HEAD);
      c.globalSet(q.head);
      c.else_();
      c.globalGet(q.tail);
      c.localGet(P);
      c.structGet(this.promT, P_WAIT_HEAD);
      c.structSet(this.waiterT, W_NEXT);
      c.end();
      c.localGet(P);
      c.structGet(this.promT, P_WAIT_TAIL);
      c.globalSet(q.tail);
      c.localGet(P);
      this.nullWaiter(c);
      c.structSet(this.promT, P_WAIT_HEAD);
      c.localGet(P);
      this.nullWaiter(c);
      c.structSet(this.promT, P_WAIT_TAIL);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      this.settleBody = { idx, bytes: c.bytes() };
      return idx;
    });
  },

  /** Whether this module built settle (so a prologue has a body to go on). */
  settleBuilt(): boolean {
    return this.settleBody !== null;
  },

  /** INC-27 U4: put `prolog` (self-contained instructions over settle's own
   * six parameters, no locals) in front of settle's body. Called only by
   * the emitter's deferred finalization, in a module where a promise can be
   * fulfilled with a dyn value, to ADOPT a dyn promise value (boards #176
   * #177 #182 #184 — the emitter's adoptInSettle). False when the module
   * never built settle. */
  prependSettleProlog(prolog: Uint8Array): boolean {
    if (this.settleBody === null) return false;
    this.settleProlog = prolog;
    this.recomposeSettle();
    return true;
  },

  /** Unit P: put `epilog` (self-contained instructions over settle's own
   * six parameters, no locals) AFTER settle's body — it runs only when the
   * body ran to its end, i.e. when `p` was pending and is now settled
   * (an already-settled promise and a resolution the prologue took over
   * both return early). The emitter's `Promise<any[]>` bridge settles its
   * static promise there, the moment its island source settles. False
   * when the module never built settle. */
  appendSettleEpilog(epilog: Uint8Array): boolean {
    if (this.settleBody === null) return false;
    this.settleEpilog = epilog;
    this.recomposeSettle();
    return true;
  },

  /** Whether this module built subscribe. */
  subscribeBuilt(): boolean {
    return this.subscribeBody !== null;
  },

  /** Unit P: put `prolog` (instructions over subscribe's own three
   * parameters, which may reassign the promise parameter 0, no locals) in
   * front of subscribe's body. The emitter's `Promise<any[]>` bridge uses
   * it to park a waiter on a pending bridged promise on the island source
   * instead, so the two sides' waiters keep one attach order. False when
   * the module never built subscribe. */
  prependSubscribeProlog(prolog: Uint8Array): boolean {
    if (this.subscribeBody === null) return false;
    const body = this.subscribeBody;
    const out = new Uint8Array(prolog.length + body.bytes.length);
    out.set(prolog, 0);
    out.set(body.bytes, prolog.length);
    this.mb.setBody(body.idx, [this.waiterRef()], out);
    return true;
  },

  recomposeSettle(): void {
    const body = this.settleBody!;
    const out = new Uint8Array(this.settleProlog.length + body.bytes.length + this.settleEpilog.length);
    out.set(this.settleProlog, 0);
    out.set(body.bytes, this.settleProlog.length);
    out.set(this.settleEpilog, this.settleProlog.length + body.bytes.length);
    this.mb.setBody(body.idx, [], out);
  },
} satisfies ThisType<PromiseBuilder> & PartMethods;

declare module "../promises.js" {
  interface PromiseBuilder {
    settleFrom: (typeof promiseSettlePart)["settleFrom"];
    settle: (typeof promiseSettlePart)["settle"];
    settleBuilt: (typeof promiseSettlePart)["settleBuilt"];
    prependSettleProlog: (typeof promiseSettlePart)["prependSettleProlog"];
    appendSettleEpilog: (typeof promiseSettlePart)["appendSettleEpilog"];
    subscribeBuilt: (typeof promiseSettlePart)["subscribeBuilt"];
    prependSubscribeProlog: (typeof promiseSettlePart)["prependSubscribeProlog"];
    recomposeSettle: (typeof promiseSettlePart)["recomposeSettle"];
  }
}
