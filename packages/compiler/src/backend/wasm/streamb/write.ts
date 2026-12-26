/* StreamBuilder part: writable.write: the request queue's append, the
 * write and the `_write` call (doWriteCore).
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  RS_DESTROYED,
  WS_HWM,
  WS_LENGTH,
  WS_HEAD,
  WS_TAIL,
  WS_CORKED,
  WS_WRITING,
  WS_SYNC,
  WS_ENDING,
  WS_NEED_DRAIN,
  WS_WRITE_CLOS,
  WS_WRITE_THUNK,
  WS_DESTROY_SYNC,
  WS_SYNC_ERRORED,
} from "./state.js";
import { WREQ_BYTES, WREQ_NEXT, OP_FIRE_DISCARDED, BYTES_LEN } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbWritePart = {
  /* ══════════════════════════════════════════════════════════════════════
   * STAGE C — the writable side (the deleted C runtime's "── writable
   * internals ──" stream section ported). Shares this file's state struct/tick FIFO/scheduler
   * wholesale (this file's own header explains why: one struct, one
   * dispatcher, for every stream-rooted class regardless of which sides
   * it has). The queue (`$wReq`, WS_HEAD/WS_TAIL) represents EVERY
   * pending write UNIFORMLY, including the one currently in flight — it
   * is simply the head of the same list, never popped until ITS OWN
   * completion callback runs (Node's real `clearBuffer`/`doWrite`
   * shape). `writeThunkFor`/`finalThunkFor` (assembler/stream/write-thunks.ts, mirroring
   * `readThunkFor`) build the done-closures user overrides receive and
   * call back into `afterWriteCore`/`finalDoneCore` below — this file
   * never constructs a per-signature closure itself (it doesn't know the
   * user's declared callback type; the emitter does). */

  /** `(state, wreq) -> void` — appends one write-request node to the
   * queue's tail (appendChunk's own append-only half, no `front` case:
   * writes never jump the queue). */
  wsAppend(): number {
    return this.cached("wsAppend", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef(), this.wReqRef()], []), "%w.ws.append");
      const c = new Code();
      const ST = 0, N = 1;
      c.localGet(ST);
      c.structGet(this.stateT(), WS_TAIL);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(N);
      c.structSet(this.stateT(), WS_HEAD);
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_TAIL);
      c.localGet(N);
      c.structSet(this.wReqT(), WREQ_NEXT);
      c.end();
      c.localGet(ST);
      c.localGet(N);
      c.structSet(this.stateT(), WS_TAIL);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root, chunk, cbClos: voidClos|null) -> bool` — `write()`'s core
   * (Node's real `writeOrBuffer`): always enqueues (the queue IS the
   * in-flight slot too), bumps `length`, kicks `doWriteCore` (a no-op if
   * already writing/corked), and returns `length < hwm` READ AFTER that
   * kick — if the kick completed SYNCHRONOUSLY (the user's `_write`
   * calls its callback inline, as every one of this stage's claims
   * does), `afterWriteCore` has already run and decremented `length`
   * back down by the time this reads it, matching Node's own observed
   * behavior (1688's own comment: "the below-hwm answer computed AFTER a
   * synchronous completion"). */
  writeCore(): number {
    return this.cachedRecursive(
      "writeCore",
      () =>
        this.mb.declareFunc(
          this.mb.funcType(
            [this.deps.rootRef(), this.deps.bytesRef(), { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }],
            [I32],
          ),
          "%w.ws.write",
        ),
      (idx) => {
        const c = new Code();
        const ROOT = 0, CHUNK = 1, CB = 2, ST = 3, N = 4, RETB = 5;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        this.deps.toBufferInPlace(c, CHUNK);
        // FIX ROUND (P2-1): reset the transient sync-error bit at every
        // write() entry — WS_SYNC_ERRORED's own header has the full
        // "never carried across calls" reset-discipline story.
        c.localGet(ST);
        c.i32Const(0);
        c.structSet(this.stateT(), WS_SYNC_ERRORED);
        // GATE FIX C2 (BLOCKING, lifted verbatim from Node's real
        // internal/streams/_write): "if ((state[kState] & kEnding) !== 0)
        // { err = new ERR_STREAM_WRITE_AFTER_END(); } ... if (err) {
        // process.nextTick(cb, err); errorOrDestroy(stream, err, true);
        // return err; }" — a write() on an already-ending stream never
        // reaches `writeOrBuffer` at all: no enqueue, no `_write` call,
        // just the error + (if present) the per-write callback + destroy
        // (errorOrDestroy calls `stream.destroy(err)` when autoDestroy is
        // set, this tier's own default). The callback's OWN nextTick is
        // enqueued BEFORE `destroy()`'s error/close ticks in the lifted
        // source, so it is scheduled first here too (WS_DISCARDED/
        // OP_FIRE_DISCARDED, the SAME zero-arg-callback machinery C4
        // uses — see that field's own header for why no error value
        // threads through). Measured (c-after-end.ts, this tier's own
        // oracle run): `write-after-end ret: false` prints BEFORE the
        // deferred `err event:` line — confirming the error is NOT
        // synchronous, matching the lifted source's own tick-based path.
        c.localGet(ST);
        c.structGet(this.stateT(), WS_ENDING);
        c.ifResult(I32);
        c.localGet(CB);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(CHUNK);
        c.localGet(CB);
        c.refNull(this.wReqT());
        c.structNew(this.wReqT());
        c.localSet(N);
        c.localGet(ST);
        c.localGet(N);
        c.call(this.wsDiscardAppend());
        c.localGet(ROOT);
        c.i32Const(OP_FIRE_DISCARDED);
        c.call(this.scheduleTick());
        c.end();
        c.localGet(ROOT);
        this.deps.buildErrorLit(
          c,
          "%Error",
          "Error",
          (cc) => this.deps.lit(cc, "write after end"),
          "ERR_STREAM_WRITE_AFTER_END",
        );
        c.call(this.destroyErrCore());
        c.i32Const(0);
        c.else_();
        // GATE FIX F1/F2 (bug c, BLOCKING, lifted verbatim from Node's
        // real internal/streams/_write's OWN sibling branch to the
        // WS_ENDING/WRITE_AFTER_END check just above: "else if
        // ((state[kState] & kDestroyed) !== 0) { err = new
        // ERR_STREAM_DESTROYED('write') }"): a write() call landing
        // AFTER the stream is already destroyed must NOT enqueue or
        // dispatch to `_write` at all — this tier used to fall through
        // to the normal append+dispatch path below and call `_write`
        // anyway, which Node never does (bug c). WHERE the callback
        // lands relative to 'error'/'close' is NOT uniform, though —
        // measured across three probes (c-err-queue3.ts vs
        // f-write-after-destroy.ts vs f-mech-explicit-vs-autoDestroy.ts,
        // the last pair identical except for the trigger): a stream
        // destroyed by an in-flight write's OWN error fires a later
        // same-shape write's callback SYNCHRONOUSLY, before 'error'/
        // 'close' (c-err-queue3.ts: "cb two" before "err event"); a
        // stream destroyed by an EXPLICIT `.destroy()` call — with or
        // without an error — defers it PAST 'close' instead
        // (f-write-after-destroy.ts, f-mech-explicit-vs-autoDestroy.ts).
        // WS_DESTROY_SYNC (its own header, set only by afterWriteCore's
        // F1 branch) is the measured signal, not RS_DESTROYED alone.
        c.localGet(ST);
        c.structGet(this.stateT(), RS_DESTROYED);
        c.ifResult(I32);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_DESTROY_SYNC);
        c.ifResult(I32);
        // F1's shape: fire now — whatever destroyed the stream already
        // scheduled OP_ERROR/OP_CLOSE (or will, on its own eventual
        // completion), and this fires before those ticks run.
        c.localGet(CB);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(CB); // arg0: the closure itself (call_ref wants args, THEN the funcref)
        c.localGet(CB);
        c.structGet(this.deps.voidClos().clos, 0);
        c.callRef(this.deps.voidClos().fn);
        // Node runs it on a later tick: what it throws is not this call's.
        this.holdThrown(c);
        c.end();
        c.i32Const(0);
        c.else_();
        // F2's shape: defer past the already-scheduled OP_CLOSE (and
        // OP_ERROR, if any) — append to the SAME discard queue C4/C2
        // use and schedule its fire, landing AFTER them in FIFO order
        // exactly because they were scheduled first, at destroy() time,
        // strictly before this write() call could ever run.
        c.localGet(CHUNK);
        c.localGet(CB);
        c.refNull(this.wReqT());
        c.structNew(this.wReqT());
        c.localSet(N);
        c.localGet(ST);
        c.localGet(N);
        c.call(this.wsDiscardAppend());
        c.localGet(ROOT);
        c.i32Const(OP_FIRE_DISCARDED);
        c.call(this.scheduleTick());
        c.i32Const(0);
        c.end();
        c.else_();
        c.localGet(CHUNK);
        c.localGet(CB);
        c.refNull(this.wReqT());
        c.structNew(this.wReqT());
        c.localSet(N);
        c.localGet(ST);
        c.localGet(N);
        c.call(this.wsAppend());
        c.localGet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_LENGTH);
        c.localGet(CHUNK);
        c.structGet(this.deps.bytesStructType(), BYTES_LEN);
        c.f64ConvertI32S();
        c.f64Add();
        c.structSet(this.stateT(), WS_LENGTH);
        c.localGet(ROOT);
        c.call(this.doWriteCore());
        // FIX ROUND (P2-1): the return formula gains ONE more term —
        // WS_SYNC_ERRORED, set by writeDoneLandingCore (possibly just
        // now, synchronously, inside the doWriteCore() call above) the
        // instant this write's own callback reported an error, mirroring
        // Node's real state.errored role in write()'s own return value
        // (WS_SYNC_ERRORED's own header has the full measured story —
        // this is the ONLY reader). Every OTHER term is exactly as
        // before (GATE FIX C3's own hwm-comparison, unchanged).
        c.localGet(ST);
        c.structGet(this.stateT(), WS_LENGTH);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_HWM);
        c.f64Lt();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_SYNC_ERRORED);
        c.i32Eqz();
        c.i32And();
        c.localSet(RETB);
        // GATE FIX C3 (the needDrain BIT half — lifted from Node's real
        // internal/streams/writable.js, `writeOrBuffer`: "if (!ret)
        // state[kState] |= kNeedDrain"): a false return marks the bit;
        // `afterWriteCore`'s drain-emission gate below reads it back
        // (the SAME lifted source's `afterWrite`, the OTHER half of the
        // conjunction). Every claim's own return-value computation stays
        // exactly as before (this file's own hwm-comparison, unchanged) —
        // only the bit-tracking is new.
        c.localGet(RETB);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), WS_NEED_DRAIN);
        c.end();
        c.localGet(RETB);
        c.end(); // closes the RS_DESTROYED ifResult(I32)/else_ (GATE FIX F1/F2) — WS_DESTROY_SYNC's own inner ifResult(I32) already closed above, before this branch's else_
        c.end(); // closes the WS_ENDING ifResult(I32)/else_ opened at the top
        this.mb.setBody(idx, [this.stateRef(), this.wReqRef(), I32], c.bytes());
      },
    );
  },

  /** `(root) -> void` — dispatches the head-of-queue request to `_write`
   * if nothing is already in flight and the stream isn't corked; a no-op
   * otherwise (Node's real `clearBuffer`/`doWrite` idempotency — every
   * call site here calls this unconditionally and lets the guard decide,
   * rather than duplicating the condition at each call site). */
  doWriteCore(): number {
    return this.cachedRecursive(
      "doWriteCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.ws.doWrite"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ST = 1, HEAD = 2;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_WRITING);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_CORKED);
        c.f64Const(0);
        c.f64Gt();
        c.i32Or();
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(ST);
        c.structGet(this.stateT(), WS_HEAD);
        c.localTee(HEAD);
        c.refIsNull();
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), WS_WRITING);
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), WS_SYNC);
        // call_ref wants [args..., funcref] — the closure ITSELF (arg0),
        // `this`, chunk, encoding, wreq, THEN the funcref last.
        this.unlessThrown(c, () => {
          c.localGet(ST);
          c.structGet(this.stateT(), WS_WRITE_CLOS);
          c.localGet(ROOT);
          c.localGet(HEAD);
          c.structGet(this.wReqT(), WREQ_BYTES);
          this.deps.lit(c, "buffer");
          c.localGet(HEAD);
          c.localGet(ST);
          c.structGet(this.stateT(), WS_WRITE_THUNK);
          c.callRef(this.writeThunkSig());
        });
        // GATE FIX (pending-check audit, write-side — d13-sync-throw-
        // write.cjs): Node's real `doWrite` (internal/streams/writable.js)
        // wraps NEITHER `_write` NOR `_writev` in a try/catch — a
        // synchronous throw from a dyn-adapted override propagates
        // immediately, uncaught, crashing AT this call, before Node ever
        // reaches a later script statement (measured: real Node never
        // prints past `w.write('x')` when `_write` throws synchronously).
        // Prior to this fix, this function had no analogous check at all
        // — the thunk's throw left the exception cell set but execution
        // simply continued (WS_SYNC's reset below, then back out through
        // writeCore to the user's own next script statement), so the
        // eventual report landed at some LATER, unrelated checkpoint —
        // genuinely miscompile-adjacent (the #49 blind spot): a program
        // prints output BETWEEN the throw and the report that Node itself
        // never produces at all, invisible to a byte-for-byte harness
        // that only compares output once a divergence is already known.
        // Report-and-trap HERE, immediately, via the same bare-uncaught
        // path (S007) every other unwrapped synchronous throw already
        // uses — never falls through to the WS_SYNC reset below, exactly
        // matching Node's own "nothing after this point ever runs".
        // Contrast maybeFinishCore/buildDestroyErrCore just below in this
        // file: Node DOES wrap `_final`/`_destroy` internally, so THEIR
        // synchronous throws route through the ordinary async error path
        // instead — measured separately (d13b/d13c), not assumed
        // symmetric with this one.
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.call(this.deps.reportUncaught());
        c.end();
        c.localGet(ST);
        c.i32Const(0);
        c.structSet(this.stateT(), WS_SYNC);
        this.mb.setBody(idx, [this.stateRef(), this.wReqRef()], c.bytes());
      },
    );
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    wsAppend: (typeof sbWritePart)["wsAppend"];
    writeCore: (typeof sbWritePart)["writeCore"];
    doWriteCore: (typeof sbWritePart)["doWriteCore"];
  }
}
