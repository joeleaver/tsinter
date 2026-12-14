/* PromiseBuilder part: the rejectionHandled FIFO (RULING P1-R5): its
 * globals, the enqueue a late handler's attach makes, and the two
 * drains that fire process.on("rejectionHandled") once per promise.
 *
 * Installed on PromiseBuilder.prototype by installPart (promises.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { PromiseBuilder } from "../promises.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const promiseHandledPart = {
  pendingHandledRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pendingHandledT };
  },

  pendingHandledHeadG(): number {
    if (this.pendingHandledHeadGlobal === null) {
      this.pendingHandledHeadGlobal = this.mb.addGlobal(this.pendingHandledRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.pendingHandledT);
      });
    }
    return this.pendingHandledHeadGlobal;
  },

  pendingHandledTailG(): number {
    if (this.pendingHandledTailGlobal === null) {
      this.pendingHandledTailGlobal = this.mb.addGlobal(this.pendingHandledRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.pendingHandledT);
      });
    }
    return this.pendingHandledTailGlobal;
  },

  /** %w.async.enqueuePendingHandled(p: promRef) — append at the tail,
   * `onExitAppend`/`onUnhandledRejectionAppend`'s exact FIFO shape
   * (process.ts) — the third use of this pattern in the codebase, not a
   * new one invented for this ruling. */
  enqueuePendingHandled(): number {
    return this.cached("enqueuePendingHandled", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.promRef()], []), "%w.async.enqueuePendingHandled");
      const c = new Code();
      const P = 0, NODE = 1;
      c.localGet(P);
      c.refNull(this.pendingHandledT);
      c.structNew(this.pendingHandledT);
      c.localSet(NODE);
      c.globalGet(this.pendingHandledTailG());
      c.refIsNull();
      c.ifVoid();
      c.localGet(NODE);
      c.globalSet(this.pendingHandledHeadG());
      c.else_();
      c.globalGet(this.pendingHandledTailG());
      c.localGet(NODE);
      c.structSet(this.pendingHandledT, 1);
      c.end();
      c.localGet(NODE);
      c.globalSet(this.pendingHandledTailG());
      this.mb.setBody(idx, [this.pendingHandledRef()], c.bytes());
      return idx;
    });
  },

  /** %w.async.drainPendingHandled() — fire every queued promise's
   * `rejectionHandled` listeners, in FIFO/attach order, then empty the
   * queue. Called from `emitCheckpointCore`, AFTER the turn's
   * microtask/nextTick drain loop exhausts and BEFORE `report()` — Node's
   * own HANDLED-before-unhandled pass order. Each node's OWN promRef is
   * read but not otherwise used: `deps.fireRejectionHandled`'s dyn boxing
   * is a fresh generic object regardless of which promise triggered it
   * (unchanged from P1-R3 — this ruling moved WHEN the call happens, not
   * WHAT it boxes or WHO it calls), so the walk exists to fire the
   * correct NUMBER of times, in the correct ORDER, not to hand anything
   * promise-specific downstream. A no-op when the queue is empty (the
   * common case — most modules never populate it), one `ref.is_null`
   * check. */
  drainPendingHandled(): number {
    return this.cached("drainPendingHandled", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.async.drainPendingHandled");
      const c = new Code();
      const CUR = 0, PROM = 1;
      c.globalGet(this.pendingHandledHeadG());
      c.localSet(CUR);
      c.refNull(this.pendingHandledT);
      c.globalSet(this.pendingHandledHeadG());
      c.refNull(this.pendingHandledT);
      c.globalSet(this.pendingHandledTailG());
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      // Board #140 (INC-26 B1): extract CUR's own promise ref (field 0)
      // into its own local so deps.fireRejectionHandled can box THAT ref
      // (DK.PROMISE, identity-preserving) rather than the pendingHandledT
      // node itself.
      c.localGet(CUR);
      c.structGet(this.pendingHandledT, 0);
      c.localSet(PROM);
      this.deps.fireRejectionHandled(c, PROM);
      c.localGet(CUR);
      c.structGet(this.pendingHandledT, 1);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [this.pendingHandledRef(), this.promRef()], c.bytes());
      return idx;
    });
  },

  /** %w.async.drainPendingHandledInvoked() — board #139's twin of
   * reportInvoked() for the rejectionHandled queue (design-139-v2 §B/§C).
   * SEPARATE cached entry, drainPendingHandled() itself untouched. Returns
   * i32: TRUE iff the pending-handled queue was non-empty at entry (the
   * loop below runs at least once — this queue's own contract, unlike the
   * ledger, doesn't need a generation counter: it is fully drained and
   * emptied every call, `board reportInvoked's ledger stays populated
   * forever (entries are only ever marked observed, never unlinked), so
   * "non-empty at entry" here already means "the loop body runs", exactly
   * term (i)'s reasoning applied to a queue that empties instead of one
   * that accumulates). */
  drainPendingHandledInvoked(): number {
    return this.cached("drainPendingHandledInvoked", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [I32]), "%w.async.drainPendingHandledInvoked");
      const c = new Code();
      const CUR = 0, INVOKED = 1, PROM = 2;
      c.globalGet(this.pendingHandledHeadG());
      c.localSet(CUR);
      c.localGet(CUR);
      c.refIsNull();
      c.i32Eqz();
      c.localSet(INVOKED);
      c.refNull(this.pendingHandledT);
      c.globalSet(this.pendingHandledHeadG());
      c.refNull(this.pendingHandledT);
      c.globalSet(this.pendingHandledTailG());
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      // Board #140 (INC-26 B1): same identity-preserving extraction as
      // drainPendingHandled()'s own twin above.
      c.localGet(CUR);
      c.structGet(this.pendingHandledT, 0);
      c.localSet(PROM);
      this.deps.fireRejectionHandled(c, PROM);
      c.localGet(CUR);
      c.structGet(this.pendingHandledT, 1);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      c.localGet(INVOKED);
      this.mb.setBody(idx, [this.pendingHandledRef(), I32, this.promRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<PromiseBuilder> & PartMethods;

declare module "../promises.js" {
  interface PromiseBuilder {
    pendingHandledRef: (typeof promiseHandledPart)["pendingHandledRef"];
    pendingHandledHeadG: (typeof promiseHandledPart)["pendingHandledHeadG"];
    pendingHandledTailG: (typeof promiseHandledPart)["pendingHandledTailG"];
    enqueuePendingHandled: (typeof promiseHandledPart)["enqueuePendingHandled"];
    drainPendingHandled: (typeof promiseHandledPart)["drainPendingHandled"];
    drainPendingHandledInvoked: (typeof promiseHandledPart)["drainPendingHandledInvoked"];
  }
}
