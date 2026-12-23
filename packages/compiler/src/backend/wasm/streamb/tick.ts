/* StreamBuilder part: the state struct's lazy creation (stateEnsure),
 * the error and promise types, and the stream's own tick FIFO: its
 * queue, scheduleTick and the one-at-a-time dispatch (dispatchOne).
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import type { ByteWriter } from "../bytes.js";
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { STREAM_STATE } from "./state.js";
import {
  EQ_HEAP,
  FIN_SIDE_UNSET,
  RT_ROOT,
  RT_OP,
  RT_NEXT,
  OP_READABLE,
  OP_RESUME,
  OP_END,
  OP_ERROR,
  OP_CLOSE,
  OP_READMORE,
  OP_DRAIN,
  OP_FINISH,
  OP_FIRE_DISCARDED,
  OP_AUTO_END,
  OP_FIN,
  OP_LOOP,
  OP_FAILED,
} from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbTickPart = {
  /* ── state lookup ──────────────────────────────────────────────────── */

  /** `(root) -> state` — lazily allocates the state struct with every
   * scalar at its zero/unset default and stores it back into the root's
   * own stream-state field (mirrors events.ts's regEnsure). Construction
   * (readable.new/init) calls this THEN immediately overwrites hwm/auto-
   * destroy/emitClose/the read closure — this function only guarantees a
   * non-null state exists, exactly like regEnsure's own contract. */
  stateEnsure(): number {
    return this.cached("stateEnsure", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [this.stateRef()]), "%w.rs.stateEnsure");
      const c = new Code();
      const R = 0, N = 1;
      c.localGet(R);
      c.structGet(this.deps.rootStruct(), STREAM_STATE);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(65536); // hwm default (overwritten by construction; Node's real non-Windows default)
      c.f64Const(0); // length
      c.refNull(this.chunkT()); // head
      c.refNull(this.chunkT()); // tail
      c.i32Const(-1); // flowing
      c.i32Const(0); // reading
      c.i32Const(1); // sync — Node's real default: TRUE from construction (RS_SYNC's own header)
      c.i32Const(0); // ended
      c.i32Const(0); // end_emitted
      c.i32Const(0); // end_scheduled
      c.i32Const(0); // need_readable
      c.i32Const(0); // emitted_readable
      c.i32Const(0); // resume_scheduled
      c.i32Const(0); // destroyed
      c.refNull(this.errType()); // error
      c.i32Const(1); // emit_close default (overwritten by construction)
      c.i32Const(1); // auto_destroy default (overwritten by construction)
      c.refNull(EQ_HEAP); // read_clos
      c.refNull(this.readThunkSig()); // read_thunk
      c.i32Const(0); // readable_listening
      c.i32Const(0); // reading_more
      c.i32Const(0); // encoding (off)
      c.refNull(this.deps.bytesStructType()); // dec_pending
      c.i32Const(0); // push_enc (utf8)
      c.refNull(this.loopT()); // loops
      c.i32Const(0); // consumer_kind
      c.refNull(this.promType()); // consumer_promise
      c.refNull(this.deps.bytesStructType()); // consumer_acc
      c.i32Const(0); // object_mode
      c.i32Const(0); // checking_waiter
      c.i32Const(0); // close_emitted
      c.f64Const(65536); // ws_hwm default (overwritten by construction)
      c.f64Const(0); // ws_length
      c.refNull(this.wReqT()); // ws_head
      c.refNull(this.wReqT()); // ws_tail
      c.f64Const(0); // ws_corked
      c.i32Const(0); // ws_writing
      c.i32Const(1); // ws_sync — Node's real default: true from construction (WS_SYNC mirrors RS_SYNC)
      c.i32Const(0); // ws_ending
      c.i32Const(0); // ws_ended
      c.i32Const(0); // ws_finished
      c.i32Const(0); // ws_need_drain
      c.i32Const(0); // ws_prefinished
      c.refNull(EQ_HEAP); // ws_write_clos
      c.refNull(this.writeThunkSig()); // ws_write_thunk
      c.refNull(EQ_HEAP); // ws_final_clos
      c.refNull(this.finalThunkSig()); // ws_final_thunk
      c.refNull(this.deps.voidClos().clos); // ws_end_clos
      c.refNull(EQ_HEAP); // rs_destroy_clos
      c.refNull(this.destroyThunkSig()); // rs_destroy_thunk
      c.refNull(this.wReqT()); // ws_discarded
      c.i32Const(0); // ws_destroy_sync
      c.refNull(this.deps.rootStruct()); // rs_pipe_dest
      c.refNull(EQ_HEAP); // rs_pipe_ondata
      c.refNull(EQ_HEAP); // rs_pipe_ondrain
      c.refNull(EQ_HEAP); // rs_pipe_onend
      c.i32Const(1); // ws_allow_half_open — Node's real default: true (overwritten by construction)
      c.i32Const(0); // ws_duplex_shaped — default false (overwritten by construction, duplex/transform/passthrough only)
      c.i32Const(FIN_SIDE_UNSET); // rs_sides — the sentinel (FIN_SIDE_UNSET's own header): every real construction path MUST overwrite this explicitly; finComputeErr refuses by name if it ever observes UNSET
      c.refNull(this.finEntryT()); // fin_head — the finished()/eos() watcher list, empty at construction
      c.i32Const(0); // ws_sync_errored — FIX ROUND (P2-1): reset false at construction; write()'s own entry resets it again per-call (its own header)
      c.i32Const(0); // rs_closed
      c.i32Const(0); // rs_loop_listeners
      c.refNull(this.errType()); // rs_errored
      c.i32Const(0); // rs_failed
      c.structNew(this.stateT());
      c.localSet(N);
      c.localGet(R);
      c.localGet(N);
      c.structSet(this.deps.rootStruct(), STREAM_STATE);
      c.end();
      c.localGet(R);
      c.structGet(this.deps.rootStruct(), STREAM_STATE);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  errType(): number {
    const ref = this.deps.errRef();
    if (ref.kind !== "ref") throw new Error("wasm emitter bug: errRef is not a ref type");
    return ref.typeIndex;
  },

  promType(): number {
    const ref = this.deps.promRef();
    if (ref.kind !== "ref") throw new Error("wasm emitter bug: promRef is not a ref type");
    return ref.typeIndex;
  },

  /* ── the private tick FIFO (scr_st_tick / scr_stream_dispatch_one) ──── */

  q(): { head: number; tail: number } {
    if (this.tickQueue === null) {
      const t = this.tickRef();
      const init = (w: ByteWriter): void => {
        w.u8(0xd0); // ref.null $rTick
        w.sleb(this.tickT());
      };
      this.tickQueue = { head: this.mb.addGlobal(t, true, init), tail: this.mb.addGlobal(t, true, init) };
    }
    return this.tickQueue;
  },

  /** `(root, op: i32) -> void` — schedules ONE deferred stream emission:
   * appends a node to this file's own private list, then posts one bare
   * marker onto nexttick.ts's queue (the stage-0 seam) so it dispatches
   * in true FIFO order against user nextTicks (2627's pin). Callers own
   * their own idempotency guards (end_scheduled, emitted_readable, etc)
   * — this function always enqueues unconditionally. */
  scheduleTick(): number {
    // cachedRecursive, NOT plain cached: this function's own body reaches
    // BACK into itself through a real cycle (scheduleTick -> dispatchOne
    // -> opResume -> flow -> readCore -> endReadableCore ->
    // scheduleTick again) — events.ts's emitDispatch/fireMetaHelper
    // header explains the exact hazard (a plain `cached` only records the
    // index once `build` fully RETURNS, so the reentrant call during that
    // same build recurses into building a SECOND copy forever). Reserving
    // the index before building the body, as this does, is what breaks
    // the cycle.
    return this.cachedRecursive(
      "scheduleTick",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), I32], []), "%w.rs.scheduleTick"),
      (idx) => {
        const q = this.q();
        const c = new Code();
        const ROOT = 0, OP = 1, N = 2;
        c.localGet(ROOT);
        c.localGet(OP);
        c.refNull(this.tickT());
        c.structNew(this.tickT());
        c.localSet(N);
        c.globalGet(q.tail);
        c.refIsNull();
        c.ifVoid();
        c.localGet(N);
        c.globalSet(q.head);
        c.else_();
        c.globalGet(q.tail);
        c.localGet(N);
        c.structSet(this.tickT(), RT_NEXT);
        c.end();
        c.localGet(N);
        c.globalSet(q.tail);
        // ref.func requires the target in the module's declared-functions
        // element segment (module.ts's declareFuncRef) — dispatchOne is
        // taken BY REFERENCE here (not called directly), so it needs the
        // explicit declaration every plain `call` site gets for free.
        this.mb.declareFuncRef(this.dispatchOne());
        c.refFunc(this.dispatchOne());
        c.call(this.deps.enqueueRaw());
        this.mb.setBody(idx, [this.tickRef()], c.bytes());
      },
    );
  },

  /** `() -> ()` — the raw marker's target (nexttick.ts's bare-funcref
   * seam): pops ONE node off this file's private list and dispatches by
   * op code. nexttick.ts's drain() already checks the exception cell
   * after calling this and traps if it's set — an uncaught 'error'
   * inside `opError` needs no unwind logic of its own here. */
  dispatchOne(): number {
    return this.cachedRecursive(
      "dispatchOne",
      () => this.mb.declareFunc(this.deps.rawFnType(), "%w.rs.dispatchOne"),
      (idx) => {
        const q = this.q();
        const c = new Code();
        const N = 0, ROOT = 1, OP = 2;
        c.globalGet(q.head);
        c.localSet(N);
        c.localGet(N);
        c.structGet(this.tickT(), RT_NEXT);
        c.globalSet(q.head);
        c.globalGet(q.head);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.tickT());
        c.globalSet(q.tail);
        c.end();
        c.localGet(N);
        c.refNull(this.tickT());
        c.structSet(this.tickT(), RT_NEXT);
        c.localGet(N);
        c.structGet(this.tickT(), RT_ROOT);
        c.localSet(ROOT);
        c.localGet(N);
        c.structGet(this.tickT(), RT_OP);
        c.localSet(OP);
        // NO "clear sync here" step — that was this file's own invented
        // one-time latch (the gate-round B2 finding). `sync` is now
        // cleared ONLY by `callRead`'s own per-_read-call bracket,
        // matching Node's real `state.sync` exactly (RS_SYNC's header).
        c.localGet(OP);
        c.i32Const(OP_READABLE);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opReadable());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_RESUME);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opResume());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_END);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opEnd());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_ERROR);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opError());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_CLOSE);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opClose());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_READMORE);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opReadMore());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_DRAIN);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opDrain());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_FINISH);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opFinish());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_FIRE_DISCARDED);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opFireDiscarded());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_AUTO_END);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opAutoEnd());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_FIN);
        c.i32Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.opFin());
        c.else_();
        c.localGet(OP);
        c.i32Const(OP_LOOP);
        c.i32Eq();
        c.ifVoid();
        if (this.deps.hasLoop()) {
          c.localGet(ROOT);
          c.call(this.loopTickCore());
        } else c.unreachable(); // only a loop schedules one
        c.else_();
        if (this.deps.hasLoop()) {
          c.localGet(OP);
          c.i32Const(OP_FAILED);
          c.i32Eq();
          c.ifVoid();
          c.localGet(ROOT);
          c.call(this.failedCore());
          c.else_();
        }
        // OP_PRIME_READ, exhaustive: the op codes are this file's own
        // closed enum, never a runtime-supplied value.
        c.localGet(ROOT);
        c.call(this.opPrimeRead());
        if (this.deps.hasLoop()) c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        this.mb.setBody(idx, [this.tickRef(), this.deps.rootRef(), I32], c.bytes());
      },
    );
  },

  /** `(root, op: i32) -> void` — the public face of `scheduleTick` for
   * callers outside this file's own tick-op handlers (emitter.ts's
   * done-closure bodies need to reach `afterWriteCore`/`finalDoneCore`
   * directly, but 'drain'/'finish' themselves still always schedule). */
  scheduleTickPublic(): number {
    return this.scheduleTick();
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    stateEnsure: (typeof sbTickPart)["stateEnsure"];
    errType: (typeof sbTickPart)["errType"];
    promType: (typeof sbTickPart)["promType"];
    q: (typeof sbTickPart)["q"];
    scheduleTick: (typeof sbTickPart)["scheduleTick"];
    dispatchOne: (typeof sbTickPart)["dispatchOne"];
    scheduleTickPublic: (typeof sbTickPart)["scheduleTickPublic"];
  }
}
