/* StreamBuilder part: for-await's iterator (nextChunkDynCore,
 * checkWaiterCore, iterDoneCore, iterCloseCore) and stream/consumers' registration and settle
 * (scRegisterCore, settleConsumerCore).
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  STREAM_STATE,
  RS_LENGTH,
  RS_ENDED,
  RS_END_EMITTED,
  RS_DESTROYED,
  RS_ERROR,
  RS_WAITER,
  RS_CONSUMER_KIND,
  RS_CONSUMER_PROMISE,
  RS_CONSUMER_ACC,
  RS_CHECKING_WAITER,
  RS_CLOSE_EMITTED,
  RS_AUTO_DESTROY,
  RS_EMIT_CLOSE,
  WS_DUPLEX_SHAPED,
  WS_ENDING,
  WS_ENDED,
  RS_ITER,
  IT_LISTENS,
  IT_LOOP,
  IT_DONE,
  IT_CLEAN,
  IT_CLOSED,
} from "./state.js";
import { SC_KIND_TEXT, SC_KIND_BUFFER, OP_ITER } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbConsumersPart = {
  /* ── for-await: Node's createAsyncIterator (lib/internal/streams/
   *    readable.js), with the state of its eos() watcher in RS_ITER ───── */

  /** `[] -> [i32]` — eos()'s `readableFinished`: 'end' was emitted, or it
   * is certain to be (EOF seen, nothing buffered). */
  emitReadableFinished(c: Code, st: number): void {
    c.localGet(st);
    c.structGet(this.stateT(), RS_END_EMITTED);
    c.localGet(st);
    c.structGet(this.stateT(), RS_ENDED);
    c.localGet(st);
    c.structGet(this.stateT(), RS_LENGTH);
    c.f64Const(0);
    c.f64Eq();
    c.i32And();
    c.i32Or();
  },

  /** `[] -> [i32]` — the negation of eos()'s `willEmitClose`: the iterator
   * does not wait for a 'close' after the end. The iterator passes
   * `writable: false`, so for a duplex-shaped stream that is always so. */
  emitNoCloseToAwait(c: Code, st: number): void {
    c.localGet(st);
    c.structGet(this.stateT(), WS_DUPLEX_SHAPED);
    c.localGet(st);
    c.structGet(this.stateT(), RS_AUTO_DESTROY);
    c.localGet(st);
    c.structGet(this.stateT(), RS_EMIT_CLOSE);
    c.i32And();
    c.i32Eqz();
    c.i32Or();
  },

  /** `(root, ended: i32) -> void` — the callback the iterator gives eos():
   * store how the running loop ends (once; a no-op without a loop), then
   * wake it. Called from the ticks of the events eos() listens to, and as
   * OP_ITER's own tick. `ended`: called for 'end', so without an error. */
  iterDoneCore(): number {
    return this.cachedRecursive(
      "iterDoneCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), I32], []), "%w.rs.iterDone"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ENDED = 1, ST = 2;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_ITER);
        c.i32Const(IT_LOOP | IT_DONE);
        c.i32And();
        c.i32Const(IT_LOOP);
        c.i32Ne();
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_ITER);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_ERROR);
        c.refIsNull();
        this.emitReadableFinished(c, ST);
        c.i32And();
        c.localGet(ENDED);
        c.i32Or();
        c.ifResult(I32);
        c.i32Const(IT_DONE | IT_CLEAN);
        c.else_();
        c.i32Const(IT_DONE);
        c.end();
        c.i32Or();
        c.structSet(this.stateT(), RS_ITER);
        c.localGet(ROOT);
        c.call(this.checkWaiterCore());
        this.mb.setBody(idx, [this.stateRef()], c.bytes());
      },
    );
  },

  /** `(root) -> void` — the `finally` of Node's iterator (libCall
   * stream.destroyAborted), at every end of a loop: normal, by the
   * stream's error, and `break`, `return` or `throw` in the body. It
   * destroys the stream, with an AbortError if either half is still open.
   * IT_LISTENS stays, so nobody has to handle that error. The exception:
   * with `autoDestroy` off, a stream that ended or failed by itself is
   * left alone and the listeners go. */
  iterCloseCore(): number {
    return this.cached("iterCloseCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.iterClose");
      const c = new Code();
      const ROOT = 0, ST = 1, WAS = 2;
      const keepBits = (mask: number): void => {
        c.localGet(ST);
        c.localGet(WAS);
        c.i32Const(mask);
        c.i32And();
        c.structSet(this.stateT(), RS_ITER);
      };
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ITER);
      c.localSet(WAS);
      // A chunk is awaited although this loop is over: another loop over
      // the same stream is running, and it still needs the bits.
      c.localGet(ST);
      c.structGet(this.stateT(), RS_WAITER);
      c.refIsNull();
      c.ifVoid();
      keepBits(IT_CLOSED | IT_LISTENS);
      c.end();
      c.localGet(WAS);
      c.i32Const(IT_DONE);
      c.i32And();
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_AUTO_DESTROY);
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      keepBits(IT_CLOSED);
      c.return_();
      c.end();
      // isFinished(stream): the readable half has emitted 'end', and
      // there is no writable half or end() was called on it. (A stream
      // already destroyed: destroyErrCore does nothing.)
      c.localGet(ROOT);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_DUPLEX_SHAPED);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDING);
      c.i32Or();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDED);
      c.i32Or();
      c.i32And();
      c.ifResult(this.deps.errRef());
      c.refNull(this.errType());
      c.else_();
      this.deps.buildErrorLit(
        c,
        "%Error",
        "AbortError",
        (cc) => this.deps.lit(cc, "The operation was aborted"),
        "ABORT_ERR",
      );
      c.end();
      c.call(this.destroyErrCore());
      this.mb.setBody(idx, [this.stateRef(), I32], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — removeAllListeners() or removeAllListeners('error')
   * on a stream also takes the 'error' listener eos() added for a for-await
   * loop, so an error is unhandled again. */
  iterDropErrorListener(): number {
    return this.cached("iterDropErrorListener", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.iterDropErrorListener");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), STREAM_STATE);
      c.localTee(ST);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ITER);
      c.i32Const(~IT_LISTENS);
      c.i32And();
      c.structSet(this.stateT(), RS_ITER);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — one pass of the iterator's `while (true)`: if a
   * `nextChunkDyn` continuation is parked (RS_WAITER), settle it if that is
   * possible now. In Node's order: a buffered chunk (an ordinary absent-n
   * `read()`: 1746's "buffered content delivers concatenated" pin), but
   * never from a destroyed stream; then the end of the loop once eos() has
   * reported it (IT_DONE): the dyn `undefined` EOF sentinel, or a rejection
   * with the stream's error, or ERR_STREAM_PREMATURE_CLOSE where there is
   * none (`errPreOf` restores the dynamic class `e instanceof Error`
   * needs). Otherwise it stays parked. */
  checkWaiterCore(): number {
    // cachedRecursive, NOT plain cached: checkWaiterCore -> readCore ->
    // callRead -> destroyErrCore -> checkWaiterCore is a genuine cycle
    // back to ITSELF (not just through destroyErrCore) — whichever of
    // the two functions some caller reaches FIRST would otherwise still
    // be mid-build (no cache entry yet) when the cycle loops back to it.
    // Both ends of the cycle need the reserve-before-build discipline;
    // see destroyErrCore's own comment for the general hazard.
    return this.cachedRecursive(
      "checkWaiterCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.checkWaiter"),
      (idx) => this.buildCheckWaiterCore(idx),
    );
  },

  buildCheckWaiterCore(idx: number): void {
    const c = new Code();
    const ROOT = 0, ST = 1, W = 2, CHUNK = 3, ERR = 4, ITER = 5;
    const clearAndReturn = (): void => {
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_CHECKING_WAITER);
      c.return_();
    };
    c.localGet(ROOT);
    c.call(this.stateEnsure());
    c.localSet(ST);
    // RS_CHECKING_WAITER's own header: a reentrancy guard, found via
    // execution (a genuine stack overflow, not review) — readCore below
    // may call back into THIS function through callRead -> a user/
    // fromArr `_read` -> push()'s own tail. Every reentrant call becomes
    // a no-op; the outermost call still settles correctly once its own
    // (possibly reentrantly-populated) readCore call returns.
    c.localGet(ST);
    c.structGet(this.stateT(), RS_CHECKING_WAITER);
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_WAITER);
    c.refIsNull();
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(ST);
    c.i32Const(1);
    c.structSet(this.stateT(), RS_CHECKING_WAITER);
    c.localGet(ST);
    c.structGet(this.stateT(), RS_DESTROYED);
    c.ifResult(this.deps.bytesRef());
    c.refNull(this.deps.bytesStructType());
    c.else_();
    c.localGet(ROOT);
    c.f64Const(NaN);
    c.i32Const(1);
    c.call(this.readCore());
    c.end();
    c.localSet(CHUNK);
    c.localGet(CHUNK);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_WAITER);
    c.refAsNonNull();
    c.localSet(W);
    c.localGet(ST);
    c.refNull(this.promType());
    c.structSet(this.stateT(), RS_WAITER);
    c.localGet(W);
    c.i32Const(this.deps.excTag.ref);
    c.f64Const(0);
    this.emitBoxChunkAsDyn(c, ST, CHUNK);
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.deps.promSettle());
    clearAndReturn();
    c.end();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_ITER);
    c.localSet(ITER);
    c.localGet(ITER);
    c.i32Const(IT_DONE);
    c.i32And();
    c.i32Eqz();
    c.ifVoid();
    clearAndReturn();
    c.end();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_WAITER);
    c.refAsNonNull();
    c.localSet(W);
    c.localGet(ST);
    c.refNull(this.promType());
    c.structSet(this.stateT(), RS_WAITER);
    c.localGet(ITER);
    c.i32Const(IT_CLEAN);
    c.i32And();
    c.ifVoid();
    c.localGet(W);
    c.i32Const(this.deps.excTag.ref);
    c.f64Const(0);
    c.globalGet(this.deps.undefinedDynGlobal());
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.deps.promSettle());
    c.else_();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_ERROR);
    c.localTee(ERR);
    c.refIsNull();
    c.ifVoid();
    this.deps.buildErrorLit(
      c,
      "%Error",
      "Error",
      (cc) => this.deps.lit(cc, "Premature close"),
      "ERR_STREAM_PREMATURE_CLOSE",
    );
    c.localSet(ERR);
    c.end();
    c.localGet(W);
    c.i32Const(this.deps.excTag.obj);
    c.f64Const(0);
    c.localGet(ERR);
    this.deps.errPreOf(c, (cc) => cc.localGet(ERR));
    c.i32Const(2);
    c.call(this.deps.promSettle());
    c.end();
    clearAndReturn();
    this.mb.setBody(
      idx,
      [this.stateRef(), this.deps.promRef(), this.deps.bytesRef(), this.deps.errRef(), I32],
      c.bytes(),
    );
  },

  /** `(root) -> promise<dyn>` — `readable.nextChunkDyn`, the for-await
   * surface (lowerForAwaitReadable's own header; the typed `nextChunk` is
   * frontend dead code). Always mints a fresh promise, parks it in
   * RS_WAITER and lets `checkWaiterCore` settle it if it can; an
   * immediately settled promise still costs the awaiting frame its one
   * microtask turn (promises.ts's header: "EVERY AWAIT SPENDS A TURN").
   *
   * A loop's first call also does what eos() does when the iterator starts:
   * it adds the listeners, and where no event is left to wait for, it
   * schedules the callback (OP_ITER) instead of calling it, so a 'close'
   * still in the queue is emitted before the loop ends. */
  nextChunkDynCore(): number {
    return this.cached("nextChunkDynCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [this.deps.promRef()]), "%w.rs.nextChunkDyn");
      const c = new Code();
      const ROOT = 0, ST = 1, P = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      // FIX ROUND (gate finding 5, S049): a SECOND outstanding
      // nextChunkDyn while one is already parked would silently
      // overwrite RS_WAITER, abandoning the first promise unsettled —
      // measured user-visible result: a concurrent-for-await program
      // printed truncated output and exited 0. Node CHAINS here (both
      // loops share one cached async iterator); this tier does not
      // build that machinery — trap LOUDLY instead of truncating
      // silently (S049 registers the divergence).
      c.localGet(ST);
      c.structGet(this.stateT(), RS_WAITER);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.unreachable();
      c.end();
      c.call(this.deps.promMint());
      c.localSet(P);
      c.localGet(ST);
      c.localGet(P);
      c.structSet(this.stateT(), RS_WAITER);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ITER);
      c.i32Const(IT_LOOP);
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ITER);
      c.i32Const(IT_LOOP | IT_LISTENS);
      c.i32Or();
      c.structSet(this.stateT(), RS_ITER);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ITER);
      c.i32Const(IT_CLOSED);
      c.i32And();
      this.emitNoCloseToAwait(c, ST);
      this.emitReadableFinished(c, ST);
      c.i32And();
      c.i32Or();
      c.ifVoid();
      c.localGet(ROOT);
      c.i32Const(OP_ITER);
      c.call(this.scheduleTick());
      c.end();
      c.end();
      c.localGet(ROOT);
      c.call(this.checkWaiterCore());
      c.localGet(P);
      this.mb.setBody(idx, [this.stateRef(), this.deps.promRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, kind: i32) -> promise` — `sc.text`/`sc.buffer`/`sc.json`'s
   * shared registration (SC_KIND_*): mint the promise the call answers,
   * arm RS_CONSUMER_*, and drive consumption via the ordinary flowing
   * machinery (`resumeCore`) — accumulation is emitDataFrom's own tee
   * (both the direct-emit and buffered/read paths already flow through
   * it), settlement is opClose's own (below), matching 2629's "resolves
   * after 'close'" timing exactly since nothing here settles early. */
  scRegisterCore(): number {
    return this.cached("scRegisterCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, I32], [this.deps.promRef()]), "%w.rs.scRegister");
      const c = new Code();
      const ROOT = 0, KIND = 1, ST = 2, P = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.call(this.deps.promMint());
      c.localSet(P);
      c.localGet(ST);
      c.localGet(KIND);
      c.structSet(this.stateT(), RS_CONSUMER_KIND);
      c.localGet(ST);
      c.localGet(P);
      c.structSet(this.stateT(), RS_CONSUMER_PROMISE);
      c.localGet(ST);
      c.refNull(this.deps.bytesStructType());
      c.structSet(this.stateT(), RS_CONSUMER_ACC);
      // FIX ROUND (gate finding 6): a consumer registered AFTER opClose
      // has already run has missed the only settle point in the normal
      // order — nothing would ever settle its promise (measured: Node
      // answers text() on an ended-and-closed stream with "" where this
      // tier silently exited 0 with the await never resuming).
      // RS_CLOSE_EMITTED (its header) discriminates exactly that case;
      // every pre-close registration order — including after push(null)
      // but before 'close', 2629 r7/r8's own shape — takes the else arm
      // and behaves exactly as before.
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CLOSE_EMITTED);
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.settleConsumerCore());
      c.else_();
      c.localGet(ROOT);
      c.call(this.resumeCore());
      c.end();
      c.localGet(P);
      this.mb.setBody(idx, [this.stateRef(), this.deps.promRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — settle an ARMED stream/consumers subscriber
   * (RS_CONSUMER_KIND != 0) from current state: RS_ERROR set -> reject
   * with it; cleanly ended -> transform RS_CONSUMER_ACC per kind;
   * destroyed without ever reaching 'end' -> Node's own
   * ERR_STREAM_PREMATURE_CLOSE (oracle-measured exact shape: name
   * "Error", code "ERR_STREAM_PREMATURE_CLOSE", message "Premature
   * close"). No-op when no consumer is armed. Two callers: opClose (the
   * normal order — settle AFTER 'close' dispatched) and scRegisterCore
   * (late registration on an already-closed stream, gate finding 6).
   * The body is opClose's pass-2 settle block verbatim, only the local
   * indices renumbered. */
  settleConsumerCore(): number {
    return this.cached("settleConsumerCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.settleConsumer");
      const c = new Code();
      const ROOT = 0, ST = 1, KIND = 2, P = 3, BUILTERR = 4, ACC = 5, TMPSTR = 6, DYNRESULT = 7, ERR = 8;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_KIND);
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_KIND);
      c.localSet(KIND);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_PROMISE);
      c.refAsNonNull();
      c.localSet(P);
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_CONSUMER_KIND);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(P);
      c.i32Const(this.deps.excTag.obj);
      c.f64Const(0);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      this.deps.errPreOf(c, (cc) => {
        cc.localGet(ST);
        cc.structGet(this.stateT(), RS_ERROR);
      });
      c.i32Const(2);
      c.call(this.deps.promSettle());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.i32Eqz();
      c.ifVoid();
      this.deps.buildErrorLit(c, "%Error", "Error", (cc) => this.deps.lit(cc, "Premature close"), "ERR_STREAM_PREMATURE_CLOSE");
      c.localSet(BUILTERR);
      c.localGet(P);
      c.i32Const(this.deps.excTag.obj);
      c.f64Const(0);
      c.localGet(BUILTERR);
      this.deps.errPreOf(c, (cc) => cc.localGet(BUILTERR));
      c.i32Const(2);
      c.call(this.deps.promSettle());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_ACC);
      c.refIsNull();
      c.ifResult(this.deps.bytesRef());
      c.f64Const(0);
      c.call(this.deps.bytesNewLen("Buffer"));
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_ACC);
      c.refAsNonNull();
      c.end();
      c.localSet(ACC);
      c.localGet(KIND);
      c.i32Const(SC_KIND_TEXT);
      c.i32Eq();
      c.ifVoid();
      c.localGet(P);
      c.i32Const(this.deps.excTag.str);
      c.f64Const(0);
      c.localGet(ACC);
      c.call(this.deps.toStrUtf8());
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.else_();
      c.localGet(KIND);
      c.i32Const(SC_KIND_BUFFER);
      c.i32Eq();
      c.ifVoid();
      c.localGet(P);
      c.i32Const(this.deps.excTag.ref);
      c.f64Const(0);
      c.localGet(ACC);
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.else_();
      // SC_KIND_JSON, exhaustive: the only remaining SC_KIND_* value.
      c.localGet(ACC);
      c.call(this.deps.toStrUtf8());
      c.localSet(TMPSTR);
      c.localGet(TMPSTR);
      c.call(this.deps.jsonParse());
      c.localSet(DYNRESULT);
      this.deps.tryCatchAsError(c);
      c.localSet(ERR);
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
      c.i32Const(this.deps.excTag.ref);
      c.f64Const(0);
      c.localGet(DYNRESULT);
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.end(); // json-error-vs-ok
      c.end(); // buffer-vs-json
      c.end(); // text-vs-rest
      c.end(); // premature-vs-resolve
      c.end(); // error-vs-rest
      c.end(); // OUTER: has-consumer
      this.mb.setBody(
        idx,
        [
          this.stateRef(), // ST
          I32, // KIND
          this.deps.promRef(), // P
          this.deps.errRef(), // BUILTERR
          this.deps.bytesRef(), // ACC
          this.deps.strRef(), // TMPSTR
          this.deps.dynRef(), // DYNRESULT
          this.deps.errRef(), // ERR
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    emitReadableFinished: (typeof sbConsumersPart)["emitReadableFinished"];
    emitNoCloseToAwait: (typeof sbConsumersPart)["emitNoCloseToAwait"];
    iterDoneCore: (typeof sbConsumersPart)["iterDoneCore"];
    iterCloseCore: (typeof sbConsumersPart)["iterCloseCore"];
    iterDropErrorListener: (typeof sbConsumersPart)["iterDropErrorListener"];
    checkWaiterCore: (typeof sbConsumersPart)["checkWaiterCore"];
    buildCheckWaiterCore: (typeof sbConsumersPart)["buildCheckWaiterCore"];
    nextChunkDynCore: (typeof sbConsumersPart)["nextChunkDynCore"];
    scRegisterCore: (typeof sbConsumersPart)["scRegisterCore"];
    settleConsumerCore: (typeof sbConsumersPart)["settleConsumerCore"];
  }
}
