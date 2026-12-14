/* ProcessBuilder part: the unhandledRejection listener list (its node
 * struct, which the rejectionHandled and warning lists reuse), its
 * registration, removal and dispatch, and the closure pair its
 * callbacks unwrap into.
 *
 * Installed on ProcessBuilder.prototype by installPart (process.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { ProcessBuilder } from "../process.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const processUnhandledRejectionPart = {
  rejListenerT(): number {
    this.rejListenerStructField ??= this.mb.selfStructType("%w.proc.rejListener", (self) => [
      { storage: this.deps.dynRef(), mutable: false }, // cb — the RAW dyn value
      { storage: I32, mutable: false }, // once — a `process.once` registration: both dispatchers unlink the node before its callback runs (board #183)
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // next
    ]);
    return this.rejListenerStructField;
  },

  rejListenerRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.rejListenerT() };
  },

  rejListHeadG(): number {
    if (this.rejListHeadGlobal === null) {
      this.rejListHeadGlobal = this.mb.addGlobal(this.rejListenerRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.rejListenerT());
      });
    }
    return this.rejListHeadGlobal;
  },

  rejListTailG(): number {
    if (this.rejListTailGlobal === null) {
      this.rejListTailGlobal = this.mb.addGlobal(this.rejListenerRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.rejListenerT());
      });
    }
    return this.rejListTailGlobal;
  },

  /** `%w.proc.onUnhandledRejection(cb, once)` — append at tail; the exact
   * append shape `onExitAppend` uses. `cb` is the RAW dyn value, already
   * kind-checked callable by the dispatch arm. */
  onUnhandledRejectionAppend(): number {
    return this.cached("onUnhandledRejection", [this.deps.dynRef(), I32], [], (idx) => {
      const c = new Code();
      const CB = 0;
      const ONCE = 1;
      const NODE = 2;
      c.localGet(CB);
      c.localGet(ONCE);
      c.refNull(this.rejListenerT());
      c.structNew(this.rejListenerT());
      c.localSet(NODE);
      c.globalGet(this.rejListTailG());
      c.refIsNull();
      c.ifVoid();
      c.localGet(NODE);
      c.globalSet(this.rejListHeadG());
      c.else_();
      c.globalGet(this.rejListTailG());
      c.localGet(NODE);
      c.structSet(this.rejListenerT(), 2);
      c.end();
      c.localGet(NODE);
      c.globalSet(this.rejListTailG());
      this.mb.setBody(idx, [this.rejListenerRef()], c.bytes());
    });
  },

  /** `%w.proc.offUnhandledRejection(cb)` — remove the FIRST identity
   * match, `offExitRemove`'s exact SHAPE over the rejection list, but the
   * comparison itself is `dyn.strictEq()` (Node's own `===`), NOT a raw
   * `ref.eq` on the stored dyn values — `dyn.boxFunc` allocates a fresh
   * `$dyn` wrapper on EVERY box (measured, no interning), so two
   * references to the SAME closure produce two DIFFERENT dyn wrappers;
   * `strictEq` compares the underlying `FN_CLOS` instead (dyn.ts's own
   * B.1a), which is the actually-stable identity. Caught by this pass's
   * own forced-host row, not by inspection — see findings. */
  offUnhandledRejectionRemove(): number {
    return this.cached("offUnhandledRejection", [this.deps.dynRef()], [], (idx) => {
      const strictEq = this.deps.dynStrictEq();
      const c = new Code();
      const CB = 0;
      const PREV = 1;
      const CUR = 2;
      c.refNull(this.rejListenerT());
      c.localSet(PREV);
      c.globalGet(this.rejListHeadG());
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 0);
      c.localGet(CB);
      c.call(strictEq);
      c.ifVoid();
      c.localGet(PREV);
      c.refIsNull();
      c.ifVoid();
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.globalSet(this.rejListHeadG());
      c.else_();
      c.localGet(PREV);
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.structSet(this.rejListenerT(), 2);
      c.end();
      c.globalGet(this.rejListTailG());
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(PREV);
      c.globalSet(this.rejListTailG());
      c.end();
      c.return_();
      c.end();
      c.localGet(CUR);
      c.localSet(PREV);
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [this.rejListenerRef(), this.rejListenerRef()], c.bytes());
    });
  },

  /** Pushes an i32 boolean: is the list non-empty? Inlined at the call
   * site (report()'s own gate, promises.ts via emitter.ts's deps hook) —
   * cheap enough that a dedicated function would just add an indirection. */
  emitHasUnhandledRejectionListeners(c: Code): void {
    c.globalGet(this.rejListHeadG());
    c.refIsNull();
    c.i32Eqz();
  },

  /** `%w.proc.dispatchUnhandledRejection(reason: dyn, promise: dyn)` —
   * calls every registered listener, in registration order, with BOTH
   * arguments. Each stored dyn callback is unwrapped to a callable
   * `(dyn,dyn)=>void` closure HERE, at dispatch time (via
   * `deps.rejCheckHelper()`), never at registration — see the list's own
   * header comment for why. NOT re-entrancy-guarded like exitDrain: Node
   * dispatches this event once per never-observed rejection and nothing
   * in this tier's own call graph re-enters it recursively the way
   * process.exit re-enters exitDrain. Does NOT snapshot the
   * pending-exception cell (unlike exitDrain) — a listener throwing here
   * is NOT one of the measured M-18 edge cases (that family is specific
   * to the 'exit' event) and no corpus program or unit row exercises it;
   * if one is added later, apply exitDrain's save/clear/restore shape
   * here too. */
  dispatchUnhandledRejection(): number {
    return this.cached("dispatchUnhandledRejection", [this.deps.dynRef(), this.deps.dynRef()], [], (idx) => {
      const checkIdx = this.deps.rejCheckHelper();
      const c = new Code();
      const REASON = 0;
      const PROMISE = 1;
      const CUR = 2;
      const CLOS = 3;
      const PREV = 4;
      const NEXT = 5;
      const LAST = 6;
      // Node emits to a SNAPSHOT of the listeners. This walk reproduces it
      // for ADDITIONS only: one registered by a callback during this
      // dispatch (a `once` re-arming itself) waits for the next rejection,
      // because the walk stops after the node that was the tail when the
      // dispatch began. A listener REMOVED by a callback during the
      // dispatch is not called, where Node's snapshot still calls it
      // (board #185).
      c.globalGet(this.rejListTailG());
      c.localSet(LAST);
      c.globalGet(this.rejListHeadG());
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      // INC-27 U4 (board #183): the node's successor is read BEFORE the
      // call, and a `process.once` listener is UNLINKED before its callback
      // runs — Node's once wrapper removes itself, then calls — so a later
      // rejection never reaches it again.
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.localSet(NEXT);
      // The unlink finds CUR's predecessor in the list AS IT IS NOW (an
      // earlier callback may have removed nodes, itself included — board #183),
      // never through a pointer captured before a callback ran.
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 1);
      c.ifVoid();
      c.refNull(this.rejListenerT());
      c.localSet(PREV);
      c.globalGet(this.rejListHeadG());
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(NEXT);
      c.globalSet(this.rejListHeadG());
      c.else_();
      c.globalGet(this.rejListHeadG());
      c.localSet(PREV);
      c.block();
      c.loop();
      c.localGet(PREV);
      c.refIsNull();
      c.brIf(1);
      c.localGet(PREV);
      c.structGet(this.rejListenerT(), 2);
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(PREV);
      c.localGet(NEXT);
      c.structSet(this.rejListenerT(), 2);
      c.br(2);
      c.end();
      c.localGet(PREV);
      c.structGet(this.rejListenerT(), 2);
      c.localSet(PREV);
      c.br(0);
      c.end();
      c.end();
      c.end();
      c.globalGet(this.rejListTailG());
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(PREV);
      c.globalSet(this.rejListTailG());
      c.end();
      c.end();
      // Unwrap the stored dyn cb into the concrete (dyn,dyn)=>void closure.
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 0);
      c.refNull(this.deps.dynPathT());
      c.call(checkIdx);
      c.localSet(CLOS);
      // call_ref needs [env, reason, promise, funcref] — funcref LAST.
      c.localGet(CLOS);
      c.localGet(REASON);
      c.localGet(PROMISE);
      c.localGet(CLOS);
      c.structGet(this.rejClosT(), 0);
      c.callRef(this.rejClosFnT());
      c.localGet(CUR);
      c.localGet(LAST);
      c.refEq();
      c.brIf(1);
      c.localGet(NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(
        idx,
        [this.rejListenerRef(), this.rejClosRefForLocal(), this.rejListenerRef(), this.rejListenerRef(), this.rejListenerRef()],
        c.bytes(),
      );
    });
  },

  rejClosPair(): { clos: number; fn: number } {
    this.rejClosPairCache ??= this.deps.closPairFor([this.deps.dynRef(), this.deps.dynRef()], []);
    return this.rejClosPairCache;
  },

  rejClosT(): number {
    return this.rejClosPair().clos;
  },

  rejClosFnT(): number {
    return this.rejClosPair().fn;
  },

  rejClosRefForLocal(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.rejClosT() };
  },
} satisfies ThisType<ProcessBuilder> & PartMethods;

