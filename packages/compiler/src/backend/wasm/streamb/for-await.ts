/* StreamBuilder part: for-await loops over a stream, Node's
 * `createAsyncIterator` (lib/internal/streams/readable.js).
 *
 * Each loop has a record of its own (`$w.rs.loop`, LP_* in layout.ts) with
 * what that function keeps in its closure: how the loop ends (`error`), the
 * read that waits for a chunk (`callback`) and the 'error' listener its
 * `eos(stream, { writable: false }, cb)` call added. The stream only holds
 * the list of its loops, in the order they started, which is the order in
 * which Node calls their listeners.
 *
 * A loop never looks at the stream's error by itself: what ends it reaches
 * it through the events 'end', 'error' and 'close' (loopsDoneCore), or,
 * where none of them will come any more, through a tick of its own
 * (OP_LOOP, loopTickCore).
 *
 * The compiled loop holds a number, LP_ID (lowerForAwaitReadable in the
 * frontend).
 *
 * The records and their list are in loop-list.ts.
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import {
  RS_LENGTH,
  RS_ENDED,
  RS_END_EMITTED,
  RS_DESTROYED,
  RS_ERROR,
  RS_LOOPS,
  RS_CHECKING_WAITER,
  RS_AUTO_DESTROY,
  RS_EMIT_CLOSE,
  RS_CLOSED,
  RS_LOOP_LISTENERS,
  RS_ERRORED,
  RS_FAILED,
  WS_DUPLEX_SHAPED,
  WS_ENDING,
  WS_ENDED,
  WS_FINISHED,
} from "./state.js";
import {
  OP_LOOP,
  LP_NEXT,
  LP_ID,
  LP_WAITER,
  LP_ERROR,
  LOOP_LISTENS,
  LOOP_DONE,
  LOOP_TICK,
  LOOP_OVER,
  LOOP_ON_END,
  LOOP_ON_ERROR,
  LOOP_ON_CLOSE,
  LOOP_ON_CLOSED,
  LOOP_WAS_CLOSED,
  FAIL_ANY,
  FAIL_LOOPED,
  FAIL_OPEN,
} from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbForAwaitPart = {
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

  /** `[] -> [i32]` — not 0 where RS_DESTROYED and RS_CLOSED are true only in
   * this tier (RS_FAILED): Node's stream has an error and is still open, so
   * what it has buffered can still be read. */
  emitOpenInNode(c: Code, st: number): void {
    c.localGet(st);
    c.structGet(this.stateT(), RS_FAILED);
    c.i32Const(FAIL_OPEN);
    c.i32And(); // FAIL_OPEN is 1
  },

  /* ── what the stream's own functions call; nothing without a loop ──── */

  /** Before an event's listeners run: the last loop there is, into local
   * `upto`, for emitLoopsDone after them. */
  emitLoopLast(c: Code, root: number, upto: number): void {
    if (!this.deps.hasLoop()) return;
    c.localGet(root);
    c.call(this.loopLastCore());
    c.localSet(upto);
  },

  /** After the listeners of an event (LOOP_ON_*): loopsDoneCore. */
  emitLoopsDone(c: Code, root: number, event: number, upto: number): void {
    if (!this.deps.hasLoop()) return;
    c.localGet(root);
    c.i32Const(event);
    c.localGet(upto);
    c.call(this.loopsDoneCore());
  },

  /** Where new data or the end may answer a loop's read: checkWaiterCore. */
  emitCheckWaiters(c: Code, root: number): void {
    if (!this.deps.hasLoop()) return;
    c.localGet(root);
    c.call(this.checkWaiterCore());
  },

  /* ── a loop's life ─────────────────────────────────────────────────── */

  /** `(root) -> id: f64` — `readable.loopStart`, what `createAsyncIterator`
   * does before its `while (true)`: a record with the 'error' listener on.
   * On a stream that is closed, or that will not emit 'close' to this loop
   * and has nothing more to read, eos() schedules its callback instead of
   * waiting for an event (LOOP_TICK); so a 'close' still in the queue is
   * emitted before the loop ends, and a `_destroy` that has not called back
   * is not waited for. */
  loopStartCore(): number {
    return this.cached("loopStartCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], [F64]), "%w.rs.loopStart");
      const c = new Code();
      const ROOT = 0, ST = 1, LAST = 2, LP = 3, TICK = 4, CLOSED = 5;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ROOT);
      c.call(this.loopLastCore());
      c.localSet(LAST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CLOSED);
      this.emitOpenInNode(c, ST);
      c.i32Eqz();
      c.i32And();
      c.localTee(CLOSED);
      this.emitNoCloseToAwait(c, ST);
      // isReadable(stream) === false: destroyed, or 'end' was emitted.
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.i32Or();
      // isReadableFinished(stream, false): never with an error.
      this.emitReadableFinished(c, ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERRORED);
      c.refIsNull();
      c.i32And();
      c.i32Or();
      c.i32And();
      c.i32Or();
      c.localSet(TICK);
      c.refNull(this.loopT()); // LP_NEXT
      c.localGet(LAST);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(LAST);
      c.structGet(this.loopT(), LP_ID);
      c.i32Const(1);
      c.i32Add();
      c.end(); // LP_ID
      c.localGet(TICK);
      c.ifResult(I32);
      c.localGet(CLOSED);
      c.ifResult(I32);
      c.i32Const(LOOP_LISTENS | LOOP_TICK | LOOP_WAS_CLOSED);
      c.else_();
      c.i32Const(LOOP_LISTENS | LOOP_TICK);
      c.end();
      c.else_();
      c.i32Const(LOOP_LISTENS);
      c.end(); // LP_BITS
      c.refNull(this.promType()); // LP_WAITER
      c.refNull(this.errType()); // LP_ERROR
      c.structNew(this.loopT());
      c.localSet(LP);
      c.localGet(LAST);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(LP);
      c.structSet(this.stateT(), RS_LOOPS);
      c.else_();
      c.localGet(LAST);
      c.localGet(LP);
      c.structSet(this.loopT(), LP_NEXT);
      c.end();
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LOOP_LISTENERS);
      c.i32Const(1);
      c.i32Add();
      c.structSet(this.stateT(), RS_LOOP_LISTENERS);
      this.emitFailBits(c, ST, 0, FAIL_LOOPED);
      c.localGet(TICK);
      c.ifVoid();
      c.localGet(ROOT);
      c.i32Const(OP_LOOP);
      c.call(this.scheduleTick());
      c.end();
      c.localGet(LP);
      c.structGet(this.loopT(), LP_ID);
      c.f64ConvertI32S();
      this.mb.setBody(idx, [this.stateRef(), this.loopRef(), this.loopRef(), I32, I32], c.bytes());
      return idx;
    });
  },

  /** `(root, id: f64) -> promise<dyn>` — `readable.nextChunkDyn`, one read
   * of a loop. Always mints a fresh promise, leaves it with the loop and
   * lets `checkWaiterCore` settle it if it can; an immediately settled
   * promise still costs the awaiting frame its one microtask turn
   * (promises.ts's header: "EVERY AWAIT SPENDS A TURN").
   *
   * S049: this tier has no scheduled 'readable' event, so two loops that
   * wait at the same time trap here where that event decides what they get:
   *
   * - The stream may still deliver a chunk. In Node both wake at 'readable'
   *   and the first one gets everything that arrived until then; here a
   *   waiting loop gets each chunk as it is pushed, so the second would get
   *   chunks that belong to the first.
   * - The readable half is finished, end() was called and 'finish' is still
   *   to come, and only one of the two started after the readable half had
   *   finished (LOOP_TICK). 'finish' ends that loop alone, so it wakes
   *   first, unless a 'readable' event comes earlier and wakes both.
   *
   * Other loops that wait only for the end wake in the order of the list. */
  nextChunkDynCore(): number {
    return this.cached("nextChunkDynCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, F64], [this.deps.promRef()]), "%w.rs.nextChunkDyn");
      const c = new Code();
      const ROOT = 0, ID = 1, ST = 2, P = 3, LP = 4, OWN = 5, FINISH = 6;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ROOT);
      c.localGet(ID);
      c.call(this.loopFindCore());
      c.localSet(OWN);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDING);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_FINISHED);
      c.i32Eqz();
      c.i32And();
      c.localSet(FINISH);
      this.emitEachLoop(c, ST, LP, () => {
        c.localGet(LP);
        c.structGet(this.loopT(), LP_WAITER);
        c.refIsNull();
        c.brIf(0);
        this.emitReadableFinished(c, ST);
        c.i32Eqz();
        c.localGet(FINISH);
        this.emitLoopHas(c, LP, LOOP_TICK);
        this.emitLoopHas(c, OWN, LOOP_TICK);
        c.i32Ne();
        c.i32And();
        c.i32Or();
        c.ifVoid();
        c.unreachable();
        c.end();
      });
      c.end();
      c.call(this.deps.promMint());
      c.localSet(P);
      c.localGet(OWN);
      c.localGet(P);
      c.structSet(this.loopT(), LP_WAITER);
      c.localGet(ROOT);
      c.call(this.checkWaiterCore());
      c.localGet(P);
      this.mb.setBody(idx, [this.stateRef(), this.deps.promRef(), this.loopRef(), this.loopRef(), I32], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — for each loop with an unanswered read (LP_WAITER),
   * one pass of the iterator's `while (true)`: settle the read if that is
   * possible now. In Node's order: a buffered chunk (an ordinary absent-n
   * `read()`: 1746's "buffered content delivers concatenated" pin), but
   * never from a destroyed stream; then the end of the loop once eos() has
   * reported it (LOOP_DONE): the dyn `undefined` EOF sentinel, or a
   * rejection with the loop's error (`errPreOf` restores the dynamic class
   * `e instanceof Error` needs). Otherwise the read stays unanswered. */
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
    const ROOT = 0, ST = 1, LP = 2, W = 3, CHUNK = 4, ERR = 5;
    /** `[] -> []` — the loop's read into W, answered from here on. */
    const takeWaiter = (): void => {
      c.localGet(LP);
      c.structGet(this.loopT(), LP_WAITER);
      c.refAsNonNull();
      c.localSet(W);
      c.localGet(LP);
      c.refNull(this.promType());
      c.structSet(this.loopT(), LP_WAITER);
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
    c.i32Const(1);
    c.structSet(this.stateT(), RS_CHECKING_WAITER);
    this.emitEachLoop(c, ST, LP, () => {
      c.localGet(LP);
      c.structGet(this.loopT(), LP_WAITER);
      c.refIsNull();
      c.brIf(0);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      this.emitOpenInNode(c, ST);
      c.i32Eqz();
      c.i32And();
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
      takeWaiter();
      c.localGet(W);
      c.i32Const(this.deps.excTag.ref);
      c.f64Const(0);
      this.emitBoxChunkAsDyn(c, ST, CHUNK);
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.br(1);
      c.end();
      this.emitLoopHas(c, LP, LOOP_DONE);
      c.i32Eqz();
      c.brIf(0);
      takeWaiter();
      c.localGet(LP);
      c.structGet(this.loopT(), LP_ERROR);
      c.localTee(ERR);
      c.refIsNull();
      c.ifVoid();
      c.localGet(W);
      c.i32Const(this.deps.excTag.ref);
      c.f64Const(0);
      c.globalGet(this.deps.undefinedDynGlobal());
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.else_();
      c.localGet(W);
      c.i32Const(this.deps.excTag.obj);
      c.f64Const(0);
      c.localGet(ERR);
      this.deps.errPreOf(c, (cc) => cc.localGet(ERR));
      c.i32Const(2);
      c.call(this.deps.promSettle());
      c.end();
    });
    c.localGet(ST);
    c.i32Const(0);
    c.structSet(this.stateT(), RS_CHECKING_WAITER);
    this.mb.setBody(
      idx,
      [this.stateRef(), this.loopRef(), this.deps.promRef(), this.deps.bytesRef(), this.deps.errRef()],
      c.bytes(),
    );
  },

  /** `(state, loop, event: i32) -> void` — the callback the iterator gives
   * eos(): store how this loop ends, by what ended it (LOOP_ON_*).
   *
   * - 'end': without an error.
   * - 'error': with the error that was emitted.
   * - 'close' (`onclose`): with the stream's first error; without an error
   *   after the end; otherwise with a premature close.
   * - `onclosed`: with the stream's first error or without one. */
  loopOutcomeCore(): number {
    return this.cached("loopOutcomeCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef(), this.loopRef(), I32], []), "%w.rs.loopOutcome");
      const c = new Code();
      const ST = 0, LP = 1, EVENT = 2, ERR = 3;
      const isEvent = (event: number): void => {
        c.localGet(EVENT);
        c.i32Const(event);
        c.i32Eq();
      };
      this.emitLoopBits(c, LP, 0, LOOP_DONE);
      isEvent(LOOP_ON_END);
      c.ifVoid();
      c.return_();
      c.end();
      isEvent(LOOP_ON_ERROR);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FAILED);
      c.i32Const(FAIL_ANY);
      c.i32And();
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.localSet(ERR);
      c.end();
      // Also the 'error' of a stream that failed by itself: RS_ERROR is what
      // this tier's `_destroy` made of it.
      c.localGet(ERR);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERRORED);
      c.localSet(ERR);
      c.end();
      c.localGet(ERR);
      c.refIsNull();
      c.ifVoid();
      isEvent(LOOP_ON_CLOSED);
      this.emitReadableFinished(c, ST);
      c.i32Or();
      c.ifVoid();
      c.return_();
      c.end();
      this.deps.buildErrorLit(
        c,
        "%Error",
        "Error",
        (cc) => this.deps.lit(cc, "Premature close"),
        "ERR_STREAM_PREMATURE_CLOSE",
      );
      c.localSet(ERR);
      c.end();
      c.localGet(LP);
      c.localGet(ERR);
      c.structSet(this.loopT(), LP_ERROR);
      this.mb.setBody(idx, [this.deps.errRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, event: i32, upto: loop | null) -> void` — an event eos()
   * listens to (LOOP_ON_*) has been emitted: every loop that listened to it
   * and has no outcome yet gets one, then the waiting ones wake. `upto`:
   * the last loop there was before the event. */
  loopsDoneCore(): number {
    return this.cachedRecursive(
      "loopsDoneCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), I32, this.loopRef()], []), "%w.rs.loopsDone"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, EVENT = 1, UPTO = 2, ST = 3, LP = 4;
        c.localGet(UPTO);
        c.refIsNull();
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        this.emitEachLoop(c, ST, LP, () => {
          this.emitLoopHas(c, LP, LOOP_DONE);
          c.i32Eqz();
          // An 'error' listener may have been removed (removeAllListeners).
          this.emitLoopHas(c, LP, LOOP_LISTENS);
          c.localGet(EVENT);
          c.i32Const(LOOP_ON_ERROR);
          c.i32Ne();
          c.i32Or();
          c.i32Const(0);
          c.i32Ne();
          c.i32And();
          c.ifVoid();
          c.localGet(ST);
          c.localGet(LP);
          c.localGet(EVENT);
          c.call(this.loopOutcomeCore());
          c.end();
          c.localGet(LP);
          c.localGet(UPTO);
          c.refEq();
          c.brIf(2);
        });
        c.localGet(ROOT);
        c.call(this.checkWaiterCore());
        this.mb.setBody(idx, [this.stateRef(), this.loopRef()], c.bytes());
      },
    );
  },

  /** `(root) -> void` — an OP_LOOP tick. The ticks run in the order the
   * loops started, so it belongs to the first loop that still has one. */
  loopTickCore(): number {
    return this.cachedRecursive(
      "loopTickCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.loopTick"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ST = 1, LP = 2;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        this.emitEachLoop(c, ST, LP, () => {
          this.emitLoopHas(c, LP, LOOP_TICK);
          c.i32Eqz();
          c.brIf(0);
          this.emitLoopBits(c, LP, LOOP_TICK, 0);
          this.emitLoopHas(c, LP, LOOP_OVER);
          c.ifVoid();
          c.localGet(ST);
          c.localGet(LP);
          c.call(this.loopUnlinkCore());
          c.return_();
          c.end();
          this.emitLoopHas(c, LP, LOOP_DONE);
          c.i32Eqz();
          c.ifVoid();
          c.localGet(ST);
          c.localGet(LP);
          this.emitLoopHas(c, LP, LOOP_WAS_CLOSED);
          c.ifResult(I32);
          c.i32Const(LOOP_ON_CLOSE);
          c.else_();
          c.i32Const(LOOP_ON_CLOSED);
          c.end();
          c.call(this.loopOutcomeCore());
          c.localGet(ROOT);
          c.call(this.checkWaiterCore());
          c.end();
          c.return_();
        });
        this.mb.setBody(idx, [this.stateRef(), this.loopRef()], c.bytes());
      },
    );
  },

  /** `(root, id: f64) -> void` — the `finally` of Node's iterator (libCall
   * stream.destroyAborted), at every end of a loop: normal, by an error,
   * and `break`, `return` or `throw` in the body. The loop's record goes.
   * The stream is destroyed, with an AbortError if either half is still
   * open; the loop's 'error' listener stays on it, so nobody has to handle
   * that error. The exception: with `autoDestroy` off, a stream that ended
   * or failed by itself is left alone and the listener goes. The other
   * loops over the stream are not touched: they hear of it by its events. */
  loopCloseCore(): number {
    return this.cached("loopCloseCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), F64], []), "%w.rs.loopClose");
      const c = new Code();
      const ROOT = 0, ID = 1, ST = 2, LP = 3, DONE = 4;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ROOT);
      c.localGet(ID);
      c.call(this.loopFindCore());
      c.localSet(LP);
      this.emitLoopHas(c, LP, LOOP_DONE);
      c.localSet(DONE);
      this.emitLoopHas(c, LP, LOOP_TICK);
      c.ifVoid();
      this.emitLoopBits(c, LP, 0, LOOP_OVER | LOOP_DONE);
      c.else_();
      c.localGet(ST);
      c.localGet(LP);
      c.call(this.loopUnlinkCore());
      c.end();
      c.localGet(DONE);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_AUTO_DESTROY);
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LOOP_LISTENERS);
      this.emitLoopHas(c, LP, LOOP_LISTENS);
      c.i32Sub(); // LOOP_LISTENS is 1
      c.structSet(this.stateT(), RS_LOOP_LISTENERS);
      this.emitLoopBits(c, LP, LOOP_LISTENS, 0);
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
      this.mb.setBody(idx, [this.stateRef(), this.loopRef(), I32], c.bytes());
      return idx;
    });
  },

} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    emitReadableFinished: (typeof sbForAwaitPart)["emitReadableFinished"];
    emitNoCloseToAwait: (typeof sbForAwaitPart)["emitNoCloseToAwait"];
    emitOpenInNode: (typeof sbForAwaitPart)["emitOpenInNode"];
    emitLoopLast: (typeof sbForAwaitPart)["emitLoopLast"];
    emitLoopsDone: (typeof sbForAwaitPart)["emitLoopsDone"];
    emitCheckWaiters: (typeof sbForAwaitPart)["emitCheckWaiters"];
    loopStartCore: (typeof sbForAwaitPart)["loopStartCore"];
    nextChunkDynCore: (typeof sbForAwaitPart)["nextChunkDynCore"];
    checkWaiterCore: (typeof sbForAwaitPart)["checkWaiterCore"];
    buildCheckWaiterCore: (typeof sbForAwaitPart)["buildCheckWaiterCore"];
    loopOutcomeCore: (typeof sbForAwaitPart)["loopOutcomeCore"];
    loopsDoneCore: (typeof sbForAwaitPart)["loopsDoneCore"];
    loopTickCore: (typeof sbForAwaitPart)["loopTickCore"];
    loopCloseCore: (typeof sbForAwaitPart)["loopCloseCore"];
  }
}
