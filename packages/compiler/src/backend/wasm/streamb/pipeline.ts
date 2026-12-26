/* StreamBuilder part: stream.pipeline: its final-callback tick queue,
 * the per-stage watchers, the final settle and the registration.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import type { ByteWriter } from "../bytes.js";
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { RS_END_EMITTED, RS_ERROR, RS_EMIT_CLOSE, RS_CLOSE_EMITTED, WS_FINISHED, FIN_HEAD } from "./state.js";
import {
  FIN_SIDE_R,
  FIN_SIDE_W,
  FIN_SIDE_RW,
  FIN_KIND_CB,
  FIN_KIND_DYN,
  FIN_KIND_PIPELINE,
  FE_CLOS,
  FE_ROLE,
  PCTX_N,
  PCTX_CLOSED_COUNT,
  PCTX_ERRORSET,
  PCTX_ERROR_IS_PLACEHOLDER,
  PCTX_ERROR,
  PCTX_FINAL_KIND,
  PCTX_FINAL_CLOS,
  PCTX_FINAL_THUNK,
  PCTX_STAGES,
  PT_CTX,
  PT_NEXT,
  OP_FIN,
} from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbPipelinePart = {
  pipelineQ(): { head: number; tail: number } {
    if (this.pipelineTickQueue === null) {
      const t = this.pipelineTickRef();
      const init = (w: ByteWriter): void => {
        w.u8(0xd0); // ref.null $w.rs.pipelineTick
        w.sleb(this.pipelineTickT());
      };
      this.pipelineTickQueue = { head: this.mb.addGlobal(t, true, init), tail: this.mb.addGlobal(t, true, init) };
    }
    return this.pipelineTickQueue;
  },

  /** `(ctx) -> void` — schedules ctx's final callback ONE tick from now
   * (probe12's own extra hop), via the SAME `enqueueRaw()`/nexttick.ts
   * seam `scheduleTick()` uses, so it interleaves correctly against
   * user nextTicks and every OTHER deferred stream tick. */
  schedulePipelineFinal(): number {
    return this.cachedRecursive(
      "schedulePipelineFinal",
      () => this.mb.declareFunc(this.mb.funcType([this.pipelineCtxRef()], []), "%w.rs.schedulePipelineFinal"),
      (idx) => {
        const q = this.pipelineQ();
        const c = new Code();
        const CTX = 0, N = 1;
        c.localGet(CTX);
        c.refNull(this.pipelineTickT());
        c.structNew(this.pipelineTickT());
        c.localSet(N);
        c.globalGet(q.tail);
        c.refIsNull();
        c.ifVoid();
        c.localGet(N);
        c.globalSet(q.head);
        c.else_();
        c.globalGet(q.tail);
        c.localGet(N);
        c.structSet(this.pipelineTickT(), PT_NEXT);
        c.end();
        c.localGet(N);
        c.globalSet(q.tail);
        this.mb.declareFuncRef(this.dispatchPipelineFinal());
        c.refFunc(this.dispatchPipelineFinal());
        c.call(this.deps.enqueueRaw());
        this.mb.setBody(idx, [this.pipelineTickRef()], c.bytes());
      },
    );
  },

  /** `() -> ()` — the raw marker's target: pops ONE ctx off the queue
   * and fires its final callback. Only one kind of work item ever rides
   * this queue, so there is no op-code dispatch at all (PT_NEXT's own
   * header explains why this queue is not shared with $rTick). */
  dispatchPipelineFinal(): number {
    return this.cachedRecursive(
      "dispatchPipelineFinal",
      () => this.mb.declareFunc(this.deps.rawFnType(), "%w.rs.dispatchPipelineFinal"),
      (idx) => {
        const q = this.pipelineQ();
        const c = new Code();
        const N = 0, CTX = 1;
        c.globalGet(q.head);
        c.localSet(N);
        c.localGet(N);
        c.structGet(this.pipelineTickT(), PT_NEXT);
        c.globalSet(q.head);
        c.globalGet(q.head);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.pipelineTickT());
        c.globalSet(q.tail);
        c.end();
        c.localGet(N);
        c.refNull(this.pipelineTickT());
        c.structSet(this.pipelineTickT(), PT_NEXT);
        c.localGet(N);
        c.structGet(this.pipelineTickT(), PT_CTX);
        c.localSet(CTX);
        c.localGet(CTX);
        c.call(this.firePipelineFinal());
        c.call(this.deps.raiseCarried());
        this.mb.setBody(idx, [this.pipelineTickRef(), this.pipelineCtxRef()], c.bytes());
      },
    );
  },

  /* ── pipeline() (STAGE D P2, board #77) ──────────────────────────────
   *
   * Byte transfer reuses pipeCore() pairwise, untouched — pipeCore is
   * PURE data/drain/end wiring with no eos()/premature-close logic of
   * its own (confirmed by reading its body before this section was
   * written). Everything below is NEW: the destroy-cascade + finishCount
   * bookkeeping Node's own pipeline.js layers ON TOP of pipe()+eos(),
   * via a `destroyer(stream, reading, writing)`-style watcher — ONE per
   * STAGE (not one per adjacent pipe() pair) — that this file builds as
   * a NEW FIN_KIND_PIPELINE entry on each stage's OWN existing FIN_HEAD,
   * reusing P1's list/detach/fire/OP_FIN machinery verbatim. */

  /** `(ctx, err, isPlaceholder: i32) -> void` — Node's own `finishImpl`,
   * ported (rD-node §1b, re-verified against probe09 for the
   * supersession rule): overwrites the captured error when NOTHING is
   * captured yet, OR when whatever IS captured is itself a placeholder
   * (premature-close synthesized by a stage's own destroyer watcher, NOT
   * a real 'error' event) — regardless of whether the NEW error is
   * itself real or a placeholder; a captured REAL error is never
   * overwritten by anything. Then, UNCONDITIONALLY (every call, not just
   * the one that just overwrote), destroys every stage with whatever
   * ctx.ERROR now holds — this mirrors Node's own "drain the [already-
   * emptied-or-not] destroys queue on every call where an error is
   * captured" behavior exactly, and relies entirely on destroyErrCore's
   * OWN existing RS_DESTROYED idempotency guard to make a repeat or
   * self-destroy call a free no-op — the SAME guard that already makes a
   * naturally-finished stage's own subsequent destroy() call harmless.
   * This is what reproduces 1814's own asserted teardown order
   * (t-close,s-err,s-close,w-err,w-close) with ZERO ordering logic of
   * its own: t's own destroy() (from its own _transform callback error)
   * already has [OP_ERROR(t), OP_CLOSE(t)] queued on the SHARED tick
   * FIFO before this cascade even runs (this function is called
   * SYNCHRONOUSLY from t's own 'error' event handler, itself firing
   * from inside t's own OP_ERROR tick); the cascade's destroy(s) and
   * destroy(w) calls append FRESH [OP_ERROR, OP_CLOSE] pairs onto the
   * SAME queue, after t's already-pending OP_CLOSE — the observed order
   * is a race that falls out of the existing FIFO, not a rule, and must
   * not be restated as one. */
  pipelineFinishImpl(): number {
    return this.cachedRecursive(
      "pipelineFinishImpl",
      () => this.mb.declareFunc(this.mb.funcType([this.pipelineCtxRef(), this.deps.errRef(), I32], []), "%w.rs.pipelineFinishImpl"),
      (idx) => {
        const c = new Code();
        const CTX = 0, ERR = 1, ISPLACEHOLDER = 2, I = 3, N = 4;
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_ERRORSET);
        c.i32Eqz();
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_ERROR_IS_PLACEHOLDER);
        c.i32Or();
        c.ifVoid();
        c.localGet(CTX);
        c.localGet(ERR);
        c.structSet(this.pipelineCtxT(), PCTX_ERROR);
        c.localGet(CTX);
        c.localGet(ISPLACEHOLDER);
        c.structSet(this.pipelineCtxT(), PCTX_ERROR_IS_PLACEHOLDER);
        c.localGet(CTX);
        c.i32Const(1);
        c.structSet(this.pipelineCtxT(), PCTX_ERRORSET);
        c.end();
        // Unconditional cascade, construction order, using whatever
        // ctx.ERROR now holds (this call's own error, or an earlier
        // real one this call did NOT overwrite).
        c.i32Const(0);
        c.localSet(I);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_N);
        c.localSet(N);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_STAGES);
        c.localGet(I);
        c.arrayGet(this.pipelineStagesArrT());
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_ERROR);
        c.call(this.destroyErrCore());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.mb.setBody(idx, [I32, I32], c.bytes());
      },
    );
  },

  /** `(root, entry) -> void` — a pipeline stage's OWN destroyer-style
   * watcher fire (FIN_KIND_PIPELINE, dispatched from fireFinListCore's
   * own walk, NOT fireOneFin — see fireFinListCore's own comment on
   * why). Computes real-vs-placeholder-vs-clean using the SAME two-check
   * shape `finComputeErr` already established for CB/PROMISE (real
   * RS_ERROR wins; else a role-based premature-close synthesis), but
   * role-based (FE_ROLE, this stage's POSITION in ITS pipeline) rather
   * than RS_SIDES-based (this stream's OWN construction-time kind) —
   * pipeline's role assignment has no call-site-static-type axis at all,
   * so there is nothing here analogous to RS_SIDES's own upcast
   * divergence risk. GATE MOD 1: a non-clean status routes through the
   * SAME `pipelineFinishImpl` the raw 'error' listener uses (captures
   * the error, runs the cascade) — a stage destroyed prematurely mid-
   * pipeline (dst.destroy(), every construct in-tier once this lands)
   * must FAIL the pipeline, not just silently count as closed; a clean
   * status only counts. Every fire (clean or not) increments
   * CLOSED_COUNT and, once it reaches N, schedules the final callback
   * (the extra hop, probe12). */
  firePipelineStageWatcher(): number {
    return this.cachedRecursive(
      "firePipelineStageWatcher",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.finEntryRef()], []), "%w.rs.firePipelineStageWatcher"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ENTRY = 1, ST = 2, CTX = 3, ROLE = 4;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ENTRY);
        c.structGet(this.finEntryT(), FE_CLOS);
        c.refCast(this.pipelineCtxT());
        c.localSet(CTX);
        c.localGet(ENTRY);
        c.structGet(this.finEntryT(), FE_ROLE);
        c.localSet(ROLE);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_ERROR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        // Real error: this stage's OWN RS_ERROR is set.
        c.localGet(CTX);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_ERROR);
        c.i32Const(0); // isPlaceholder = false
        c.call(this.pipelineFinishImpl());
        c.else_();
        // Role-based premature-close synthesis — finComputeErr's own
        // two conditions, ported for FE_ROLE instead of RS_SIDES.
        c.localGet(ROLE);
        c.i32Const(FIN_SIDE_W);
        c.i32Ne();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_END_EMITTED);
        c.i32Eqz();
        c.i32And();
        c.localGet(ROLE);
        c.i32Const(FIN_SIDE_R);
        c.i32Ne();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_FINISHED);
        c.i32Eqz();
        c.i32And();
        c.i32Or();
        c.ifVoid();
        c.localGet(CTX);
        this.deps.buildErrorLit(c, "%Error", "Error", (cc) => this.deps.lit(cc, "Premature close"), "ERR_STREAM_PREMATURE_CLOSE");
        c.i32Const(1); // isPlaceholder = true
        c.call(this.pipelineFinishImpl());
        c.end();
        c.end();
        c.localGet(CTX);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_CLOSED_COUNT);
        c.i32Const(1);
        c.i32Add();
        c.structSet(this.pipelineCtxT(), PCTX_CLOSED_COUNT);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_CLOSED_COUNT);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_N);
        c.i32Eq();
        c.ifVoid();
        c.localGet(CTX);
        c.call(this.schedulePipelineFinal());
        c.end();
        this.mb.setBody(idx, [this.stateRef(), this.pipelineCtxRef(), I32], c.bytes());
      },
    );
  },

  /** `(ctx) -> void` — the terminal dispatcher: fires ONCE, when
   * PCTX_CLOSED_COUNT reaches PCTX_N (scheduled by
   * schedulePipelineFinal/dispatchPipelineFinal's own extra-hop tick
   * queue, probe12's own extra hop). Dispatches on PCTX_FINAL_KIND
   * exactly like fireOneFin dispatches on FE_KIND, but `this` is fixed
   * to the LAST stage (STAGES[N-1] — lowering/stream/module-calls.ts's own `thisType =
   * last.type` contract) rather than ROOT: pipeline()'s callback/promise
   * resolves against the destination stream, not any one watcher's own
   * stream.
   *
   * FIN_KIND_CB: PCTX_FINAL_THUNK is a `finThunkFor(...)`-built adapter,
   * the SAME destroyThunkSig() ABI fireOneFin's own CB branch calls
   * through — finThunkFor is reused VERBATIM (lowering/stream/module-calls.ts's own
   * contract: pipeline's callback tuple is `[errorOrNull(L)]`, IDENTICAL
   * to finished()'s own shape, so no second thunk-building function was
   * needed).
   *
   * FIN_KIND_DYN: 1814's own `wrap(fn)` shape — the frontend cannot pin
   * the callback to a static func type, so PCTX_FINAL_CLOS holds a raw
   * dyn FUNC value instead of a closure struct, called through
   * `dyn.callFn()` with a 2-element args array. Live-measured (this
   * file's `fromError` dep doc, above): Node always calls the pipeline
   * callback with TWO arguments, `(err, val)`, and `val` is undefined in
   * every shape this tier's corpus reaches — so the second element is a
   * fixed `undefinedDynGlobal`, never threaded from anywhere else. A
   * pending exception the callee itself raises is NOT checked here — the
   * same "caller already checks" contract `jsonParse` documents: this
   * function only ever runs via `dispatchPipelineFinal`, itself always
   * reached through `enqueueRaw()`, so nexttick.ts's own drain loop
   * checks `excKind()` right after this returns (fireOneFin's own CB
   * branch leans on the identical contract for its own `callRef`).
   *
   * FIN_KIND_PROMISE (sp.pipeline): settles PCTX_FINAL_CLOS (a promRef)
   * directly — fireOneFin's own PROMISE branch, ported verbatim (a void
   * success resolves with the same fixed f64/0-kind payload, never read
   * back). */
  firePipelineFinal(): number {
    return this.cachedRecursive(
      "firePipelineFinal",
      () => this.mb.declareFunc(this.mb.funcType([this.pipelineCtxRef()], []), "%w.rs.firePipelineFinal"),
      (idx) => {
        const c = new Code();
        const CTX = 0, ERR = 1, LAST = 2, P = 3, FN = 4, ARGS = 5;
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_ERROR);
        c.localSet(ERR);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_STAGES);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_N);
        c.i32Const(1);
        c.i32Sub();
        c.arrayGet(this.pipelineStagesArrT());
        c.localSet(LAST);

        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_FINAL_KIND);
        c.i32Const(FIN_KIND_CB);
        c.i32Eq();
        c.ifVoid();
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_FINAL_CLOS);
        c.localGet(LAST);
        c.localGet(ERR);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_FINAL_THUNK);
        c.callRef(this.destroyThunkSig());
        c.else_();
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_FINAL_KIND);
        c.i32Const(FIN_KIND_DYN);
        c.i32Eq();
        c.ifVoid();
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_FINAL_CLOS);
        c.refCast(this.deps.dynT());
        c.localSet(FN);
        c.i32Const(2); // the dyn-vec's own `len` field, ahead of `buf` (emitDataFrom's own precedent)
        c.localGet(ERR);
        c.refIsNull();
        c.ifResult(this.deps.dynRef());
        c.globalGet(this.deps.undefinedDynGlobal());
        c.else_();
        c.localGet(ERR);
        c.call(this.deps.fromError());
        c.end();
        c.globalGet(this.deps.undefinedDynGlobal());
        c.arrayNewFixed(this.deps.dynArrBufType(), 2);
        c.structNew(this.deps.dynArrStructType());
        c.localSet(ARGS);
        c.localGet(FN);
        c.localGet(ARGS);
        this.deps.lit(c, "value");
        c.call(this.deps.callFn());
        c.drop();
        c.else_();
        // FIN_KIND_PROMISE (sp.pipeline) — fireOneFin's own promise-
        // settle shape, ported verbatim.
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_FINAL_CLOS);
        c.refCast(this.promType());
        c.localSet(P);
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(P);
        c.i32Const(this.deps.excTag.obj);
        c.f64Const(0);
        c.localGet(ERR);
        this.deps.errPreOf(c, (cc) => cc.localGet(ERR));
        c.i32Const(2);
        c.call(this.deps.promSettle());
        c.else_();
        c.localGet(P);
        c.i32Const(this.deps.excTag.f64);
        c.f64Const(0);
        c.refNull(this.errType());
        c.i32Const(-1);
        c.i32Const(1);
        c.call(this.deps.promSettle());
        c.end();
        c.end();
        c.end();
        this.mb.setBody(
          idx,
          [this.deps.errRef(), this.deps.rootRef(), this.deps.promRef(), this.deps.dynRef(), this.deps.dynArrRef()],
          c.bytes(),
        );
      },
    );
  },

  /** pipeline()'s own internal 'error' listener thunk, registered on
   * EVERY stage — Node's own pipeline() registers a real 'error'
   * listener on each stream as a side effect of being called (`opError`'s
   * own STAGE D note: this is why pipeline "owns" the error and no
   * unhandled-'error' crash occurs — 1814's own header comment). Calls
   * `pipelineFinishImpl` SYNCHRONOUSLY — from inside the erroring
   * stage's own OP_ERROR tick, which is what reproduces Node's own
   * teardown order as an emergent FIFO property (`pipelineFinishImpl`'s
   * own header explains why, in detail, and it must not be restated as
   * a rule here either).
   *
   * LAYER 6 (P2-1 fix round, bounded diagnosis, err-bucket hypothesis
   * CONFIRMED by reading events.ts): this thunk MUST be declared against
   * `errThunkSig()` (`(clos: eq, err: errRef) -> void`, a real error
   * reference directly — no dyn box, no `toError()` unboxing needed at
   * all) and registered via `errEntryAppend`, NOT the general family
   * (`thunkSig()`/`entryAppend`) this used before. `errDispatch()`/
   * `hasErrorListeners()` read ONLY `reg.errBucket` (confirmed reading
   * both bodies) — the general family's own `entryAppend(root, "error",
   * ...)` creates a bucket named "error" inside `reg.head` instead, a
   * DIFFERENT storage, structurally invisible to both. That was the
   * actual root cause of probe08's residual (measured via direct
   * instrumentation, prior pass of this fix round): this thunk was
   * confirmed REGISTERED on every stage but never actually INVOKED when
   * `errDispatch()` ran for the erroring stage, so the cascade this
   * thunk is supposed to trigger only ever happened LATER in practice,
   * via `firePipelineStageWatcher`'s own FIN_HEAD-list dispatch from
   * `buildOpClose`'s `fireFinListCore()` call — after 'close' already
   * emitted, exactly probe08's observed w-close-before-t-_destroy
   * divergence. */
  pipelineErrThunk(): number {
    return this.cached("pipelineErrThunk", () => {
      const idx = this.mb.declareFunc(this.deps.errThunkSig(), "%w.rs.pipelineErrThunk");
      const c = new Code();
      const CLOS = 0, ERR = 1, CTX = 2;
      c.localGet(CLOS);
      c.refCast(this.pipelineCtxT());
      c.localSet(CTX);
      c.localGet(CTX);
      c.localGet(ERR);
      c.i32Const(0); // isPlaceholder = false
      c.call(this.pipelineFinishImpl());
      this.mb.setBody(idx, [this.pipelineCtxRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, ctx, role: i32) -> void` — registers ONE stage's own
   * FIN_KIND_PIPELINE watcher (`finRegisterCbCore`'s own already-closed
   * fast path + emitClose:false trap, ported: pipeline's watchers ride
   * the SAME FIN_HEAD list finished()/eos() use, so the SAME "this
   * mechanism can only ever fire from opClose" constraint applies — no
   * new failure class, the existing one) AND the raw 'error' listener
   * (`pipelineErrThunk`, above). LAYER 6: registration goes through
   * `errEntryAppend` — the err-bucket's OWN door — NOT the general
   * `entryAppend` this used before (`pipelineErrThunk`'s own header has
   * the full measured story: the general family's bucket, even one
   * literally named "error", is invisible to `errDispatch`). */
  pipelineRegisterOneStage(): number {
    return this.cachedRecursive(
      "pipelineRegisterOneStage",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.pipelineCtxRef(), I32], []), "%w.rs.pipelineRegisterOneStage"),
      (idx) => {
        this.mb.declareFuncRef(this.pipelineErrThunk());
        const c = new Code();
        const ROOT = 0, CTX = 1, ROLE = 2, ST = 3, ENTRY = 4;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_EMIT_CLOSE);
        c.ifVoid();
        c.localGet(ST);
        c.structGet(this.stateT(), FIN_HEAD);
        c.i32Const(FIN_KIND_PIPELINE);
        c.localGet(CTX);
        c.refNull(this.destroyThunkSig()); // FE_THUNK — unused for FIN_KIND_PIPELINE
        c.localGet(ROLE);
        c.structNew(this.finEntryT());
        c.localSet(ENTRY);
        c.localGet(ST);
        c.localGet(ENTRY);
        c.structSet(this.stateT(), FIN_HEAD);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_CLOSE_EMITTED);
        c.ifVoid();
        c.localGet(ROOT);
        c.i32Const(OP_FIN);
        c.call(this.scheduleTick());
        c.end();
        c.else_();
        this.deps.fence(c, (cc) => this.deps.lit(cc, "pipeline() over a stream constructed with emitClose:false is not supported yet"));
        c.end();
        // The raw 'error' listener — errEntryAppend's own (root, clos,
        // thunk, once, prepend) ABI: no `name` (the bucket IS "error" by
        // definition), no `orig` (an internal registration has no
        // wrapped-listener identity to track) — errEntryAppend's own
        // header in events.ts.
        c.localGet(ROOT);
        c.localGet(CTX);
        c.refFunc(this.pipelineErrThunk());
        c.i32Const(0); // once
        c.i32Const(0); // prepend
        c.call(this.deps.errEntryAppend());
        this.mb.setBody(idx, [this.stateRef(), this.finEntryRef()], c.bytes());
      },
    );
  },

  /** `(ctx) -> void` — pipeline()'s own top-level registration: pairwise
   * `pipeCore()` byte-transfer wiring (untouched machinery, `end: true`
   * always — Node's own pipeline.js default for every adjacent pair,
   * this section's own header) plus each stage's OWN destroyer-style
   * watcher and raw 'error' listener (`pipelineRegisterOneStage`).
   * Role-by-POSITION, live-measured (not assumed): the SOURCE (i=0) is
   * FIN_SIDE_R, the DESTINATION (i=N-1) is FIN_SIDE_W, and every MIDDLE
   * stage is FIN_SIDE_RW — confirmed directly against real Node (a
   * middle Transform stage, destroyed after its OWN read side had ended
   * but before its OWN write side had finished, DOES report
   * ERR_STREAM_PREMATURE_CLOSE; an R-only role would not have). N==1 is
   * unreachable: `stream.pipeline`/`stream.pipelineDyn`/`sp.pipeline`
   * all refuse below 2/3 arguments respectively at lowering (lower-
   * stream.ts), so `i===0 && i===N-1` never both hold here.
   *
   * Emitter.ts's pipeline dispatch case builds the fully-populated ctx
   * (PCTX_N/STAGES/FINAL_KIND/FINAL_CLOS/FINAL_THUNK) BEFORE calling
   * this — this function only wires, never allocates.
   *
   * S053 (registered, NOT built): Node's real `pipeline()` validates
   * every PIPE-TO stage BEFORE wiring anything — the error message is
   * exact and load-bearing ("Cannot pipe TO a closed or destroyed
   * stream"): every stage except the SOURCE is piped-to by its
   * predecessor, so a MIDDLE or DESTINATION stage already destroyed at
   * call time makes `pipeline()` throw SYNCHRONOUSLY (ERR_STREAM_
   * UNABLE_TO_PIPE), the callback never invoked — but a pre-destroyed
   * SOURCE is NOT a divergence at all (measured both sides: Node itself
   * settles that case asynchronously via premature-close, matching this
   * tier already). This function has no pre-flight check at any
   * position — every stage wires normally and settles later via the
   * ordinary premature-close route (S053's own header has the full
   * three-position measured story). Board item #81 (lead-side) is this
   * check, scoped correctly by S053's own mechanism note: NOT a blanket
   * walk over PCTX_STAGES (that would wrongly make source throw too,
   * creating a new divergence at the one position that's currently
   * correct) — the check belongs on the DESTINATION side of each
   * `pipeCore()` pairwise call, i.e. stages `1..N-1`, never stage `0`. */
  pipelineRegisterCore(): number {
    return this.cachedRecursive(
      "pipelineRegisterCore",
      () => this.mb.declareFunc(this.mb.funcType([this.pipelineCtxRef()], []), "%w.rs.pipelineRegister"),
      (idx) => {
        this.mb.declareFuncRef(this.pipelineErrThunk());
        const c = new Code();
        const CTX = 0, N = 1, STAGES = 2, I = 3, ROLE = 4;
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_N);
        c.localSet(N);
        c.localGet(CTX);
        c.structGet(this.pipelineCtxT(), PCTX_STAGES);
        c.localSet(STAGES);

        // Pairwise: pipeCore(STAGES[i], STAGES[i+1], end=true), i in [0, N-2].
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32Const(1);
        c.i32Sub();
        c.i32GeS();
        c.brIf(1);
        c.localGet(STAGES);
        c.localGet(I);
        c.arrayGet(this.pipelineStagesArrT());
        c.localGet(STAGES);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.arrayGet(this.pipelineStagesArrT());
        c.i32Const(1); // end = true, always (pipeline.js's own default)
        c.call(this.pipeCore());
        c.drop();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();

        // Per-stage: role by position, then FIN_KIND_PIPELINE watcher +
        // raw 'error' listener.
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(I);
        c.i32Eqz();
        c.ifResult(I32);
        c.i32Const(FIN_SIDE_R);
        c.else_();
        c.localGet(I);
        c.localGet(N);
        c.i32Const(1);
        c.i32Sub();
        c.i32Eq();
        c.ifResult(I32);
        c.i32Const(FIN_SIDE_W);
        c.else_();
        c.i32Const(FIN_SIDE_RW);
        c.end();
        c.end();
        c.localSet(ROLE);
        c.localGet(STAGES);
        c.localGet(I);
        c.arrayGet(this.pipelineStagesArrT());
        c.localGet(CTX);
        c.localGet(ROLE);
        c.call(this.pipelineRegisterOneStage());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.mb.setBody(idx, [I32, this.pipelineStagesArrRef(), I32, I32], c.bytes());
      },
    );
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    pipelineQ: (typeof sbPipelinePart)["pipelineQ"];
    schedulePipelineFinal: (typeof sbPipelinePart)["schedulePipelineFinal"];
    dispatchPipelineFinal: (typeof sbPipelinePart)["dispatchPipelineFinal"];
    pipelineFinishImpl: (typeof sbPipelinePart)["pipelineFinishImpl"];
    firePipelineStageWatcher: (typeof sbPipelinePart)["firePipelineStageWatcher"];
    firePipelineFinal: (typeof sbPipelinePart)["firePipelineFinal"];
    pipelineErrThunk: (typeof sbPipelinePart)["pipelineErrThunk"];
    pipelineRegisterOneStage: (typeof sbPipelinePart)["pipelineRegisterOneStage"];
    pipelineRegisterCore: (typeof sbPipelinePart)["pipelineRegisterCore"];
  }
}
