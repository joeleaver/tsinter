/* ProcessBuilder part: process.onRejectionHandled's list (ruling P1-R3):
 * its globals, registration, dispatch and removal, and the closure pair
 * its callbacks unwrap into.
 *
 * Installed on ProcessBuilder.prototype by installPart (process.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { ProcessBuilder } from "../process.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const processRejectionHandledPart = {
  rejHandledListHeadG(): number {
    if (this.rejHandledListHeadGlobal === null) {
      this.rejHandledListHeadGlobal = this.mb.addGlobal(this.rejListenerRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.rejListenerT());
      });
    }
    return this.rejHandledListHeadGlobal;
  },

  rejHandledListTailG(): number {
    if (this.rejHandledListTailGlobal === null) {
      this.rejHandledListTailGlobal = this.mb.addGlobal(this.rejListenerRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.rejListenerT());
      });
    }
    return this.rejHandledListTailGlobal;
  },

  onRejectionHandledAppend(): number {
    return this.cached("onRejectionHandled", [this.deps.dynRef(), I32], [], (idx) => {
      const c = new Code();
      const CB = 0;
      const ONCE = 1;
      const NODE = 2;
      c.localGet(CB);
      c.localGet(ONCE);
      c.refNull(this.rejListenerT());
      c.structNew(this.rejListenerT());
      c.localSet(NODE);
      c.globalGet(this.rejHandledListTailG());
      c.refIsNull();
      c.ifVoid();
      c.localGet(NODE);
      c.globalSet(this.rejHandledListHeadG());
      c.else_();
      c.globalGet(this.rejHandledListTailG());
      c.localGet(NODE);
      c.structSet(this.rejListenerT(), 2);
      c.end();
      c.localGet(NODE);
      c.globalSet(this.rejHandledListTailG());
      this.mb.setBody(idx, [this.rejListenerRef()], c.bytes());
    });
  },

  rejHandledClosPair(): { clos: number; fn: number } {
    this.rejHandledClosPairCache ??= this.deps.closPairFor([this.deps.dynRef()], []);
    return this.rejHandledClosPairCache;
  },

  rejHandledClosT(): number {
    return this.rejHandledClosPair().clos;
  },

  rejHandledClosFnT(): number {
    return this.rejHandledClosPair().fn;
  },

  rejHandledClosRefForLocal(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.rejHandledClosT() };
  },

  /** `%w.proc.dispatchRejectionHandled(promise: dyn)` — RULING P1-R3:
   * calls every registered `process.on("rejectionHandled", ...)` listener,
   * in registration order, with the ONE argument (`dispatchUnhandledRejection`'s
   * own shape, one argument narrower). Called from promises.ts's
   * `subscribe`/`subscribeHandled` exactly once per promise (the caller
   * already read-and-cleared `PROM_REPORTED_UNHANDLED` before boxing
   * `promise` and calling here — this function does not touch that field
   * itself, matching `dispatchUnhandledRejection`'s own division of
   * labor: the LIST lives here, the PROMISE STATE lives in promises.ts).
   * Not re-entrancy-guarded, same reasoning as `dispatchUnhandledRejection`
   * — Node fires this at most once per promise by construction (the fire-
   * once clear happens before this is ever called), and nothing in this
   * tier's call graph re-enters it. Does not snapshot the pending-
   * exception cell (unlike exitDrain) — a listener throwing here is not a
   * measured M-18-shaped edge case for this event and no corpus program
   * or unit row exercises it. */
  dispatchRejectionHandled(): number {
    return this.cached("dispatchRejectionHandled", [this.deps.dynRef()], [], (idx) => {
      const checkIdx = this.deps.rejHandledCheckHelper();
      const c = new Code();
      const PROMISE = 0;
      const CUR = 1;
      const CLOS = 2;
      const PREV = 3;
      const NEXT = 4;
      const LAST = 5;
      // INC-27 U4 (board #183): dispatchUnhandledRejection's walk — bounded
      // by the tail at dispatch start (additions wait; a removal during the
      // dispatch is board #185), and a `process.once` listener unlinked
      // before its callback runs.
      c.globalGet(this.rejHandledListTailG());
      c.localSet(LAST);
      c.globalGet(this.rejHandledListHeadG());
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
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
      c.globalGet(this.rejHandledListHeadG());
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(NEXT);
      c.globalSet(this.rejHandledListHeadG());
      c.else_();
      c.globalGet(this.rejHandledListHeadG());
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
      c.globalGet(this.rejHandledListTailG());
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(PREV);
      c.globalSet(this.rejHandledListTailG());
      c.end();
      c.end();
      // Unwrap the stored dyn cb into the concrete (dyn)=>void closure.
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 0);
      c.refNull(this.deps.dynPathT());
      c.call(checkIdx);
      c.localSet(CLOS);
      // call_ref needs [env, promise, funcref] — funcref LAST.
      c.localGet(CLOS);
      c.localGet(PROMISE);
      c.localGet(CLOS);
      c.structGet(this.rejHandledClosT(), 0);
      c.callRef(this.rejHandledClosFnT());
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
        [this.rejListenerRef(), this.rejHandledClosRefForLocal(), this.rejListenerRef(), this.rejListenerRef(), this.rejListenerRef()],
        c.bytes(),
      );
    });
  },

  /** `%w.proc.offRejectionHandled(cb)` — INC-26 P3, W2 (board #138):
   * `offUnhandledRejectionRemove`'s EXACT SHAPE (this file's own header on
   * that method explains why `dyn.strictEq()` and not a raw `ref.eq`:
   * `dyn.boxFunc` allocates a fresh wrapper on every box, so two
   * references to the SAME closure produce two different dyn wrappers),
   * scoped to the `rejHandled` list's own head/tail globals instead of
   * the unhandledRejection list's. Walks from `rejHandledListHeadG()` (the
   * OLDEST registration) and removes the FIRST matching identity found —
   * Node's own `removeListener` contract — the identical walk direction
   * `offUnhandledRejectionRemove` already uses. */
  offRejectionHandledRemove(): number {
    return this.cached("offRejectionHandled", [this.deps.dynRef()], [], (idx) => {
      const strictEq = this.deps.dynStrictEq();
      const c = new Code();
      const CB = 0;
      const PREV = 1;
      const CUR = 2;
      c.refNull(this.rejListenerT());
      c.localSet(PREV);
      c.globalGet(this.rejHandledListHeadG());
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
      c.globalSet(this.rejHandledListHeadG());
      c.else_();
      c.localGet(PREV);
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.structSet(this.rejListenerT(), 2);
      c.end();
      c.globalGet(this.rejHandledListTailG());
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(PREV);
      c.globalSet(this.rejHandledListTailG());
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
} satisfies ThisType<ProcessBuilder> & PartMethods;

declare module "../process.js" {
  interface ProcessBuilder {
    rejHandledListHeadG: (typeof processRejectionHandledPart)["rejHandledListHeadG"];
    rejHandledListTailG: (typeof processRejectionHandledPart)["rejHandledListTailG"];
    onRejectionHandledAppend: (typeof processRejectionHandledPart)["onRejectionHandledAppend"];
    rejHandledClosPair: (typeof processRejectionHandledPart)["rejHandledClosPair"];
    rejHandledClosT: (typeof processRejectionHandledPart)["rejHandledClosT"];
    rejHandledClosFnT: (typeof processRejectionHandledPart)["rejHandledClosFnT"];
    rejHandledClosRefForLocal: (typeof processRejectionHandledPart)["rejHandledClosRefForLocal"];
    dispatchRejectionHandled: (typeof processRejectionHandledPart)["dispatchRejectionHandled"];
    offRejectionHandledRemove: (typeof processRejectionHandledPart)["offRejectionHandledRemove"];
  }
}
