/* BytesBuilder part: element access. The index checks and the byte-size
 * guard (SEMANTICS.md S034), an element's widening read and
 * coercing write over the byte storage, and the length, byteOffset,
 * byteLength, get and set helpers.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32, I64, type ValType } from "../module.js";
import { STORAGE, OFF, BLEN, emitNotUndefBits } from "./bytes-fields.js";
import type { BytesBuilder, BytesElem } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesElementPart = {
  /** The extra locals an element READ of `elem` needs past the caller's
   * own: f64 assembles its 8 bytes into one i64 (the undefined-pattern
   * check reads the bits twice). Callers append these to their locals
   * and pass the first one's index as emitWidenElem's BITS64. */
  widenLocals(elem: BytesElem): ValType[] {
    return elem === "f64" ? [I64] : [];
  },

  /** Traps (uncatchable) if `elementCount * esize` would be ≥ 2^31 — the
   * wasm-tier bytes allocation cap, SEMANTICS.md S034 (that entry's
   * registered cap IS this function's `2147483648` literal — one source
   * of truth). This is the ONE guard every bytes-length-producing
   * construction path funnels through (newLen on its ToIndex'd f64;
   * fromArrLit on its i32 source
   * length converted to f64 — that length is already capped below 2^31
   * by arrays.ts's own vec-length guard, but a wider elem's esize (4, or 8 for f64)
   * multiplier can still carry the BYTE size past this cap, so it needs
   * the identical check, not a smaller one). Every OTHER bytes value
   * derives its length from an already-valid receiver (slice/subarray/
   * with/toReversed/fillElem never exceed their source's len), so
   * guarding these two suffices for `len * esize` to never overflow i32
   * anywhere byteLength (or any byte-address arithmetic) reads it. Must
   * run AFTER any catchable-RangeError length validation (Node accepts
   * this length; it is OUR representation that cannot hold it — an
   * uncatchable engineering limit, not an observable JS error). */
  emitByteSizeGuard(c: Code, esz: number, pushCountF64: () => void): void {
    pushCountF64();
    if (esz > 1) {
      c.f64Const(esz);
      c.f64Mul();
    }
    c.f64Const(2147483648);
    c.f64Ge();
    c.ifVoid();
    c.unreachable();
    c.end();
  },

  /** Validates the f64 index in local X is an integer in [0, limit] (the
   * caller pushes the limit — get/set both use len-1, the [0,len) read/
   * write range; bytes never grow, so there is no arrays.ts-style i==len
   * append case). TRAPS otherwise (S003, amended for bytes). Leaves the
   * i32 index in local I. Mirrors vec/read.ts's VecBuilder.emitIndexCheck
   * exactly — each builder file is self-contained by house style. */
  emitIndexCheck(c: Code, X: number, I: number, pushLimitF64: () => void): void {
    c.localGet(X);
    c.f64Trunc();
    c.localGet(X);
    c.f64Ne();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(X);
    pushLimitF64();
    c.f64Gt();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(X);
    c.i32TruncF64S();
    c.localSet(I);
  },

  /** Pushes trunc+relative+clamped i32 from the f64 in local X: negative
   * means len + x, then clamp to [0, len]. ±Infinity clamps too, NaN
   * reads as 0 — ToIntegerOrInfinity, exactly VecBuilder.emitRelIndex
   * (slice/subarray/with/fillElem's shared boundary rule). `LENI` is an
   * i32 local already holding the element length. */
  emitRelIndex(c: Code, X: number, LENI: number): void {
    c.localGet(X);
    c.localGet(X);
    c.f64Ne();
    c.ifVoid();
    c.f64Const(0);
    c.localSet(X);
    c.end();
    c.localGet(X);
    c.f64Trunc();
    c.localSet(X);
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    c.localGet(LENI);
    c.f64ConvertI32S();
    c.localGet(X);
    c.f64Add();
    c.localSet(X);
    c.end();
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(X);
    c.localGet(LENI);
    c.f64ConvertI32S();
    c.f64Ge();
    c.ifResult(I32);
    c.localGet(LENI);
    c.else_();
    c.localGet(X);
    c.i32TruncF64S();
    c.end();
    c.end();
  },

  /** Widens the elem-kind's raw bits (already assembled/read into local
   * BITS for non-u8, or read raw for u8) to f64, pushing the result. For
   * u8, reads directly off (BUFL, ADDR) since no assembly is needed. f64
   * assembles into the i64 local BITS64 (widenLocals) instead of BITS. */
  emitWidenElem(c: Code, elem: BytesElem, BUFL: number, ADDR: number, BITS: number, BITS64: number): void {
    if (elem === "u8") {
      c.localGet(BUFL);
      c.localGet(ADDR);
      c.arrayGetU(this.bufType());
      c.f64ConvertI32U();
      return;
    }
    if (elem === "f64") {
      this.emitAssembleI64(c, BUFL, ADDR, 8, true, BITS64);
      emitNotUndefBits(c, BITS64);
      c.localGet(BITS64);
      c.f64ReinterpretI64();
      return;
    }
    c.i32Const(0);
    c.localSet(BITS);
    for (let k = 0; k < 4; k++) {
      c.localGet(BITS);
      c.localGet(BUFL);
      c.localGet(ADDR);
      if (k > 0) {
        c.i32Const(k);
        c.i32Add();
      }
      c.arrayGetU(this.bufType());
      if (k > 0) {
        c.i32Const(8 * k);
        c.i32Shl();
      }
      c.i32Or();
      c.localSet(BITS);
    }
    c.localGet(BITS);
    if (elem === "u32") c.f64ConvertI32U();
    else if (elem === "i32") c.f64ConvertI32S();
    else {
      c.f32ReinterpretI32();
      c.f64PromoteF32();
    }
  },

  /** Scatters the f64 value in local VAL, JS-coerced, into (BUFL, ADDR)
   * for u8 (one array.set — packed i8 storage auto-truncates the low
   * byte, so ToUint32's pattern IS ToUint8's) or 4 little-endian bytes for
   * the wider kinds (BITS is a scratch i32 local; u32/i32 share
   * %w.toInt32's bit pattern, f32 goes through demote+reinterpret). f64
   * stores the value's own bits, low word then high word, each re-read
   * from VAL, so BITS stays the only scratch. */
  emitScatterElem(c: Code, elem: BytesElem, VAL: number, BUFL: number, ADDR: number, BITS: number): void {
    if (elem === "u8") {
      c.localGet(BUFL);
      c.localGet(ADDR);
      c.localGet(VAL);
      c.call(this.deps.toInt32());
      c.arraySet(this.bufType());
      return;
    }
    if (elem === "f64") {
      for (const half of [0, 1]) {
        c.localGet(VAL);
        c.canonNaN();
        c.i64ReinterpretF64();
        if (half === 1) {
          c.i64Const(32n);
          c.i64ShrU();
        }
        c.i32WrapI64();
        c.localSet(BITS);
        this.emitScatterWord(c, BUFL, ADDR, 4 * half, BITS);
      }
      return;
    }
    if (elem === "f32") {
      c.localGet(VAL);
      c.canonNaN();
      c.f32DemoteF64();
      c.i32ReinterpretF32();
    } else {
      c.localGet(VAL);
      c.call(this.deps.toInt32());
    }
    c.localSet(BITS);
    this.emitScatterWord(c, BUFL, ADDR, 0, BITS);
  },

  /** The 4 little-endian bytes of the i32 in local BITS into (BUFL, ADDR +
   * at .. ADDR + at + 3). */
  emitScatterWord(c: Code, BUFL: number, ADDR: number, at: number, BITS: number): void {
    for (let k = 0; k < 4; k++) {
      c.localGet(BUFL);
      c.localGet(ADDR);
      if (at + k > 0) {
        c.i32Const(at + k);
        c.i32Add();
      }
      c.localGet(BITS);
      if (k > 0) {
        c.i32Const(8 * k);
        c.i32ShrU();
      }
      c.arraySet(this.bufType());
    }
  },

  /* ── properties ───────────────────────────────────────────────────── */

  /** %w.bytes.length — elem-kind-independent (the struct layout is
   * shared), so ONE function serves every elem kind. */
  length(): number {
    return this.cached("length", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [F64]), "%w.bytes.length");
      const c = new Code();
      c.localGet(0);
      c.structGet(this.bytesType(), BLEN);
      c.f64ConvertI32S();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.byteOffset — also elem-kind-independent: `off` is already
   * in bytes regardless of what the elements are. */
  byteOffset(): number {
    return this.cached("byteOffset", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [F64]), "%w.bytes.byteOffset");
      const c = new Code();
      c.localGet(0);
      c.structGet(this.bytesType(), OFF);
      c.f64ConvertI32S();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.byteLength:<elem> — len * esize. */
  byteLength(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`byteLength:${elem}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [F64]), `%w.bytes.byteLength:${elem}`);
      const c = new Code();
      c.localGet(0);
      c.structGet(this.bytesType(), BLEN);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.f64ConvertI32S();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /* ── element access ──────────────────────────────────────────────── */

  /** %w.bytes.get:<elem> — (bytes, f64 index) → f64; OOB TRAPS. */
  get(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`get:${elem}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64], [F64]), `%w.bytes.get:${elem}`);
      const c = new Code();
      const V = 0, X = 1, I = 2, ADDR = 3, BUFL = 4, BITS = 5;
      this.emitIndexCheck(c, X, I, () => {
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.i32Const(1);
        c.i32Sub();
        c.f64ConvertI32S();
      });
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      this.emitWidenElem(c, elem, BUFL, ADDR, BITS, BITS + 1);
      this.mb.setBody(idx, [I32, I32, this.bufRefNN(), I32, ...this.widenLocals(elem)], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.set:<elem> — (bytes, f64 index, f64 value) → (); OOB TRAPS,
   * write coerces JS-exactly. Backs the `bytesSet` statement. */
  setElem(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`set:${elem}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64, F64], []), `%w.bytes.set:${elem}`);
      const c = new Code();
      const V = 0, X = 1, VAL = 2, I = 3, ADDR = 4, BUFL = 5, BITS = 6;
      this.emitIndexCheck(c, X, I, () => {
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.i32Const(1);
        c.i32Sub();
        c.f64ConvertI32S();
      });
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      this.emitScatterElem(c, elem, VAL, BUFL, ADDR, BITS);
      this.mb.setBody(idx, [I32, I32, this.bufRefNN(), I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    widenLocals: (typeof bytesElementPart)["widenLocals"];
    emitByteSizeGuard: (typeof bytesElementPart)["emitByteSizeGuard"];
    emitIndexCheck: (typeof bytesElementPart)["emitIndexCheck"];
    emitRelIndex: (typeof bytesElementPart)["emitRelIndex"];
    emitWidenElem: (typeof bytesElementPart)["emitWidenElem"];
    emitScatterElem: (typeof bytesElementPart)["emitScatterElem"];
    emitScatterWord: (typeof bytesElementPart)["emitScatterWord"];
    length: (typeof bytesElementPart)["length"];
    byteOffset: (typeof bytesElementPart)["byteOffset"];
    byteLength: (typeof bytesElementPart)["byteLength"];
    get: (typeof bytesElementPart)["get"];
    setElem: (typeof bytesElementPart)["setElem"];
  }
}
