/* BytesBuilder part: construction and copies. A typed array from a
 * length or an array literal, slice and subarray, set from a typed
 * array or a number[], and the copy out to a number[].
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { BUF, LEN } from "../vec/layout.js";
import { Code } from "../code.js";
import type { IrBytesKind } from "../../../ir/nodes.js";
import { BYTES_MARK } from "../codeb/bytes-marks.js";
import { kindFrom, type SharedBytesKind } from "../codeb/bytes-struct.js";
import { buildSetFromArray } from "../typedarrays-set-array.js";
import { F64, I32, type ValType } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import { emitArgDefault } from "./optional-args.js";
import { emitNumberOfSlot } from "./required-args.js";
import type { BytesBuilder, BytesElem } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesConstructPart = {
  /** %w.bytes.new:<elem> — (f64 n) → bytes; ToIndex (NaN→0, truncate) a
   * zero-filled buffer, or Node's catchable "Invalid typed array length:
   * N" RangeError (N is the ORIGINAL argument's ToString — measured
   * against Node directly: `new Uint8Array(-1.5)` reads "...length: -1.5",
   * NOT the truncated "-1" the former C runtime's message rendered; see the
   * stage-A report for the C-runtime-vs-Node correction). `kind`: what the
   * program gets for the new value. */
  newLen(elem: BytesElem, kind: IrBytesKind): number {
    const esz = this.esize(elem);
    const suffix = this.marks.suffix(kind);
    return this.cached(`newLen:${elem}${suffix}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.bytesRef()]), `%w.bytes.new:${elem}${suffix}`);
      const c = new Code();
      const N = 0, T = 1, CNT = 2, BUFV = 3;
      c.localGet(N);
      c.localGet(N);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(N);
      c.f64Trunc();
      c.end();
      c.localSet(T);
      c.localGet(T);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(T);
      c.f64Const(9007199254740991);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => {
          this.deps.lit(x, "Invalid typed array length: ");
          x.localGet(N);
          x.call(this.deps.f64ToStr());
          x.call(this.deps.concat());
        },
        null,
      );
      c.refNull(this.bytesType());
      c.return_();
      c.end();
      this.emitByteSizeGuard(c, esz, () => c.localGet(T));
      c.localGet(T);
      c.i32TruncF64S();
      c.localSet(CNT);
      c.localGet(CNT);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayNewDefault(this.bufType());
      c.localSet(BUFV);
      c.localGet(BUFV);
      c.i32Const(0);
      c.localGet(CNT);
      this.alloc(c, kind);
      this.mb.setBody(idx, [F64, I32, this.bufRefNN()], c.bytes());
      return idx;
    });
  },

  /** The Buffer just made, on the stack, noted as one the source proves
   * (`bytes.proven`). Emits nothing where byte arrays carry no class. */
  toProven(c: Code): void {
    if (this.marks.live) c.call(this.provenFn());
  },

  /** %w.bytes.proven — (bytes) → bytes, for toProven. */
  provenFn(): number {
    return this.cached("proven", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.bytesRef()]), "%w.bytes.proven");
      const c = new Code();
      for (const field of [STORAGE, OFF, BLEN]) {
        c.localGet(0);
        c.structGet(this.bytesType(), field);
      }
      this.alloc(c, "Buffer", "proven");
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** Pushes a zero-filled u8 array of the class of the bytes value in local
   * `v`, its length the f64 `pushLen` leaves (a length some array has). */
  pushNewLike(c: Code, v: number, pushLen: () => void): void {
    if (!this.marks.live) {
      pushLen();
      c.call(this.newLen("u8", "Uint8Array"));
      return;
    }
    c.localGet(v);
    pushLen();
    c.call(this.newLike());
  },

  /** The bytes value on the stack, replaced by an i32: is it a DataView?
   * With the marks its own class says; without them the module makes none. */
  testDataView(c: Code): void {
    this.marks.read = true;
    if (!this.marks.live) {
      c.drop();
      c.i32Const(0);
      return;
    }
    c.call(this.isDataView());
  },

  /** %w.bytes.isDataView — (bytes) → i32, for testDataView. */
  isDataView(): number {
    return this.cached("isDataView", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [I32]), "%w.bytes.isDataView");
      const c = new Code();
      this.pushMark(c, 0);
      c.i32Const(BYTES_MARK.DataView);
      c.i32Eq();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.newLike — (bytes, f64 n) → bytes<u8>, for pushNewLike. */
  newLike(): number {
    return this.cached("newLike", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64], [this.bytesRef()]), "%w.bytes.newLike");
      const c = new Code();
      const V = 0, N = 1, CNT = 2;
      c.localGet(N);
      c.i32TruncF64S();
      c.localTee(CNT);
      c.arrayNewDefault(this.bufType());
      c.i32Const(0);
      c.localGet(CNT);
      this.alloc(c, { receiver: V });
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** Local `v` = the Buffer Node makes of the chunk in it: a Buffer is
   * itself, any other view becomes a new Buffer over the same memory, and
   * null stays null. `unless` pushes an i32: 1 leaves `v` alone. Emits
   * nothing where byte arrays do not carry their class. */
  toBufferInPlace(c: Code, v: number, unless?: (c: Code) => void): void {
    this.marks.note("Buffer");
    if (!this.marks.live) return;
    if (unless !== undefined) {
      unless(c);
      c.i32Eqz();
      c.ifVoid();
    }
    c.localGet(v);
    c.call(this.asBuffer());
    c.localSet(v);
    if (unless !== undefined) c.end();
  },

  /** %w.bytes.asBuffer — (bytes) → bytes, for toBufferInPlace. */
  asBuffer(): number {
    return this.cached("asBuffer", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.bytesRef()]), "%w.bytes.asBuffer");
      const c = new Code();
      const V = 0;
      c.localGet(V);
      c.refIsNull();
      this.pushMark(c, V);
      c.i32Const(BYTES_MARK.Buffer);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(V);
      c.return_();
      c.end();
      for (const field of [STORAGE, OFF, BLEN]) {
        c.localGet(V);
        c.structGet(this.bytesType(), field);
      }
      this.alloc(c, "Buffer");
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.fromArrLit:<elem> — (vec(f64)) → bytes; a per-element
   * coerced copy (`new Uint8Array([1, 2.7, -1, 256])`). `slots`: an element
   * of a float source may be its slot's undefined, stored as NaN. */
  fromArrLit(elem: BytesElem, slots: boolean, kind: IrBytesKind): number {
    const esz = this.esize(elem);
    const name = `fromArrLit:${elem}${slots ? ":slots" : ""}${this.marks.suffix(kind)}`;
    return this.cached(name, () => {
      const vinfo = this.deps.f64Vec();
      const vref: ValType = { kind: "ref", nullable: true, typeIndex: vinfo.struct };
      const idx = this.mb.declareFunc(this.mb.funcType([vref], [this.bytesRef()]), `%w.bytes.${name}`);
      const c = new Code();
      const SRC = 0, N = 1, OUTBUF = 2, I = 3, ADDR = 4, BITS = 5, EL = 6;
      c.localGet(SRC);
      c.structGet(vinfo.struct, LEN);
      c.localSet(N);
      this.emitByteSizeGuard(c, esz, () => {
        c.localGet(N);
        c.f64ConvertI32S();
      });
      c.localGet(N);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayNewDefault(this.bufType());
      c.localSet(OUTBUF);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(SRC);
      c.structGet(vinfo.struct, BUF);
      c.localGet(I);
      c.arrayGet(vinfo.bufType);
      c.localSet(EL);
      if (slots) {
        emitNumberOfSlot(this, c, EL);
        c.localSet(EL);
      }
      c.localGet(I);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.localSet(ADDR);
      this.emitScatterElem(c, elem, EL, OUTBUF, ADDR, BITS);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUTBUF);
      c.i32Const(0);
      c.localGet(N);
      this.alloc(c, kind);
      this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32, I32, F64], c.bytes());
      return idx;
    });
  },

  /* ── views / copies ──────────────────────────────────────────────── */

  /** %w.bytes.slice:<elem> — (bytes, f64 start, f64 end) → bytes; a fresh
   * COPY over relative/clamped indices (TypedArray.prototype.slice; also
   * bytesNew's same-elem-copy source form, called with (0, length)).
   * `kind`: what the program gets for the copy. */
  sliceHelper(elem: BytesElem, kind: SharedBytesKind): number {
    const esz = this.esize(elem);
    // Only a u8 array can be a Buffer or a DataView.
    const suffix = elem === "u8" ? this.marks.suffix(kind) : "";
    return this.cached(`slice:${elem}${suffix}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [this.bytesRef()]),
        `%w.bytes.slice:${elem}${suffix}`,
      );
      const c = new Code();
      const V = 0, A = 1, B = 2, LENI = 3, S = 4, E = 5, CNT = 6, OUTBUF = 7;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      this.emitRelIndex(c, A, LENI);
      c.localSet(S);
      emitArgDefault(c, B, () => c.f64Const(Infinity));
      this.emitRelIndex(c, B, LENI);
      c.localSet(E);
      c.localGet(E);
      c.localGet(S);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(E);
      c.localGet(S);
      c.i32Sub();
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(CNT);
      c.localGet(CNT);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayNewDefault(this.bufType());
      c.localSet(OUTBUF);
      c.localGet(OUTBUF);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(S);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localGet(CNT);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(OUTBUF);
      c.i32Const(0);
      c.localGet(CNT);
      this.alloc(c, elem === "u8" ? kindFrom(kind, V) : "Uint8Array");
      this.mb.setBody(idx, [I32, I32, I32, I32, this.bufRefNN()], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.subarray:<elem> — (bytes, f64 start, f64 end) → bytes; a
   * fresh struct sharing the SAME storage array (a VIEW — aliasing writes
   * visible both ways, matching Node; the C runtime's owner-flattening
   * backing chain is unnecessary here since `off` is always
   * root-relative and the GC keeps the shared array alive on its own). */
  subarrayHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`subarray:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [this.bytesRef()]),
        `%w.bytes.subarray:${elem}`,
      );
      const c = new Code();
      const V = 0, A = 1, B = 2, LENI = 3, S = 4, E = 5, CNT = 6;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      this.emitRelIndex(c, A, LENI);
      c.localSet(S);
      emitArgDefault(c, B, () => c.f64Const(Infinity));
      this.emitRelIndex(c, B, LENI);
      c.localSet(E);
      c.localGet(E);
      c.localGet(S);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(E);
      c.localGet(S);
      c.i32Sub();
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(CNT);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(S);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localGet(CNT);
      this.alloc(c, elem === "u8" ? { receiver: V } : "Uint8Array");
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.setFrom:<elem> — (dst, src, f64 offset) → (); `dst.set(src,
   * offset?)`. THROWS Node's constant "offset is out of bounds"
   * RangeError on overflow (measured: no dynamic parts in the message).
   * The copy is overlap-safe (array.copy has memmove semantics). */
  setFromHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`setFrom:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), F64], []),
        `%w.bytes.setFrom:${elem}`,
      );
      const c = new Code();
      const DST = 0, SRC = 1, OFFARG = 2, T = 3, SRCLEN = 4, DSTLEN = 5;
      c.localGet(OFFARG);
      c.localGet(OFFARG);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(OFFARG);
      c.f64Trunc();
      c.end();
      c.localSet(T);
      c.localGet(SRC);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(SRCLEN);
      c.localGet(DST);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(DSTLEN);
      c.localGet(T);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(SRCLEN);
      c.f64ConvertI32S();
      c.localGet(T);
      c.f64Add();
      c.localGet(DSTLEN);
      c.f64ConvertI32S();
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => this.deps.lit(x, "offset is out of bounds"),
        null,
      );
      c.return_();
      c.end();
      c.localGet(DST);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(DST);
      c.structGet(this.bytesType(), OFF);
      c.localGet(T);
      c.i32TruncF64S();
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localGet(SRC);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(SRC);
      c.structGet(this.bytesType(), OFF);
      c.localGet(SRCLEN);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayCopy(this.bufType(), this.bufType());
      this.mb.setBody(idx, [F64, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.setFromArray:<elem> — (dst, src vec(f64), f64 offset) → ();
   * `dst.set(numbers, offset?)`, built in typedarrays-set-array.ts. */
  setFromArrayHelper(elem: BytesElem, slots: boolean): number {
    const name = `setFromArray:${elem}${slots ? ":slots" : ""}`;
    return this.cached(name, () => {
      return buildSetFromArray(
        {
          mb: this.mb,
          bytesType: this.bytesType(),
          bytesRef: this.bytesRef(),
          bufRefNN: this.bufRefNN(),
          fields: { storage: STORAGE, off: OFF, len: BLEN },
          esize: this.esize(elem),
          f64Vec: this.deps.f64Vec(),
          throwOutOfBounds: (c) =>
            this.deps.throwError(c, "%RangeError", "RangeError", (x) => this.deps.lit(x, "offset is out of bounds"), null),
          scatter: (c, VAL, BUFL, ADDR, BITS) => {
            // An element may be its slot's undefined (S119), stored as NaN.
            if (slots) {
              emitNumberOfSlot(this, c, VAL);
              c.localSet(VAL);
            } else if (elem === "f32" || elem === "f64") emitArgDefault(c, VAL, () => c.f64Const(NaN));
            this.emitScatterElem(c, elem, VAL, BUFL, ADDR, BITS);
          },
        },
        elem,
        name,
      );
    });
  },

  /** %w.bytes.toArray:<elem> — (bytes) → vec(f64); drains elements into a
   * fresh number[] (array spread / typed-array destructuring rest). */
  toArrayHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`toArray:${elem}`, () => {
      const vinfo = this.deps.f64Vec();
      const vref: ValType = { kind: "ref", nullable: true, typeIndex: vinfo.struct };
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [vref]), `%w.bytes.toArray:${elem}`);
      const c = new Code();
      const V = 0, LENI = 1, OUT = 2, I = 3, ADDR = 4, BUFL = 5, BITS = 6;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.f64Const(0);
      c.call(this.deps.f64VecNewLen());
      c.localSet(OUT);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LENI);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(OUT);
      this.emitWidenElem(c, elem, BUFL, ADDR, BITS, BITS + 1);
      c.call(this.deps.f64VecPush1());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      this.mb.setBody(idx, [I32, vref, I32, I32, this.bufRefNN(), I32, ...this.widenLocals(elem)], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    newLen: (typeof bytesConstructPart)["newLen"];
    pushNewLike: (typeof bytesConstructPart)["pushNewLike"];
    newLike: (typeof bytesConstructPart)["newLike"];
    testDataView: (typeof bytesConstructPart)["testDataView"];
    isDataView: (typeof bytesConstructPart)["isDataView"];
    toBufferInPlace: (typeof bytesConstructPart)["toBufferInPlace"];
    asBuffer: (typeof bytesConstructPart)["asBuffer"];
    toProven: (typeof bytesConstructPart)["toProven"];
    provenFn: (typeof bytesConstructPart)["provenFn"];
    fromArrLit: (typeof bytesConstructPart)["fromArrLit"];
    sliceHelper: (typeof bytesConstructPart)["sliceHelper"];
    subarrayHelper: (typeof bytesConstructPart)["subarrayHelper"];
    setFromHelper: (typeof bytesConstructPart)["setFromHelper"];
    setFromArrayHelper: (typeof bytesConstructPart)["setFromArrayHelper"];
    toArrayHelper: (typeof bytesConstructPart)["toArrayHelper"];
  }
}
