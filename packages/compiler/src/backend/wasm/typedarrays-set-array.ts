/* `TypedArray.prototype.set(source, offset?)` from a plain `number[]`
 * (IR bytesIntrinsic "setFromArray"; tuples and array literals reach it as
 * a number[] the frontend builds). The sibling of typed/construct.ts's
 * setFromHelper, which copies from a same-kind typed array.
 *
 * Node's order (SetTypedArrayFromArrayLike): the offset is
 * ToIntegerOrInfinity'd (NaN → 0, fractions truncate toward zero); a
 * negative offset, or one where offset + source length passes the
 * target's length (+Infinity included, even for an empty source), throws
 * the constant RangeError "offset is out of bounds" BEFORE any element is
 * written; then each element is stored with the target kind's conversion
 * (ToUint8 / ToInt32 / ToUint32 modular, Float32 by round-to-nearest).
 * The source elements are already numbers, so their ToNumber is the
 * identity, and a number[] can never alias the target's storage. */
import type { VecInfo } from "./arrays.js";
import { BUF, LEN } from "./vec/layout.js";
import { Code } from "./code.js";
import type { BytesStructType } from "./codeb/bytes-struct.js";
import { F64, I32, type ModuleBuilder, type ValType } from "./module.js";
import type { BytesElem } from "./typedarrays.js";

/** What the helper needs from BytesBuilder: the shared $bytes layout and
 * its JS-exact element store. */
export interface SetArrayKit {
  mb: ModuleBuilder;
  bytesType: BytesStructType;
  bytesRef: ValType;
  /** The non-null storage-array ref (a local's type). */
  bufRefNN: ValType;
  /** $bytes field indices: storage array, byte offset, element length. */
  fields: { storage: number; off: number; len: number };
  /** Bytes per element of the target kind. */
  esize: number;
  /** number[]'s own vec(f64) representation. */
  f64Vec: VecInfo;
  /** Emits the throw of Node's constant "offset is out of bounds"
   * RangeError (the caller returns right after it). */
  throwOutOfBounds: (c: Code) => void;
  /** Stores the f64 in local VAL, JS-coerced to the target kind, at byte
   * ADDR of the storage array in local BUFL (BITS: an i32 scratch). */
  scatter: (c: Code, VAL: number, BUFL: number, ADDR: number, BITS: number) => void;
}

/** Builds %w.bytes.setFromArray:<elem> — (dst bytes, src vec(f64), f64
 * offset) → (). Returns the function index. */
export function buildSetFromArray(k: SetArrayKit, elem: BytesElem, name: string): number {
  const vref: ValType = { kind: "ref", nullable: true, typeIndex: k.f64Vec.struct };
  const idx = k.mb.declareFunc(k.mb.funcType([k.bytesRef, vref, F64], []), `%w.bytes.${name}`);
  const c = new Code();
  const DST = 0, SRC = 1, OFFARG = 2;
  const T = 3, SRCLEN = 4, DSTLEN = 5, BUFL = 6, BASE = 7, I = 8, ADDR = 9, BITS = 10, EL = 11;
  const mulEsize = (): void => {
    if (k.esize > 1) {
      c.i32Const(k.esize);
      c.i32Mul();
    }
  };
  // T = ToIntegerOrInfinity(offset): NaN → 0, else trunc (±Infinity stay).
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
  c.structGet(k.f64Vec.struct, LEN);
  c.localSet(SRCLEN);
  c.localGet(DST);
  c.structGet(k.bytesType, k.fields.len);
  c.localSet(DSTLEN);
  // T < 0 || SRCLEN + T > DSTLEN → RangeError, nothing written.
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
  k.throwOutOfBounds(c);
  c.return_();
  c.end();
  // In range: T is a small non-negative integer, so the i32 conversion is
  // exact. BASE is the first target byte.
  c.localGet(DST);
  c.structGet(k.bytesType, k.fields.storage);
  c.localSet(BUFL);
  c.localGet(DST);
  c.structGet(k.bytesType, k.fields.off);
  c.localGet(T);
  c.i32TruncF64S();
  mulEsize();
  c.i32Add();
  c.localSet(BASE);
  c.i32Const(0);
  c.localSet(I);
  c.block();
  c.loop();
  c.localGet(I);
  c.localGet(SRCLEN);
  c.i32GeS();
  c.brIf(1);
  c.localGet(SRC);
  c.structGet(k.f64Vec.struct, BUF);
  c.localGet(I);
  c.arrayGet(k.f64Vec.bufType);
  c.localSet(EL);
  c.localGet(BASE);
  c.localGet(I);
  mulEsize();
  c.i32Add();
  c.localSet(ADDR);
  k.scatter(c, EL, BUFL, ADDR, BITS);
  c.localGet(I);
  c.i32Const(1);
  c.i32Add();
  c.localSet(I);
  c.br(0);
  c.end();
  c.end();
  k.mb.setBody(idx, [F64, I32, I32, k.bufRefNN, I32, I32, I32, I32, F64], c.bytes());
  return idx;
}
