/* StreamBuilder part: the sync-write-completion defer (its node type and
 * queue), the `_write` and `_flush` done callbacks' landing.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import type { ByteWriter } from "../bytes.js";
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { RS_DESTROYED, WS_LENGTH, WS_SYNC, WS_NEED_DRAIN, WS_SYNC_ERRORED } from "./state.js";
import { WCT_ROOT, WCT_ERR, WCT_CB_CLOS, WCT_NEXT } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbWriteCompletionPart = {
  /* STAGE C PASS 2, Transform's `_transform` completion-callback landing
   * (assembler/stream/done-clos.ts's `doneClosFor`/`dynDoneClosFor` "transform" kind) used
   * to live here as its own `afterTransformCore` function: `data`
   * arrives ALREADY EXTRACTED (doneClosFor's own union-arm read — the
   * completion callback's real declared type, per the project-local
   * ambient, is a CONCRETE `Buffer | string | undefined` union, never
   * `dyn`, so a real wasm `null` means "no data" directly, no dyn-UNDEF
   * sentinel needed); measured directly against Node (p3a/p3c/p3d/p3g):
   * an error skips data entirely and takes the SAME path a plain
   * `_write` callback error already does; success pushes `data` (if
   * non-null — `cb()`/`cb(null, undefined)` pushes nothing, T5's own
   * pin), then falls into the SAME completion `_write` uses. FIX ROUND
   * CONTINUATION (P2-1, probe08) folded this directly into
   * `writeDoneLandingCore`, below, rather than calling it as a separate
   * step — the push must happen BEFORE the WS_SYNC-gated defer decision,
   * not bundled with the (possibly deferred) completion the way this
   * function bundled them; `writeDoneLandingCore`'s own header has the
   * measured mechanism. Whether a data-bearing error (`cb(err, data)`)
   * should still push before erroring is UNMEASURED — this (like the
   * function it replaced) skips data on any error, named per the
   * sibling rule, not exercised by any claim. */

  /* ── FIX ROUND (P2-1, gate finding): the sync-write-completion defer ──
   *
   * MEASURED (node v24.18.1, `node -e`), not assumed: a `_write`
   * callback invoked SYNCHRONOUSLY — before `_write` itself returns —
   * does NOT continue synchronously into the stream's own completion
   * handling (drain/'error'/'close' etc). Node's real `onwrite` checks
   * `state.sync` and, when true, defers via `process.nextTick` instead
   * of calling `afterWrite`/the error path inline:
   *   w.write('x', () => console.log('write-cb'));  // sync _write, sync cb(err|undefined)
   *   console.log('after write() returns');
   * prints "after write() returns" BEFORE "write-cb" every time — the
   * completion is on a LATER turn, never inline, for BOTH the success
   * and error shapes (re-measured for the error shape too — an 'error'
   * listener attached to a stream whose `_write` calls `cb(err)`
   * synchronously fires strictly after the script's own synchronous
   * continuation, interleaved with `process.nextTick` order).
   *
   * This file's OWN `doWriteCore` already tracks the identical window
   * via WS_SYNC (set true immediately before `callRef(writeThunkSig())`,
   * reset false immediately after) — it was write-only state until this
   * fix; nothing ever read it back. `writeDoneLandingCore`, below, is
   * the SHARED landing `doneClosFor`'s own "write"/"transform" kinds
   * now call (assembler/stream/done-clos.ts) INSTEAD OF `afterWriteCore` directly: WS_SYNC
   * true (still inside the synchronous `_write`/
   * `_transform` window) defers by ONE tick via `scheduleWriteCompletion`;
   * WS_SYNC false (the callback fired on some LATER turn, having
   * already yielded control back to the event loop on its own) calls
   * the target directly, Node's own `else` branch, this file's
   * pre-existing behavior unchanged.
   *
   * THIS IS THE ROOT CAUSE of the gate's teardown-order finding, not a
   * pipeline-specific bug: `_read()` pushing a chunk then `push(null)`
   * (ONE synchronous call, both statements back to back) drove the
   * WHOLE downstream chain — pipe's ondata thunk, a Transform's
   * `_transform`, a Writable's `_write`, an erroring `cb(err)` —
   * synchronously to completion (destroy, `scheduleTick(OP_ERROR)`,
   * `scheduleTick(OP_CLOSE)`) BEFORE `push(null)` itself ever ran, so
   * the erroring stage's own teardown got appended to the shared $rTick
   * FIFO ahead of the clean-finishing source's OWN `opEnd`-triggered
   * `OP_CLOSE` — even though the source's natural completion is
   * chronologically FIRST in the user's own source order. With this
   * fix, the erroring stage's `_write`/`_transform` callback (itself
   * invoked synchronously, from deep inside that same nested call)
   * defers its OWN continuation by a tick, letting `push(null)`'s own
   * `opEnd` run and schedule the source's `OP_CLOSE` FIRST — exactly
   * mirroring Node. Nothing here is a pipeline mechanism at all: no
   * ordering RULE was added anywhere in stream.ts for this — the
   * corrected relative order is an emergent property of restoring the
   * ONE missing tick Node's own write path has, the same "let the real
   * mechanism produce the order" discipline `pipelineFinishImpl`'s own
   * header already documents for the OTHER half of this file.
   *
   * FIX ROUND CONTINUATION (still P2-1, gate finding probe08): the
   * defer above is necessary but was not SUFFICIENT — it was deferring
   * TWO things Node keeps separate. MEASURED (node v24.18.1, `node -e`,
   * a Transform piped to an instrumented Writable): a `_transform`
   * callback's PUSH to the readable side (and that push's own
   * synchronous flow to whatever consumes it — e.g. a piped downstream
   * `write()`) happens IMMEDIATELY, inside the `cb(err, data)` call
   * itself, before `cb()` even returns. Only the WRITE-COMPLETION
   * notification (the thing that signals backpressure/drain back to
   * whoever wrote INTO the transform) defers via nextTick — the SAME
   * `state.sync` check documented above, but scoped to completion only.
   * `afterTransformCore` (removed by this continuation) bundled push
   * and completion into one call, so deferring "the completion" via
   * `scheduleWriteCompletion`/`dispatchWriteCompletion` deferred the
   * push too — giving an upstream source room to race ahead with its
   * OWN next `_read()` before a downstream Writable ever saw the
   * transformed chunk (probe08's exact divergence: Node's real
   * interleave is `...t._transform:p1, w._write#1:p1, s._read#3...`;
   * this file's pre-continuation interleave was
   * `...t._transform:p1, s._read#3, w._write#1:p1...`). `writeDoneLandingCore`,
   * below, now does the push UNCONDITIONALLY and IMMEDIATELY (guarded
   * only on `data != null` — a `cb(null)` filtering transform with no
   * data must never `push(null)`, which means EOF, not "nothing to
   * push"; NAMED SIBLING: no corpus claim exercises a filtering
   * transform that drops a chunk this way — see
   * wasm-stream-pipeline.test.ts's own filtering-transform pin, added
   * alongside this fix specifically because the guard's correctness
   * otherwise rides on the Node measurement alone, unexercised) —
   * BEFORE the WS_SYNC-gated defer decision, which now governs ONLY the
   * completion notification, identical for the write and transform
   * kinds (both are just `afterWriteCore(root, err)` now — no kind
   * branch survives on the completion side at all, which is why
   * `afterTransformCore` has no remaining callers and was deleted
   * rather than left as dead code). Two OTHER call sites bundled
   * push+completion the same way `afterTransformCore` did and needed
   * the same correction: `dynDoneClosFor`'s "transform" kind
   * (assembler/stream/done-clos.ts) now routes through `writeDoneLandingCore` too, exactly
   * mirroring `doneClosFor`'s own already-fixed "transform" kind — it
   * was NOT fixed when `doneClosFor` was, a gap discovered only while
   * removing `afterTransformCore`'s last callers. NAMED SIBLING, NOT
   * FIXED HERE: `dynDoneClosFor`'s "write" kind still calls
   * `afterWriteCore()` directly, ungated by WS_SYNC, exactly as before
   * this whole fix round — a dyn-typed `write(chunk, enc, cb)` override
   * may have the SAME q9/q10-class teardown-order bug the typed write
   * path had before the WS_SYNC_ERRORED fix; out of this round's
   * authorized scope, reported not silently patched. NAMED SIBLING, NOT
   * FIXED HERE: `identityTransformThunk` (PassThrough's own default
   * `_transform`, below) already pushed synchronously before this
   * continuation (never needed the push-timing fix) but its completion
   * call was NEVER routed through the WS_SYNC-gated defer at all —
   * it calls `afterWriteCore` directly, unconditionally, same as
   * before. A bare PassThrough's completion is therefore never
   * deferred even when called synchronously; 1814's own `mid` stage
   * IS a bare PassThrough and stays byte-exact regardless (verified),
   * so this is a real but currently-unexercised gap, not a known
   * failure — left untouched, out of scope. */

  writeCompletionT(): number {
    if (this.writeCompletionTField !== null) return this.writeCompletionTField;
    const rootRef = this.deps.rootRef();
    const errRef = this.deps.errRef();
    // FIX ROUND (P2-1 continuation, layer 3): this record used to also
    // carry DATA/IS_TRANSFORM so the dequeue side could re-dispatch to
    // `afterTransformCore` — removed along with that function. The push
    // half now happens synchronously at `writeDoneLandingCore`'s OWN
    // call time (never deferred, per this section's header).
    //
    // LAYER 5 (afterWriteCore split): re-added WCT_CB_CLOS — the bare
    // (root, err) landing above stopped being enough once the completed
    // write's own bookkeeping (pop/decrement/clear-writing) moved to the
    // ALWAYS-IMMEDIATE `afterWriteHeadCore`, which now runs BEFORE this
    // record is even enqueued and captures the completed WREQ's own
    // callback closure — the tail (whichever of `afterWriteCore`'s two
    // call sites eventually fires) needs that value threaded through,
    // since it no longer has the WREQ itself to read it from.
    this.writeCompletionTField = this.mb.selfStructType("%w.ws.writeCompletion", (self) => [
      { storage: rootRef, mutable: false }, // WCT_ROOT
      { storage: errRef, mutable: false }, // WCT_ERR
      { storage: { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }, mutable: false }, // WCT_CB_CLOS
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // WCT_NEXT
    ]);
    return this.writeCompletionTField;
  },

  writeCompletionRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.writeCompletionT() };
  },

  writeCompletionQueue(): { head: number; tail: number } {
    if (this.writeCompletionQueueField === null) {
      const t = this.writeCompletionRef();
      const init = (w: ByteWriter): void => {
        w.u8(0xd0); // ref.null $w.ws.writeCompletion
        w.sleb(this.writeCompletionT());
      };
      this.writeCompletionQueueField = { head: this.mb.addGlobal(t, true, init), tail: this.mb.addGlobal(t, true, init) };
    }
    return this.writeCompletionQueueField;
  },

  /** `(root, err, cbClos) -> void` — appends a deferred completion
   * record and posts the SAME `enqueueRaw()`/nexttick.ts seam
   * `scheduleTick()`/`schedulePipelineFinal()` use, so it interleaves
   * correctly against user nextTicks and every OTHER deferred stream
   * tick — `pipelineTick`'s own precedent, ported for this file's other
   * genuinely distinct work-item shape. */
  scheduleWriteCompletion(): number {
    return this.cachedRecursive(
      "scheduleWriteCompletion",
      () =>
        this.mb.declareFunc(
          this.mb.funcType(
            [this.deps.rootRef(), this.deps.errRef(), { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }],
            [],
          ),
          "%w.ws.scheduleWriteCompletion",
        ),
      (idx) => {
        const q = this.writeCompletionQueue();
        const c = new Code();
        const ROOT = 0, ERR = 1, CBCLOS = 2, N = 3;
        c.localGet(ROOT);
        c.localGet(ERR);
        c.localGet(CBCLOS);
        c.refNull(this.writeCompletionT());
        c.structNew(this.writeCompletionT());
        c.localSet(N);
        c.globalGet(q.tail);
        c.refIsNull();
        c.ifVoid();
        c.localGet(N);
        c.globalSet(q.head);
        c.else_();
        c.globalGet(q.tail);
        c.localGet(N);
        c.structSet(this.writeCompletionT(), WCT_NEXT);
        c.end();
        c.localGet(N);
        c.globalSet(q.tail);
        this.mb.declareFuncRef(this.dispatchWriteCompletion());
        c.refFunc(this.dispatchWriteCompletion());
        c.call(this.deps.enqueueRaw());
        this.mb.setBody(idx, [this.writeCompletionRef()], c.bytes());
      },
    );
  },

  /** `() -> ()` — the raw marker's target: pops ONE completion record
   * and lands it on `afterWriteCore` (the tail — bookkeeping already ran
   * in `afterWriteHeadCore` before this record was even enqueued, this
   * section's own header has the full measured mechanism story). */
  dispatchWriteCompletion(): number {
    return this.cachedRecursive(
      "dispatchWriteCompletion",
      () => this.mb.declareFunc(this.deps.rawFnType(), "%w.ws.dispatchWriteCompletion"),
      (idx) => {
        const q = this.writeCompletionQueue();
        const c = new Code();
        const N = 0, ROOT = 1, ERR = 2, CBCLOS = 3;
        c.globalGet(q.head);
        c.localSet(N);
        c.localGet(N);
        c.structGet(this.writeCompletionT(), WCT_NEXT);
        c.globalSet(q.head);
        c.globalGet(q.head);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.writeCompletionT());
        c.globalSet(q.tail);
        c.end();
        c.localGet(N);
        c.refNull(this.writeCompletionT());
        c.structSet(this.writeCompletionT(), WCT_NEXT);
        c.localGet(N);
        c.structGet(this.writeCompletionT(), WCT_ROOT);
        c.localSet(ROOT);
        c.localGet(N);
        c.structGet(this.writeCompletionT(), WCT_ERR);
        c.localSet(ERR);
        c.localGet(N);
        c.structGet(this.writeCompletionT(), WCT_CB_CLOS);
        c.localSet(CBCLOS);
        c.localGet(ROOT);
        c.localGet(ERR);
        c.localGet(CBCLOS);
        c.call(this.afterWriteCore());
        this.mb.setBody(
          idx,
          [this.writeCompletionRef(), this.deps.rootRef(), this.deps.errRef(), { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }],
          c.bytes(),
        );
      },
    );
  },

  /** `(root, err, data, isTransform: i32) -> void` — PUBLIC: the shared
   * landing `doneClosFor`'s "write"/"transform" kinds call instead of
   * `afterWriteCore` directly (assembler/stream/done-clos.ts). This section's own header
   * has the full measured mechanism story — the WS_SYNC_ERRORED flag,
   * the push/completion split, and (afterWriteCore's own header) the
   * queue-continuation/completion-tail split. */
  writeDoneLandingCore(): number {
    return this.cachedRecursive(
      "writeDoneLandingCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.errRef(), this.deps.bytesRef(), I32], []), "%w.ws.writeDoneLanding"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ERR = 1, DATA = 2, ISXFORM = 3, ST = 4, CBCLOS = 5, NEEDTICK = 6;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        // FIX ROUND (P2-1): mark WS_SYNC_ERRORED IMMEDIATELY, before the
        // WS_SYNC-gated defer decision below — visible to writeCore's own
        // return-value formula the instant doWriteCore() returns, exactly
        // mirroring Node's own state.errored (WS_SYNC_ERRORED's own
        // header has the full measured story).
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), WS_SYNC_ERRORED);
        this.emitSetErrored(c, ST, ERR);
        c.end();
        // FIX ROUND CONTINUATION (P2-1, probe08): the push half of a
        // transform's completion is NEVER deferred — Node's own
        // `_transform` callback pushes to the readable side (and flows
        // synchronously to whatever consumes it) inside the callback
        // itself, decoupled from the write-completion notification below
        // (this section's own header has the measured A/B probe). Guard
        // on `data != null`: a `cb(null)` filtering transform with no
        // data must fall through to nothing here, NOT `pushCore(null)` —
        // that means EOF, not "no chunk this time" (wasm-stream-pipeline
        // .test.ts's filtering-transform pin exercises exactly this).
        c.localGet(ISXFORM);
        c.ifVoid();
        c.localGet(ERR);
        c.refIsNull();
        c.ifVoid();
        c.localGet(DATA);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ROOT);
        c.localGet(DATA);
        c.i32Const(0); // front: false — an ordinary tail push
        c.call(this.pushCore());
        c.drop(); // same as the old afterTransformCore: the should-push-more answer is not observed here
        c.end();
        c.end();
        c.end();
        // LAYER 5 (afterWriteCore split): the ALWAYS-IMMEDIATE half —
        // bookkeeping + (unless this is a fresh error) the next queued
        // entry's own dispatch — runs UNCONDITIONALLY here, before any
        // defer decision. afterWriteHeadCore's own header has the
        // measured mechanism; this is what fixes probe08's residual.
        c.localGet(ROOT);
        c.localGet(ERR);
        c.call(this.afterWriteHeadCore());
        c.localSet(CBCLOS);
        // The REMAINING tail (afterWriteCore) is what stays behind a
        // defer gate — for an ERROR, the SAME bare WS_SYNC gate as
        // before (Node's onwriteError: wholesale-deferred whenever
        // sync, no needTick refinement — afterWriteCore's own header).
        // For SUCCESS, the gate is WS_SYNC && needTick, the ported
        // condition (afterWriteCore's own header cites the source lines
        // and flags the RS_DESTROYED clause as approximated-by-intent).
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(1); // error: needTick is moot, the gate is bare WS_SYNC
        c.localSet(NEEDTICK);
        c.else_();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_NEED_DRAIN);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_LENGTH);
        c.f64Const(0);
        c.f64Eq();
        c.i32And();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_DESTROYED);
        c.i32Or();
        c.localGet(CBCLOS);
        c.refIsNull();
        c.i32Eqz();
        c.i32Or();
        c.localSet(NEEDTICK);
        c.end();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_SYNC);
        c.localGet(NEEDTICK);
        c.i32And();
        c.ifVoid();
        c.localGet(ROOT);
        c.localGet(ERR);
        c.localGet(CBCLOS);
        c.call(this.scheduleWriteCompletion());
        c.else_();
        c.localGet(ROOT);
        c.localGet(ERR);
        c.localGet(CBCLOS);
        c.call(this.afterWriteCore());
        c.end();
        this.mb.setBody(
          idx,
          [this.stateRef(), { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }, I32],
          c.bytes(),
        );
      },
    );
  },

  /** `(root, errRef|null, bytesRef|null) -> void` — STAGE C PASS 2,
   * Transform: `_flush`'s completion-callback landing site. `data`
   * arrives already-extracted (doneClosFor's own union-arm read — see
   * `writeDoneLandingCore`'s own header for the full correction story on
   * the sibling "transform" kind). Measured directly against Node
   * (p3b/p3f/p3g/p3h — your own trace, `T6.final [as _final]`): `_flush`
   * interposes as Transform's OWN internal `_final` (the construction
   * side populates WS_FINAL_CLOS/THUNK with a bridge to the user's
   * `_flush`, NOT an event listener), so its error takes `_final`'s
   * existing error path (`finalDoneCore`'s own `destroyErrCore` branch),
   * unchanged. Success: push `data` if present (already bytes, no
   * coercion here), UNCONDITIONALLY push(null) (ends
   * the readable side — Node does this whether or not `_flush` was even
   * defined, p3e's PassThrough-with-no-_flush pin), THEN `finalDoneCore`
   * — which is what fires 'prefinish' AND schedules 'finish'. Ordering
   * measured, not assumed: p3g shows the flush-pushed 'data' event
   * landing BEFORE 'prefinish' in real Node, and `finalDoneCore` firing
   * 'prefinish' only AFTER this function's own push-then-null-then-call
   * sequence reproduces that order for free — no divergence to name
   * here. */
  flushDoneCore(): number {
    return this.cached("flushDoneCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, this.deps.errRef(), this.deps.bytesRef()], []), "%w.ws.flushDone");
      const c = new Code();
      const ROOT = 0, ERR = 1, DATA = 2;
      c.localGet(ERR);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(ERR);
      c.call(this.finalDoneCore());
      c.return_();
      c.end();
      c.localGet(DATA);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(DATA);
      c.i32Const(0);
      c.call(this.pushCore());
      c.drop();
      c.end();
      c.localGet(ROOT);
      c.call(this.pushNullCore());
      c.drop(); // pushNullCore's own i32 answer is always false (its own header) — nothing to observe
      c.localGet(ROOT);
      c.refNull(this.errType());
      c.call(this.finalDoneCore());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    writeCompletionT: (typeof sbWriteCompletionPart)["writeCompletionT"];
    writeCompletionRef: (typeof sbWriteCompletionPart)["writeCompletionRef"];
    writeCompletionQueue: (typeof sbWriteCompletionPart)["writeCompletionQueue"];
    scheduleWriteCompletion: (typeof sbWriteCompletionPart)["scheduleWriteCompletion"];
    dispatchWriteCompletion: (typeof sbWriteCompletionPart)["dispatchWriteCompletion"];
    writeDoneLandingCore: (typeof sbWriteCompletionPart)["writeDoneLandingCore"];
    flushDoneCore: (typeof sbWriteCompletionPart)["flushDoneCore"];
  }
}
