/* StreamBuilder part: the readable and writable sides' property reads
 * (readableLength, writableFinished, errored, ...).
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import {
  RS_HWM,
  RS_LENGTH,
  RS_HEAD,
  RS_FLOWING,
  RS_ENDED,
  RS_END_EMITTED,
  RS_EMITTED_READABLE,
  RS_DESTROYED,
  RS_ERROR,
  RS_ERRORED,
  RS_FAILED,
  RS_ENCODING,
  RS_OBJECT_MODE,
  WS_HWM,
  WS_LENGTH,
  WS_HEAD,
  WS_CORKED,
  WS_WRITING,
  WS_ENDING,
  WS_ENDED,
  WS_FINISHED,
  WS_ALLOW_HALF_OPEN,
} from "./state.js";
import { WREQ_NEXT, CHUNK_BYTES, CHUNK_OFF, CHUNK_NEXT, BYTES_LEN, FAIL_LOOPED } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbPropsPart = {
  /* ── the scalar property surface ──────────────────────────────────── */

  /** `(root) -> f64` — STAGE C PASS 2, hex/utf8: `readableLength` UNDER
   * an active encoding counts STRING UNITS (Node's own `readableLength`
   * over a string-mode stream is `state.length` measured in JS string
   * `.length` terms, NOT bytes — 1744's own "wörld" pin: 11 units, not
   * the 12 utf8 bytes `ö` costs), not RS_LENGTH's raw byte count. hex
   * needs NO special counting (`hexEncodeStep`'s own header: 1 input
   * byte → 1 ASCII output byte, so RS_LENGTH already IS the string-unit
   * count for a hex-mode buffer) — only utf8 diverges, walked here
   * NON-DESTRUCTIVELY (a property read must not consume the buffer):
   * each chunk's own remaining slice (respecting CHUNK_OFF, same
   * addressing `takeFromChunks` uses) decodes independently and its
   * length sums in — sound because every STORED chunk is already a
   * complete, self-contained decoded-then-reencoded utf8 sequence
   * (pushCore's own decode-choke-point never stores a split tail, that
   * lives in RS_DEC_PENDING instead), so no cross-chunk boundary could
   * ever split a surrogate pair the walk needs to re-join. */
  lengthOf(): number {
    return this.cached("lengthOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [F64]), "%w.rs.length");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENCODING);
      c.i32Const(1);
      c.i32Eq();
      c.ifResult(F64);
      c.localGet(ROOT);
      c.call(this.stringUnitsLengthOf());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.end();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> f64` — `lengthOf`'s own utf8 arm, factored out: the
   * non-destructive per-chunk decode-and-sum walk, `lengthOf`'s own
   * header has the full story. */
  stringUnitsLengthOf(): number {
    return this.cached("stringUnitsLengthOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [F64]), "%w.rs.stringUnitsLength");
      const c = new Code();
      const ROOT = 0, ST = 1, CUR = 2, TOTAL = 3, SLICE = 4, STR = 5;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HEAD);
      c.localSet(CUR);
      c.f64Const(0);
      c.localSet(TOTAL);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.localGet(CUR);
      c.structGet(this.chunkT(), CHUNK_OFF);
      c.f64ConvertI32S();
      c.localGet(CUR);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.f64ConvertI32S();
      c.call(this.deps.bytesSlice("internal"));
      c.localSet(SLICE);
      c.localGet(SLICE);
      c.call(this.deps.toStrUtf8());
      c.localSet(STR);
      c.localGet(TOTAL);
      c.localGet(STR);
      c.arrayLen();
      c.f64ConvertI32U();
      c.f64Add();
      c.localSet(TOTAL);
      c.localGet(CUR);
      c.structGet(this.chunkT(), CHUNK_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      c.localGet(TOTAL);
      this.mb.setBody(idx, [this.stateRef(), this.chunkRef(), F64, this.deps.bytesRef(), this.deps.strRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> f64` — `readableHighWaterMark`. */
  hwmOf(): number {
    return this.cached("hwmOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [F64]), "%w.rs.hwm");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_HWM);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — the raw tri-state (-1/0/1); the emitter.ts call
   * site maps this to the nullable-bool union `readableFlowing` answers
   * (-1 -> null). */
  flowingRaw(): number {
    return this.cached("flowingRaw", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.flowingRaw");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_FLOWING);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — `_readableState.emittedReadable` (2572's pin). */
  emittedReadableOf(): number {
    return this.cached("emittedReadableOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.emittedReadable");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_EMITTED_READABLE);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — `readableEnded` (Node's real getter: `state.
   * endEmitted`, exactly). */
  readableEndedOf(): number {
    return this.cached("readableEndedOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.readableEnded");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_END_EMITTED);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — `destroyed`. */
  destroyedOf(): number {
    return this.cached("destroyedOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.destroyedProp");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_DESTROYED);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — `readableObjectMode` (RS_OBJECT_MODE's own
   * header: always false except a Readable.from stream). */
  readableObjectModeOf(): number {
    return this.cached("readableObjectModeOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.readableObjectMode");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_OBJECT_MODE);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — `_readableState.ended` (RS_ENDED, distinct from
   * the top-level `readableEnded`/`_readableState.endEmitted`, which
   * both read RS_END_EMITTED — Node's real two-bit split, mirrored). */
  readableEndedInternalOf(): number {
    return this.cached("readableEndedInternalOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.endedInternal");
      const c = new Code();
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_ENDED);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> errRef|null` — `stream.errored`. */
  erroredOf(): number {
    return this.cached("erroredOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [this.deps.errRef()]), "%w.rs.errored");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      // Node sets `errored` before `_destroy` runs; RS_ERROR comes after it.
      // Only a stream that has had a for-await loop answers at Node's moment.
      if (this.deps.hasLoop()) {
        c.localGet(ST);
        c.structGet(this.stateT(), RS_FAILED);
        c.i32Const(FAIL_LOOPED);
        c.i32And();
        c.ifVoid();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_ERRORED);
        c.return_();
        c.end();
      }
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /* ── writable-side state getters (stream.prop's WS_* names) ─────────── */

  wsLengthOf(): number {
    return this.cached("wsLengthOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [F64]), "%w.ws.length");
      const c = new Code();
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_LENGTH);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  wsHwmOf(): number {
    return this.cached("wsHwmOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [F64]), "%w.ws.hwm");
      const c = new Code();
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_HWM);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  wsCorkedOf(): number {
    return this.cached("wsCorkedOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [F64]), "%w.ws.corked");
      const c = new Code();
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_CORKED);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — the queued-request COUNT (Node's real
   * `bufferedRequestCount`): the head-of-queue entry that's actually IN
   * FLIGHT (WS_WRITING) does not count (Node's `state.buffered` excludes
   * it — only the entries BEHIND it do), so this walks past one entry
   * first when writing is true. */
  wsBufferedRequestCountOf(): number {
    return this.cached("wsBufferedRequestCountOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [F64]), "%w.ws.bufferedRequestCount");
      const c = new Code();
      const ROOT = 0, ST = 1, CUR = 2, N = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_HEAD);
      c.localSet(CUR);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_WRITING);
      c.ifVoid();
      c.localGet(CUR);
      c.refIsNull();
      c.ifVoid();
      c.else_();
      c.localGet(CUR);
      c.structGet(this.wReqT(), WREQ_NEXT);
      c.localSet(CUR);
      c.end();
      c.end();
      c.f64Const(0);
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(N);
      c.f64Const(1);
      c.f64Add();
      c.localSet(N);
      c.localGet(CUR);
      c.structGet(this.wReqT(), WREQ_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      this.mb.setBody(idx, [this.stateRef(), this.wReqRef(), F64], c.bytes());
      return idx;
    });
  },

  writableEndingOf(): number {
    return this.cached("writableEndingOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.ws.ending");
      const c = new Code();
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_ENDING);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  writableEndedInternalOf(): number {
    return this.cached("writableEndedInternalOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.ws.endedInternal");
      const c = new Code();
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_ENDED);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  writableFinishedOf(): number {
    return this.cached("writableFinishedOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.ws.finished");
      const c = new Code();
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_FINISHED);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  writableNeedDrainOf(): number {
    return this.cached("writableNeedDrainOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.ws.needDrain");
      const c = new Code();
      // Node's real `writableNeedDrain` getter: `length >= highWaterMark`
      // (a live recomputation, not a stored bit — this tier doesn't keep
      // a separate needDrain flag observable from JS; OP_DRAIN's own
      // scheduling condition, `length === 0`, is a DIFFERENT internal
      // trigger and not what this getter reports).
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_LENGTH);
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_HWM);
      c.f64Ge();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — the top-level `.writable` getter (Node's real
   * shape: alive, not destroyed/errored, and not yet ending/ended). */
  writableOf(): number {
    return this.cached("writableOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.ws.writable");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.refIsNull();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDING);
      c.i32Eqz();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDED);
      c.i32Eqz();
      c.i32And();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — STAGE C PASS 2, Transform (CORRECTION ruling C):
   * `.allowHalfOpen`, read back TRUTHFULLY from WS_ALLOW_HALF_OPEN
   * (duplex.new/transform.new/passthrough.new's own construction stores
   * whatever the program actually passed — WS_ALLOW_HALF_OPEN's own
   * header). The BEHAVIOR the flag governs stays unwired (named gap,
   * unchanged) — this is read-back fidelity only. */
  allowHalfOpenOf(): number {
    return this.cached("allowHalfOpenOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.ws.allowHalfOpen");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ALLOW_HALF_OPEN);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> i32` — the top-level `.readable` getter (Node's real
   * shape: alive, not destroyed/errored, and not yet end-emitted). */
  readableAliveOf(): number {
    return this.cached("readableAliveOf", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [I32]), "%w.rs.readableAlive");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.refIsNull();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.i32Eqz();
      c.i32And();
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    lengthOf: (typeof sbPropsPart)["lengthOf"];
    stringUnitsLengthOf: (typeof sbPropsPart)["stringUnitsLengthOf"];
    hwmOf: (typeof sbPropsPart)["hwmOf"];
    flowingRaw: (typeof sbPropsPart)["flowingRaw"];
    emittedReadableOf: (typeof sbPropsPart)["emittedReadableOf"];
    readableEndedOf: (typeof sbPropsPart)["readableEndedOf"];
    destroyedOf: (typeof sbPropsPart)["destroyedOf"];
    readableObjectModeOf: (typeof sbPropsPart)["readableObjectModeOf"];
    readableEndedInternalOf: (typeof sbPropsPart)["readableEndedInternalOf"];
    erroredOf: (typeof sbPropsPart)["erroredOf"];
    wsLengthOf: (typeof sbPropsPart)["wsLengthOf"];
    wsHwmOf: (typeof sbPropsPart)["wsHwmOf"];
    wsCorkedOf: (typeof sbPropsPart)["wsCorkedOf"];
    wsBufferedRequestCountOf: (typeof sbPropsPart)["wsBufferedRequestCountOf"];
    writableEndingOf: (typeof sbPropsPart)["writableEndingOf"];
    writableEndedInternalOf: (typeof sbPropsPart)["writableEndedInternalOf"];
    writableFinishedOf: (typeof sbPropsPart)["writableFinishedOf"];
    writableNeedDrainOf: (typeof sbPropsPart)["writableNeedDrainOf"];
    writableOf: (typeof sbPropsPart)["writableOf"];
    allowHalfOpenOf: (typeof sbPropsPart)["allowHalfOpenOf"];
    readableAliveOf: (typeof sbPropsPart)["readableAliveOf"];
  }
}