declare module "../process.js" {
  interface ProcessBuilder {
    rejListenerT: (typeof processUnhandledRejectionPart)["rejListenerT"];
    rejListenerRef: (typeof processUnhandledRejectionPart)["rejListenerRef"];
    rejListHeadG: (typeof processUnhandledRejectionPart)["rejListHeadG"];
    rejListTailG: (typeof processUnhandledRejectionPart)["rejListTailG"];
    onUnhandledRejectionAppend: (typeof processUnhandledRejectionPart)["onUnhandledRejectionAppend"];
    offUnhandledRejectionRemove: (typeof processUnhandledRejectionPart)["offUnhandledRejectionRemove"];
    emitHasUnhandledRejectionListeners: (typeof processUnhandledRejectionPart)["emitHasUnhandledRejectionListeners"];
    dispatchUnhandledRejection: (typeof processUnhandledRejectionPart)["dispatchUnhandledRejection"];
    rejClosPair: (typeof processUnhandledRejectionPart)["rejClosPair"];
    rejClosT: (typeof processUnhandledRejectionPart)["rejClosT"];
    rejClosFnT: (typeof processUnhandledRejectionPart)["rejClosFnT"];
    rejClosRefForLocal: (typeof processUnhandledRejectionPart)["rejClosRefForLocal"];
  }
}
