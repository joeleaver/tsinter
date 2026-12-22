/* StreamBuilder part: flowing mode: the maybeReadMore and priming read
 * ops, 'data' delivery, flow(), pause/resume/isPaused, and what
 * adding a 'data' or 'readable' listener starts.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import {
  RS_HWM,
  RS_LENGTH,
  RS_FLOWING,
  RS_READING,
  RS_ENDED,
  RS_END_EMITTED,
  RS_NEED_READABLE,
  RS_EMITTED_READABLE,
  RS_RESUME_SCHEDULED,
  RS_READABLE_LISTENING,
  RS_READING_MORE,
  RS_ENCODING,
  RS_CONSUMER_KIND,
  RS_CONSUMER_ACC,
  RS_OBJECT_MODE,
} from "./state.js";
import { CHUNK_BYTES, OP_READABLE, OP_RESUME, OP_PRIME_READ, OP_READABLE_REMOVED } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbFlowPart = {
  /** `() -> void`'s tick body — Node's real `maybeReadMore_` (lift2.cjs):
   * loops `stream.read(0)` while under the highWaterMark (or flowing
   * with an empty buffer), stopping once a round produces no growth —
   * pb/b6's pin (`_read` filling the buffer to `highWaterMark` with
   * NOTHING else driving it — no 'data' listener, no explicit `.read()`
   * calls — is this loop's own doing, not `_read`'s). */
  opReadMore(): number {
    return this.cached("opReadMore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.opReadMore");
      const c = new Code();
      const ROOT = 0, ST = 1, LEN = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.block();
      c.loop();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READING);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32Or();
      c.brIf(1);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HWM);
      c.f64Lt();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.i32And();
      c.i32Or();
      c.i32Eqz();
      c.brIf(1);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.localSet(LEN);
      c.localGet(ROOT);
      c.f64Const(0);
      c.i32Const(0);
      c.call(this.readCore());
      c.drop();
      c.localGet(LEN);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Eq();
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_READING_MORE);
      this.mb.setBody(idx, [this.stateRef(), F64], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — Node's real `nReadingNextTick` (lift2.cjs's
   * `Readable.prototype.on` override, the 'readable' arm): a bare
   * `stream.read(0)`, scheduled via a plain `process.nextTick`, not
   * called synchronously from `onReadableAdded` itself — 2572's fix (a
   * synchronous priming call there clears `sync` before a same-turn
   * `push(null)` gets to run, which flips `onEofChunk`'s own branch and
   * produces an extra, Node-never-emits 'readable' cycle). */
  opPrimeRead(): number {
    return this.cached("opPrimeRead", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.opPrimeRead");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.f64Const(0);
      c.i32Const(0);
      c.call(this.readCore());
      c.drop();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** Emits 'data' with a one-element dyn-boxed tuple through events.ts's
   * general dispatch (the emitData ABI decision, this file's header) —
   * inlined at each call site against the CALLER's own local slots
   * (`rootLocal`/`chunkLocal`/`stLocal` already hold the values;
   * `argsScratch` is a spare local the caller declared for this).
   *
   * PASS 2: two additions, both keyed off `stLocal`'s own state (never a
   * second read of anything the caller hasn't already resolved) —
   * (1) a stream/consumers subscriber tees the RAW bytes into
   * RS_CONSUMER_ACC BEFORE the string/bytes choice below (uniform
   * accumulation regardless of encoding — 2629's r4/r5 "buffer() takes
   * the utf8 bytes of a string-chunk stream" needs exactly this order);
   * an object-mode stream's elements go through teeObject instead;
   * (2) the dyn box itself becomes a STRING when RS_ENCODING is on
   * (its bytes are always a COMPLETE, valid utf8 slice under encoding
   * mode by `decodeUtf8Step`'s own construction, so `toStrUtf8` never
   * needs to consult RS_DEC_PENDING here — it already only ever sees
   * fully-decoded content). */
  emitDataFrom(c: Code, rootLocal: number, chunkLocal: number, stLocal: number, argsScratch: number): void {
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_CONSUMER_KIND);
    c.ifVoid();
    if (this.deps.objectMode()) {
      c.localGet(stLocal);
      c.structGet(this.stateT(), RS_OBJECT_MODE);
      c.ifVoid();
      c.localGet(stLocal);
      c.localGet(chunkLocal);
      c.call(this.teeObject());
      c.else_();
    }
    c.localGet(stLocal);
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_CONSUMER_ACC);
    c.refIsNull();
    c.ifResult(this.deps.bytesRef());
    c.localGet(chunkLocal);
    c.structGet(this.chunkT(), CHUNK_BYTES);
    c.else_();
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_CONSUMER_ACC);
    c.refAsNonNull();
    c.localGet(chunkLocal);
    c.structGet(this.chunkT(), CHUNK_BYTES);
    c.call(this.concatTwoBytes());
    c.end();
    c.structSet(this.stateT(), RS_CONSUMER_ACC);
    if (this.deps.objectMode()) c.end();
    c.end();
    c.i32Const(1); // the dyn-vec's own `len` field, ahead of `buf`
    this.emitBoxChunkAsDyn(c, stLocal, chunkLocal);
    c.arrayNewFixed(this.deps.dynArrBufType(), 1);
    c.structNew(this.deps.dynArrStructType());
    c.localSet(argsScratch);
    c.localGet(rootLocal);
    this.deps.lit(c, "data");
    c.localGet(argsScratch);
    c.call(this.deps.emitDispatch());
    c.drop(); // hadListeners is not observed here
  },

  /** `(root) -> void` — while flowing, repeatedly pulls everything
   * currently available (calling `_read` to refill when empty) and lets
   * `readCore` emit 'data' as it goes, until nothing more is available
   * (scr_stream_flow). Stops early if a 'data' listener threw (the
   * exception cell is set — the caller's own pending-check propagates
   * it; this loop just must not keep pumping past it). */
  flow(): number {
    return this.cached("flow", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.flow");
      const c = new Code();
      const ROOT = 0, ST = 1, CHUNK = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.block();
      c.loop();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(1);
      c.i32Ne();
      c.brIf(1);
      c.globalGet(this.deps.excKind());
      c.brIf(1);
      c.localGet(ROOT);
      c.f64Const(0);
      c.i32Const(1);
      c.call(this.readCore());
      c.localSet(CHUNK);
      c.localGet(CHUNK);
      c.refIsNull();
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [this.stateRef(), this.chunkRef()], c.bytes());
      return idx;
    });
  },

  /* ── PASS 2: for-await (readable.nextChunkDyn) ────────────────────────
   * See RS_WAITER's own header for the single-slot/no-concurrency-guard
   * rationale (measured against Node directly: it does NOT throw). ONE
   * shared decision function (`checkWaiterCore`) serves both
   * `nextChunkDyn`'s own creation path and every state transition that
   * could newly answer an already-parked waiter (pushCore's tail, opEnd,
   * destroyErrCore) — settling is idempotent (it no-ops once RS_WAITER
   * is null), so calling it defensively from all four costs nothing on
   * the paths where nothing changed. */

  /** Pushes ONE dyn-boxed value for `chunkLocal` — a STRING box under
   * RS_ENCODING (matching for-await's checked-dynamic chunk contract,
   * lowerForAwaitReadable's header), a BYTES box otherwise, and in object
   * mode the element itself (emitBoxElement). Shared by 'data'
   * (emitDataFrom) and nextChunkDyn's fulfillment, whose value is the box
   * itself. */
  emitBoxChunkAsDyn(c: Code, stLocal: number, chunkLocal: number): void {
    const bytes = (cc: Code): void => {
      cc.localGet(chunkLocal);
      cc.structGet(this.chunkT(), CHUNK_BYTES);
    };
    if (this.deps.objectMode()) {
      c.localGet(stLocal);
      c.structGet(this.stateT(), RS_OBJECT_MODE);
      c.ifResult(this.deps.dynRef());
      this.emitBoxElement(c, chunkLocal);
      c.else_();
    }
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_ENCODING);
    c.ifResult(this.deps.dynRef());
    this.deps.boxStr(c, (cc) => {
      bytes(cc);
      cc.call(this.deps.toStrUtf8());
    });
    c.else_();
    this.deps.boxBytes(c, (cc) => this.deps.pushBytesPayload(cc, bytes));
    c.end();
    if (this.deps.objectMode()) c.end();
  },

  /* ── pause / resume / unshift ─────────────────────────────────────── */

  /** `(root) -> void` — flips to paused and fires 'pause' SYNCHRONOUSLY
   * (Node's own sync/tick split — only when actually transitioning away
   * from flowing/unset, matching `flowing !== false`). */
  pauseCore(): number {
    return this.cached("pauseCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.pause");
      const c = new Code();
      const ROOT = 0, ST = 1, ARGS = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(0);
      c.i32Ne();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_FLOWING);
      this.emitNoArgFrom(c, ROOT, "pause", ARGS);
      c.end();
      this.mb.setBody(idx, [this.stateRef(), this.deps.dynArrRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — flips to flowing and schedules the 'resume' tick
   * once (collapsed via `resume_scheduled`, matching `!flowing`). */
  resumeCore(): number {
    return this.cached("resumeCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.resume");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(1);
      c.i32Ne();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_FLOWING);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_RESUME_SCHEDULED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_RESUME_SCHEDULED);
      c.localGet(ROOT);
      c.i32Const(OP_RESUME);
      c.call(this.scheduleTick());
      c.end();
      c.end();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — the `.on('data', cb)` side effect (Node's
   * `Readable.prototype.on` override): auto-resumes UNLESS the stream is
   * explicitly paused (`flowing === false` exactly — an unset/-1 stream
   * still auto-resumes, matching `flowing !== false`). */
  onDataAdded(): number {
    return this.cached("onDataAdded", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.onDataAdded");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(0);
      c.i32Ne();
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.resumeCore());
      c.end();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — the `.on('readable', cb)` side effect: arms
   * `needReadable`/`readableListening`, forces paused mode, and either
   * schedules the collapsed 'readable' tick (content already buffered)
   * or opportunistically primes `_read` (nothing buffered yet) —
   * ONE-TIME (`readableListening` guards re-entry on a second
   * registration, and `endEmitted` on a stream that already finished). */
  onReadableAdded(): number {
    return this.cached("onReadableAdded", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.onReadableAdded");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READABLE_LISTENING);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_READABLE_LISTENING);
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_NEED_READABLE);
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_FLOWING);
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_EMITTED_READABLE);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Gt();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_EMITTED_READABLE);
      c.localGet(ROOT);
      c.i32Const(OP_READABLE);
      c.call(this.scheduleTick());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READING);
      c.i32Eqz();
      c.ifVoid();
      // Node's real `nReadingNextTick` (2572's fix): a SCHEDULED
      // `stream.read(0)`, not a synchronous call here — a same-turn
      // synchronous `read(0)` would clear `sync` (via `callRead`'s own
      // bracket) before a later-in-the-SAME-turn `push(null)` runs,
      // flipping `onEofChunk`'s sync-vs-direct branch and producing an
      // extra 'readable' cycle Node never fires (opPrimeRead's header).
      c.localGet(ROOT);
      c.i32Const(OP_PRIME_READ);
      c.call(this.scheduleTick());
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(emitter root) -> void` — a 'readable' listener left: Node's
   * removeListener and removeAllListeners overrides run
   * updateReadableListening on the next tick. Emitted only where there is
   * object mode, whose read() leaves elements behind for a 'data' listener
   * to see; elsewhere the stream stays paused. */
  onReadableRemoved(): number {
    return this.cached("onReadableRemoved", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.emitterRootRef()], []), "%w.rs.onReadableRemoved");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.refTest(this.deps.rootStruct());
      c.ifVoid();
      c.localGet(ROOT);
      c.refCast(this.deps.rootStruct());
      c.i32Const(OP_READABLE_REMOVED);
      c.call(this.scheduleTick());
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — updateReadableListening: with no 'readable'
   * listener left, 'data' listeners start the stream again, and a stream
   * with neither is as if never started (unless a resume is due). */
  opReadableRemoved(): number {
    return this.cached("opReadableRemoved", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.opReadableRemoved");
      const c = new Code();
      const ROOT = 0, ST = 1;
      const has = (name: string): void => {
        c.localGet(ROOT);
        this.deps.lit(c, name);
        c.call(this.deps.countOf());
        c.f64Const(0);
        c.f64Gt();
      };
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      has("readable");
      c.structSet(this.stateT(), RS_READABLE_LISTENING);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READABLE_LISTENING);
      c.i32Eqz();
      c.ifVoid();
      has("data");
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.resumeCore());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_RESUME_SCHEDULED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(-1);
      c.structSet(this.stateT(), RS_FLOWING);
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — `isPaused()`: `flowing === false` exactly (NOT
   * "not flowing" — the unset/-1 state answers false too, matching
   * Node's `state.flowing === false`). */
  isPausedCore(): number {
    return this.cached("isPausedCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.isPaused");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(0);
      c.i32Eq();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    opReadMore: (typeof sbFlowPart)["opReadMore"];
    opPrimeRead: (typeof sbFlowPart)["opPrimeRead"];
    emitDataFrom: (typeof sbFlowPart)["emitDataFrom"];
    flow: (typeof sbFlowPart)["flow"];
    emitBoxChunkAsDyn: (typeof sbFlowPart)["emitBoxChunkAsDyn"];
    pauseCore: (typeof sbFlowPart)["pauseCore"];
    resumeCore: (typeof sbFlowPart)["resumeCore"];
    onDataAdded: (typeof sbFlowPart)["onDataAdded"];
    onReadableAdded: (typeof sbFlowPart)["onReadableAdded"];
    onReadableRemoved: (typeof sbFlowPart)["onReadableRemoved"];
    opReadableRemoved: (typeof sbFlowPart)["opReadableRemoved"];
    isPausedCore: (typeof sbFlowPart)["isPausedCore"];
  }
}
