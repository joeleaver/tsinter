/* StreamBuilder part: what every push shares once its chunk is known:
 * the EOF and destroyed guards, Node's `addChunk`, and canPushMore's
 * answer. push.ts (bytes) and object-mode.ts (whole elements) lead here.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  RS_HWM,
  RS_LENGTH,
  RS_FLOWING,
  RS_READING,
  RS_SYNC,
  RS_ENDED,
  RS_END_EMITTED,
  RS_NEED_READABLE,
  RS_DESTROYED,
} from "./state.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbAddChunkPart = {
  /** Leaves canPushMore(state), the answer every push returns: !ended &&
   * (length < hwm || length==0) — the lifted source's OWN function
   * (lift2.cjs), returned VERBATIM from every exit of a push. */
  emitCanPushMore(c: Code, stLocal: number): void {
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_ENDED);
    c.i32Eqz();
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_LENGTH);
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_HWM);
    c.f64Lt();
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_LENGTH);
    c.f64Const(0);
    c.f64Eq();
    c.i32Or();
    c.i32And();
  },

  /** The guards ahead of `addChunk`, returning 0 from the function being
   * emitted where one stops the push, and clearing `reading` for a back
   * push that passes.
   *
   * The EOF guard is DIFFERENT for front (unshift) vs back (push) —
   * Node's real `readableAddChunk`: the back path checks `state.ended`
   * (push() after push(null), ERR_STREAM_PUSH_AFTER_EOF) and
   * `state.destroyed`; the FRONT path checks `state.endEmitted` instead
   * (ERR_STREAM_UNSHIFT_AFTER_END_EVENT) and does NOT consult `ended` at
   * all — unshift() called from a 'readable'/'data' handler that runs
   * AFTER push(null) already set `ended` (but BEFORE 'end' has emitted)
   * is perfectly legal (1686's pin: `unshift()` inside the 'readable'
   * callback, called after a `push(null)` earlier in the same
   * synchronous script). */
  emitPushGuards(c: Code, rootLocal: number, stLocal: number, frontLocal: number): void {
    const errorOut = (message: string, code: string): void => {
      c.localGet(rootLocal);
      this.deps.buildErrorLit(c, "%Error", "Error", (cc) => this.deps.lit(cc, message), code);
      c.call(this.destroyErrCore());
      c.i32Const(0);
      c.return_();
    };
    const destroyedOut = (): void => {
      c.localGet(stLocal);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
    };
    c.localGet(frontLocal);
    c.ifVoid();
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_END_EMITTED);
    c.ifVoid();
    errorOut("stream.unshift() after end event", "ERR_STREAM_UNSHIFT_AFTER_END_EVENT");
    c.end();
    destroyedOut();
    c.else_();
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_ENDED);
    c.ifVoid();
    errorOut("stream.push() after EOF", "ERR_STREAM_PUSH_AFTER_EOF");
    c.end();
    destroyedOut();
    c.localGet(stLocal);
    c.i32Const(0);
    c.structSet(this.stateT(), RS_READING);
    c.end();
  },

  /** `(root, chunk node, front: i32) -> i32(should-push-more)` — Node's
   * `addChunk(stream, state, chunk, front)`: the DIRECT-EMIT fast path
   * (flowing + empty buffer + not mid-`_read` + a live 'data' listener ⇒
   * synchronous 'data', skipping the buffer entirely) or buffering + a
   * collapsed 'readable' kick; then maybeReadMore, and the for-await
   * waiter this chunk may answer. */
  addChunkCore(): number {
    return this.cached("addChunkCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, this.chunkRef(), I32], [I32]), "%w.rs.addChunk");
      const c = new Code();
      const ROOT = 0, CHUNK = 1, FRONT = 2, ST = 3, ARGS = 4, RET = 5;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      // lift.cjs's own condition does NOT exclude `front` (an unshift CAN
      // take the direct-emit path too, if flowing+sync+dataListening+
      // length===0 all hold); every operand here is a pure read, so
      // unconditional evaluation + i32And-chaining is safe (the
      // i32.and-no-short-circuit gotcha is about skipping UNSAFE operand
      // evaluation, not about combining already-safe comparisons).
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_SYNC);
      c.i32Eqz();
      c.i32And();
      c.localGet(ROOT);
      this.deps.lit(c, "data");
      c.call(this.deps.countOf());
      c.f64Const(0);
      c.f64Gt();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.i32And();
      c.ifVoid();
      // Node's real `addChunk` direct-emit arm touches only
      // `awaitDrainWriters` (out of this tier's scope, no `pipe()`) and
      // `stream.emit('data', chunk)` — no `emittedReadable` clear here
      // (dropped: the reviewer proved it unobservable either way — h1's
      // own probe fails IDENTICALLY with the clear reinstated, isolating
      // its root cause to something else entirely: this tier's single
      // tri-state `RS_FLOWING` does not model Node's real kHasFlowing/
      // kReadableListening dual-bit legacy pause()/resume() interaction
      // with a 'readable' listener, a materially deeper gap outside this
      // round's scope — and an unmotivated deviation from the lifted
      // source accumulates risk even when benign today).
      this.emitDataFrom(c, ROOT, CHUNK, ST, ARGS);
      c.else_();
      c.localGet(ST);
      c.localGet(CHUNK);
      c.localGet(FRONT);
      c.call(this.appendChunk());
      c.localGet(ST);
      c.structGet(this.stateT(), RS_NEED_READABLE);
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.scheduleReadable());
      c.end();
      c.end();
      c.localGet(ROOT);
      c.call(this.maybeReadMoreCore());
      // PASS 2: settle a parked for-await waiter now that this push may
      // have produced new data — the answer saved to RET FIRST so
      // checkWaiterCore's own readCore call (which mutates RS_LENGTH etc)
      // cannot perturb push()'s own return value.
      this.emitCanPushMore(c, ST);
      c.localSet(RET);
      c.localGet(ROOT);
      c.call(this.checkWaiterCore());
      c.localGet(RET);
      this.mb.setBody(idx, [this.stateRef(), this.deps.dynArrRef(), I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    emitCanPushMore: (typeof sbAddChunkPart)["emitCanPushMore"];
    emitPushGuards: (typeof sbAddChunkPart)["emitPushGuards"];
    addChunkCore: (typeof sbAddChunkPart)["addChunkCore"];
  }
}
