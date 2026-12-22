/* StreamBuilder part: readable.read: taking bytes off the chunk list,
 * the `_read` call, howMuchToRead and the read itself (readCore).
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import {
  RS_HWM,
  RS_LENGTH,
  RS_HEAD,
  RS_TAIL,
  RS_FLOWING,
  RS_READING,
  RS_SYNC,
  RS_ENDED,
  RS_NEED_READABLE,
  RS_EMITTED_READABLE,
  RS_DESTROYED,
  RS_READ_CLOS,
  RS_READ_THUNK,
  RS_OBJECT_MODE,
} from "./state.js";
import { CHUNK_BYTES, CHUNK_OFF, CHUNK_NEXT, BYTES_STORAGE, BYTES_OFF, BYTES_LEN } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbReadPart = {
  /** `(state, f64 take) -> bytes` — takes exactly `take` bytes off the
   * front of the chunk list, spanning as many chunks as needed
   * (scr_stream_rbuf_take's byte-mode branch), advancing each consumed
   * chunk's `off` and dropping it once exhausted, decrementing
   * `state.length`. `take` is always <= state.length (the caller's own
   * invariant — read_n clamps before calling). Single-chunk-exact-take is
   * NOT special-cased: array.copy over one segment is exactly as cheap
   * as the general loop's one iteration. */
  takeFromChunks(): number {
    return this.cached("takeFromChunks", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef(), F64], [this.deps.bytesRef()]), "%w.rs.take");
      const c = new Code();
      const ST = 0, TAKE = 1, TOTAL = 2, OUT = 3, DESTOFF = 4, REMAIN = 5, H = 6, AVAIL = 7, HERE = 8;
      c.localGet(TAKE);
      c.i32TruncF64S();
      c.localSet(TOTAL);
      c.localGet(TOTAL);
      c.arrayNewDefault(this.deps.bytesBufType());
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(DESTOFF);
      c.localGet(TOTAL);
      c.localSet(REMAIN);
      c.block();
      c.loop();
      c.localGet(REMAIN);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HEAD);
      c.localSet(H);
      // avail = head.bytes.len - head.off
      c.localGet(H);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.localGet(H);
      c.structGet(this.chunkT(), CHUNK_OFF);
      c.i32Sub();
      c.localSet(AVAIL);
      c.localGet(AVAIL);
      c.localGet(REMAIN);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(AVAIL);
      c.else_();
      c.localGet(REMAIN);
      c.end();
      c.localSet(HERE);
      // array.copy(out, destOff, head.bytes.storage, head.bytes.off + head.off, here)
      c.localGet(OUT);
      c.localGet(DESTOFF);
      c.localGet(H);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.structGet(this.deps.bytesStructType(), BYTES_STORAGE);
      c.localGet(H);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.structGet(this.deps.bytesStructType(), BYTES_OFF);
      c.localGet(H);
      c.structGet(this.chunkT(), CHUNK_OFF);
      c.i32Add();
      c.localGet(HERE);
      c.arrayCopy(this.deps.bytesBufType(), this.deps.bytesBufType());
      c.localGet(DESTOFF);
      c.localGet(HERE);
      c.i32Add();
      c.localSet(DESTOFF);
      c.localGet(REMAIN);
      c.localGet(HERE);
      c.i32Sub();
      c.localSet(REMAIN);
      // advance/drop the head chunk
      c.localGet(HERE);
      c.localGet(AVAIL);
      c.i32GeS();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(H);
      c.structGet(this.chunkT(), CHUNK_NEXT);
      c.structSet(this.stateT(), RS_HEAD);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HEAD);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.refNull(this.chunkT());
      c.structSet(this.stateT(), RS_TAIL);
      c.end();
      c.else_();
      c.localGet(H);
      c.localGet(H);
      c.structGet(this.chunkT(), CHUNK_OFF);
      c.localGet(HERE);
      c.i32Add();
      c.structSet(this.chunkT(), CHUNK_OFF);
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.localGet(TAKE);
      c.f64Sub();
      c.structSet(this.stateT(), RS_LENGTH);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(TOTAL);
      c.structNew(this.deps.bytesStructType());
      this.mb.setBody(
        idx,
        [I32, { kind: "ref", nullable: false, typeIndex: this.deps.bytesBufType() }, I32, I32, this.chunkRef(), I32, I32],
        c.bytes(),
      );
      return idx;
    });
  },

  /* ── read / call_read / flow ──────────────────────────────────────── */

  /** `(root) -> void` — the bracketed `this._read(state.highWaterMark)`
   * call, matching `Readable.prototype.read`'s OWN inline shape (lift3.
   * cjs) exactly: `reading` and `sync` are set TOGETHER right before the
   * call; the call itself is wrapped in a try/catch (`errorOrDestroy` on
   * throw — D2's fix, the gate round's callRead header wrongly claimed
   * this shape already; the try/catch IS part of it), and `sync` is
   * cleared right after, UNCONDITIONALLY, whether the call threw or not
   * — `reading` is Node's signal for "is a _read cycle still
   * outstanding", and it is cleared ONLY by `push()`'s own logic
   * (readableAddChunkPushByteMode's `state[kState] &= ~kReading`), never
   * by `read()`'s post-call code. The gate-round B2 finding: the prior
   * design cleared BOTH here unconditionally, which destroyed the "did
   * _read push synchronously" signal `readCore`'s own doRead branch
   * needs to decide whether to recompute `n`. The caller (`readCore`'s
   * doRead branch — the ONLY caller now) owns the `reading`/`ended`/
   * `destroyed`/absent-closure gate; this function no longer re-derives
   * it. */
  callRead(): number {
    return this.cached("callRead", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.callRead");
      const c = new Code();
      const ROOT = 0, ST = 1, ERR = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READ_CLOS);
      c.refIsNull();
      c.ifVoid();
      c.return_(); // defensive only — construction always supplies one
      c.end();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_READING);
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_SYNC);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READ_CLOS);
      c.localGet(ROOT);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HWM);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READ_THUNK);
      c.callRef(this.readThunkSig());
      // try { this._read(hwm) } catch (err) { errorOrDestroy(this, err) }
      // — D2's fix. `tryCatchAsError` catches ONLY an Error-shaped OBJ
      // throw (this tier's `RS_ERROR` slot has no other shape to hold);
      // anything else stays pending and propagates as before (named, not
      // silently dropped — D2 pins pb/f7's shape, a genuine `new Error`).
      this.deps.tryCatchAsError(c);
      c.localSet(ERR);
      c.localGet(ERR);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(ERR);
      c.call(this.destroyErrCore());
      c.end();
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_SYNC);
      this.mb.setBody(idx, [this.stateRef(), this.deps.errRef()], c.bytes());
      return idx;
    });
  },

  /** `(state, n: f64, absent: i32) -> f64` — Node's real `howMuchToRead`
   * (lift4.cjs), verbatim: 0 when nothing can be given (bad `n`, or
   * ended with an empty buffer); one whole element in object mode; an
   * ABSENT `n` (Node's NaN) takes only the FRONT buffered entry's
   * remaining bytes while flowing with a non-empty buffer (so 'data'
   * preserves each push()'s own chunk boundary — 1685's pin) and the
   * WHOLE buffer otherwise; an explicit `n` clamps to what's available,
   * or to everything once ended. Factored out because `readCore` calls
   * it TWICE (Node's own `read()` does too — once up front, again after
   * a synchronous `_read` push invalidates the first answer). */
  howMuchToRead(): number {
    return this.cached("howMuchToRead", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef(), F64, I32], [F64]), "%w.rs.howMuchToRead");
      const c = new Code();
      const ST = 0, N = 1, ABSENT = 2;
      // Node's real check is `n<=0`, where an absent `n` is NaN and
      // `NaN<=0` is ALWAYS false — so the "n<=0" arm must never fire for
      // absent reads. This build passes a literal 0 as N's placeholder
      // when ABSENT is set, so the comparison has to be gated explicitly
      // (a bare N<=0 would wrongly true for every absent/flow() call).
      c.localGet(ABSENT);
      c.i32Eqz();
      c.localGet(N);
      c.f64Const(0);
      c.f64Le();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32And();
      c.i32Or();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      this.ifObjectMode(c, ST, () => {
        c.f64Const(1);
        c.return_();
      });
      c.localGet(ABSENT);
      c.ifResult(F64);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Gt();
      c.i32And();
      c.ifResult(F64);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HEAD);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HEAD);
      c.structGet(this.chunkT(), CHUNK_OFF);
      c.i32Sub();
      c.f64ConvertI32S();
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.end();
      c.else_();
      c.localGet(N);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Le();
      c.ifResult(F64);
      c.localGet(N);
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.ifResult(F64);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.else_();
      c.f64Const(0);
      c.end();
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root, n: f64, absent: i32) -> chunk node|null` — `Readable.prototype.
   * read`, ported line-for-line from the lifted source (lift3.cjs; the
   * gate-round's ground truth) with this tier's scope cuts: no dynamic
   * highWaterMark growth on a byte stream (`n > hwm` raising it — no
   * pass-1/2 claim needs it; an object-mode stream, whose mark is 1,
   * has it), no `errorEmitted`/`closeEmitted`
   * gate on the final 'data' emission (named, not silently dropped: the
   * gate-round's fix list does not touch this condition, and every
   * pass-1 claim that BOTH successfully takes AND is errorEmitted/
   * closeEmitted at that instant does not exist — adding the exact gate
   * back would need RS_ERROR_EMITTED/RS_CLOSE_EMITTED, which the gate
   * round named dead and this stays within its own fix list rather than
   * re-growing the struct for an unflagged corner). */
  readCore(): number {
    return this.cached("readCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, F64, I32], [this.chunkRef()]), "%w.rs.read");
      const c = new Code();
      const ROOT = 0, N = 1, ABSENT = 2, ST = 3, NW = 4, RESULT = 5, ARGS = 6, DOREAD = 7, ISFIN = 8, TRUNCN = 9;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      // Node's real n-coercion, the OTHER clause (D4; `n===undefined
      // -> NaN` is D1's fix, already the ABSENT flag by the time this
      // runs): `!Number.isInteger(n) -> n=parseInt(n,10)`. parseInt
      // stringifies first: a FINITE non-integer truncates toward zero
      // (its leading digits before the decimal point); a NON-finite
      // value (+-Infinity) stringifies to a leading non-digit, so
      // parseInt answers NaN — which folds into the SAME absent path
      // here, since nothing downstream distinguishes "the arg was
      // omitted" from "Node's own coercion turned it into NaN" (pb/f10:
      // read(Infinity) reads the whole buffer, exactly like a bare
      // read()). Lands at the very top, matching Node's OWN placement
      // (before `nOrig` is even captured) — NOT at the take site, which
      // is what corrupted the length for a fractional size instead of
      // truncating it (the coercion-matrix pin in 1686). isInteger(n)
      // is tested as `isFinite(n) && trunc(n)===n` — `isFinite` itself
      // as `n-n===0` (NaN-NaN and Infinity-Infinity both give NaN,
      // never 0; every finite n, including -0, gives exactly 0). NOT
      // exact for one sub-microscopic fractional corner — SEMANTICS.md
      // S046 carries the measured boundary and the rationale; this
      // comment deliberately does not restate it (the entry is the
      // single source).
      c.localGet(N);
      c.localGet(N);
      c.f64Sub();
      c.f64Const(0);
      c.f64Eq();
      c.localSet(ISFIN);
      c.localGet(N);
      c.f64Trunc();
      c.localSet(TRUNCN);
      c.localGet(ABSENT);
      c.i32Eqz();
      c.localGet(ISFIN);
      c.localGet(TRUNCN);
      c.localGet(N);
      c.f64Eq();
      c.i32And();
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(ISFIN);
      c.ifVoid();
      c.localGet(TRUNCN);
      c.localSet(N);
      c.else_();
      c.f64Const(NaN);
      c.localSet(N);
      c.i32Const(1);
      c.localSet(ABSENT);
      c.end();
      c.end();
      // if (n > hwm) raise it.
      this.ifObjectMode(c, ST, () => {
        c.localGet(ABSENT);
        c.i32Eqz();
        c.localGet(N);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_HWM);
        c.f64Gt();
        c.i32And();
        c.ifVoid();
        c.localGet(ST);
        c.localGet(N);
        c.call(this.raiseHwm());
        c.end();
      });
      // if (n !== 0) state.emittedReadable = false — absent (NaN) is
      // always !==0.
      c.localGet(ABSENT);
      c.localGet(N);
      c.f64Const(0);
      c.f64Ne();
      c.i32Or();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_EMITTED_READABLE);
      c.end();
      // read(0)-to-trigger-readable fast path.
      c.localGet(ABSENT);
      c.i32Eqz();
      c.localGet(N);
      c.f64Const(0);
      c.f64Eq();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_NEED_READABLE);
      c.i32And();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HWM);
      c.f64Const(0);
      c.f64Ne();
      c.ifResult(I32);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HWM);
      c.f64Ge();
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Gt();
      c.end();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32Or();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32And();
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.endReadableCore());
      c.else_();
      c.localGet(ROOT);
      c.call(this.scheduleReadable());
      c.end();
      c.refNull(this.chunkT());
      c.return_();
      c.end();
      c.end();
      // n = howMuchToRead(n, state)
      c.localGet(ST);
      c.localGet(N);
      c.localGet(ABSENT);
      c.call(this.howMuchToRead());
      c.localSet(NW);
      // if (n===0 && ended): finish up.
      c.localGet(NW);
      c.f64Const(0);
      c.f64Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32And();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.endReadableCore());
      c.end();
      c.refNull(this.chunkT());
      c.return_();
      c.end();
      // doRead computation.
      c.localGet(ST);
      c.structGet(this.stateT(), RS_NEED_READABLE);
      c.localSet(DOREAD);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.localGet(NW);
      c.f64Sub();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HWM);
      c.f64Lt();
      c.i32Or();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(DOREAD);
      c.end();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READING);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32Or();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.i32Or();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(DOREAD);
      c.else_();
      c.localGet(DOREAD);
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_NEED_READABLE);
      c.end();
      c.localGet(ROOT);
      c.call(this.callRead());
      // "If _read pushed data synchronously, then `reading` will be
      // false, and we need to re-evaluate how much data we can return."
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READING);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(N);
      c.localGet(ABSENT);
      c.call(this.howMuchToRead());
      c.localSet(NW);
      c.end();
      c.end();
      c.end();
      // ret = n>0 ? fromList(n,state) : null
      c.localGet(NW);
      c.f64Const(0);
      c.f64Gt();
      c.ifVoid();
      if (this.deps.objectMode()) {
        c.localGet(ST);
        c.structGet(this.stateT(), RS_OBJECT_MODE);
        c.ifResult(this.chunkRef());
        c.localGet(ST);
        c.call(this.takeObject());
        c.else_();
      }
      this.emitBytesChunk(c, (cc) => {
        cc.localGet(ST);
        cc.localGet(NW);
        cc.call(this.takeFromChunks());
      });
      if (this.deps.objectMode()) c.end();
      c.localSet(RESULT);
      c.end();
      c.localGet(RESULT);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HWM);
      c.f64Le();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_NEED_READABLE);
      c.end();
      c.f64Const(0);
      c.localSet(NW);
      c.else_();
      // NW's `state.length -= NW` already happened INSIDE takeFromChunks/takeObject
      // (its own documented contract) — a second decrement here would
      // double-subtract every successful take (found via d2's dropped
      // second 'data' event: length going 2->0 instead of 2->1 after
      // taking 1 byte off a 2-byte buffer).
      c.end();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_NEED_READABLE);
      c.end();
      // "if we tried to read() past the EOF, then emit end" — nOrig!==n:
      // absent is always !== (NaN semantics), an explicit n compares its
      // ORIGINAL value against the post-take NW.
      c.localGet(ABSENT);
      c.localGet(N);
      c.localGet(NW);
      c.f64Ne();
      c.i32Or();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32And();
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.endReadableCore());
      c.end();
      c.end();
      c.localGet(RESULT);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.emitDataFrom(c, ROOT, RESULT, ST, ARGS);
      c.end();
      c.localGet(RESULT);
      this.mb.setBody(
        idx,
        [this.stateRef(), F64, this.chunkRef(), this.deps.dynArrRef(), I32, I32, F64],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    takeFromChunks: (typeof sbReadPart)["takeFromChunks"];
    callRead: (typeof sbReadPart)["callRead"];
    howMuchToRead: (typeof sbReadPart)["howMuchToRead"];
    readCore: (typeof sbReadPart)["readCore"];
  }
}
