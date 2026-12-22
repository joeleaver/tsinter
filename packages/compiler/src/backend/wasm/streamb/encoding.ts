/* StreamBuilder part: the chunk list's append and byte concatenation,
 * the utf8 StringDecoder (utf8TailLen, decodeUtf8Step), the hex
 * encoder, and setEncoding's utf8 and hex forms.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { RS_LENGTH, RS_HEAD, RS_TAIL, RS_ENCODING, RS_DEC_PENDING, RS_OBJECT_MODE } from "./state.js";
import { CHUNK_BYTES, CHUNK_NEXT, BYTES_STORAGE, BYTES_OFF, BYTES_LEN } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbEncodingPart = {
  /* ── the chunk list ────────────────────────────────────────────────── */

  /** `(state, chunk node, front: i32) -> void` — appends (or, if `front`,
   * prepends) one unlinked chunk node and adds its length (in object mode
   * one, whatever it holds) to `state.length`
   * (scr_stream_rbuf_push, minus the ring-buffer representation — a
   * plain list here). */
  appendChunk(): number {
    return this.cached("appendChunk", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.stateRef(), this.chunkRef(), I32], []),
        "%w.rs.appendChunk",
      );
      const c = new Code();
      const ST = 0, N = 1, FRONT = 2;
      c.localGet(FRONT);
      c.ifVoid();
      c.localGet(N);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HEAD);
      c.structSet(this.chunkT(), CHUNK_NEXT);
      c.localGet(ST);
      c.localGet(N);
      c.structSet(this.stateT(), RS_HEAD);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_TAIL);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(N);
      c.structSet(this.stateT(), RS_TAIL);
      c.end();
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_TAIL);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(N);
      c.structSet(this.stateT(), RS_HEAD);
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_TAIL);
      c.localGet(N);
      c.structSet(this.chunkT(), CHUNK_NEXT);
      c.end();
      c.localGet(ST);
      c.localGet(N);
      c.structSet(this.stateT(), RS_TAIL);
      c.end();
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      if (this.deps.objectMode()) {
        c.localGet(ST);
        c.structGet(this.stateT(), RS_OBJECT_MODE);
        c.ifResult(F64);
        c.f64Const(1);
        c.else_();
      }
      c.localGet(N);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.f64ConvertI32S();
      if (this.deps.objectMode()) c.end();
      c.f64Add();
      c.structSet(this.stateT(), RS_LENGTH);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /* ── PASS 2: the utf8 StringDecoder ───────────────────────────────────
   * The former C runtime's StringDecoder family, minus its f64-bit-packed
   * pending state (a real WasmGC `bytesRef` field holds 0-3 pending bytes
   * directly — no packing trick needed) and minus the decode/encode
   * PRIMITIVES themselves (typed/to-string.ts's `toStrHelper('utf8')` /
   * typed/from-string.ts's `fromStrHelper('utf8')` already ARE wasm ports
   * of the C runtime's utf8 decode and encode, corpus-proven by Buffer.prototype.
   * toString/Buffer.from already — reused verbatim here, not
   * reimplemented). The one genuinely new algorithm is `utf8TailLen`:
   * Node's own `utf8CheckIncomplete`'s 3-byte lookback, ported from the
   * former C runtime's strdec tail byte-for-byte. */

  /** `(a, b) -> bytes` — a fresh copy of `a` followed by `b` (the
   * pending+chunk combine every decode step needs — takeFromChunks'
   * arrayCopy pattern, twice, over a freshly sized buffer). */
  concatTwoBytes(): number {
    return this.cached("concatTwoBytes", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.deps.bytesRef(), this.deps.bytesRef()], [this.deps.bytesRef()]),
        "%w.rs.concatTwoBytes",
      );
      const c = new Code();
      const A = 0, B = 1, NA = 2, NB = 3, TOTAL = 4, OUT = 5;
      c.localGet(A);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.localSet(NA);
      c.localGet(B);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.localSet(NB);
      c.localGet(NA);
      c.localGet(NB);
      c.i32Add();
      c.localSet(TOTAL);
      c.localGet(TOTAL);
      c.arrayNewDefault(this.deps.bytesBufType());
      c.localSet(OUT);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(A);
      c.structGet(this.deps.bytesStructType(), BYTES_STORAGE);
      c.localGet(A);
      c.structGet(this.deps.bytesStructType(), BYTES_OFF);
      c.localGet(NA);
      c.arrayCopy(this.deps.bytesBufType(), this.deps.bytesBufType());
      c.localGet(OUT);
      c.localGet(NA);
      c.localGet(B);
      c.structGet(this.deps.bytesStructType(), BYTES_STORAGE);
      c.localGet(B);
      c.structGet(this.deps.bytesStructType(), BYTES_OFF);
      c.localGet(NB);
      c.arrayCopy(this.deps.bytesBufType(), this.deps.bytesBufType());
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(TOTAL);
      c.structNew(this.deps.bytesStructType());
      this.mb.setBody(idx, [I32, I32, I32, { kind: "ref", nullable: false, typeIndex: this.deps.bytesBufType() }], c.bytes());
      return idx;
    });
  },

  /** `(bytes) -> i32` — Node's real `utf8CheckIncomplete`, the former
   * C runtime's strdec tail ported verbatim: scans back up to 3 bytes; a
   * continuation byte (10xxxxxx) keeps walking; a LEAD byte needing N
   * total bytes (2/3/4, by its own high bits) that hasn't seen all N yet
   * holds back exactly the bytes seen so far; an ASCII byte, an invalid
   * lead, or 3 continuations with no lead found decode NOW (0 held). */
  utf8TailLen(): number {
    return this.cached("utf8TailLen", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.bytesRef()], [I32]), "%w.rs.utf8TailLen");
      const c = new Code();
      const BY = 0, N = 1, SCAN = 2, BACK = 3, IDX = 4, B = 5, NEED = 6;
      c.localGet(BY);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.localSet(N);
      c.localGet(N);
      c.i32Const(3);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(N);
      c.else_();
      c.i32Const(3);
      c.end();
      c.localSet(SCAN);
      c.i32Const(1);
      c.localSet(BACK);
      c.loop();
      c.localGet(BACK);
      c.localGet(SCAN);
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(N);
      c.localGet(BACK);
      c.i32Sub();
      c.localSet(IDX);
      c.localGet(BY);
      c.structGet(this.deps.bytesStructType(), BYTES_STORAGE);
      c.localGet(BY);
      c.structGet(this.deps.bytesStructType(), BYTES_OFF);
      c.localGet(IDX);
      c.i32Add();
      c.arrayGetU(this.deps.bytesBufType());
      c.localSet(B);
      c.localGet(B);
      c.i32Const(0xc0);
      c.i32And();
      c.i32Const(0x80);
      c.i32Eq();
      c.ifVoid();
      c.localGet(BACK);
      c.i32Const(1);
      c.i32Add();
      c.localSet(BACK);
      // br 1, NOT br 0: this br sits one level inside the "is a
      // continuation byte" ifVoid, which is itself one level inside the
      // loop — depth 0 from here is the ifVoid's OWN end (just falls
      // through, does not restart the loop); depth 1 reaches the loop.
      // THE BUG (found via execution, not review): a bare `br(0)` here
      // silently exited the if instead of continuing the scan, so the
      // FIRST continuation byte encountered while walking backward fell
      // through into the lead-byte classification below and returned
      // early — invisible for a SINGLE pending byte (utf8TailLen's own
      // first iteration never takes this branch when the sole byte is a
      // lead, e.g. push()-ing a lone 0xF0), only surfacing once a SECOND
      // byte made the scan actually loop (2627's r2 split-emoji case).
      c.br(1);
      c.end();
      c.localGet(B);
      c.i32Const(0xe0);
      c.i32And();
      c.i32Const(0xc0);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(2);
      c.localSet(NEED);
      c.else_();
      c.localGet(B);
      c.i32Const(0xf0);
      c.i32And();
      c.i32Const(0xe0);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(3);
      c.localSet(NEED);
      c.else_();
      c.localGet(B);
      c.i32Const(0xf8);
      c.i32And();
      c.i32Const(0xf0);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(4);
      c.localSet(NEED);
      c.else_();
      c.i32Const(0);
      c.return_();
      c.end();
      c.end();
      c.end();
      c.localGet(BACK);
      c.localGet(NEED);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(BACK);
      c.else_();
      c.i32Const(0);
      c.end();
      c.return_();
      c.end();
      c.unreachable(); // the loop only exits via return_
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** `(state, chunk) -> bytes` — one StringDecoder.write() step: combines
   * `state.RS_DEC_PENDING` with the new chunk, holds back an incomplete
   * trailing sequence (utf8TailLen), decodes the complete prefix, and
   * RE-ENCODES it back to utf8 bytes (so the caller's existing bytes-only
   * chunk-list machinery — appendChunk/takeFromChunks/emitDataFrom's
   * bytes-box path — needs no second representation; only emitDataFrom's
   * dyn-box CHOICE changes for encoded streams, decoding back to a string
   * at the very last step, never twice). Returns a real (possibly
   * zero-length) bytes value, never null — the caller tests `.length`.
   * Updates RS_DEC_PENDING as a side effect. */
  decodeUtf8Step(): number {
    return this.cached("decodeUtf8Step", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.stateRef(), this.deps.bytesRef()], [this.deps.bytesRef()]),
        "%w.rs.decodeUtf8Step",
      );
      const c = new Code();
      const ST = 0, CHUNK = 1, COMBINED = 2, N = 3, TAIL = 4, COMPLETE = 5, RESULT = 6;
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DEC_PENDING);
      c.refIsNull();
      c.ifResult(this.deps.bytesRef());
      c.localGet(CHUNK);
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DEC_PENDING);
      c.refAsNonNull();
      c.localGet(CHUNK);
      c.call(this.concatTwoBytes());
      c.end();
      c.localSet(COMBINED);
      c.localGet(COMBINED);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.localSet(N);
      c.localGet(COMBINED);
      c.call(this.utf8TailLen());
      c.localSet(TAIL);
      c.localGet(N);
      c.localGet(TAIL);
      c.i32Sub();
      c.localSet(COMPLETE);
      c.localGet(COMPLETE);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(this.deps.bytesRef());
      c.localGet(COMBINED);
      c.f64Const(0);
      c.localGet(COMPLETE);
      c.f64ConvertI32S();
      c.call(this.deps.bytesSlice());
      c.call(this.deps.toStrUtf8());
      c.call(this.deps.bytesFromStrUtf8());
      c.else_();
      c.f64Const(0);
      c.call(this.deps.bytesNewLen());
      c.end();
      c.localSet(RESULT);
      c.localGet(ST);
      c.localGet(TAIL);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(this.deps.bytesRef());
      c.localGet(COMBINED);
      c.localGet(COMPLETE);
      c.f64ConvertI32S();
      c.localGet(N);
      c.f64ConvertI32S();
      c.call(this.deps.bytesSlice());
      c.else_();
      c.refNull(this.deps.bytesStructType());
      c.end();
      c.structSet(this.stateT(), RS_DEC_PENDING);
      c.localGet(RESULT);
      this.mb.setBody(idx, [this.deps.bytesRef(), I32, I32, I32, this.deps.bytesRef()], c.bytes());
      return idx;
    });
  },

  /** `(nibble: i32) -> void` — pushes ONE ASCII hex-digit char code
   * (lowercase, Node's own `hex` StringDecoder spelling) for a 0-15
   * value already on `nibbleLocal`. */
  pushHexDigit(c: Code, nibbleLocal: number): void {
    c.localGet(nibbleLocal);
    c.i32Const(10);
    c.i32LtU();
    c.ifResult(I32);
    c.localGet(nibbleLocal);
    c.i32Const(0x30); // '0'
    c.i32Add();
    c.else_();
    c.localGet(nibbleLocal);
    c.i32Const(0x57); // 'a' - 10
    c.i32Add();
    c.end();
  },

  /** `(bytes) -> bytes` — STAGE C PASS 2, hex: every input byte becomes
   * exactly TWO output bytes (the ASCII hex digits), unconditionally —
   * Node's real `hex` StringDecoder has NO held-back/incomplete state at
   * all (measured directly: `write([0xde,0xad,0xbe])` — an ODD byte
   * count — answers the full "deadbe" immediately, no held nibble;
   * neither does splitting across multiple `write()` calls change this),
   * unlike `utf8`'s variable-width sequences — so this is a pure,
   * stateless bytes→bytes transform, no RS_DEC_PENDING analog needed.
   * The result is ASCII (trivially valid utf8), so emitDataFrom's
   * existing string-boxing path (`toStrUtf8`) decodes it back to a JS
   * string correctly with no changes there. */
  hexEncodeStep(): number {
    return this.cached("hexEncodeStep", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.bytesRef()], [this.deps.bytesRef()]), "%w.rs.hexEncode");
      const c = new Code();
      const IN = 0, N = 1, OUT = 2, I = 3, B = 4, HI = 5, LO = 6;
      c.localGet(IN);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.localSet(N);
      c.localGet(N);
      c.i32Const(2);
      c.i32Mul();
      c.arrayNewDefault(this.deps.bytesBufType());
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(IN);
      c.structGet(this.deps.bytesStructType(), BYTES_STORAGE);
      c.localGet(IN);
      c.structGet(this.deps.bytesStructType(), BYTES_OFF);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.deps.bytesBufType());
      c.localSet(B);
      c.localGet(B);
      c.i32Const(4);
      c.i32ShrU();
      c.localSet(HI);
      c.localGet(B);
      c.i32Const(0xf);
      c.i32And();
      c.localSet(LO);
      c.localGet(OUT);
      c.localGet(I);
      c.i32Const(2);
      c.i32Mul();
      this.pushHexDigit(c, HI);
      c.arraySet(this.deps.bytesBufType());
      c.localGet(OUT);
      c.localGet(I);
      c.i32Const(2);
      c.i32Mul();
      c.i32Const(1);
      c.i32Add();
      this.pushHexDigit(c, LO);
      c.arraySet(this.deps.bytesBufType());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(N);
      c.i32Const(2);
      c.i32Mul();
      c.structNew(this.deps.bytesStructType());
      this.mb.setBody(
        idx,
        [I32, { kind: "ref", nullable: false, typeIndex: this.deps.bytesBufType() }, I32, I32, I32, I32],
        c.bytes(),
      );
      return idx;
    });
  },

  /** `(root) -> root` — `readable.setEncoding('utf8')` (the ONLY encoding
   * this pass ports — any other literal refuses BY NAME at the emitter
   * dispatch site, never reaching here): flips RS_ENCODING on, and if
   * bytes are ALREADY buffered from before encoding turned on, drains
   * the WHOLE list (`takeFromChunks` over the current `RS_LENGTH`),
   * decodes it through the SAME stateful step, and re-appends the result
   * as ONE combined chunk — Node's own `setEncoding`'s "concat existing
   * buffer, redecode, one re-pushed entry" algorithm (lift.cjs), ported.
   * Never emits (matches Node: setEncoding manipulates state.buffer
   * directly, no addChunk/'data'). */
  setEncodingUtf8Core(): number {
    return this.cached("setEncodingUtf8Core", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [root]), "%w.rs.setEncodingUtf8");
      const c = new Code();
      const ROOT = 0, ST = 1, EXISTING = 2, DECODED = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENCODING);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_ENCODING);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Gt();
      c.ifVoid();
      this.ifObjectMode(c, ST, () => {
        c.localGet(ST);
        c.call(this.setEncodingObject());
        c.localGet(ROOT);
        c.return_();
      });
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.call(this.takeFromChunks());
      c.localSet(EXISTING);
      c.localGet(ST);
      c.localGet(EXISTING);
      c.call(this.decodeUtf8Step());
      c.localSet(DECODED);
      c.localGet(DECODED);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(ST);
      this.emitBytesChunk(c, (cc) => cc.localGet(DECODED));
      c.i32Const(0);
      c.call(this.appendChunk());
      c.end();
      c.end();
      c.end();
      c.localGet(ROOT);
      this.mb.setBody(idx, [this.stateRef(), this.deps.bytesRef(), this.deps.bytesRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> root` — `readable.setEncoding('hex')`. `setEncodingUtf8Core`'s
   * exact shape (flip RS_ENCODING on, redecode any already-buffered
   * content as ONE combined re-pushed chunk) with `hexEncodeStep` in
   * place of `decodeUtf8Step` — no `state` param needed there (hex is
   * stateless, `hexEncodeStep`'s own header), and RS_ENCODING is set to
   * 2, not 1. */
  setEncodingHexCore(): number {
    return this.cached("setEncodingHexCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [root]), "%w.rs.setEncodingHex");
      const c = new Code();
      const ROOT = 0, ST = 1, EXISTING = 2, DECODED = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENCODING);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(2);
      c.structSet(this.stateT(), RS_ENCODING);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Gt();
      c.ifVoid();
      this.ifObjectMode(c, ST, () => {
        c.localGet(ST);
        c.call(this.setEncodingObject());
        c.localGet(ROOT);
        c.return_();
      });
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.call(this.takeFromChunks());
      c.localSet(EXISTING);
      c.localGet(EXISTING);
      c.call(this.hexEncodeStep());
      c.localSet(DECODED);
      c.localGet(DECODED);
      c.structGet(this.deps.bytesStructType(), BYTES_LEN);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(ST);
      this.emitBytesChunk(c, (cc) => cc.localGet(DECODED));
      c.i32Const(0);
      c.call(this.appendChunk());
      c.end();
      c.end();
      c.end();
      c.localGet(ROOT);
      this.mb.setBody(idx, [this.stateRef(), this.deps.bytesRef(), this.deps.bytesRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    appendChunk: (typeof sbEncodingPart)["appendChunk"];
    concatTwoBytes: (typeof sbEncodingPart)["concatTwoBytes"];
    utf8TailLen: (typeof sbEncodingPart)["utf8TailLen"];
    decodeUtf8Step: (typeof sbEncodingPart)["decodeUtf8Step"];
    pushHexDigit: (typeof sbEncodingPart)["pushHexDigit"];
    hexEncodeStep: (typeof sbEncodingPart)["hexEncodeStep"];
    setEncodingUtf8Core: (typeof sbEncodingPart)["setEncodingUtf8Core"];
    setEncodingHexCore: (typeof sbEncodingPart)["setEncodingHexCore"];
  }
}
