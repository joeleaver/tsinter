/* StreamBuilder part: readable.push in its forms (bytes, string, with
 * an encoding), push(null) and the end of the readable side, and the
 * 'readable' and maybeReadMore scheduling.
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
  RS_END_SCHEDULED,
  RS_NEED_READABLE,
  RS_OBJECT_MODE,
  RS_EMITTED_READABLE,
  RS_DESTROYED,
  RS_READING_MORE,
  RS_ENCODING,
  RS_DEC_PENDING,
  RS_PUSH_ENC,
} from "./state.js";
import { ENC_NAMES, OP_READABLE, OP_END, OP_READMORE, BYTES_LEN } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbPushPart = {
  /* ── push family ───────────────────────────────────────────────────── */

  /** `(root, bytes, front: i32) -> i32(should-push-more)` —
   * scr_stream_add_chunk ported: push-after-EOF errors (destroy path,
   * matching Node's `ERR_STREAM_PUSH_AFTER_EOF`); otherwise the DIRECT-
   * EMIT fast path (flowing + empty buffer + not mid-`_read` + not a
   * front/unshift push + a live 'data' listener ⇒ synchronous 'data',
   * skipping the buffer entirely) or buffering + a collapsed 'readable'
   * kick. */
  pushCore(): number {
    return this.cached("pushCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, this.deps.bytesRef(), I32], [I32]), "%w.rs.push");
      const c = new Code();
      const ROOT = 0, BYTES = 1, FRONT = 2, ST = 3, COND = 4, ARGS = 5, DECODED = 6, RET = 7;
      const pushCanPushMore = (): void => {
        // canPushMore(state): !ended && (length < hwm || length==0) —
        // the lifted source's OWN function (lift2.cjs), returned
        // VERBATIM from every exit of this one (zero-length, front,
        // back, and the final fall-through) — not just the fall-through,
        // per B3/R1's fix.
        c.localGet(ST);
        c.structGet(this.stateT(), RS_ENDED);
        c.i32Eqz();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_LENGTH);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_HWM);
        c.f64Lt();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_LENGTH);
        c.f64Const(0);
        c.f64Eq();
        c.i32Or();
        c.i32And();
      };
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      // Every chunk of a byte stream is a Buffer; `Readable.from` hands its
      // elements on as they are.
      this.deps.toBufferInPlace(c, BYTES, (cc) => {
        cc.localGet(ST);
        cc.structGet(this.stateT(), RS_OBJECT_MODE);
      });
      // ZERO-LENGTH, BEFORE the ended/destroyed checks — B3/R1's fix,
      // Node's OWN position (lift2.cjs's readableAddChunkPushByteMode:
      // the `chunk.length<=0` branch comes BEFORE the `kEnded` check),
      // which is what makes a zero-length push AFTER EOF a silent
      // `canPushMore()` (false) rather than ERR_STREAM_PUSH_AFTER_EOF
      // (pb/b2's pin) — R1 and B3 are the SAME fix. Front (unshift) and
      // back (push) differ here too: the lifted
      // readableAddChunkUnshiftByteMode's zero-length branch does NOT
      // clear `reading` and does NOT call `maybeReadMore` — only the
      // push (back) side does both.
      c.localGet(BYTES);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.i32Const(0);
      c.i32LeS();
      c.ifVoid();
      c.localGet(FRONT);
      c.ifVoid();
      c.else_();
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_READING);
      c.localGet(ROOT);
      c.call(this.maybeReadMoreCore());
      c.end();
      pushCanPushMore();
      c.return_();
      c.end();
      // The EOF guard is DIFFERENT for front (unshift) vs back (push) —
      // Node's real `readableAddChunk`: the back path checks `state.
      // ended` (push() after push(null), ERR_STREAM_PUSH_AFTER_EOF) and
      // `state.destroyed`; the FRONT path checks `state.endEmitted`
      // instead (ERR_STREAM_UNSHIFT_AFTER_END_EVENT) and does NOT
      // consult `ended`/`destroyed` at all — unshift() called from a
      // 'readable'/'data' handler that runs AFTER push(null) already set
      // `ended` (but BEFORE 'end' has emitted) is perfectly legal
      // (1686's pin: `unshift()` inside the 'readable' callback, called
      // after a `push(null)` earlier in the same synchronous script).
      c.localGet(FRONT);
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.ifVoid();
      c.localGet(ROOT);
      this.deps.buildErrorLit(
        c,
        "%Error",
        "Error",
        (cc) => this.deps.lit(cc, "stream.unshift() after end event"),
        "ERR_STREAM_UNSHIFT_AFTER_END_EVENT",
      );
      c.call(this.destroyErrCore());
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.ifVoid();
      c.localGet(ROOT);
      this.deps.buildErrorLit(
        c,
        "%Error",
        "Error",
        (cc) => this.deps.lit(cc, "stream.push() after EOF"),
        "ERR_STREAM_PUSH_AFTER_EOF",
      );
      c.call(this.destroyErrCore());
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_READING);
      // PASS 2: the encoder/decoder choke point — Node's real
      // `readableAddChunk` decodes a non-front chunk through `state.
      // decoder` BEFORE it ever reaches `addChunk` (so the direct-emit
      // fast path below sees the DECODED form too), never on the front
      // (unshift) path, which this `else` branch (the back/push path) is
      // the only place this runs. utf8 (RS_ENCODING===1): a decode that
      // yields nothing yet (a still-incomplete multi-byte sequence) skips
      // addChunk entirely — `maybeReadMore` still runs, matching Node's
      // own `else maybeReadMore(...)` arm — WITHOUT scheduling 'readable'
      // or touching the buffer, so a lone split byte produces no
      // observable event at all (1745/2627's mechanism). hex
      // (RS_ENCODING===2): STAGE C PASS 2 — `hexEncodeStep`'s own header,
      // no held-back state, no early-return arm needed (measured: hex
      // never yields "nothing yet").
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENCODING);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(BYTES);
      c.call(this.decodeUtf8Step());
      c.localSet(DECODED);
      c.localGet(DECODED);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.i32Const(0);
      c.i32LeS();
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.maybeReadMoreCore());
      pushCanPushMore();
      c.return_();
      c.end();
      c.localGet(DECODED);
      c.localSet(BYTES);
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENCODING);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.localGet(BYTES);
      c.call(this.hexEncodeStep());
      c.localSet(BYTES);
      c.end();
      c.end();
      c.end();
      // addChunk(stream, state, chunk, front) — lift.cjs's own condition
      // does NOT exclude `front` (an unshift CAN take the direct-emit
      // path too, if flowing+sync+dataListening+length===0 all hold);
      // every operand here is a pure read, so unconditional evaluation +
      // i32And-chaining is safe (the i32.and-no-short-circuit gotcha is
      // about skipping UNSAFE operand evaluation, not about combining
      // already-safe comparisons).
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
      c.localSet(COND);
      c.localGet(COND);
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
      this.emitDataFrom(c, ROOT, BYTES, ST, ARGS);
      c.else_();
      c.localGet(ST);
      c.localGet(BYTES);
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
      pushCanPushMore();
      // PASS 2: settle a parked for-await waiter now that this push may
      // have produced new data — saved to RET FIRST so checkWaiterCore's
      // own readCore call (which mutates RS_LENGTH etc) cannot perturb
      // push()'s own return value.
      c.localSet(RET);
      c.localGet(ROOT);
      c.call(this.checkWaiterCore());
      c.localGet(RET);
      this.mb.setBody(idx, [this.stateRef(), I32, this.deps.dynArrRef(), this.deps.bytesRef(), I32], c.bytes());
      return idx;
    });
  },

  /** `(root, str, front: i32) -> i32` — `push(str)`'s decode, keyed by
   * the stream's OWN `RS_PUSH_ENC` (the `defaultEncoding` option's
   * effect — utf8 unless the construction options or `readable.
   * pushEncoding` said otherwise), then pushCore. (`pushStrEnc`'s
   * explicit PER-CALL encoding, which ignores RS_PUSH_ENC entirely, is
   * `pushStrEncCore` below.) */
  pushStrCore(): number {
    return this.cached("pushStrCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, this.deps.strRef(), I32], [I32]), "%w.rs.pushStr");
      const c = new Code();
      const ROOT = 0, STR = 1, FRONT = 2, ST = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ROOT);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_PUSH_ENC);
      c.localGet(STR);
      c.call(this.fromStrByEncCore());
      c.localGet(FRONT);
      c.call(this.pushCore());
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, encTag: i32, str) -> bytes` — the exhaustive `RS_PUSH_ENC`/
   * `pushStrEnc` dispatcher over `ENC_NAMES`: `encTag` only ever arrives
   * as a compile-time-checked literal-turned-enum (readable.pushEncoding/
   * pushStrEnc's own emitter-side dispatch, or RS_PUSH_ENC's own default
   * 0), so the trailing `unreachable` is a true dead arm, not a refusal a
   * program can ever reach — the exhaustive-dispatch discipline's
   * defined fallthrough, not a silent one. */
  fromStrByEncCore(): number {
    return this.cached("fromStrByEncCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32, this.deps.strRef()], [this.deps.bytesRef()]), "%w.rs.fromStrByEnc");
      const c = new Code();
      const TAG = 0, STR = 1;
      for (let i = 0; i < ENC_NAMES.length; i++) {
        c.localGet(TAG);
        c.i32Const(i);
        c.i32Eq();
        c.ifVoid();
        c.localGet(STR);
        c.call(this.deps.fromStrByEnc(i, "Buffer"));
        c.return_();
        c.end();
      }
      c.unreachable();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root, str, encTag: i32, front: i32) -> i32` — `push(str, enc)`'s
   * explicit PER-CALL encoding: ignores RS_PUSH_ENC entirely (the literal
   * at the call site always wins), then pushCore — mirrors pushStrCore's
   * shape exactly, minus the state read. */
  pushStrEncCore(): number {
    return this.cached("pushStrEncCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(
        this.mb.funcType([root, this.deps.strRef(), I32, I32], [I32]),
        "%w.rs.pushStrEnc",
      );
      const c = new Code();
      const ROOT = 0, STR = 1, ENC = 2, FRONT = 3;
      c.localGet(ROOT);
      c.localGet(ENC);
      c.localGet(STR);
      c.call(this.fromStrByEncCore());
      c.localGet(FRONT);
      c.call(this.pushCore());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root, encTag: i32) -> root` — `readable.pushEncoding`: sets the
   * stream's default push encoding (RS_PUSH_ENC), chaining (the
   * construction-option follow-up and the same-shaped `defaultEncoding`
   * chain both answer the receiver). */
  setPushEncCore(): number {
    return this.cached("setPushEncCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, I32], [root]), "%w.rs.setPushEnc");
      const c = new Code();
      const ROOT = 0, ENC = 1, ST = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.localGet(ENC);
      c.structSet(this.stateT(), RS_PUSH_ENC);
      c.localGet(ROOT);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — `push(null)`: Node's real `onEofChunk` (lift.cjs),
   * ported exactly (the gate-round B2/R4/R5 fix — the prior design's
   * "outside a _read call, run flow() synchronously" heuristic
   * approximated this function's OWN ultimate effect without actually
   * BEING it, which is why it needed a second invented flag to gate
   * correctly; `onEofChunk` needs none, because the real branch is keyed
   * on `sync` alone). Always returns false (push(null) has no other
   * caller-visible answer; `canPushMore` after `ended=true` collapses to
   * false regardless). */
  pushNullCore(): number {
    return this.cached("pushNullCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.pushNull");
      const c = new Code();
      const ROOT = 0, ST = 1, FLUSHED = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      // PASS 2: decoder.end() — a still-incomplete trailing utf8 sequence
      // flushes as its replacement char(s) (toStrHelper's own maximal-
      // subpart end-of-buffer rule already does this — measured against
      // Node directly: a truncated tail at end() is ONE U+FFFD, never a
      // silent drop), re-encoded and appended as one more chunk BEFORE
      // `ended` flips (so it is still deliverable through the ordinary
      // buffered/direct-emit paths below, same as any other push).
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENCODING);
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DEC_PENDING);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DEC_PENDING);
      c.call(this.deps.toStrUtf8());
      c.call(this.deps.bytesFromStrUtf8("internal"));
      c.localSet(FLUSHED);
      c.localGet(FLUSHED);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(FLUSHED);
      c.i32Const(0);
      c.call(this.appendChunk());
      c.end();
      c.localGet(ST);
      c.refNull(this.deps.bytesStructType());
      c.structSet(this.stateT(), RS_DEC_PENDING);
      c.end();
      c.end();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_ENDED);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_SYNC);
      c.ifVoid();
      // if (kSync): emitReadable(stream) — the SCHEDULER, tick-deferred.
      c.localGet(ROOT);
      c.call(this.scheduleReadable());
      c.else_();
      // else: state &= ~kNeedReadable; state |= kEmittedReadable;
      // emitReadable_(stream) — called SYNCHRONOUSLY (not scheduled);
      // `opReadable` IS `emitReadable_`'s body (it also unconditionally
      // calls `flow()` at its own end, which is what drains a flowing
      // stream right here — R4/R5's "EOF-path readable emissions").
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_NEED_READABLE);
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_EMITTED_READABLE);
      c.localGet(ROOT);
      c.call(this.opReadable());
      c.end();
      // GATE FIX (1747's mandatory dig — found by source reading, not
      // instrumentation): `pushCore`'s own tail settles a parked
      // for-await waiter (checkWaiterCore's own header lists "pushCore's
      // tail, opEnd, destroyErrCore" as its three non-creation triggers)
      // but `pushNullCore` — a DIFFERENT function, EOF's own push —
      // never did. A waiter parked BEFORE any real data ever arrives,
      // then answered by push(null) with nothing else to drive a
      // subsequent read()/resume() (Transform's own internal _final ->
      // flushDoneCore -> pushNullCore chain when NOTHING was ever
      // written is exactly this shape, and the ONLY thing this pass's
      // own Transform construction can do to a for-await consumer that
      // parked first), had nothing left to re-examine it: `readCore`
      // (called from checkWaiterCore's own first, parking invocation)
      // sees RS_ENDED still false at that moment (correctly stays
      // parked), and NOTHING calls checkWaiterCore again afterward — no
      // trap, no error, the tick pump simply runs dry with the waiter's
      // promise never settled (d11-park-then-end.ts: the minimal
      // repro, zero concurrency, zero data, park-then-immediately-end;
      // d7's own "two concurrent for-await loops" framing was a RED
      // HERRING — d10 confirmed the SAME hang exists with no second
      // loop involved at all, once isolated far enough). Same discipline
      // as pushCore's own tail: settle a parked waiter whenever this
      // function's own effects (here, RS_ENDED flipping true) could
      // newly answer it. checkWaiterCore's own idempotent no-op-when-
      // nothing-parked guard makes this safe to call unconditionally,
      // matching every one of its other four call sites.
      c.localGet(ROOT);
      c.call(this.checkWaiterCore());
      c.i32Const(0);
      this.mb.setBody(idx, [this.stateRef(), this.deps.bytesRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — Node's real `endReadable` (lift2.cjs): schedules
   * the 'end' tick, gated ONLY by `!endEmitted` (plus this file's own
   * `end_scheduled` dedup — RS_END_SCHEDULED's own header). R2's fix:
   * called ONLY from `readCore`'s three call sites (Node's `read()` is
   * the ONLY caller of `endReadable` in the lifted source — NOT from
   * `pushNullCore`/push(null) directly, which is what the prior design
   * did, proactively ending a stream nobody ever called `read()`/
   * `resume()`/`pipe()` on and changing exit codes on ordinary programs
   * that have no consumer at all — pb/c3's pin: `push(null)` alone,
   * with 'end'/'close' listeners but no read/flow driver, never emits
   * either, byte-exact against Node). `endReadableNT` — the tick body —
   * is `opEnd`, unchanged in shape (its own re-check at tick time
   * already covers "one more unshift snuck in"). */
  endReadableCore(): number {
    return this.cached("endReadableCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.endReadable");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_SCHEDULED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_END_SCHEDULED);
      c.localGet(ROOT);
      c.i32Const(OP_END);
      c.call(this.scheduleTick());
      c.end();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — Node's real `emitReadable` (lift.cjs): the
   * SCHEDULER half (clears `needReadable` unconditionally, collapses
   * repeat calls via `emittedReadable`, schedules the OP_READABLE tick
   * — `emitReadable_`/`opReadable` is the tick BODY, called through
   * `dispatchOne` here, and ALSO directly for the synchronous EOF path,
   * `pushNullCore`'s own call). */
  scheduleReadable(): number {
    return this.cached("scheduleReadable", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.scheduleReadable");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_NEED_READABLE);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_EMITTED_READABLE);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_EMITTED_READABLE);
      c.localGet(ROOT);
      c.i32Const(OP_READABLE);
      c.call(this.scheduleTick());
      c.end();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — Node's real `maybeReadMore` (lift2.cjs, R3): the
   * SCHEDULER half (guarded by `reading`/`readingMore` — `kConstructed`
   * is always true here, this tier fences the async-`construct` option
   * entirely). `maybeReadMore_`/`opReadMore` is the tick body. */
  maybeReadMoreCore(): number {
    return this.cached("maybeReadMoreCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.maybeReadMore");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READING);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READING_MORE);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_READING_MORE);
      c.localGet(ROOT);
      c.i32Const(OP_READMORE);
      c.call(this.scheduleTick());
      c.end();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    pushCore: (typeof sbPushPart)["pushCore"];
    pushStrCore: (typeof sbPushPart)["pushStrCore"];
    fromStrByEncCore: (typeof sbPushPart)["fromStrByEncCore"];
    pushStrEncCore: (typeof sbPushPart)["pushStrEncCore"];
    setPushEncCore: (typeof sbPushPart)["setPushEncCore"];
    pushNullCore: (typeof sbPushPart)["pushNullCore"];
    endReadableCore: (typeof sbPushPart)["endReadableCore"];
    scheduleReadable: (typeof sbPushPart)["scheduleReadable"];
    maybeReadMoreCore: (typeof sbPushPart)["maybeReadMoreCore"];
  }
}
