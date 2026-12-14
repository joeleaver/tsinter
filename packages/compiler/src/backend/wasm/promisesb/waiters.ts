/* PromiseBuilder part: minting a promise, parking a waiter on one
 * (the bare await's turn, subscribe and subscribeHandled), and the
 * microtask queue's drain loop.
 *
 * Installed on PromiseBuilder.prototype by installPart (promises.ts). */
import { Code } from "../code.js";
import type { ValType } from "../module.js";
import {
  PROM_STATE,
  P_WAIT_HEAD,
  P_WAIT_TAIL,
  PROM_OBSERVED,
  PROM_REPORTED_UNHANDLED,
  W_CLOS,
  W_FRAME,
  W_NEXT,
  W_CTX,
} from "./fields.js";
import type { PromiseBuilder } from "../promises.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const promiseWaitersPart = {
  /** %w.async.mint() → a fresh PENDING promise (every field's default). */
  mint(): number {
    return this.cached("mint", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [this.promRef()]), "%w.async.mint");
      const c = new Code();
      c.structNewDefault(this.promT);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.async.hop(clos, frame) — enqueue a microtask calling clos(frame).
   * The bare `await <non-thenable>` turn, and the tail every settled
   * subscribe takes. */
  hop(): number {
    return this.cached("hop", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.resumeClos().clos };
      const frameRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.frameBase() };
      const idx = this.mb.declareFunc(this.mb.funcType([closRef, frameRef], []), "%w.async.hop");
      const q = this.q();
      const c = new Code();
      const CLOS = 0, FRAME = 1, N = 2;
      c.localGet(CLOS);
      c.localGet(FRAME);
      this.nullWaiter(c);
      this.pushWaiterCtx(c);
      c.structNew(this.waiterT);
      c.localSet(N);
      c.globalGet(q.tail);
      c.refIsNull();
      c.ifVoid();
      c.localGet(N);
      c.globalSet(q.head);
      c.else_();
      c.globalGet(q.tail);
      c.localGet(N);
      c.structSet(this.waiterT, W_NEXT);
      c.end();
      c.localGet(N);
      c.globalSet(q.tail);
      this.mb.setBody(idx, [this.waiterRef()], c.bytes());
      return idx;
    });
  },

  /** %w.async.subscribe(p, clos, frame) — park (clos, frame) on `p`, or
   * (already settled) spend the turn straight away. Landing on a rejected
   * promise OBSERVES it: the awaiting frame is about to re-throw, so it is
   * not unhandled. */
  subscribe(): number {
    return this.cached("subscribe", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.resumeClos().clos };
      const frameRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.frameBase() };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.promRef(), closRef, frameRef], []),
        "%w.async.subscribe",
      );
      const hop = this.hop();
      const c = new Code();
      const P = 0, CLOS = 1, FRAME = 2, N = 3;
      c.localGet(P);
      c.structGet(this.promT, PROM_STATE);
      c.i32Eqz();
      c.ifVoid();
      {
        c.localGet(CLOS);
        c.localGet(FRAME);
        this.nullWaiter(c);
        this.pushWaiterCtx(c);
        c.structNew(this.waiterT);
        c.localSet(N);
        c.localGet(P);
        c.structGet(this.promT, P_WAIT_TAIL);
        c.refIsNull();
        c.ifVoid();
        c.localGet(P);
        c.localGet(N);
        c.structSet(this.promT, P_WAIT_HEAD);
        c.else_();
        c.localGet(P);
        c.structGet(this.promT, P_WAIT_TAIL);
        c.localGet(N);
        c.structSet(this.waiterT, W_NEXT);
        c.end();
        c.localGet(P);
        c.localGet(N);
        c.structSet(this.promT, P_WAIT_TAIL);
      }
      c.else_();
      {
        c.localGet(P);
        c.structGet(this.promT, PROM_STATE);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        c.localGet(P);
        c.i32Const(1);
        c.structSet(this.promT, PROM_OBSERVED);
        // RULING P1-R5 (supersedes P1-R3's inline-fire shape): this
        // landing is exactly "a handler attached to a rejected promise"
        // — if the ledger walk already handed it to a registered
        // onUnhandledRejection listener (dispatchOrReport), Node's own
        // rejectionHandled event is CHECKPOINT-relative, not reaction-
        // relative (measured: it fires after the TURN's remaining
        // microtasks/nextTicks drain, in a HANDLED pass that runs BEFORE
        // the unhandled pass — see emitCheckpointCore's own
        // drainPendingHandled call). So: read-and-clear
        // PROM_REPORTED_UNHANDLED here (fire-once, UNCHANGED from P1-R3 —
        // only the ATTACH site's OWN action changed) and ENQUEUE `p` onto
        // the FIFO instead of firing inline; the checkpoint drains it
        // later, in FIFO/attach order. `subscribeHandled` (combinators)
        // reaches here too, via its own unconditional call into
        // `subscribe` below — one check covers both entry points. Gated
        // on the TS-level `needsRejectionHandled` static fact (not a wasm
        // `ifVoid`) — a module that never reaches
        // `process.onRejectionHandled` emits NONE of this, same
        // pays-nothing discipline the rest of this pass follows; a stray
        // `PROM_REPORTED_UNHANDLED=1` sitting unread in that case is
        // harmless (nothing left in the module ever looks at it).
        if (this.deps.needsRejectionHandled()) {
          c.localGet(P);
          c.structGet(this.promT, PROM_REPORTED_UNHANDLED);
          c.ifVoid();
          c.localGet(P);
          c.i32Const(0);
          c.structSet(this.promT, PROM_REPORTED_UNHANDLED);
          c.localGet(P);
          c.call(this.enqueuePendingHandled());
          c.end();
        }
        c.end();
        c.localGet(CLOS);
        c.localGet(FRAME);
        c.call(hop);
      }
      c.end();
      this.mb.setBody(idx, [this.waiterRef()], c.bytes());
      this.subscribeBody = { idx, bytes: c.bytes() };
      return idx;
    });
  },

  /** %w.async.subscribeHandled(p, clos, frame) — subscribe(), plus the
   * mark every combinator owes its entries. Attaching a handler is what
   * makes a rejection HANDLED in JS, and a combinator subscribes to
   * EVERYTHING, so an entry that loses the race (or arrives after the
   * first rejection won an all) is never an unhandled-rejection report.
   * Marked at ATTACH time, like V8's [[PromiseIsHandled]] — not at
   * reaction time, so a report triggered by some other promise before the
   * reaction runs still sees these as handled. */
  subscribeHandled(): number {
    return this.cached("subscribeHandled", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.resumeClos().clos };
      const frameRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.frameBase() };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.promRef(), closRef, frameRef], []),
        "%w.async.subscribeHandled",
      );
      const subscribe = this.subscribe();
      const c = new Code();
      const P = 0, CLOS = 1, FRAME = 2;
      c.localGet(P);
      c.i32Const(1);
      c.structSet(this.promT, PROM_OBSERVED);
      c.localGet(P);
      c.localGet(CLOS);
      c.localGet(FRAME);
      c.call(subscribe);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.async.drain() — run microtasks to quiescence. No pending check
   * after the call: a resume never returns with the exception cell set
   * (its own tryCatch absorbs everything into a rejection), which is the
   * invariant that lets the loop stay this small. */
  drain(): number {
    return this.cached("drain", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.async.drain");
      const pair = this.deps.resumeClos();
      const q = this.q();
      const c = new Code();
      const N = 0;
      c.loop();
      c.globalGet(q.head);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(q.head);
      c.localSet(N);
      c.localGet(N);
      c.structGet(this.waiterT, W_NEXT);
      c.globalSet(q.head);
      c.globalGet(q.head);
      c.refIsNull();
      c.ifVoid();
      this.nullWaiter(c);
      c.globalSet(q.tail);
      c.end();
      // Unlink before the call: the node is dead, and a live `next` would
      // keep the whole drained prefix reachable for the GC.
      c.localGet(N);
      this.nullWaiter(c);
      c.structSet(this.waiterT, W_NEXT);
      // Unit B: an ALS module runs the job in the frame it captured.
      const als = this.alsG();
      const SAVE = 1;
      if (als !== null) {
        c.globalGet(als);
        c.localSet(SAVE);
        c.localGet(N);
        c.structGet(this.waiterT, W_CTX);
        c.globalSet(als);
      }
      c.localGet(N);
      c.structGet(this.waiterT, W_CLOS); // arg0: the closure itself
      c.localGet(N);
      c.structGet(this.waiterT, W_FRAME);
      c.localGet(N);
      c.structGet(this.waiterT, W_CLOS);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      if (als !== null) {
        c.localGet(SAVE);
        c.globalSet(als);
      }
      c.br(0);
      c.end();
      this.mb.setBody(idx, als !== null ? [this.waiterRef(), this.deps.anyRef] : [this.waiterRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<PromiseBuilder> & PartMethods;

declare module "../promises.js" {
  interface PromiseBuilder {
    mint: (typeof promiseWaitersPart)["mint"];
    hop: (typeof promiseWaitersPart)["hop"];
    subscribe: (typeof promiseWaitersPart)["subscribe"];
    subscribeHandled: (typeof promiseWaitersPart)["subscribeHandled"];
    drain: (typeof promiseWaitersPart)["drain"];
  }
}
