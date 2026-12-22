/* StreamBuilder part: object mode, which only a Readable.from stream has
 * (RS_OBJECT_MODE): a chunk is one whole element, handed over as it is,
 * and the buffer counts elements. Everything here is emitted only in a
 * module that makes such a stream (`deps.objectMode()`).
 *
 * A string element travels as its own string (CHUNK_STR), never by way of
 * utf8, so a lone surrogate survives. A Buffer element is a CHUNK_BYTES
 * chunk; one that setEncoding's decoder has read is a string chunk.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { STREAM_TEXT } from "../dynb/layout.js";
import {
  RS_HWM,
  RS_LENGTH,
  RS_HEAD,
  RS_TAIL,
  RS_ENCODING,
  RS_OBJECT_MODE,
  RS_CONSUMER_KIND,
  RS_CONSUMER_ACC,
  RS_CONSUMER_STR,
} from "./state.js";
import { BYTES_LEN, BYTES_OFF, BYTES_STORAGE, CHUNK_BYTES, CHUNK_NEXT, CHUNK_STR, SC_KIND_BUFFER } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbObjectModePart = {
  /** Leaves a fresh, unlinked chunk node over the bytes `push` leaves. */
  emitBytesChunk(c: Code, push: (c: Code) => void): void {
    push(c);
    c.i32Const(0);
    c.refNull(this.chunkT());
    c.refNull(this.deps.strType());
    c.structNew(this.chunkT());
  },

  /** Leaves a fresh, unlinked chunk node over the flat string `push`
   * leaves. */
  emitStrChunk(c: Code, push: (c: Code) => void): void {
    c.refNull(this.deps.bytesStructType());
    c.i32Const(0);
    c.refNull(this.chunkT());
    push(c);
    c.structNew(this.chunkT());
  },

  /** Runs `then` where the stream is in object mode; emits nothing in a
   * module that has no such stream. */
  ifObjectMode(c: Code, stLocal: number, then: () => void): void {
    if (!this.deps.objectMode()) return;
    c.localGet(stLocal);
    c.structGet(this.stateT(), RS_OBJECT_MODE);
    c.ifVoid();
    then();
    c.end();
  },

  /** `(a, b) -> str` — two flat strings joined. */
  concatTwoStrs(): number {
    return this.cached("concatTwoStrs", () => {
      const str = this.deps.strRef();
      const strT = this.deps.strType();
      const idx = this.mb.declareFunc(this.mb.funcType([str, str], [str]), "%w.rs.concatTwoStrs");
      const c = new Code();
      const A = 0, B = 1, OUT = 2;
      c.localGet(A);
      c.arrayLen();
      c.localGet(B);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(OUT);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(A);
      c.i32Const(0);
      c.localGet(A);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(OUT);
      c.localGet(A);
      c.arrayLen();
      c.localGet(B);
      c.i32Const(0);
      c.localGet(B);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(OUT);
      this.mb.setBody(idx, [str], c.bytes());
      return idx;
    });
  },

  /** `(state, bytes) -> str` — one Buffer through the stream's own
   * decoder (RS_ENCODING is on; an incomplete utf8 tail stays in
   * RS_DEC_PENDING). */
  decodeToStr(): number {
    return this.cached("decodeToStr", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.stateRef(), this.deps.bytesRef()], [this.deps.strRef()]),
        "%w.rs.decodeToStr",
      );
      const c = new Code();
      const ST = 0, BYTES = 1;
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENCODING);
      c.i32Const(1);
      c.i32Eq();
      c.ifResult(this.deps.bytesRef());
      c.localGet(ST);
      c.localGet(BYTES);
      c.call(this.decodeUtf8Step());
      c.else_();
      c.localGet(BYTES);
      c.call(this.hexEncodeStep());
      c.end();
      c.call(this.deps.toStrUtf8());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root, chunk node, front: i32) -> i32(should-push-more)` — Node's
   * readableAddChunkPushObjectMode / UnshiftObjectMode: no zero-length
   * rule (an empty string or Buffer is an element), and under a decoder a
   * pushed Buffer becomes the string it decodes to, however short; a
   * string passes the decoder unchanged, and unshift does not decode. */
  pushObjectCore(): number {
    return this.cached("pushObjectCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, this.chunkRef(), I32], [I32]), "%w.rs.pushObject");
      const c = new Code();
      const ROOT = 0, CHUNK = 1, FRONT = 2, ST = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      this.emitPushGuards(c, ROOT, ST, FRONT);
      c.localGet(FRONT);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENCODING);
      c.i32Const(0);
      c.i32Ne();
      c.i32And();
      c.localGet(CHUNK);
      c.structGet(this.chunkT(), CHUNK_STR);
      c.refIsNull();
      c.i32And();
      c.ifVoid();
      this.emitStrChunk(c, (cc) => {
        cc.localGet(ST);
        cc.localGet(CHUNK);
        cc.structGet(this.chunkT(), CHUNK_BYTES);
        cc.call(this.decodeToStr());
      });
      c.localSet(CHUNK);
      c.end();
      c.localGet(ROOT);
      c.localGet(CHUNK);
      c.localGet(FRONT);
      c.call(this.addChunkCore());
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(state) -> chunk node|null` — the head element, off the list,
   * `length` one less (fromList's object-mode arm), or null with `length`
   * at 0: read() asks for one element before it knows there is any. With `length` left over after
   * the list is empty (setEncodingObject's note) Node hands out
   * `undefined`: a node with neither payload. */
  takeObject(): number {
    return this.cached("takeObject", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef()], [this.chunkRef()]), "%w.rs.takeObject");
      const c = new Code();
      const ST = 0, H = 1;
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.refNull(this.chunkT());
      c.return_();
      c.end();
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(1);
      c.f64Sub();
      c.structSet(this.stateT(), RS_LENGTH);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HEAD);
      c.localTee(H);
      c.refIsNull();
      c.ifVoid();
      this.emitBytesChunk(c, (cc) => cc.refNull(this.deps.bytesStructType()));
      c.return_();
      c.end();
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
      c.localGet(H);
      this.mb.setBody(idx, [this.chunkRef()], c.bytes());
      return idx;
    });
  },

  /** `(state) -> void` — setEncoding over elements already buffered:
   * Node joins them, decoded, into one string, and sets `length` to that
   * string's length, though the buffer then holds one element. */
  setEncodingObject(): number {
    return this.cached("setEncodingObject", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef()], []), "%w.rs.setEncodingObject");
      const c = new Code();
      const ST = 0, CUR = 1, TEXT = 2;
      this.deps.lit(c, "");
      c.localSet(TEXT);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HEAD);
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(TEXT);
      c.localGet(CUR);
      c.structGet(this.chunkT(), CHUNK_STR);
      c.refIsNull();
      c.ifResult(this.deps.strRef());
      c.localGet(ST);
      c.localGet(CUR);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.call(this.decodeToStr());
      c.else_();
      c.localGet(CUR);
      c.structGet(this.chunkT(), CHUNK_STR);
      c.end();
      c.call(this.concatTwoStrs());
      c.localSet(TEXT);
      c.localGet(CUR);
      c.structGet(this.chunkT(), CHUNK_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ST);
      c.refNull(this.chunkT());
      c.structSet(this.stateT(), RS_HEAD);
      c.localGet(ST);
      c.refNull(this.chunkT());
      c.structSet(this.stateT(), RS_TAIL);
      c.localGet(TEXT);
      c.arrayLen();
      c.ifVoid();
      c.localGet(ST);
      this.emitStrChunk(c, (cc) => cc.localGet(TEXT));
      c.i32Const(0);
      c.call(this.appendChunk());
      c.end();
      c.localGet(ST);
      c.localGet(TEXT);
      c.arrayLen();
      c.f64ConvertI32U();
      c.structSet(this.stateT(), RS_LENGTH);
      this.mb.setBody(idx, [this.chunkRef(), this.deps.strRef()], c.bytes());
      return idx;
    });
  },

  /** `(state, n: f64) -> void` — read(n)'s highWaterMark growth, n above
   * it: the next power of two (computeNewHighWaterMark). Past Node's 1 GiB
   * limit, where it throws, the mark stays. */
  raiseHwm(): number {
    return this.cached("raiseHwm", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef(), F64], []), "%w.rs.raiseHwm");
      const c = new Code();
      const ST = 0, N = 1, P = 2;
      c.localGet(N);
      c.f64Const(0x40000000);
      c.f64Gt();
      c.ifVoid();
      c.return_();
      c.end();
      c.f64Const(1);
      c.localSet(P);
      c.block();
      c.loop();
      c.localGet(P);
      c.localGet(N);
      c.f64Ge();
      c.brIf(1);
      c.localGet(P);
      c.localGet(P);
      c.f64Add();
      c.localSet(P);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ST);
      c.localGet(P);
      c.structSet(this.stateT(), RS_HWM);
      this.mb.setBody(idx, [F64], c.bytes());
      return idx;
    });
  },

  /** `(root, n: f64, absent: i32) -> bytes|null` — read() at a site typed
   * `Buffer | null`: a string element answers as its utf8 bytes, which is
   * what that type can hold (STREAM_TEXT's note, dynb/layout.ts). */
  readBytesCore(): number {
    return this.cached("readBytesCore", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.deps.rootRef(), F64, I32], [this.deps.bytesRef()]),
        "%w.rs.readBytes",
      );
      const c = new Code();
      const ROOT = 0, N = 1, ABSENT = 2, CHUNK = 3;
      c.localGet(ROOT);
      c.localGet(N);
      c.localGet(ABSENT);
      c.call(this.readCore());
      c.localTee(CHUNK);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.deps.bytesStructType());
      c.return_();
      c.end();
      if (this.deps.objectMode()) {
        c.localGet(CHUNK);
        c.structGet(this.chunkT(), CHUNK_STR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(CHUNK);
        c.structGet(this.chunkT(), CHUNK_STR);
        c.call(this.deps.bytesFromStrUtf8());
        c.return_();
        c.end();
      }
      c.localGet(CHUNK);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      this.mb.setBody(idx, [this.chunkRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, n: f64, absent: i32) -> dyn` — read() of a stream made from
   * strings, whose element is whatever was put in: a string, a Buffer, or
   * null for nothing to read. */
  readDynCore(): number {
    return this.cached("readDynCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, F64, I32], [this.deps.dynRef()]), "%w.rs.readDyn");
      const c = new Code();
      const ROOT = 0, N = 1, ABSENT = 2, CHUNK = 3, ST = 4;
      c.localGet(ROOT);
      c.localGet(N);
      c.localGet(ABSENT);
      c.call(this.readCore());
      c.localTee(CHUNK);
      c.refIsNull();
      c.ifVoid();
      c.globalGet(this.deps.nullDynGlobal());
      c.return_();
      c.end();
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      this.emitBoxChunkAsDyn(c, ST, CHUNK);
      this.mb.setBody(idx, [this.chunkRef(), this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** Leaves the dyn box of an object-mode chunk. A string's box is marked
   * STREAM_TEXT: a slot typed Buffer takes its utf8 bytes. */
  emitBoxElement(c: Code, chunkLocal: number): void {
    c.localGet(chunkLocal);
    c.structGet(this.chunkT(), CHUNK_STR);
    c.refIsNull();
    c.i32Eqz();
    c.ifResult(this.deps.dynRef());
    this.deps.boxStr(c, (cc) => {
      cc.localGet(chunkLocal);
      cc.structGet(this.chunkT(), CHUNK_STR);
    }, STREAM_TEXT);
    c.else_();
    c.localGet(chunkLocal);
    c.structGet(this.chunkT(), CHUNK_BYTES);
    c.refIsNull();
    c.ifResult(this.deps.dynRef());
    c.globalGet(this.deps.undefinedDynGlobal());
    c.else_();
    this.deps.boxBytes(c, (cc) =>
      this.deps.pushBytesPayload(cc, (ccc) => {
        ccc.localGet(chunkLocal);
        ccc.structGet(this.chunkT(), CHUNK_BYTES);
      }));
    c.end();
    c.end();
  },

  /** `(state, chunk node) -> void` — the stream/consumers tee over
   * elements. buffer() takes each string's utf8 bytes. text() and json()
   * keep strings as strings (RS_CONSUMER_STR) and decode Buffers, an
   * incomplete utf8 tail waiting in RS_CONSUMER_ACC across the strings
   * between, as Node's streaming TextDecoder does. */
  teeObject(): number {
    return this.cached("teeObject", () => {
      const bytesT = this.deps.bytesStructType();
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef(), this.chunkRef()], []), "%w.rs.teeObject");
      const c = new Code();
      const ST = 0, CHUNK = 1, BYTES = 2, STR = 3, ACC = 4, TAIL = 5;
      const slice = (from: () => void, len: () => void): void => {
        c.localGet(ACC);
        c.structGet(bytesT, BYTES_STORAGE);
        c.localGet(ACC);
        c.structGet(bytesT, BYTES_OFF);
        from();
        c.i32Add();
        len();
        c.structNew(bytesT);
      };
      const headLen = (): void => {
        c.localGet(ACC);
        c.structGet(bytesT, BYTES_LEN);
        c.localGet(TAIL);
        c.i32Sub();
      };
      const addText = (push: () => void): void => {
        c.localGet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_CONSUMER_STR);
        c.refIsNull();
        c.ifResult(this.deps.strRef());
        push();
        c.else_();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_CONSUMER_STR);
        push();
        c.call(this.concatTwoStrs());
        c.end();
        c.structSet(this.stateT(), RS_CONSUMER_STR);
      };
      c.localGet(CHUNK);
      c.structGet(this.chunkT(), CHUNK_STR);
      c.localSet(STR);
      c.localGet(CHUNK);
      c.structGet(this.chunkT(), CHUNK_BYTES);
      c.localSet(BYTES);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_ACC);
      c.localSet(ACC);
      c.localGet(STR);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_KIND);
      c.i32Const(SC_KIND_BUFFER);
      c.i32Eq();
      c.ifVoid();
      c.localGet(STR);
      c.call(this.deps.bytesFromStrUtf8());
      c.localSet(BYTES);
      c.else_();
      c.localGet(ACC);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ACC);
      c.call(this.utf8TailLen());
      c.localSet(TAIL);
      addText(() => {
        slice(() => c.i32Const(0), headLen);
        c.call(this.deps.toStrUtf8());
      });
      c.localGet(ST);
      slice(headLen, () => c.localGet(TAIL));
      c.structSet(this.stateT(), RS_CONSUMER_ACC);
      c.end();
      addText(() => c.localGet(STR));
      c.return_();
      c.end();
      c.end();
      c.localGet(BYTES);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(ST);
      c.localGet(ACC);
      c.refIsNull();
      c.ifResult(this.deps.bytesRef());
      c.localGet(BYTES);
      c.else_();
      c.localGet(ACC);
      c.localGet(BYTES);
      c.call(this.concatTwoBytes());
      c.end();
      c.structSet(this.stateT(), RS_CONSUMER_ACC);
      this.mb.setBody(idx, [this.deps.bytesRef(), this.deps.strRef(), this.deps.bytesRef(), I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    emitBytesChunk: (typeof sbObjectModePart)["emitBytesChunk"];
    emitStrChunk: (typeof sbObjectModePart)["emitStrChunk"];
    ifObjectMode: (typeof sbObjectModePart)["ifObjectMode"];
    concatTwoStrs: (typeof sbObjectModePart)["concatTwoStrs"];
    decodeToStr: (typeof sbObjectModePart)["decodeToStr"];
    pushObjectCore: (typeof sbObjectModePart)["pushObjectCore"];
    takeObject: (typeof sbObjectModePart)["takeObject"];
    setEncodingObject: (typeof sbObjectModePart)["setEncodingObject"];
    raiseHwm: (typeof sbObjectModePart)["raiseHwm"];
    readBytesCore: (typeof sbObjectModePart)["readBytesCore"];
    readDynCore: (typeof sbObjectModePart)["readDynCore"];
    emitBoxElement: (typeof sbObjectModePart)["emitBoxElement"];
    teeObject: (typeof sbObjectModePart)["teeObject"];
  }
}
