/* StreamBuilder part: what follows a write's completion (afterWrite and
 * its queue head), and finishing: maybeFinish and `_final`'s done.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import {
  RS_DESTROYED,
  WS_LENGTH,
  WS_HEAD,
  WS_TAIL,
  WS_WRITING,
  WS_ENDING,
  WS_ENDED,
  WS_FINISHED,
  WS_NEED_DRAIN,
  WS_PREFINISHED,
  WS_FINAL_CLOS,
  WS_FINAL_THUNK,
  WS_DISCARDED,
  WS_DESTROY_SYNC,
} from "./state.js";
import { WREQ_BYTES, WREQ_CB_CLOS, WREQ_NEXT, OP_FINISH, OP_FIRE_DISCARDED, BYTES_LEN } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbAfterWritePart = {
  /* ── LAYER 5 (afterWriteCore split, Joe-ruled fix): queue-continuation
   * vs completion-tail ── MEASURED (node v24.18.1, internal/streams/
   * writable.js via internalBinding("builtins").natives, `onwrite`):
   * Node's own per-write completion callback (`state.onwrite`, invoked
   * the instant `_write`'s cb fires — SYNCHRONOUSLY, unconditionally,
   * regardless of `state.sync`) does its bookkeeping (`state.length -=
   * state.writelen`, clear `kWriting`) UNCONDITIONALLY at the top, then
   * for the SUCCESS case calls `clearBuffer(stream, state)` — which
   * dispatches the NEXT buffered write, if any — ALSO unconditionally,
   * BEFORE any sync/defer decision exists in the source at all. Only
   * THEN does `onwrite` decide whether to defer `afterWrite`/
   * `afterWriteTick` (drain + the completed write's OWN callback +
   * `finishMaybe`) via `process.nextTick` — and even then, only when
   * `sync && needTick`, where (lines 655-656 of the extracted source):
   *   const needDrain = (state[kState] & kNeedDrain) !== 0 && state.length === 0;
   *   const needTick = needDrain || (state[kState] & kDestroyed !== 0) || cb !== nop;
   * (the middle clause is quoted VERBATIM — its own parenthesization
   * makes `!==` bind before `&`, so it literally tests `state[kState] &
   * true`, i.e. bit 0 of an unrelated flag word, not "is destroyed" —
   * almost certainly an unintentional quirk in Node's own source, not
   * behavior worth replicating bit-for-bit since it depends on Node's
   * OWN private bit layout I have no way to fault-for-fault reproduce.
   * Ported here by INTENT instead — RS_DESTROYED, the semantically
   * obvious reading — flagged as an approximated, not measured, clause;
   * none of this round's target shapes are destroyed at the point this
   * decision is made, so the term is inert for every banked/pinned
   * result, verified by the full battery this layer's own freeze
   * package cites). For the ERROR case, `onwrite` has NO needTick
   * refinement at all — `onwriteError` (the whole error path, including
   * eventual destroy) defers WHOLESALE whenever `sync`, exactly this
   * file's PRE-EXISTING (unchanged by this layer) WS_SYNC-only gate.
   *
   * `writeDoneLandingCore`, below, is what implements this split now:
   * it calls `afterWriteHeadCore` — the ALWAYS-IMMEDIATE half (pop head,
   * decrement length, clear WS_WRITING, and for a NON-fresh-error
   * completion, dispatch the next queued entry via `doWriteCore()`) —
   * unconditionally, BEFORE making any defer decision at all. Only the
   * REMAINING tail (this function, `afterWriteCore`, now taking the
   * ALREADY-POPPED entry's own callback closure as a parameter instead
   * of re-popping WS_HEAD itself) is what gets deferred, and only per
   * the needTick-ported condition above (success) or the unchanged
   * bare-WS_SYNC gate (error).
   *
   * THIS IS THE ROOT CAUSE of the gate's remaining probe08 divergence:
   * this file previously deferred `afterWriteCore` — bookkeeping AND
   * queue-continuation-dispatch INCLUDED — as one unit whenever WS_SYNC
   * was true. That kept `WS_WRITING` incorrectly true past the point
   * Node would already have cleared it, so a SUBSEQUENT synchronous
   * `write()` call on the SAME stream (arriving before the deferred tick
   * ran) found it still "writing" and wrongly QUEUED instead of
   * dispatching immediately — introducing an extra deferred hop that
   * lost a race it should have won. Nothing here is a new ordering RULE:
   * the corrected order is what falls out of clearing `WS_WRITING`
   * (and dispatching the next entry, if the completion wasn't a fresh
   * error) at the SAME point in the call graph Node does. */

  /** `(root, errRef|null) -> cbClosRef|null` — ALWAYS IMMEDIATE, never
   * gated on WS_SYNC (this section's own header has the measured
   * mechanism): pops WS_HEAD, updates WS_TAIL/WS_LENGTH/WS_WRITING, and
   * — unless this completion is a FRESH error (mirrors `afterWriteCore`'s
   * OWN F1 fresh-vs-collision test exactly: RS_DESTROYED is read here,
   * not written, so its value is identical to what F1's later check
   * would see) — dispatches the next queued entry via `doWriteCore()` if
   * one exists (Node's `clearBuffer`). Returns the popped entry's own
   * per-write callback closure so the caller can carry it into whichever
   * `afterWriteCore` call eventually fires (immediate or, via
   * `scheduleWriteCompletion`'s own WCT_CB_CLOS field, deferred) — a
   * captured VALUE, not a shared state field, exactly so a NESTED
   * completion this function's own `doWriteCore()` call may trigger
   * (the next entry ALSO completing synchronously) can never clobber
   * it before the outer completion's own tail reads it back. */
  afterWriteHeadCore(): number {
    return this.cachedRecursive(
      "afterWriteHeadCore",
      () =>
        this.mb.declareFunc(
          this.mb.funcType(
            [this.deps.rootRef(), this.deps.errRef()],
            [{ kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }],
          ),
          "%w.ws.afterWriteHead",
        ),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ERR = 1, ST = 2, HEAD = 3, CBCLOS = 4, FRESH = 5;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_HEAD);
        c.localTee(HEAD);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.deps.voidClos().clos);
        c.return_(); // defensive: no in-flight request (should not happen for any built path)
        c.end();
        c.localGet(ST);
        c.localGet(HEAD);
        c.structGet(this.wReqT(), WREQ_NEXT);
        c.structSet(this.stateT(), WS_HEAD);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_HEAD);
        c.refIsNull();
        c.ifVoid();
        c.localGet(ST);
        c.refNull(this.wReqT());
        c.structSet(this.stateT(), WS_TAIL);
        c.end();
        c.localGet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_LENGTH);
        c.localGet(HEAD);
        c.structGet(this.wReqT(), WREQ_BYTES);
        c.structGet(this.deps.bytesStructType(), BYTES_LEN);
        c.f64ConvertI32S();
        c.f64Sub();
        c.structSet(this.stateT(), WS_LENGTH);
        c.localGet(ST);
        c.i32Const(0);
        c.structSet(this.stateT(), WS_WRITING);
        c.localGet(HEAD);
        c.structGet(this.wReqT(), WREQ_CB_CLOS);
        c.localSet(CBCLOS);
        // FRESH = (err != null) && (RS_DESTROYED == false) — the SAME
        // clause afterWriteCore's own F1 branch tests; a fresh error
        // discards the queue instead of draining it (Node's
        // onwriteError, not clearBuffer), so this skips the dispatch —
        // a collision (err != null but already destroyed) falls through
        // to dispatch exactly like a clean success, matching the
        // ORIGINAL undivided function's own fall-through shape (the
        // collision case never returned early there either).
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_DESTROYED);
        c.i32Eqz();
        c.i32And();
        c.localSet(FRESH);
        c.localGet(FRESH);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_HEAD);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.doWriteCore());
        c.end();
        c.end();
        c.localGet(CBCLOS);
        this.mb.setBody(
          idx,
          [this.stateRef(), this.wReqRef(), { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }, I32],
          c.bytes(),
        );
      },
    );
  },

  /** `(root, errRef|null, cbClosRef|null) -> void` — the done-closure's
   * landing TAIL (Node's real `afterWrite`/`onwriteError`): fires the
   * completed entry's own per-write callback (now a parameter — the
   * bookkeeping that used to pop it here already ran in
   * `afterWriteHeadCore`), routes a real error to `destroyErrCore`
   * (Node's `errorOrDestroy`), fires 'drain' once the queue empties past
   * a prior below-hwm write, and tries to finish. This section's own
   * header has the full measured mechanism story. */
  afterWriteCore(): number {
    return this.cachedRecursive(
      "afterWriteCore",
      () =>
        this.mb.declareFunc(
          this.mb.funcType(
            [this.deps.rootRef(), this.deps.errRef(), { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }],
            [],
          ),
          "%w.ws.afterWrite",
        ),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ERR = 1, CBCLOS = 2, ST = 3, ARGS = 4, THROWN = 5;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        // GATE FIX F1 (BLOCKING, C2's lost-continuation class — measured:
        // c-err-queue2.ts async, c-err-queue3.ts sync). Two shapes reach
        // here with ERR non-null, and they need OPPOSITE tail behavior:
        //
        //  - A FRESH error (RS_DESTROYED still false — nothing has
        //    destroyed this stream yet, so THIS is what does it): Node's
        //    measured order is every already-queued write's callback —
        //    this entry's own, then each queued one in order, NONE
        //    dispatched to `_write` — BEFORE 'error'/'close'. Fire them
        //    SYNCHRONOUSLY (this entry's own callback, then
        //    discardQueueCore + a DIRECT opFireDiscarded call, not a
        //    scheduled one), THEN call destroyErrCore — by the time its
        //    OP_ERROR/OP_CLOSE ticks actually run (the next checkpoint),
        //    everything above has already printed. The exact opposite
        //    of C4's own shape below, and correctly so: C4 is an
        //    EXTERNAL destroy() landing while a write is in flight
        //    (afterWriteCore never observes an error there — the real
        //    completion's own ERR is null), never this branch.
        //
        //  - A COLLISION (RS_DESTROYED already true — measured:
        //    c-err-destroy-collide.ts, an explicit destroy() already won
        //    the race before this stale error arrived): Node discards
        //    the stale error entirely (only the explicit destroy's own
        //    message ever reaches 'error') and this completion behaves
        //    EXACTLY like a normal one for ordering — close first, this
        //    entry's callback after, matching C4's shape exactly (the
        //    explicit destroy already did C4's own discardQueueCore +
        //    deferred-OP_FIRE_DISCARDED half). Do NOT return here — fall
        //    through to the shared tail below unchanged, and do NOT call
        //    destroyErrCore again (its own idempotency guard would
        //    no-op it, but the point is this branch never touches it).
        c.localGet(ST);
        c.structGet(this.stateT(), RS_DESTROYED);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(CBCLOS);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(CBCLOS); // arg0 (call_ref wants args, THEN the funcref)
        c.localGet(CBCLOS);
        c.structGet(this.deps.voidClos().clos, 0);
        c.callRef(this.deps.voidClos().fn);
        c.end();
        // GATE FIX F2: record that THIS destroy is the "in-flight write's
        // own error" kind — writeCore's own RS_DESTROYED branch reads
        // this back to pick synchronous-fire (this shape) vs deferred
        // (an explicit `.destroy()` call, WS_DESTROY_SYNC's own header).
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), WS_DESTROY_SYNC);
        c.localGet(ROOT);
        c.call(this.discardQueueCore());
        c.localGet(ROOT);
        c.call(this.opFireDiscarded());
        c.localGet(ROOT);
        c.localGet(ERR);
        c.call(this.destroyErrCore());
        c.return_();
        c.end();
        c.end();
        // Node's REAL order (measured against 1689: completing a queued
        // write DISPATCHES the next one, or fires 'drain', BEFORE the
        // just-completed entry's OWN per-write callback runs — "write:
        // bbbb" prints before "cb a" when a second write was queued
        // behind the first; "drain" prints before "cb b" when the queue
        // empties past a below-hwm write). LAYER 5: dispatching the next
        // entry now happens in `afterWriteHeadCore`, ALWAYS immediately,
        // before this tail (deferred or not) ever runs — 'drain' stays
        // here, in the tail, exactly matching Node's OWN split (`drain`
        // lives inside `afterWrite`, deferred alongside the completed
        // write's own callback, NOT inside `clearBuffer`).
        //
        // GATE FIX C3 (BLOCKING precondition, lifted verbatim from Node's
        // real internal/streams/writable.js's `afterWrite`, dumped via
        // internalBinding("builtins").natives): `const needDrain =
        // (state[kState] & (kEnding | kNeedDrain | kDestroyed)) ===
        // kNeedDrain && state.length === 0;` — a bitmask conjunction, NOT
        // length-alone: the needDrain BIT must be set (a prior write()
        // call answered false — writeCore's own new WS_NEED_DRAIN write,
        // this gate's other half) AND `ending`/`destroyed` must BOTH be
        // clear. `destroyed` is unreached by any path that reaches this
        // point in THIS file (destroyErrCore short-circuits before ever
        // calling back in here — see its own `return_()` above), so the
        // clause is carried for fidelity to the lifted source, not
        // because a claim or probe exercises it; `ending` is what 1693's/
        // 1743's/the reviewer's own two probes (c-order.ts,
        // c-backpressure.ts, both call end() before the queue drains)
        // measure — 1689 (byte-exact, unaffected) is the control that
        // proves a NOT-yet-ending stream still fires 'drain' correctly.
        c.localGet(ST);
        c.structGet(this.stateT(), WS_HEAD);
        c.refIsNull();
        c.ifVoid();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_NEED_DRAIN);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_ENDING);
        c.i32Eqz();
        c.i32And();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_DESTROYED);
        c.i32Eqz();
        c.i32And();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_LENGTH);
        c.f64Const(0);
        c.f64Eq();
        c.i32And();
        c.ifVoid();
        c.localGet(ST);
        c.i32Const(0);
        c.structSet(this.stateT(), WS_NEED_DRAIN);
        this.emitNoArgFrom(c, ROOT, "drain", ARGS);
        c.end();
        this.unlessThrown(c, () => {
          c.localGet(ROOT);
          c.call(this.maybeFinishCore());
          // A 'prefinish' listener that throws: Node runs it after the
          // write's callback, which therefore still has its turn.
          if (!this.deps.checked) return;
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          this.deps.takeThrown(c);
          c.localSet(THROWN);
          c.end();
        });
        c.end();
        this.unlessThrown(c, () => {
          c.localGet(CBCLOS);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(CBCLOS); // arg0: the closure itself (call_ref wants args, THEN the funcref)
          c.localGet(CBCLOS);
          c.structGet(this.deps.voidClos().clos, 0);
          c.callRef(this.deps.voidClos().fn);
          c.end();
        });
        if (this.deps.checked) {
          c.localGet(THROWN);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          this.unlessThrown(c, () => this.deps.raiseThrown(c, (x) => x.localGet(THROWN)));
          c.end();
        }
        // GATE FIX C4 v2: this completed entry may be the exact one
        // discardQueueCore left in flight when a destroy() call landed
        // mid-write (destroyErrDefaultCore's own half of this fix, above
        // — it deliberately skipped scheduling OP_FIRE_DISCARDED THEN so
        // as not to race ahead of this real completion). Its own
        // callback has just fired, immediately above — chain the
        // discarded queue's fire onto THIS tick, after it, exactly
        // matching Node's measured order (c-destroy-cbfate.ts: "cb one"
        // then "cb two"). A destroy() that never caught anything in
        // flight leaves WS_DISCARDED null here — nothing to do; the
        // OTHER half already fired it immediately in that case.
        c.localGet(ST);
        c.structGet(this.stateT(), WS_DISCARDED);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ROOT);
        c.i32Const(OP_FIRE_DISCARDED);
        c.call(this.scheduleTick());
        c.end();
        const locals: ValType[] = [this.stateRef(), this.deps.dynArrRef()];
        if (this.deps.checked) locals.push({ kind: "ref", nullable: true, typeIndex: this.deps.caughtT() });
        this.mb.setBody(idx, locals, c.bytes());
      },
    );
  },

  /** `(root) -> void` — Node's real `finishMaybe`: nothing to finish
   * unless `end()` was called, the queue is empty, nothing is in flight,
   * and it hasn't already finished; runs `_final` (if any) or proceeds
   * straight to the prefinished state. */
  maybeFinishCore(): number {
    return this.cachedRecursive(
      "maybeFinishCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.ws.maybeFinish"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ST = 1, ERR = 2;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_ENDING);
        c.i32Eqz();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_FINISHED);
        c.i32Or();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_HEAD);
        c.refIsNull();
        c.i32Eqz();
        c.i32Or();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_WRITING);
        c.i32Or();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_DESTROYED);
        c.i32Or();
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_ENDED);
        c.ifVoid();
        c.return_(); // already ran the final step once (idempotency guard)
        c.end();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), WS_ENDED);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_FINAL_CLOS);
        c.refIsNull();
        c.ifVoid();
        c.localGet(ROOT);
        c.refNull(this.errType());
        c.call(this.finalDoneCore());
        c.else_();
        // call_ref wants [args..., funcref] — the closure itself, `this`,
        // THEN the funcref last.
        this.unlessThrown(c, () => {
          c.localGet(ST);
          c.structGet(this.stateT(), WS_FINAL_CLOS);
          c.localGet(ROOT);
          c.localGet(ST);
          c.structGet(this.stateT(), WS_FINAL_THUNK);
          c.callRef(this.finalThunkSig());
          // GATE FIX (pending-check audit, final-side — d13b-sync-throw-
          // final.cjs, measured BEFORE wiring, per the sibling rule: do not
          // assume write's shape). Node's real `callFinal` DOES wrap
          // `stream._final()` in a try/catch, whose catch arm calls the
          // exact same `onFinish(err)` its own completion-callback argument
          // reaches on a normal call — measured: the resulting 'error'
          // event fires ASYNCHRONOUSLY (well after a 'sync' marker
          // statement already ran), the same deferred shape the callback
          // path already produces via `finalDoneCore`'s own `destroyErrCore`
          // call. So a thunk that throws INSTEAD OF calling its own
          // completion callback needs the IDENTICAL landing, not an
          // immediate crash (contrast doWriteCore just above — genuinely
          // different, not symmetric): extract the pending Error-shaped
          // exception (`tryCatchAsError`, D2's own established idiom, reused
          // verbatim) and hand it to `finalDoneCore`, exactly as if the
          // callback itself had been invoked with it.
          this.deps.tryCatchAsError(c);
          c.localSet(ERR);
          c.localGet(ERR);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(ROOT);
          c.localGet(ERR);
          c.call(this.finalDoneCore());
          c.end();
        });
        c.end();
        this.mb.setBody(idx, [this.stateRef(), this.deps.errRef()], c.bytes());
      },
    );
  },

  /** `(root, errRef|null) -> void` — the `_final` done-closure's landing
   * site (or `maybeFinishCore`'s own direct call when no `_final` is
   * bound): a real error routes to `destroyErrCore` (Node's own
   * `errorOrDestroy`); otherwise flips `prefinished` and schedules
   * 'finish'. */
  finalDoneCore(): number {
    return this.cachedRecursive(
      "finalDoneCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.errRef()], []), "%w.ws.finalDone"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ERR = 1, ST = 2, ARGS = 3;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ROOT);
        c.localGet(ERR);
        c.call(this.destroyErrCore());
        c.return_();
        c.end();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), WS_PREFINISHED);
        // 'prefinish' fires SYNCHRONOUSLY here (Node's real `finishMaybe`
        // — unlike 'finish', which always defers a tick): 1688/1741's own
        // pin, "prefinish" printing between the user's `_final` body and
        // whatever code runs right after `end()` returns.
        this.emitNoArgFrom(c, ROOT, "prefinish", ARGS);
        c.localGet(ROOT);
        c.i32Const(OP_FINISH);
        c.call(this.scheduleTickPublic());
        this.mb.setBody(idx, [this.stateRef(), this.deps.dynArrRef()], c.bytes());
      },
    );
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    afterWriteHeadCore: (typeof sbAfterWritePart)["afterWriteHeadCore"];
    afterWriteCore: (typeof sbAfterWritePart)["afterWriteCore"];
    maybeFinishCore: (typeof sbAfterWritePart)["maybeFinishCore"];
    finalDoneCore: (typeof sbAfterWritePart)["finalDoneCore"];
  }
}
