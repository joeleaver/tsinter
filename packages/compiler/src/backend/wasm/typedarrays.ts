/* Typed arrays / Buffer over WasmGC: ONE wasm struct for every bytes
 * value, every element kind (increment 18 design doc, stage A):
 *   $bytes = struct { storage: (ref (array (mut i8))), off: i32, len: i32 }
 * (field names indicative; all THREE fields are immutable — only the
 * storage array's CONTENTS mutate, via array.set). `off` is a byte offset
 * from the storage array's start; `len` is an ELEMENT count. Element kind
 * (u8/u32/i32/f32/f64) is static from the IR type and never stored — most ops
 * below are interned per elem kind (like arrays.ts's per-element-type
 * vectors), even where u32/i32 could share bytes, for the same reason
 * arrays.ts doesn't collapse structurally-identical element kinds: one
 * function per representation, simplicity over cleverness. The exceptions
 * are `length`/`byteOffset`/`equals`, which read only the elem-kind-
 * independent struct fields (or, for `equals`, only raw storage bytes)
 * and are DELIBERATELY interned ONCE, shared across every elem kind —
 * there is no representation for them to vary over.
 *
 * Storage is BYTE-GRANULAR for every elem kind (never per-elem-type
 * arrays) because DataView/Buffer-view aliasing over non-u8 typed arrays
 * needs a shared byte address space — the design doc's forced choice.
 * Multi-byte elements compose LITTLE-ENDIAN (Node's real-platform byte
 * order, observable only through aliasing, which this then matches).
 *
 * Views (subarray) are a FRESH struct sharing the SAME storage array
 * reference with a composed `off` — real GC keeps the shared array alive
 * for as long as any view references it, which is exactly C's rc
 * `backing` chain collapsed to depth 1 for free: `off` is always
 * root-relative already, so there is no separate "owner" field to
 * maintain at all.
 *
 * Element read widens to f64 (u8 zero-extend; u32 f64.convert_i32_u; i32
 * signed f64.convert_i32_s; f32 f64.promote_f32 after f32.reinterpret_i32
 * assembles the 4 LE bytes' bit pattern). Element write coerces JS-exactly:
 * integer kinds reuse %w.toInt32 (ECMA ToInt32/ToUint32's shared modular
 * truncation — verified bit-identical to scr_bytes_to_u32's NaN/Inf→0,
 * trunc, mod 2^32 wrap against scr_bytes.c:108-116: both compute
 * trunc(v) mod 2^32 taking the [0,2^32) representative; ToUint8 is that
 * pattern's low byte, which array.set onto i8-packed storage takes
 * automatically — no explicit `& 0xFF` needed); f32 via f32.demote_f64
 * (round-to-nearest-even, exactly Float32Array's coercion). f64 (census
 * item 11) stores the value's own 8 bytes (ToNumber, no rounding) and
 * reads them back through f64.reinterpret_i64, the f64 slot's undefined
 * pattern quieted (emitNotUndefBits, as readDoubleLE does).
 *
 * OOB element get/set TRAPS (uncatchable) — SEMANTICS.md S003's array
 * discipline, amended to cover typed arrays (see the amendment).
 *
 * board #149 (INC-26 B1): the u8-only Buffer comparison/search surface is
 * COMPLETE — equals, compareBuf, indexOf/lastIndexOf/includes(+Num), fill,
 * fillNum, fillStr, copy and writeStr are all wired below, sharing Node's
 * ERR_OUT_OF_RANGE validateOffset ladder (%w.bytes.validateOff, declared
 * ~line 2286, called from fillCore, compareBuf, copy, and writeStr's own
 * offset checks). Rows measured against a hashed Node oracle agree on
 * every sampled case, including the two-call distinction at start>len
 * (throws with an explicit end, silently no-ops without one) and the
 * wrap-mod-256 numeric-fill arm. */
import { bytesElemCtorName, bytesElemSize, type IrBytesElem } from "../../ir/nodes.js";
import { UNDEF_F64_BITS } from "./undef.js";
import { BUF, LEN, type VecInfo } from "./arrays.js";
import { addZeroTailType, Code } from "./code.js";
import { buildSetFromArray } from "./typedarrays-set-array.js";
import { F64, I32, I64, ModuleBuilder, type FieldType, type ValType } from "./module.js";

/** The IR element kinds (ir/nodes/types.ts IrBytesElem). */
export type BytesElem = IrBytesElem;

export interface BytesDeps {
  /** %w.concat's index (string building: messages, join). */
  concat: () => number;
  /** %w.f64ToStr's index (join, and the length RangeError message). */
  f64ToStr: () => number;
  /** Push an interned string literal onto `c`'s stack. */
  lit: (c: Code, s: string) => void;
  /** The string valtype (bytesRef-adjacent signatures: join, messages). */
  strRef: () => ValType;
  /** The string array TYPE INDEX (not just its ValType) — the encoding
   * surface reads/writes UTF-16 code units directly (arrayGetU/arraySet),
   * which needs the raw type, not only the ref wrapping it. */
  strType: () => number;
  /** %w.toInt32's index — ECMA ToInt32/ToUint32's shared modular
   * truncation (see the header note on reusing it for byte coercion). */
  toInt32: () => number;
  /** %w.str.slice's index (strings.ts) — (str, f64 start, f64 end) → str.
   * numReceived's addNumericalSeparator rendering only ever passes
   * non-negative, in-range indices, so the general slice's relative/
   * negative-from-end handling is simply never triggered — reused
   * as-is rather than duplicated. */
  strSlice: () => number;
  /** The interned `vec(f64)` info — number[]'s own representation
   * (arrays.ts), needed by bytesNew's array-literal source and toArray. */
  f64Vec: () => VecInfo;
  /** %w.vec.newLen for vec(f64) — a fresh N-slot (zero-filled) vec. */
  f64VecNewLen: () => number;
  /** %w.vec.push1 for vec(f64) — the unchecked append toArray uses. */
  f64VecPush1: () => number;
  /** The interned `vec(bytes<u8>)` info (arrays.ts) — `Buffer[]`'s own
   * representation, needed by concat/concatLen's list argument. Read-
   * only here (LEN/BUF field access via arrays.ts's exported constants);
   * concat never constructs a vec, only walks one the emitter already
   * built from an array literal or variable. */
  bytesVec: () => VecInfo;
  /** Builds a class-error instance from (className, name, message) and
   * fills the exception cell — emitter.ts's emitSetCellError, which does
   * NOT depend on any per-function walk state (only the `Code` passed
   * in), so it is safe to call while building a STANDALONE interned
   * helper here (the json.ts precedent: throwError sets the cell: the
   * caller in THIS file pushes the function's own dummy result and
   * `return_()`s immediately — mirroring emitUnwind's no-try-stack case
   * by hand, since a standalone helper has no `this.fn.tryStack` to
   * consult). The OUTER caller (emitter.ts's walkExpr, a real function
   * walk) then does the pending-check-and-propagate half via
   * emitPendingCheck after the `call`. `codeLit` is the error's `.code`
   * property (e.g. "ERR_OUT_OF_RANGE") — null for the plain RangeErrors
   * stage A needed, non-null for stage B's Node-coded bounds errors. */
  throwError: (
    c: Code,
    className: string,
    name: string,
    pushMessage: (c: Code) => void,
    codeLit: string | null,
  ) => void;
}

// $bytes struct field indices (private to this file — callers never need
// the raw layout; every access goes through a named helper below).
const STORAGE = 0;
const OFF = 1;
const BLEN = 2;
const BYTES_LEVEL = 3;

export class BytesBuilder {
  private structField: number | null = null;
  private bufField: number | null = null;
  private markable = false;
  private levelLive = false;
  private readonly fns = new Map<string, number>();

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly deps: BytesDeps,
  ) {}

  /** The ONE byte-storage array type, shared by every bytes value of
   * every elem kind (the design doc's forced byte-granular storage). */
  bufType(): number {
    this.bufField ??= this.mb.arrayType("i8", true);
    return this.bufField;
  }

  private bufRefNN(): ValType {
    return { kind: "ref", nullable: false, typeIndex: this.bufType() };
  }

  /** The ONE $bytes struct type, shared by every elem kind — elem kind is
   * static from the IR type and never stored (the design doc's stance).
   * Open (a keyed root) when the program marks Buffers or DataViews on
   * the value (`openForMarks`; bytes-mark.ts subtypes it), else final. */
  bytesType(): number {
    if (this.structField === null) {
      this.structField = this.markable
        ? this.mb.openStructType("bytes", this.bytesFields())
        : this.mb.structType(this.bytesFields());
      // The integrity level starts 0 (extensible): every `struct.new` of
      // $bytes pushes it in code.ts, so no allocation site spells it.
      if (this.levelLive) addZeroTailType(this.structField);
    }
    return this.structField;
  }

  /** $bytes's fields: storage, offset in bytes, length in elements, and
   * (only where `withIntegrityLevel` ran) the integrity level. */
  bytesFields(): FieldType[] {
    return [
      { storage: this.bufRefNN(), mutable: false },
      { storage: I32, mutable: false }, // off, in BYTES from storage start
      { storage: I32, mutable: false }, // len, in ELEMENTS
      ...(this.levelLive ? [{ storage: I32, mutable: true }] : []), // BYTES_LEVEL
    ];
  }

  /** Declare $bytes open, for bytes-mark.ts's marked subtype. Must run
   * before the type is first asked for. */
  openForMarks(): void {
    if (this.structField !== null) throw new Error("emitter bug: $bytes declared before the bytes-mark liveness was known");
    this.markable = true;
  }

  /** Give $bytes its integrity level (GH #382, dyn-typed-integrity.ts):
   * a mutable i32 tail, 0 extensible, 1 not. Only a module that can
   * freeze, seal or preventExtensions a dynamic value (`om.integrity`
   * reachable) has it; elsewhere no typed array can lose its
   * extensibility, and $bytes is unchanged. Must run before the type is
   * first asked for. */
  withIntegrityLevel(): void {
    if (this.structField !== null) throw new Error("emitter bug: $bytes declared before the integrity-level liveness was known");
    this.levelLive = true;
  }

  /** The integrity level's field index in $bytes, or null where it has
   * none. */
  levelField(): number | null {
    return this.levelLive ? BYTES_LEVEL : null;
  }

  bytesRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bytesType() };
  }

  private cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  private esize(elem: BytesElem): number {
    return bytesElemSize(elem);
  }

  /** The extra locals an element READ of `elem` needs past the caller's
   * own: f64 assembles its 8 bytes into one i64 (the undefined-pattern
   * check reads the bits twice). Callers append these to their locals
   * and pass the first one's index as emitWidenElem's BITS64. */
  private widenLocals(elem: BytesElem): ValType[] {
    return elem === "f64" ? [I64] : [];
  }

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
  private emitByteSizeGuard(c: Code, esz: number, pushCountF64: () => void): void {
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
  }

  /** Validates the f64 index in local X is an integer in [0, limit] (the
   * caller pushes the limit — get/set both use len-1, the [0,len) read/
   * write range; bytes never grow, so there is no arrays.ts-style i==len
   * append case). TRAPS otherwise (S003, amended for bytes). Leaves the
   * i32 index in local I. Mirrors arrays.ts's VecBuilder.emitIndexCheck
   * exactly — each builder file is self-contained by house style. */
  private emitIndexCheck(c: Code, X: number, I: number, pushLimitF64: () => void): void {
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
  }

  /** Pushes trunc+relative+clamped i32 from the f64 in local X: negative
   * means len + x, then clamp to [0, len]. ±Infinity clamps too, NaN
   * reads as 0 — ToIntegerOrInfinity, exactly VecBuilder.emitRelIndex
   * (slice/subarray/with/fillElem's shared boundary rule). `LENI` is an
   * i32 local already holding the element length. */
  private emitRelIndex(c: Code, X: number, LENI: number): void {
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
  }

  /** Widens the elem-kind's raw bits (already assembled/read into local
   * BITS for non-u8, or read raw for u8) to f64, pushing the result. For
   * u8, reads directly off (BUFL, ADDR) since no assembly is needed. f64
   * assembles into the i64 local BITS64 (widenLocals) instead of BITS. */
  private emitWidenElem(c: Code, elem: BytesElem, BUFL: number, ADDR: number, BITS: number, BITS64: number): void {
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
  }

  /** Scatters the f64 value in local VAL, JS-coerced, into (BUFL, ADDR)
   * for u8 (one array.set — packed i8 storage auto-truncates the low
   * byte, so ToUint32's pattern IS ToUint8's) or 4 little-endian bytes for
   * the wider kinds (BITS is a scratch i32 local; u32/i32 share
   * %w.toInt32's bit pattern, f32 goes through demote+reinterpret). f64
   * stores the value's own bits, low word then high word, each re-read
   * from VAL, so BITS stays the only scratch. */
  private emitScatterElem(c: Code, elem: BytesElem, VAL: number, BUFL: number, ADDR: number, BITS: number): void {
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
  }

  /** The 4 little-endian bytes of the i32 in local BITS into (BUFL, ADDR +
   * at .. ADDR + at + 3). */
  private emitScatterWord(c: Code, BUFL: number, ADDR: number, at: number, BITS: number): void {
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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  /* ── construction ────────────────────────────────────────────────── */

  /* ── ArrayBuffer values (docs/design/arraybuffer.md) ──────────────
   * An ArrayBuffer IS the storage array every view of it shares: identity
   * is the array's, byteLength its length. */

  /** The ArrayBuffer valtype: the (nullable) storage array ref. */
  abRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bufType() };
  }

  /** %w.ab.new — (f64 n) → ab; ToIndex (NaN→0, truncate) zeroed bytes, or
   * Node's catchable "Invalid array buffer length" RangeError (negative or
   * past 2^53-1). A length past the storage limit traps, the typed-array
   * stance. */
  abNewHelper(): number {
    return this.cached("abNew", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.abRef()]), "%w.ab.new");
      const c = new Code();
      const N = 0, T = 1;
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
      this.deps.throwError(c, "%RangeError", "RangeError", (x) => this.deps.lit(x, "Invalid array buffer length"), null);
      c.refNull(this.bufType());
      c.return_();
      c.end();
      this.emitByteSizeGuard(c, 1, () => c.localGet(T));
      c.localGet(T);
      c.i32TruncF64S();
      c.arrayNewDefault(this.bufType());
      this.mb.setBody(idx, [F64], c.bytes());
      return idx;
    });
  }

  /** %w.ab.ofView — (bytes) → ab: the view's WHOLE storage (view.buffer). */
  abOfViewHelper(): number {
    return this.cached("abOfView", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.abRef()]), "%w.ab.ofView");
      const c = new Code();
      c.localGet(0);
      c.structGet(this.bytesType(), STORAGE);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.ab.asView — (ab) → bytes: a u8 view over the whole storage (off 0,
   * len = the byte length) — the bridge to the u8 helpers (slice). */
  abAsViewHelper(): number {
    return this.cached("abAsView", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.abRef()], [this.bytesRef()]), "%w.ab.asView");
      const c = new Code();
      c.localGet(0);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(0);
      c.arrayLen();
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.ab.byteLength — (ab) → f64. */
  abByteLengthHelper(): number {
    return this.cached("abByteLength", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.abRef()], [F64]), "%w.ab.byteLength");
      const c = new Code();
      c.localGet(0);
      c.arrayLen();
      c.f64ConvertI32U();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.ab.slice — (ab, f64 start, f64 end) → ab: a fresh copy over
   * relative/clamped indices (the u8 slice over the whole storage, whose
   * result owns exactly its bytes). */
  abSliceHelper(): number {
    return this.cached("abSlice", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.abRef(), F64, F64], [this.abRef()]), "%w.ab.slice");
      const c = new Code();
      c.localGet(0);
      c.call(this.abAsViewHelper());
      c.localGet(1);
      c.localGet(2);
      c.call(this.sliceHelper("u8"));
      c.structGet(this.bytesType(), STORAGE);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** Throws Node's RangeError with `msg` built by `push` (and returns a
   * typed dummy of `ret`) — the helpers' common throw arm. */
  private throwRange(c: Code, push: (x: Code) => void, code: string | null, ret: "bytes" | "none"): void {
    this.deps.throwError(c, "%RangeError", "RangeError", push, code);
    if (ret === "bytes") c.refNull(this.bytesType());
    c.return_();
  }

  /** %w.ab.view:<elem> — (ab, f64 offsetArg, i32 hasLength, f64 lengthArg)
   * → bytes: `new <T>(ab, byteOffset?, length?)`, a view sharing ab's
   * storage. V8's InitializeTypedArrayFromArrayBuffer order and messages:
   * ToIndex(offset) ("Start offset <arg> is outside the bounds of the
   * buffer", the ORIGINAL argument's text), offset alignment ("start offset
   * of <T> should be a multiple of <n>"), ToIndex(length) ("Invalid typed
   * array length: <arg>"), then against the buffer: with no length, its
   * byte length must be a multiple of the element size ("byte length of
   * <T> should be a multiple of <n>") and cover the offset (the "Start
   * offset" text over the truncated offset); with one, offset + length *
   * size must fit ("Invalid typed array length: <length>"). An omitted
   * offset arrives as 0 (ToIndex(undefined)). */
  abViewHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    const cls = bytesElemCtorName(elem);
    return this.cached(`abView:${elem}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.abRef(), F64, I32, F64], [this.bytesRef()]), `%w.ab.view:${elem}`);
      const c = new Code();
      const AB = 0, OFFA = 1, HASLEN = 2, LENA = 3, OFF = 4, LEN = 5, BUFLEN = 6;
      const toIndex = (arg: number, into: number): void => {
        c.localGet(arg);
        c.localGet(arg);
        c.f64Ne();
        c.ifResult(F64);
        c.f64Const(0);
        c.else_();
        c.localGet(arg);
        c.f64Trunc();
        c.end();
        c.localSet(into);
      };
      const outOfIndex = (v: number): void => {
        c.localGet(v);
        c.f64Const(0);
        c.f64Lt();
        c.localGet(v);
        c.f64Const(9007199254740991);
        c.f64Gt();
        c.i32Or();
      };
      const startOffsetMsg = (v: number) => (x: Code): void => {
        this.deps.lit(x, "Start offset ");
        x.localGet(v);
        x.call(this.deps.f64ToStr());
        x.call(this.deps.concat());
        this.deps.lit(x, " is outside the bounds of the buffer");
        x.call(this.deps.concat());
      };
      const lengthMsg = (v: number) => (x: Code): void => {
        this.deps.lit(x, "Invalid typed array length: ");
        x.localGet(v);
        x.call(this.deps.f64ToStr());
        x.call(this.deps.concat());
      };
      const notMultiple = (v: number): void => {
        c.localGet(v);
        c.localGet(v);
        c.f64Const(esz);
        c.f64Div();
        c.f64Floor();
        c.f64Const(esz);
        c.f64Mul();
        c.f64Ne();
      };
      toIndex(OFFA, OFF);
      outOfIndex(OFF);
      c.ifVoid();
      this.throwRange(c, startOffsetMsg(OFFA), null, "bytes");
      c.end();
      if (esz > 1) {
        notMultiple(OFF);
        c.ifVoid();
        this.throwRange(c, (x) => this.deps.lit(x, `start offset of ${cls} should be a multiple of ${esz}`), null, "bytes");
        c.end();
      }
      c.localGet(HASLEN);
      c.ifVoid();
      toIndex(LENA, LEN);
      outOfIndex(LEN);
      c.ifVoid();
      this.throwRange(c, lengthMsg(LENA), null, "bytes");
      c.end();
      c.end();
      c.localGet(AB);
      c.arrayLen();
      c.f64ConvertI32U();
      c.localSet(BUFLEN);
      c.localGet(HASLEN);
      c.ifVoid();
      {
        c.localGet(OFF);
        c.localGet(LEN);
        c.f64Const(esz);
        c.f64Mul();
        c.f64Add();
        c.localGet(BUFLEN);
        c.f64Gt();
        c.ifVoid();
        this.throwRange(c, lengthMsg(LEN), null, "bytes");
        c.end();
      }
      c.else_();
      {
        if (esz > 1) {
          notMultiple(BUFLEN);
          c.ifVoid();
          this.throwRange(c, (x) => this.deps.lit(x, `byte length of ${cls} should be a multiple of ${esz}`), null, "bytes");
          c.end();
        }
        c.localGet(BUFLEN);
        c.localGet(OFF);
        c.f64Lt();
        c.ifVoid();
        this.throwRange(c, startOffsetMsg(OFF), null, "bytes");
        c.end();
        c.localGet(BUFLEN);
        c.localGet(OFF);
        c.f64Sub();
        c.f64Const(esz);
        c.f64Div();
        c.localSet(LEN);
      }
      c.end();
      c.localGet(AB);
      c.refAsNonNull();
      c.localGet(OFF);
      c.i32TruncF64U();
      c.localGet(LEN);
      c.i32TruncF64U();
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [F64, F64, F64], c.bytes());
      return idx;
    });
  }

  /** %w.ab.bufferFrom — (ab, f64 offsetArg, i32 hasLength, f64 lengthArg)
   * → bytes<u8>: `Buffer.from(ab, byteOffset?, length?)`, Node's
   * fromArrayBuffer — a NaN offset reads 0; an offset past the buffer is
   * ERR_BUFFER_OUT_OF_BOUNDS "offset"; a length that is not positive reads
   * 0, one past what remains is ERR_BUFFER_OUT_OF_BOUNDS "length" — then
   * the Uint8Array construction over those numbers (V8's own checks). */
  abBufferFromHelper(): number {
    return this.cached("abBufferFrom", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.abRef(), F64, I32, F64], [this.bytesRef()]), "%w.ab.bufferFrom");
      const c = new Code();
      const AB = 0, OFFA = 1, HASLEN = 2, LENA = 3, OFF = 4, MAX = 5, LEN = 6;
      const oob = (what: string): void =>
        this.throwRange(c, (x) => this.deps.lit(x, `"${what}" is outside of buffer bounds`), "ERR_BUFFER_OUT_OF_BOUNDS", "bytes");
      c.localGet(OFFA);
      c.localGet(OFFA);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(OFFA);
      c.end();
      c.localSet(OFF);
      c.localGet(AB);
      c.arrayLen();
      c.f64ConvertI32U();
      c.localGet(OFF);
      c.f64Sub();
      c.localSet(MAX);
      c.localGet(MAX);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      oob("offset");
      c.end();
      c.localGet(HASLEN);
      c.ifResult(F64);
      {
        c.localGet(LENA);
        c.f64Const(0);
        c.f64Gt();
        c.ifResult(F64);
        {
          c.localGet(LENA);
          c.localGet(MAX);
          c.f64Gt();
          c.ifVoid();
          oob("length");
          c.end();
          c.localGet(LENA);
        }
        c.else_();
        c.f64Const(0);
        c.end();
      }
      c.else_();
      c.localGet(MAX);
      c.end();
      c.localSet(LEN);
      c.localGet(AB);
      c.localGet(OFF);
      c.i32Const(1);
      c.localGet(LEN);
      c.call(this.abViewHelper("u8"));
      this.mb.setBody(idx, [F64, F64, F64], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.new:<elem> — (f64 n) → bytes; ToIndex (NaN→0, truncate) a
   * zero-filled buffer, or Node's catchable "Invalid typed array length:
   * N" RangeError (N is the ORIGINAL argument's ToString — measured
   * against Node directly: `new Uint8Array(-1.5)` reads "...length: -1.5",
   * NOT the truncated "-1" scr_bytes.c's message would render; see the
   * stage-A report for the C-runtime-vs-Node correction). */
  newLen(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`newLen:${elem}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.bytesRef()]), `%w.bytes.new:${elem}`);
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
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [F64, I32, this.bufRefNN()], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.fromArrLit:<elem> — (vec(f64)) → bytes; a per-element
   * coerced copy (`new Uint8Array([1, 2.7, -1, 256])`). */
  fromArrLit(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`fromArrLit:${elem}`, () => {
      const vinfo = this.deps.f64Vec();
      const vref: ValType = { kind: "ref", nullable: true, typeIndex: vinfo.struct };
      const idx = this.mb.declareFunc(this.mb.funcType([vref], [this.bytesRef()]), `%w.bytes.fromArrLit:${elem}`);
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
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32, I32, F64], c.bytes());
      return idx;
    });
  }

  /* ── views / copies ──────────────────────────────────────────────── */

  /** %w.bytes.slice:<elem> — (bytes, f64 start, f64 end) → bytes; a fresh
   * COPY over relative/clamped indices (TypedArray.prototype.slice; also
   * bytesNew's same-elem-copy source form, called with (0, length)). */
  sliceHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`slice:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [this.bytesRef()]),
        `%w.bytes.slice:${elem}`,
      );
      const c = new Code();
      const V = 0, A = 1, B = 2, LENI = 3, S = 4, E = 5, CNT = 6, OUTBUF = 7;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      this.emitRelIndex(c, A, LENI);
      c.localSet(S);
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
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [I32, I32, I32, I32, this.bufRefNN()], c.bytes());
      return idx;
    });
  }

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
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
      return idx;
    });
  }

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
  }

  /** %w.bytes.setFromArray:<elem> — (dst, src vec(f64), f64 offset) → ();
   * `dst.set(numbers, offset?)`, built in typedarrays-set-array.ts. */
  setFromArrayHelper(elem: BytesElem): number {
    return this.cached(`setFromArray:${elem}`, () =>
      buildSetFromArray(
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
          scatter: (c, VAL, BUFL, ADDR, BITS) => this.emitScatterElem(c, elem, VAL, BUFL, ADDR, BITS),
        },
        elem,
      ),
    );
  }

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
  }

  /** %w.bytes.join:<elem> — (bytes, str sep) → str; Array.prototype.join
   * over the elements' Number ToString (Uint8Array.prototype.join, u8-
   * only at the lowering — this file stays generic like everything
   * else). Mirrors VecBuilder.join's f64-element arm (board #291's
   * measure-then-copy shape, which board #317 brought here: this body
   * still accumulated with one %w.concat per element, quadratic in the
   * element count), reading bytes storage directly instead of a vec
   * buffer. Pass 1 formats each element once into PARTS and sums the
   * lengths; pass 2 copies separators and parts into one fresh array. */
  joinHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`join:${elem}`, () => {
      const strRefT = this.deps.strRef();
      const strT = this.deps.strType();
      const partsType = this.mb.arrayType(strRefT, true);
      const partsRefT: ValType = { kind: "ref", nullable: true, typeIndex: partsType };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), strRefT], [strRefT]),
        `%w.bytes.join:${elem}`,
      );
      const c = new Code();
      const V = 0, SEP = 1, LENI = 2, I = 3, ACC = 4, BUFL = 5, ADDR = 6, BITS = 7;
      const TOT = 8, POS = 9, PARTS = 10, S = 11;
      const forEach = (body: () => void): void => {
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LENI);
        c.i32GeS();
        c.brIf(1);
        body();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      };
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(LENI);
      c.arrayNewDefault(partsType);
      c.localSet(PARTS);
      // separators: (n - 1) * |sep| when n > 0
      c.localGet(LENI);
      c.ifResult(I32);
      c.localGet(LENI);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(SEP);
      c.arrayLen();
      c.i32Mul();
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(TOT);
      forEach(() => {
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        if (esz > 1) {
          c.i32Const(esz);
          c.i32Mul();
        }
        c.i32Add();
        c.localSet(ADDR);
        this.emitWidenElem(c, elem, BUFL, ADDR, BITS, S + 1);
        c.call(this.deps.f64ToStr());
        c.localSet(S);
        c.localGet(PARTS);
        c.localGet(I);
        c.localGet(S);
        c.arraySet(partsType);
        c.localGet(S);
        c.arrayLen();
        c.localGet(TOT);
        c.i32Add();
        c.localSet(TOT);
      });
      c.localGet(TOT);
      c.arrayNewDefault(strT);
      c.localSet(ACC);
      c.i32Const(0);
      c.localSet(POS);
      const copyIn = (pushSrc: () => void): void => {
        c.localGet(ACC);
        c.localGet(POS);
        pushSrc();
        c.i32Const(0);
        pushSrc();
        c.arrayLen();
        c.arrayCopy(strT, strT);
        c.localGet(POS);
        pushSrc();
        c.arrayLen();
        c.i32Add();
        c.localSet(POS);
      };
      forEach(() => {
        c.localGet(I);
        c.ifVoid();
        copyIn(() => c.localGet(SEP));
        c.end();
        c.localGet(PARTS);
        c.localGet(I);
        c.arrayGet(partsType);
        c.localSet(S);
        copyIn(() => c.localGet(S));
      });
      c.localGet(ACC);
      this.mb.setBody(
        idx,
        [I32, I32, strRefT, this.bufRefNN(), I32, I32, I32, I32, partsRefT, strRefT, ...this.widenLocals(elem)],
        c.bytes(),
      );
      return idx;
    });
  }

  /** %w.bytes.with:<elem> — (bytes, f64 index, f64 value) → bytes; a
   * fresh copy with one element replaced. THROWS Node's constant "Invalid
   * typed array index" RangeError (measured: no dynamic parts) on an
   * out-of-range relative index. u8-only at the lowering. */
  withHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`with:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [this.bytesRef()]),
        `%w.bytes.with:${elem}`,
      );
      const c = new Code();
      const V = 0, IDX = 1, VAL = 2, LENI = 3, REL = 4, ACTUAL = 5, OUTBUF = 6, ADDR = 7, BITS = 8;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(IDX);
      c.localGet(IDX);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(IDX);
      c.f64Trunc();
      c.end();
      c.localSet(REL);
      c.localGet(REL);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localGet(REL);
      c.f64Add();
      c.localSet(REL);
      c.end();
      c.localGet(REL);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(REL);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Ge();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => this.deps.lit(x, "Invalid typed array index"),
        null,
      );
      c.refNull(this.bytesType());
      c.return_();
      c.end();
      c.localGet(REL);
      c.i32TruncF64S();
      c.localSet(ACTUAL);
      c.localGet(LENI);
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
      c.localGet(LENI);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(ACTUAL);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.localSet(ADDR);
      this.emitScatterElem(c, elem, VAL, OUTBUF, ADDR, BITS);
      c.localGet(OUTBUF);
      c.i32Const(0);
      c.localGet(LENI);
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.toReversed:<elem> — (bytes) → bytes; a fresh reversed copy. */
  toReversedHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`toReversed:${elem}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.bytesRef()]), `%w.bytes.toReversed:${elem}`);
      const c = new Code();
      const V = 0, LENI = 1, OUTBUF = 2, I = 3, SRCADDR = 4, DSTADDR = 5, BUFL = 6;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayNewDefault(this.bufType());
      c.localSet(OUTBUF);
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
      c.localGet(LENI);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localSet(SRCADDR);
      c.localGet(I);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.localSet(DSTADDR);
      for (let k = 0; k < esz; k++) {
        c.localGet(OUTBUF);
        c.localGet(DSTADDR);
        if (k > 0) {
          c.i32Const(k);
          c.i32Add();
        }
        c.localGet(BUFL);
        c.localGet(SRCADDR);
        if (k > 0) {
          c.i32Const(k);
          c.i32Add();
        }
        c.arrayGetU(this.bufType());
        c.arraySet(this.bufType());
      }
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUTBUF);
      c.i32Const(0);
      c.localGet(LENI);
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32, I32, this.bufRefNN()], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.fillElem:<elem> — (bytes, f64 value, f64 start, f64 end) →
   * bytes (the RECEIVER — chaining, identity-preserving); TypedArray.
   * prototype.fill on NON-u8 receivers: per-element coercion, slice-
   * clamped relative indices, NEVER throws (u8 keeps the separate,
   * throwing Buffer fill family — deferred, see the header note). */
  fillElemHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`fillElem:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64, F64], [this.bytesRef()]),
        `%w.bytes.fillElem:${elem}`,
      );
      const c = new Code();
      const V = 0, VAL = 1, A = 2, B = 3, LENI = 4, S = 5, E = 6, BUFL = 7, I = 8, ADDR = 9, BITS = 10;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      this.emitRelIndex(c, A, LENI);
      c.localSet(S);
      this.emitRelIndex(c, B, LENI);
      c.localSet(E);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(S);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(E);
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
      this.emitScatterElem(c, elem, VAL, BUFL, ADDR, BITS);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, I32, this.bufRefNN(), I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /* ── comparison (u8 only; the design-doc-scoped subset) ─────────────── */

  /** %w.bytes.equals — (a, b) → i32 bool; length + byte content, never
   * throws. u8-only at the lowering (the Buffer surface). */
  equalsHelper(): number {
    return this.cached("equals", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), this.bytesRef()], [I32]), "%w.bytes.equals");
      const c = new Code();
      const A = 0, B = 1, LENI = 2, BUFA = 3, BUFB = 4, I = 5;
      c.localGet(A);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localGet(LENI);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(A);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFA);
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFB);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LENI);
      c.i32GeS();
      c.brIf(1);
      c.localGet(BUFA);
      c.localGet(A);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.localGet(BUFB);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32, this.bufRefNN(), this.bufRefNN(), I32], c.bytes());
      return idx;
    });
  }

  /* ── numeric bounds/error rendering (scr_bytes.c:1282-1389) — shared by
   * readNum/writeNum's bounds errors AND validateOff's ladder (board #149,
   * ~line 2286: compareBuf/fill/fillNum/copy/writeStr's own offset checks);
   * built once, here, since both need Node's ERR_OUT_OF_RANGE "Received"
   * rendering. ───────────────────────────────────────────────────────── */

  /** %w.bytes.numReceived — (f64) → str; Node's ERR_OUT_OF_RANGE "Received"
   * rendering (scr_num_received): the plain Number.toString() form, UNLESS
   * the value is a finite integer with |v| > 2^32, in which case Node's
   * addNumericalSeparator walks the STRING in groups of 3 from the RIGHT
   * (underscore-joined) — a blind string walk, not a semantic one, so it
   * lands inside an exponent's digits exactly where the group boundary
   * falls: measured directly against Node 24.18, `1e21` renders as
   * `Received 1e_+21` and `1e300` as `Received 1e+_300` (this function's
   * algorithm hand-traced against both and matches exactly — `head` walks
   * back from the string's end in threes with no awareness of what
   * character it lands on). */
  numReceivedHelper(): number {
    return this.cached("numReceived", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.strRefN()]), "%w.bytes.numReceived");
      const c = new Code();
      const V = 0, PLAIN = 1, N = 2, START = 3, HEAD = 4, ACC = 5, P = 6;
      c.localGet(V);
      c.call(this.deps.f64ToStr());
      c.localSet(PLAIN);
      c.localGet(PLAIN);
      c.arrayLen();
      c.localSet(N);
      // condition = isfinite(v) && trunc(v)==v && abs(v) > 2^32
      c.localGet(V);
      c.localGet(V);
      c.f64Eq(); // not NaN
      c.localGet(V);
      c.f64Const(Infinity);
      c.f64Eq();
      c.i32Eqz(); // not +Infinity
      c.i32And();
      c.localGet(V);
      c.f64Const(-Infinity);
      c.f64Eq();
      c.i32Eqz(); // not -Infinity
      c.i32And();
      c.localGet(V);
      c.f64Trunc();
      c.localGet(V);
      c.f64Eq(); // is an integer
      c.i32And();
      c.localGet(V);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(F64);
      c.localGet(V);
      c.f64Neg();
      c.else_();
      c.localGet(V);
      c.end();
      c.f64Const(4294967296);
      c.f64Gt(); // abs(v) > 2^32
      c.i32And();
      c.i32Eqz(); // NEGATED: true when the grouping does NOT apply
      c.ifVoid();
      c.localGet(PLAIN);
      c.return_();
      c.end();
      // START = (plain[0] == '-') ? 1 : 0
      c.localGet(PLAIN);
      c.i32Const(0);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x2d);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(START);
      // while (head >= start + 4) head -= 3;
      c.localGet(N);
      c.localSet(HEAD);
      c.block();
      c.loop();
      c.localGet(HEAD);
      c.localGet(START);
      c.i32Const(4);
      c.i32Add();
      c.i32GeS();
      c.i32Eqz();
      c.brIf(1);
      c.localGet(HEAD);
      c.i32Const(3);
      c.i32Sub();
      c.localSet(HEAD);
      c.br(0);
      c.end();
      c.end();
      // acc = plain[0..head)
      c.localGet(PLAIN);
      c.f64Const(0);
      c.localGet(HEAD);
      c.f64ConvertI32S();
      c.call(this.deps.strSlice());
      c.localSet(ACC);
      c.localGet(HEAD);
      c.localSet(P);
      c.block();
      c.loop();
      c.localGet(P);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(ACC);
      this.deps.lit(c, "_");
      c.call(this.deps.concat());
      c.localSet(ACC);
      c.localGet(ACC);
      c.localGet(PLAIN);
      c.localGet(P);
      c.f64ConvertI32S();
      c.localGet(P);
      c.i32Const(3);
      c.i32Add();
      c.f64ConvertI32S();
      c.call(this.deps.strSlice());
      c.call(this.deps.concat());
      c.localSet(ACC);
      c.localGet(P);
      c.i32Const(3);
      c.i32Add();
      c.localSet(P);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ACC);
      this.mb.setBody(idx, [this.strRefN(), I32, I32, I32, this.strRefN(), I32], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.boundsErrorOffset — (f64 value, f64 cap) → (); the shared
   * tail of scr_bytes_rw_check's failure (scr_bytes_bounds_error with
   * `type` always "offset" — readNum/writeNum's own call shape; the
   * `type` = "byteLength" arm scr_bytes_read_var/write_var use is
   * follow-up work for the variable-width family). VOID — sets the
   * exception cell and returns; the CALLER pushes its own dummy result
   * and `return_()`s immediately after, the json.ts throwEnd() pattern. */
  private boundsErrorHelper(): number {
    return this.cached("boundsErrorOffset", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64, F64], []), "%w.bytes.boundsErrorOffset");
      const c = new Code();
      const VALUE = 0, CAP = 1;
      c.localGet(VALUE);
      c.f64Trunc();
      c.localGet(VALUE);
      c.f64Ne();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, 'The value of "offset" is out of range. It must be an integer. Received ');
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.return_();
      }
      c.end();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => this.deps.lit(x, "Attempt to access memory outside buffer bounds"),
          "ERR_BUFFER_OUT_OF_BOUNDS",
        );
        c.return_();
      }
      c.end();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => {
          this.deps.lit(x, 'The value of "offset" is out of range. It must be >= 0 and <= ');
          x.localGet(CAP);
          x.call(this.deps.f64ToStr());
          x.call(this.deps.concat());
          this.deps.lit(x, ". Received ");
          x.call(this.deps.concat());
          x.localGet(VALUE);
          x.call(this.numReceivedHelper());
          x.call(this.deps.concat());
        },
        "ERR_OUT_OF_RANGE",
      );
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** LE/BE-aware byte assembly (widths 1/2/4 — the integer readNum/
   * writeNum family; f32/f64 are follow-up work, see readNumHelper's own
   * note). Mirrors scr_bytes_read_num's loop exactly: output bit-position
   * `i` reads from byte `le ? i : width-1-i`, shifted left by `8*i`. */
  private emitAssembleI32(c: Code, BUFL: number, ADDR: number, width: number, le: boolean, BITS: number): void {
    c.i32Const(0);
    c.localSet(BITS);
    for (let i = 0; i < width; i++) {
      const bytePos = le ? i : width - 1 - i;
      c.localGet(BITS);
      c.localGet(BUFL);
      c.localGet(ADDR);
      if (bytePos > 0) {
        c.i32Const(bytePos);
        c.i32Add();
      }
      c.arrayGetU(this.bufType());
      if (i > 0) {
        c.i32Const(8 * i);
        c.i32Shl();
      }
      c.i32Or();
      c.localSet(BITS);
    }
  }

  /** The scatter twin of emitAssembleI32 — mirrors scr_bytes_write_num's
   * loop: byte `le ? i : width-1-i` gets `(bits >> 8*i)` (array.set on
   * packed i8 storage auto-truncates to the low byte, so no explicit
   * `& 0xFF` is needed, exactly the element-write precedent from stage A). */
  private emitScatterI32(c: Code, BUFL: number, ADDR: number, width: number, le: boolean, BITS: number): void {
    for (let i = 0; i < width; i++) {
      const bytePos = le ? i : width - 1 - i;
      c.localGet(BUFL);
      c.localGet(ADDR);
      if (bytePos > 0) {
        c.i32Const(bytePos);
        c.i32Add();
      }
      c.localGet(BITS);
      if (i > 0) {
        c.i32Const(8 * i);
        c.i32ShrU();
      }
      c.arraySet(this.bufType());
    }
  }

  /** The fixed-width INTEGER readNum/writeNum kind tokens → (width,
   * signed, littleEndian). f32/f64 kinds throw here deliberately —
   * readNumHelper/writeNumHelper never reach this for them (the emitter
   * gates those kinds to a named refusal before calling in, since they
   * need i64/f32-reinterpret machinery this stage doesn't build yet). */
  private parseIntNumKind(kind: string): { width: number; signed: boolean; le: boolean } {
    if (kind === "u8") return { width: 1, signed: false, le: true };
    if (kind === "i8") return { width: 1, signed: true, le: true };
    const le = kind.endsWith("le");
    const rest = kind.slice(0, kind.length - 2);
    if (rest === "u16") return { width: 2, signed: false, le };
    if (rest === "i16") return { width: 2, signed: true, le };
    if (rest === "u32") return { width: 4, signed: false, le };
    if (rest === "i32") return { width: 4, signed: true, le };
    throw new Error(`typedarrays.ts bug: readNum/writeNum kind '${kind}' reached parseIntNumKind unguarded`);
  }

  /** %w.bytes.readNum:<kind> — (bytes<u8>, f64 offset) → f64; the fixed-
   * width integer read family (scr_bytes_read_num, scr_bytes_rw_check).
   * f32/f64 kinds are NOT built by this method — see parseIntNumKind. */
  readNumHelper(kind: string): number {
    const { width, signed, le } = this.parseIntNumKind(kind);
    return this.cached(`readNum:${kind}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64], [F64]), `%w.bytes.readNum:${kind}`);
      const c = new Code();
      const V = 0, OFFSET = 1, LENI = 2, CAP = 3, ADDR = 4, BUFL = 5, BITS = 6;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Const(width);
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(OFFSET);
      c.f64Trunc();
      c.localGet(OFFSET);
      c.f64Ne();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.localGet(CAP);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(CAP);
        c.call(this.boundsErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      this.emitAssembleI32(c, BUFL, ADDR, width, le, BITS);
      if (signed && width < 4) {
        // emitAssembleI32 zero-extends (arrayGetU) — correct for unsigned
        // reads, but a signed narrow read needs the sign bit propagated
        // across the full i32 before f64ConvertI32S: shift the value bit
        // up to bit 31, then arithmetic-shift back down (sign-extending).
        c.localGet(BITS);
        c.i32Const(32 - 8 * width);
        c.i32Shl();
        c.i32Const(32 - 8 * width);
        c.i32ShrS();
        c.localSet(BITS);
      }
      c.localGet(BITS);
      if (signed) c.f64ConvertI32S();
      else c.f64ConvertI32U();
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.writeNum:<kind> — (bytes<u8>, f64 value, f64 offset) → f64
   * (offset + width); the fixed-width integer write family
   * (scr_bytes_write_num, scr_bytes_check_int + scr_bytes_rw_check).
   * Value-range validates FIRST, against the RAW (untruncated) value —
   * Node's actual check order, confirmed by direct measurement across all
   * 10 kinds (see wasm-emitter.test.ts's "writeNum — fractional/NaN/
   * Infinity" test): `writeUInt8(-0.5)` THROWS even though truncating
   * toward zero would land in range at 0, and `writeUInt8(255.5)` THROWS
   * for the same reason on the high side — this is a magnitude check on
   * the value as received, not an integer-ness check, and not a
   * check-after-truncate. A value that passes but is fractional or NaN
   * truncates/zeros silently (NaN passes the range gate since every NaN
   * comparison is false, then writes zero) — which `%w.toInt32` already
   * implements (ECMA ToInt32/ToUint32's shared NaN→0/trunc/mod-2^32), so
   * the value→bits step is exactly ONE call, reused from stage A. */
  writeNumHelper(kind: string): number {
    const { width, signed, le } = this.parseIntNumKind(kind);
    const max = signed ? 2 ** (8 * width - 1) - 1 : 2 ** (8 * width) - 1;
    const min = signed ? -(2 ** (8 * width - 1)) : 0;
    return this.cached(`writeNum:${kind}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [F64]),
        `%w.bytes.writeNum:${kind}`,
      );
      const c = new Code();
      const V = 0, VALUE = 1, OFFSET = 2, LENI = 3, CAP = 4, ADDR = 5, BUFL = 6, BITS = 7;
      c.localGet(VALUE);
      c.f64Const(max);
      c.f64Gt();
      c.localGet(VALUE);
      c.f64Const(min);
      c.f64Lt();
      c.i32Or();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(
              x,
              `The value of "value" is out of range. It must be >= ${String(min)} and <= ${String(max)}. Received `,
            );
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Const(width);
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(OFFSET);
      c.f64Trunc();
      c.localGet(OFFSET);
      c.f64Ne();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.localGet(CAP);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(CAP);
        c.call(this.boundsErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(VALUE);
      c.call(this.deps.toInt32());
      c.localSet(BITS);
      this.emitScatterI32(c, BUFL, ADDR, width, le, BITS);
      c.localGet(OFFSET);
      c.f64Const(width);
      c.f64Add();
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32], c.bytes());
      return idx;
    });
  }

  /* ── round B4: the float numeric kinds (f32be/f32le/f64be/f64le) and
   * readNumVar/writeNumVar. Measured directly against Node before
   * porting anything (this increment's C-reference prose has been wrong
   * three times already): floats have NO [min,max] gate on write —
   * `writeFloatBE(Infinity)` and `writeFloatBE(1e300)` (too large to
   * represent in f32) both succeed, storing the natural IEEE754 result
   * (Infinity's bit pattern either way — narrowing an out-of-range f64
   * to f32 rounds to ±Infinity, the same rule `Float32Array` element
   * coercion already uses). `writeDoubleBE` is a pure bit-exact
   * passthrough — no NaN canonicalization at all: a hand-built NaN with
   * a custom payload, or even a SIGNALING NaN (quiet bit clear), comes
   * back out with the identical byte pattern (measured via
   * `writeDoubleBE`/readback of a NaN built through `Buffer.
   * readDoubleBE` on a hand-assembled byte string). `writeFloatBE`
   * narrows an f64 input to f32 first (JS numbers are always f64), which
   * DOES quiet a signaling NaN — but that happens during the SAME
   * f64->f32 narrowing conversion `Float32Array` element writes already
   * perform, so f32DemoteF64/f64PromoteF32 (stage A, code.ts) are reused
   * as-is here rather than re-derived. */
  private parseFloatNumKind(kind: string): { width: number; le: boolean } {
    if (kind === "f32be") return { width: 4, le: false };
    if (kind === "f32le") return { width: 4, le: true };
    if (kind === "f64be") return { width: 8, le: false };
    if (kind === "f64le") return { width: 8, le: true };
    throw new Error(`typedarrays.ts bug: readNum/writeNum kind '${kind}' reached parseFloatNumKind unguarded`);
  }

  /** LE/BE-aware 8-byte assembly into an i64 — the f64 twin of
   * emitAssembleI32, same byte-position formula, i64 arithmetic. */
  private emitAssembleI64(c: Code, BUFL: number, ADDR: number, width: number, le: boolean, BITS: number): void {
    c.i64Const(0n);
    c.localSet(BITS);
    for (let i = 0; i < width; i++) {
      const bytePos = le ? i : width - 1 - i;
      c.localGet(BITS);
      c.localGet(BUFL);
      c.localGet(ADDR);
      if (bytePos > 0) {
        c.i32Const(bytePos);
        c.i32Add();
      }
      c.arrayGetU(this.bufType());
      c.i64ExtendI32U();
      if (i > 0) {
        c.i64Const(BigInt(8 * i));
        c.i64Shl();
      }
      c.i64Or();
      c.localSet(BITS);
    }
  }

  /** The scatter twin of emitAssembleI64 — mirrors emitScatterI32, i64
   * arithmetic, `i32.wrap_i64` before each `array.set` (packed i8
   * storage takes the low byte, same as the i32 family — no explicit
   * `& 0xFF` needed there either). */
  private emitScatterI64(c: Code, BUFL: number, ADDR: number, width: number, le: boolean, BITS: number): void {
    for (let i = 0; i < width; i++) {
      const bytePos = le ? i : width - 1 - i;
      c.localGet(BUFL);
      c.localGet(ADDR);
      if (bytePos > 0) {
        c.i32Const(bytePos);
        c.i32Add();
      }
      c.localGet(BITS);
      if (i > 0) {
        c.i64Const(BigInt(8 * i));
        c.i64ShrU();
      }
      c.i32WrapI64();
      c.arraySet(this.bufType());
    }
  }

  /** %w.bytes.readNum:<f32be|f32le|f64be|f64le> — (bytes<u8>, f64 offset)
   * → f64; the SAME offset-bounds ladder as the integer family
   * (boundsErrorHelper), width-aware. f32: assemble 4 bytes (unsigned —
   * bits, not a value), `f32.reinterpret_i32` then `f64.promote_f32`
   * (stage A's element-read primitives, reused). f64: assemble 8 bytes
   * into an i64, `f64.reinterpret_i64` — no widening step needed, the
   * bytes ARE an f64 already. */
  readNumFloatHelper(kind: string, bits = false): number {
    const { width, le } = this.parseFloatNumKind(kind);
    // `bits`: the 8 bytes as a raw i64 (BigInt's readBig(U)Int64 —
    // every pattern, the undefined one included, is a value there)
    const tag = bits ? "readBits" : "readNum";
    return this.cached(`${tag}:${kind}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64], [bits ? I64 : F64]), `%w.bytes.${tag}:${kind}`);
      const c = new Code();
      const V = 0, OFFSET = 1;
      const LENI = 2, CAP = 3, ADDR = 4, BUFL = 5, BITS32 = 6, BITS64 = 7;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Const(width);
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(OFFSET);
      c.f64Trunc();
      c.localGet(OFFSET);
      c.f64Ne();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.localGet(CAP);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(CAP);
        c.call(this.boundsErrorHelper());
        if (bits) c.i64Const(0n);
        else c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      if (width === 4) {
        this.emitAssembleI32(c, BUFL, ADDR, 4, le, BITS32);
        c.localGet(BITS32);
        c.f32ReinterpretI32();
        c.f64PromoteF32();
      } else if (bits) {
        this.emitAssembleI64(c, BUFL, ADDR, 8, le, BITS64);
        c.localGet(BITS64);
      } else {
        this.emitAssembleI64(c, BUFL, ADDR, 8, le, BITS64);
        emitNotUndefBits(c, BITS64);
        c.localGet(BITS64);
        c.f64ReinterpretI64();
      }
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32, I64], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.writeNum:<f32be|f32le|f64be|f64le> — (bytes<u8>, f64 value,
   * f64 offset) → f64 (offset + width); the SAME offset-bounds ladder as
   * the integer family, but NO value-range check — floats accept every
   * f64 input, including +/-Infinity and NaN (measured, see the section
   * header). f32: `f64.demote_f32`... `f32.demote_f64` (narrows,
   * Float32Array's own coercion) then `i32.reinterpret_f32`, scatter 4
   * bytes. f64: `i64.reinterpret_f64` directly (bit-exact, no narrowing
   * possible or needed), scatter 8 bytes. Bit-exact passthrough, NaN
   * included — no write-side canonicalization here (SEMANTICS.md S036:
   * NaN provenance is handled at the FOLDING boundary in the emitter,
   * not here — a runtime-computed NaN's bit pattern is whatever the
   * toolchain produces, on this tier exactly as on Node's own runtime,
   * so passing it through unchanged is the Node-exact answer). */
  writeNumFloatHelper(kind: string, bits = false): number {
    const { width, le } = this.parseFloatNumKind(kind);
    // `bits`: the value is a raw i64 (BigInt's writeBig(U)Int64)
    const tag = bits ? "writeBits" : "writeNum";
    return this.cached(`${tag}:${kind}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), bits ? I64 : F64, F64], [F64]),
        `%w.bytes.${tag}:${kind}`,
      );
      const c = new Code();
      const V = 0, VALUE = 1, OFFSET = 2;
      const LENI = 3, CAP = 4, ADDR = 5, BUFL = 6, BITS32 = 7, BITS64 = 8;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Const(width);
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(OFFSET);
      c.f64Trunc();
      c.localGet(OFFSET);
      c.f64Ne();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.localGet(CAP);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(CAP);
        c.call(this.boundsErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      if (width === 4) {
        c.localGet(VALUE);
        if (!bits) c.canonNaN();
        c.f32DemoteF64();
        c.i32ReinterpretF32();
        c.localSet(BITS32);
        this.emitScatterI32(c, BUFL, ADDR, 4, le, BITS32);
      } else {
        c.localGet(VALUE);
        if (!bits) {
          c.canonNaN();
          c.i64ReinterpretF64();
        }
        c.localSet(BITS64);
        this.emitScatterI64(c, BUFL, ADDR, 8, le, BITS64);
      }
      c.localGet(OFFSET);
      c.f64Const(width);
      c.f64Add();
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32, I64], c.bytes());
      return idx;
    });
  }

  /* ── round B2, slice 1: swap16/32/64 and the indexOf/lastIndexOf/
   * includes(+Num) search family (scr_bytes.c:1032-1162). Neither group
   * needs validateOffHelper (search never throws; swap's only failure is
   * a constant-message length check) — the substrate-sharing methods
   * (compareBuf/fill/fillNum/fillStr/copy/writeStr) are ALL BUILT, further
   * below in this file (board #149, INC-26 B1), sharing validateOff's
   * ladder. ─────────────────────────────────────────────────────────── */

  /** %w.bytes.swap:<width> — (bytes<u8>) → bytes<u8>; in-place group
   * reversal, chains (returns the SAME ref — no struct.new; the backing
   * array is mutated directly, unlike the copying helpers above). Node's
   * CONSTANT ERR_INVALID_BUFFER_SIZE RangeError when len isn't a multiple
   * of width (measured: "Buffer size must be a multiple of N-bits", N =
   * width*8). */
  swapHelper(width: number): number {
    return this.cached(`swap:${width}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.bytesRef()]), `%w.bytes.swap:${width}`);
      const c = new Code();
      const B = 0;
      const LENI = 1, BUFL = 2, G = 3, I = 4, T = 5, IDXA = 6, IDXB = 7;
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.i32Const(width);
      c.i32RemS();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => this.deps.lit(x, `Buffer size must be a multiple of ${width * 8}-bits`),
          "ERR_INVALID_BUFFER_SIZE",
        );
        c.refNull(this.bytesType());
        c.return_();
      }
      c.end();
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.i32Const(0);
      c.localSet(G);
      c.block();
      c.loop();
      c.localGet(G);
      c.localGet(LENI);
      c.i32GeS();
      c.brIf(1);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(Math.floor(width / 2));
      c.i32GeS();
      c.brIf(1);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(G);
      c.i32Add();
      c.localGet(I);
      c.i32Add();
      c.localSet(IDXA);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(G);
      c.i32Add();
      c.i32Const(width - 1);
      c.i32Add();
      c.localGet(I);
      c.i32Sub();
      c.localSet(IDXB);
      c.localGet(BUFL);
      c.localGet(IDXA);
      c.arrayGetU(this.bufType());
      c.localSet(T);
      c.localGet(BUFL);
      c.localGet(IDXA);
      c.localGet(BUFL);
      c.localGet(IDXB);
      c.arrayGetU(this.bufType());
      c.arraySet(this.bufType());
      c.localGet(BUFL);
      c.localGet(IDXB);
      c.localGet(T);
      c.arraySet(this.bufType());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(G);
      c.i32Const(width);
      c.i32Add();
      c.localSet(G);
      c.br(0);
      c.end();
      c.end();
      c.localGet(B);
      this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.indexOf:<fwd|bwd> — (b, needle, off, align) → f64; the
   * shared search core (scr_bytes_index_of), never throws. `align`==2 is
   * utf16le's even-offset stride; anything else steps by 1. Byte-compare
   * is a hand-rolled inner loop (WasmGC has no memcmp) structured as a
   * nested block/loop: the inner "all NLEN bytes matched" case returns
   * directly (`return_()` works from any nesting depth, unlike `br`,
   * which is why this needs no third branch target), a mismatch `br`s out
   * of the inner block to advance the outer search by `step`. */
  indexOfHelper(fwd: boolean): number {
    return this.cached(`indexOf:${fwd ? "fwd" : "bwd"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), F64, F64], [F64]),
        `%w.bytes.indexOf:${fwd ? "fwd" : "bwd"}`,
      );
      const c = new Code();
      // Push order matches the emitter's arg order (needle, align, then
      // byteOffset — validate.ts's [BYTES_U8, F64, F64] contract), NOT
      // alphabetical/mnemonic order — ALIGN is param 2, BOFF is param 3.
      // BOFF (not OFF) to avoid shadowing the file-scope struct-field
      // constant OFF=1 that structGet(bytesType(), OFF) below still needs.
      const B = 0, NEEDLE = 1, ALIGN = 2, BOFF = 3;
      const LENI = 4, NLEN = 5, STEP = 6, O = 7, START = 8, I = 9, J = 10, BUFL = 11, NBUFL = 12;
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(NEEDLE);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(NLEN);
      c.localGet(ALIGN);
      c.f64Const(2);
      c.f64Eq();
      c.ifResult(I32);
      c.i32Const(2);
      c.else_();
      c.i32Const(1);
      c.end();
      c.localSet(STEP);
      // o = isNaN(off) ? (fwd ? 0 : len) : trunc(off)
      c.localGet(BOFF);
      c.localGet(BOFF);
      c.f64Ne();
      c.ifResult(F64);
      if (fwd) {
        c.f64Const(0);
      } else {
        c.localGet(LENI);
        c.f64ConvertI32S();
      }
      c.else_();
      c.localGet(BOFF);
      c.f64Trunc();
      c.end();
      c.localSet(O);
      // if (o < 0) { o += len; if (o < 0) { !fwd -> return -1; else o = 0; } }
      c.localGet(O);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      {
        c.localGet(O);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.f64Add();
        c.localSet(O);
        c.localGet(O);
        c.f64Const(0);
        c.f64Lt();
        c.ifVoid();
        {
          if (!fwd) {
            c.f64Const(-1);
            c.return_();
          } else {
            c.f64Const(0);
            c.localSet(O);
          }
        }
        c.end();
      }
      c.end();
      // if (nlen == 0) return o > len ? len : o
      c.localGet(NLEN);
      c.i32Eqz();
      c.ifVoid();
      {
        c.localGet(O);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.f64Gt();
        c.ifResult(F64);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.else_();
        c.localGet(O);
        c.end();
        c.return_();
      }
      c.end();
      // if (nlen > len) return -1
      c.localGet(NLEN);
      c.localGet(LENI);
      c.i32GtS();
      c.ifVoid();
      {
        c.f64Const(-1);
        c.return_();
      }
      c.end();
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(NEEDLE);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(NBUFL);
      if (fwd) {
        c.localGet(O);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.f64Gt();
        c.ifResult(I32);
        c.localGet(LENI);
        c.else_();
        c.localGet(O);
        c.i32TruncF64S();
        c.end();
        c.localSet(START);
        // Rounds DOWN to the nearest even offset — measured directly
        // against Node (NOT the C reference's `start += start % 2`, which
        // rounds UP for forward search and does not match: on
        // Buffer.from("aXaY","utf16le"), indexOf("a", 1, "utf16le") is 0
        // on Node, not 4 — a genuine scr_bytes.c divergence from Node,
        // filed on the board, not ported here). Backward already rounded
        // down and matched Node exactly at every offset tested.
        c.localGet(STEP);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(START);
          c.localGet(START);
          c.i32Const(2);
          c.i32RemS();
          c.i32Sub();
          c.localSet(START);
        }
        c.end();
      } else {
        // start = o > (len - nlen) ? (len - nlen) : o; if (step==2) start -= start%2
        c.localGet(O);
        c.localGet(LENI);
        c.localGet(NLEN);
        c.i32Sub();
        c.f64ConvertI32S();
        c.f64Gt();
        c.ifResult(I32);
        c.localGet(LENI);
        c.localGet(NLEN);
        c.i32Sub();
        c.else_();
        c.localGet(O);
        c.i32TruncF64S();
        c.end();
        c.localSet(START);
        c.localGet(STEP);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(START);
          c.localGet(START);
          c.i32Const(2);
          c.i32RemS();
          c.i32Sub();
          c.localSet(START);
        }
        c.end();
      }
      c.localGet(START);
      c.localSet(I);
      c.block();
      c.loop();
      if (fwd) {
        c.localGet(I);
        c.localGet(NLEN);
        c.i32Add();
        c.localGet(LENI);
        c.i32GtS();
        c.brIf(1);
      } else {
        c.localGet(I);
        c.i32Const(0);
        c.i32LtS();
        c.brIf(1);
      }
      c.block();
      c.i32Const(0);
      c.localSet(J);
      c.loop();
      c.localGet(J);
      c.localGet(NLEN);
      c.i32GeS();
      c.ifVoid();
      {
        c.localGet(I);
        c.f64ConvertI32S();
        c.return_();
      }
      c.end();
      c.localGet(BUFL);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      c.i32Add();
      c.localGet(J);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.localGet(NBUFL);
      c.localGet(NEEDLE);
      c.structGet(this.bytesType(), OFF);
      c.localGet(J);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.i32Ne();
      c.brIf(1);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      if (fwd) {
        c.localGet(I);
        c.localGet(STEP);
        c.i32Add();
        c.localSet(I);
      } else {
        // backward: if (i < step) break (handled by the i<0 check above
        // after this subtraction wraps negative — step<=2 and i>=0 here,
        // so i-step can go to exactly -1 or -2, caught next iteration).
        c.localGet(I);
        c.localGet(STEP);
        c.i32Sub();
        c.localSet(I);
      }
      c.br(0);
      c.end();
      c.end();
      c.f64Const(-1);
      this.mb.setBody(
        idx,
        [I32, I32, I32, F64, I32, I32, I32, this.bufRefNN(), this.bufRefNN()],
        c.bytes(),
      );
      return idx;
    });
  }

  /** %w.bytes.indexOfNum:<fwd|bwd> — (b, f64 value, f64 off) → f64; builds
   * a fresh 1-byte needle (`value` masked & 0xFF, the same coercion as an
   * element write) and defers to indexOfHelper with align=1 — mirrors the
   * C reference's stack-allocated single-byte `ScrBytes needle` (WasmGC
   * has no stack allocation, so this heap-allocates a tiny array+struct
   * per call instead; correctness over micro-optimization here). */
  indexOfNumHelper(fwd: boolean): number {
    return this.cached(`indexOfNum:${fwd ? "fwd" : "bwd"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [F64]),
        `%w.bytes.indexOfNum:${fwd ? "fwd" : "bwd"}`,
      );
      const c = new Code();
      const B = 0, V = 1, OFF = 2;
      const BYTE = 3, ARR = 4, NEEDLE = 5;
      c.localGet(V);
      c.call(this.deps.toInt32());
      c.i32Const(0xff);
      c.i32And();
      c.localSet(BYTE);
      c.i32Const(1);
      c.arrayNewDefault(this.bufType());
      c.localSet(ARR);
      c.localGet(ARR);
      c.i32Const(0);
      c.localGet(BYTE);
      c.arraySet(this.bufType());
      c.localGet(ARR);
      c.i32Const(0);
      c.i32Const(1);
      c.structNew(this.bytesType());
      c.localSet(NEEDLE);
      c.localGet(B);
      c.localGet(NEEDLE);
      c.f64Const(1); // align — indexOfHelper's param order is (b, needle, align, byteOffset)
      c.localGet(OFF);
      c.call(this.indexOfHelper(fwd));
      this.mb.setBody(idx, [I32, this.bufRefNN(), this.bytesRef()], c.bytes());
      return idx;
    });
  }

  /* ── round B2, slice 2: the validateOffHelper substrate and its first
   * consumer, the fill family (scr_bytes.c:969-997, 1072-1117). ──────── */

  /** %w.bytes.validateOff — (str name, f64 value, f64 max) → i32 (1 =
   * valid, continue; 0 = already threw, the caller MUST bail); Node's
   * validateOffset ladder (scr_bytes_validate_off) — a SECOND, distinctly
   * spelled error family from readNum/writeNum's boundsErrorHelper, kept
   * SEPARATE per measurement (not unified): this ladder renders "&&"
   * between the two bound clauses where boundsErrorHelper renders "and",
   * and classifies +/-Infinity as "not an integer" FIRST — measured
   * directly against Node 24.18: `w.writeUInt8(1, Infinity)` (the
   * boundsErrorHelper family) answers "It must be >= 0 and <= 7. Received
   * Infinity" (Infinity falls through to the range check, since that
   * ladder's own bad-integer test is only `trunc(v) != v`, which Infinity
   * passes), but `b.fill(1, Infinity)` (this ladder) answers "It must be
   * an integer. Received Infinity" — the SAME kind of value, two
   * genuinely different Node error shapes depending on which method
   * family reads it. Both are pinned by a dedicated test showing this
   * exact contrast so a future refactor doesn't unify them by mistake.
   *
   * PUSH ORDER for every caller below: (name, value, max) — a strRef then
   * two f64s, matching this function's own param order 0,1,2 exactly.
   *
   * `max` < 0 is copy's own "no upper bound" sentinel (renders only
   * ">= 0", no upper-bound clause). Returns an EXPLICIT i32 rather than
   * being void-and-rely-on-the-exception-cell (boundsErrorHelper's own
   * pattern) because boundsErrorHelper's callers inline their OWN
   * validity check first and only call in once ALREADY known invalid
   * (readNumHelper/writeNumHelper's pattern) — this helper's whole point
   * is to let callers skip duplicating the "&&"-ladder's validity logic,
   * so it must report success/failure itself. EVERY caller below MUST
   * check the returned i32 and bail (push its own dummy return value,
   * `return_()`) when it is 0 — the exception cell is already set by
   * then; continuing past a 0 with the (still invalid) value is exactly
   * the bug this comment exists to prevent a repeat of (caught in this
   * slice's own testing: an unchecked call let a negative offset reach
   * the fill loop and trap on an out-of-bounds array access instead of
   * throwing the catchable RangeError). */
  validateOffHelper(): number {
    return this.cached("validateOff", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefN(), F64, F64], [I32]), "%w.bytes.validateOff");
      const c = new Code();
      const NAME = 0, VALUE = 1, MAX = 2;
      // bad_integer = floor(value) != value || value == +Infinity || value == -Infinity
      c.localGet(VALUE);
      c.f64Floor();
      c.localGet(VALUE);
      c.f64Ne();
      c.localGet(VALUE);
      c.f64Const(Infinity);
      c.f64Eq();
      c.i32Or();
      c.localGet(VALUE);
      c.f64Const(-Infinity);
      c.f64Eq();
      c.i32Or();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, 'The value of "');
            x.localGet(NAME);
            x.call(this.deps.concat());
            this.deps.lit(x, '" is out of range. It must be an integer. Received ');
            x.call(this.deps.concat());
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.i32Const(0);
        c.return_();
      }
      c.end();
      // Past here VALUE is a finite integer. Range-check against
      // [0, max], or [0, ∞) when max < 0 (copy's sentinel).
      c.localGet(VALUE);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(MAX);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(VALUE);
      c.localGet(MAX);
      c.f64Gt();
      c.i32And();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(MAX);
        c.f64Const(0);
        c.f64Lt();
        c.ifVoid();
        {
          this.deps.throwError(
            c,
            "%RangeError",
            "RangeError",
            (x) => {
              this.deps.lit(x, 'The value of "');
              x.localGet(NAME);
              x.call(this.deps.concat());
              this.deps.lit(x, '" is out of range. It must be >= 0. Received ');
              x.call(this.deps.concat());
              x.localGet(VALUE);
              x.call(this.numReceivedHelper());
              x.call(this.deps.concat());
            },
            "ERR_OUT_OF_RANGE",
          );
          c.i32Const(0);
          c.return_();
        }
        c.end();
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, 'The value of "');
            x.localGet(NAME);
            x.call(this.deps.concat());
            this.deps.lit(x, '" is out of range. It must be >= 0 && <= ');
            x.call(this.deps.concat());
            x.localGet(MAX);
            x.call(this.deps.f64ToStr());
            x.call(this.deps.concat());
            this.deps.lit(x, ". Received ");
            x.call(this.deps.concat());
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.i32Const(0);
        c.return_();
      }
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.fillCore:<strict|lenient> — (b, pattern, i32 nargs, f64
   * offset, f64 end) → b (chains, in-place — no struct.new, same as
   * swapHelper); the shared body of scr_bytes_fill_core. "lenient" is
   * fillStr's zero_ok (an EMPTY string pattern zero-fills); "strict" is
   * fill/fillNum's (an empty Buffer pattern is the constant TypeError,
   * measured: "The argument 'value' is invalid. Received <Buffer >",
   * ERR_INVALID_ARG_VALUE) — fillNum's own 1-byte pattern is never empty,
   * so it always takes "strict" without ever exercising that branch.
   * `nargs` counts the PRESENT offset/end args (0-2), mirroring
   * compareBuf's own omitted-arg convention. Push order for both callers
   * below: (b, pattern, nargs, offset, end) — matches this function's own
   * param order 0-4 exactly. */
  private fillCoreHelper(zeroOk: boolean): number {
    return this.cached(`fillCore:${zeroOk ? "lenient" : "strict"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), I32, F64, F64], [this.bytesRef()]),
        `%w.bytes.fillCore:${zeroOk ? "lenient" : "strict"}`,
      );
      const c = new Code();
      const B = 0, PATTERN = 1, NARGS = 2, OFFSET = 3, END = 4;
      const PATN = 5, LENI = 6, BUFL = 7, PATBUF = 8, O = 9, E = 10, I = 11;
      c.localGet(PATTERN);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(PATN);
      if (!zeroOk) {
        c.localGet(PATN);
        c.i32Eqz();
        c.ifVoid();
        {
          this.deps.throwError(
            c,
            "%TypeError",
            "TypeError",
            (x) => this.deps.lit(x, "The argument 'value' is invalid. Received <Buffer >"),
            "ERR_INVALID_ARG_VALUE",
          );
          c.refNull(this.bytesType());
          c.return_();
        }
        c.end();
      }
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(NARGS);
      c.i32Const(1);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(OFFSET);
      }
      c.else_();
      {
        this.deps.lit(c, "offset");
        c.localGet(OFFSET);
        c.f64Const(9007199254740991);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.refNull(this.bytesType());
          c.return_();
        }
        c.end();
      }
      c.end();
      c.localGet(NARGS);
      c.i32Const(2);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.localSet(END);
      }
      c.else_();
      {
        this.deps.lit(c, "end");
        c.localGet(END);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.refNull(this.bytesType());
          c.return_();
        }
        c.end();
      }
      c.end();
      c.localGet(OFFSET);
      c.localGet(END);
      c.f64Lt();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.f64Gt();
        c.ifResult(I32);
        c.localGet(LENI);
        c.else_();
        c.localGet(OFFSET);
        c.i32TruncF64S();
        c.end();
        c.localSet(O);
        c.localGet(END);
        c.i32TruncF64S();
        c.localSet(E);
        c.localGet(B);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(PATTERN);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(PATBUF);
        c.localGet(O);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(E);
        c.i32GeS();
        c.brIf(1);
        c.localGet(BUFL);
        c.localGet(B);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Add();
        c.localGet(PATN);
        c.i32Eqz();
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        {
          c.localGet(PATBUF);
          c.localGet(PATTERN);
          c.structGet(this.bytesType(), OFF);
          c.localGet(I);
          c.localGet(O);
          c.i32Sub();
          c.localGet(PATN);
          c.i32RemS();
          c.i32Add();
          c.arrayGetU(this.bufType());
        }
        c.end();
        c.arraySet(this.bufType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      }
      c.end();
      c.localGet(B);
      this.mb.setBody(
        idx,
        [I32, I32, this.bufRefNN(), this.bufRefNN(), I32, I32, I32],
        c.bytes(),
      );
      return idx;
    });
  }

  /** %w.bytes.fill — (b, pattern, i32 nargs, f64 offset, f64 end) → b; a
   * thin public alias for fillCoreHelper("strict") — `fill`'s pattern
   * arg IS already a bytesRef, no construction step needed (unlike
   * fillNum/fillStr), so this exists only to give the plain-Buffer-
   * pattern case its own named entry point matching the other two. */
  fillHelper(): number {
    return this.fillCoreHelper(false);
  }

  /** %w.bytes.fillNum — (b, f64 value, i32 nargs, f64 offset, f64 end) →
   * b; builds a fresh 1-byte pattern (value masked & 0xFF, same
   * coercion as an element write and indexOfNumHelper's needle) and
   * defers to fillCoreHelper("strict") — the pattern is never empty, so
   * "strict" vs "lenient" is moot here. Push order into fillCoreHelper:
   * (b, pattern, nargs, offset, end), matching ITS param order. */
  fillNumHelper(): number {
    return this.cached("fillNum", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, I32, F64, F64], [this.bytesRef()]),
        "%w.bytes.fillNum",
      );
      const c = new Code();
      const B = 0, V = 1, NARGS = 2, OFFSET = 3, END = 4;
      const BYTE = 5, ARR = 6, PATTERN = 7;
      c.localGet(V);
      c.call(this.deps.toInt32());
      c.i32Const(0xff);
      c.i32And();
      c.localSet(BYTE);
      c.i32Const(1);
      c.arrayNewDefault(this.bufType());
      c.localSet(ARR);
      c.localGet(ARR);
      c.i32Const(0);
      c.localGet(BYTE);
      c.arraySet(this.bufType());
      c.localGet(ARR);
      c.i32Const(0);
      c.i32Const(1);
      c.structNew(this.bytesType());
      c.localSet(PATTERN);
      c.localGet(B);
      c.localGet(PATTERN);
      c.localGet(NARGS);
      c.localGet(OFFSET);
      c.localGet(END);
      c.call(this.fillCoreHelper(false));
      this.mb.setBody(idx, [I32, this.bufRefNN(), this.bytesRef()], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.fillStr:<enc> — (b, str s, i32 nargs, f64 offset, f64 end) →
   * b; builds the pattern via fromStrHelper(enc) (the SAME encode path
   * `Buffer.from(str, enc)` uses) and defers to fillCoreHelper("lenient")
   * — an empty string pattern zero-fills, measured (`Buffer.alloc(4).
   * fill("")` succeeds and zero-fills, unlike `fill(Buffer.alloc(0))`,
   * which throws). Push order into fillCoreHelper: (b, pattern, nargs,
   * offset, end). */
  fillStrHelper(enc: string): number {
    return this.cached(`fillStr:${enc}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.strRefN(), I32, F64, F64], [this.bytesRef()]),
        `%w.bytes.fillStr:${enc}`,
      );
      const c = new Code();
      const B = 0, S = 1, NARGS = 2, OFFSET = 3, END = 4;
      const PATTERN = 5;
      c.localGet(S);
      c.call(this.fromStrHelper(enc));
      c.localSet(PATTERN);
      c.localGet(B);
      c.localGet(PATTERN);
      c.localGet(NARGS);
      c.localGet(OFFSET);
      c.localGet(END);
      c.call(this.fillCoreHelper(true));
      this.mb.setBody(idx, [this.bytesRef()], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.compareBuf — (src, target, i32 nargs, f64 ts, f64 te, f64
   * ss, f64 se) → f64 (-1/0/1); scr_bytes_compare, THROWS via
   * validateOffHelper. `nargs` counts the PRESENT index args (0-4),
   * skipping validation for omitted ones exactly like fillCoreHelper's
   * own convention — an omitted arg's default (0 or a length) is always
   * trivially valid, so skipping vs validating-the-default is
   * observationally identical; `nargs` exists to pick the right skip,
   * not because the defaults could ever fail. Push order for validateOff
   * calls below: (name, value, max) as always. Byte-compare is the same
   * hand-rolled loop shape as indexOfHelper's (no memcmp in WasmGC),
   * returning the sign of the first mismatch directly via `return_()`. */
  compareBufHelper(): number {
    return this.cached("compareBuf", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType(
          [this.bytesRef(), this.bytesRef(), I32, F64, F64, F64, F64],
          [F64],
        ),
        "%w.bytes.compareBuf",
      );
      const c = new Code();
      const SRC = 0, TARGET = 1, NARGS = 2, TS = 3, TE = 4, SS = 5, SE = 6;
      const TLEN = 7, SLEN = 8, T0 = 9, S0 = 10, TN = 11, SN = 12, M = 13, I = 14, BUFS = 15, BUFT = 16;
      c.localGet(TARGET);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(TLEN);
      c.localGet(SRC);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(SLEN);
      // ts: default 0, else validateOff("targetStart", ts, MAX_SAFE_INT)
      c.localGet(NARGS);
      c.i32Const(1);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(TS);
      }
      c.else_();
      {
        this.deps.lit(c, "targetStart");
        c.localGet(TS);
        c.f64Const(9007199254740991);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // te: default target.len, else validateOff("targetEnd", te, target.len)
      c.localGet(NARGS);
      c.i32Const(2);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(TLEN);
        c.f64ConvertI32S();
        c.localSet(TE);
      }
      c.else_();
      {
        this.deps.lit(c, "targetEnd");
        c.localGet(TE);
        c.localGet(TLEN);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // ss: default 0, else validateOff("sourceStart", ss, MAX_SAFE_INT)
      c.localGet(NARGS);
      c.i32Const(3);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(SS);
      }
      c.else_();
      {
        this.deps.lit(c, "sourceStart");
        c.localGet(SS);
        c.f64Const(9007199254740991);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // se: default src.len, else validateOff("sourceEnd", se, src.len)
      c.localGet(NARGS);
      c.i32Const(4);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(SLEN);
        c.f64ConvertI32S();
        c.localSet(SE);
      }
      c.else_();
      {
        this.deps.lit(c, "sourceEnd");
        c.localGet(SE);
        c.localGet(SLEN);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // if (ts >= te) return ss >= se ? 0 : 1
      c.localGet(TS);
      c.localGet(TE);
      c.f64Ge();
      c.ifVoid();
      {
        c.localGet(SS);
        c.localGet(SE);
        c.f64Ge();
        c.ifResult(F64);
        c.f64Const(0);
        c.else_();
        c.f64Const(1);
        c.end();
        c.return_();
      }
      c.end();
      // if (ss >= se) return -1
      c.localGet(SS);
      c.localGet(SE);
      c.f64Ge();
      c.ifVoid();
      {
        c.f64Const(-1);
        c.return_();
      }
      c.end();
      // t0 = min(ts, tlen); s0 = min(ss, slen); tn = te(i32) - t0; sn = se(i32) - s0
      c.localGet(TS);
      c.localGet(TLEN);
      c.f64ConvertI32S();
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(TLEN);
      c.else_();
      c.localGet(TS);
      c.i32TruncF64S();
      c.end();
      c.localSet(T0);
      c.localGet(SS);
      c.localGet(SLEN);
      c.f64ConvertI32S();
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(SLEN);
      c.else_();
      c.localGet(SS);
      c.i32TruncF64S();
      c.end();
      c.localSet(S0);
      c.localGet(TE);
      c.i32TruncF64S();
      c.localGet(T0);
      c.i32Sub();
      c.localSet(TN);
      c.localGet(SE);
      c.i32TruncF64S();
      c.localGet(S0);
      c.i32Sub();
      c.localSet(SN);
      c.localGet(SN);
      c.localGet(TN);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(SN);
      c.else_();
      c.localGet(TN);
      c.end();
      c.localSet(M);
      c.localGet(SRC);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFS);
      c.localGet(TARGET);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFT);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(M);
      c.i32GeS();
      c.brIf(1);
      c.localGet(BUFS);
      c.localGet(SRC);
      c.structGet(this.bytesType(), OFF);
      c.localGet(S0);
      c.i32Add();
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.localGet(BUFT);
      c.localGet(TARGET);
      c.structGet(this.bytesType(), OFF);
      c.localGet(T0);
      c.i32Add();
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.i32Ne();
      c.ifVoid();
      {
        // Return the SIGN of the mismatch (unsigned byte compare).
        c.localGet(BUFS);
        c.localGet(SRC);
        c.structGet(this.bytesType(), OFF);
        c.localGet(S0);
        c.i32Add();
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localGet(BUFT);
        c.localGet(TARGET);
        c.structGet(this.bytesType(), OFF);
        c.localGet(T0);
        c.i32Add();
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.i32LtU();
        c.ifResult(F64);
        c.f64Const(-1);
        c.else_();
        c.f64Const(1);
        c.end();
        c.return_();
      }
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(SN);
      c.localGet(TN);
      c.i32Eq();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(SN);
      c.localGet(TN);
      c.i32LtS();
      c.ifResult(F64);
      c.f64Const(-1);
      c.else_();
      c.f64Const(1);
      c.end();
      c.end();
      this.mb.setBody(
        idx,
        [I32, I32, I32, I32, I32, I32, I32, I32, this.bufRefNN(), this.bufRefNN()],
        c.bytes(),
      );
      return idx;
    });
  }

  /** Floors VALUE and replaces a non-finite result with 0, leaving the
   * normalized f64 on the stack — copy's OWN coercion (measured directly
   * against Node, NOT the C reference's `trunc()`, which disagrees on
   * two axes: `src.copy(d, -1.5)` reports "Received -2" in the thrown
   * message, i.e. FLOOR not trunc-toward-zero; and `src.copy(d, Infinity
   * | -Infinity | NaN)` never throws at all and behaves as if the
   * argument were 0 — a full no-clamp copy from the start, not a
   * validateOffHelper-style "must be an integer" rejection the way fill/
   * compareBuf handle the exact same values). This is a REAL divergence
   * from scr_bytes_copy_into's own comment, filed for the board alongside
   * the utf16le alignment one. Once normalized, the result IS always a
   * finite integer, so feeding it into validateOffHelper afterward only
   * ever exercises that helper's range-check half, never its bad-integer
   * branch — safe to reuse as-is. */
  private emitFloorOrZero(c: Code, VALUE: number, TMP: number): void {
    c.localGet(VALUE);
    c.f64Floor();
    c.localSet(TMP);
    c.localGet(TMP);
    c.localGet(TMP);
    c.f64Ne();
    c.localGet(TMP);
    c.f64Const(Infinity);
    c.f64Eq();
    c.i32Or();
    c.localGet(TMP);
    c.f64Const(-Infinity);
    c.f64Eq();
    c.i32Or();
    c.ifResult(F64);
    c.f64Const(0);
    c.else_();
    c.localGet(TMP);
    c.end();
  }

  /** %w.bytes.copy — (src, dst, i32 nargs, f64 ts, f64 ss, f64 se) → f64
   * (bytes copied); scr_bytes_copy_into, overlap-capable (array.copy is
   * memmove-safe in WasmGC, the same discipline setFromHelper already
   * uses — measured: `buf.copy(buf, 1, 0, 3)` on a self-overlapping
   * region matches Node exactly). THROWS via validateOffHelper for a
   * genuinely out-of-range (negative, or a too-large sourceStart)
   * argument; a `targetStart` at/past `dst.length`, or an empty/reversed
   * source window, silently no-ops and returns 0 (Node's own behavior,
   * not an error). Push order into validateOffHelper: (name, value, max)
   * as always; `max` < 0 is the "no upper bound" sentinel for
   * targetStart/sourceEnd, matching fill's own copy of this convention. */
  copyHelper(): number {
    return this.cached("copy", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), I32, F64, F64, F64], [F64]),
        "%w.bytes.copy",
      );
      const c = new Code();
      const SRC = 0, DST = 1, NARGS = 2, TS = 3, SS = 4, SE = 5;
      const TMP = 6, SLEN = 7, DLEN = 8, T0 = 9, S0 = 10, E0 = 11, COUNT = 12;
      c.localGet(SRC);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(SLEN);
      c.localGet(DST);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(DLEN);
      // ts: default 0, else floorOrZero(ts) then validateOff("targetStart", ts, -1)
      c.localGet(NARGS);
      c.i32Const(1);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(TS);
      }
      c.else_();
      {
        this.emitFloorOrZero(c, TS, TMP);
        c.localSet(TS);
        this.deps.lit(c, "targetStart");
        c.localGet(TS);
        c.f64Const(-1);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // ss: default 0, else floorOrZero(ss) then validateOff("sourceStart", ss, src.len)
      c.localGet(NARGS);
      c.i32Const(2);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(SS);
      }
      c.else_();
      {
        this.emitFloorOrZero(c, SS, TMP);
        c.localSet(SS);
        this.deps.lit(c, "sourceStart");
        c.localGet(SS);
        c.localGet(SLEN);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // se: default src.len, else floorOrZero(se) then validateOff("sourceEnd", se, -1)
      c.localGet(NARGS);
      c.i32Const(3);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(SLEN);
        c.f64ConvertI32S();
        c.localSet(SE);
      }
      c.else_();
      {
        this.emitFloorOrZero(c, SE, TMP);
        c.localSet(SE);
        this.deps.lit(c, "sourceEnd");
        c.localGet(SE);
        c.f64Const(-1);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // if (ts >= dst.len) return 0
      c.localGet(TS);
      c.localGet(DLEN);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      {
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(TS);
      c.i32TruncF64S();
      c.localSet(T0);
      c.localGet(SS);
      c.i32TruncF64S();
      c.localSet(S0);
      // e0 = min(se, src.len)
      c.localGet(SE);
      c.localGet(SLEN);
      c.f64ConvertI32S();
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(SLEN);
      c.else_();
      c.localGet(SE);
      c.i32TruncF64S();
      c.end();
      c.localSet(E0);
      // if (s0 >= e0) return 0
      c.localGet(S0);
      c.localGet(E0);
      c.i32GeS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.return_();
      }
      c.end();
      // count = e0 - s0; if (count > dst.len - t0) count = dst.len - t0
      c.localGet(E0);
      c.localGet(S0);
      c.i32Sub();
      c.localSet(COUNT);
      c.localGet(COUNT);
      c.localGet(DLEN);
      c.localGet(T0);
      c.i32Sub();
      c.i32GtS();
      c.ifVoid();
      {
        c.localGet(DLEN);
        c.localGet(T0);
        c.i32Sub();
        c.localSet(COUNT);
      }
      c.end();
      c.localGet(DST);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(DST);
      c.structGet(this.bytesType(), OFF);
      c.localGet(T0);
      c.i32Add();
      c.localGet(SRC);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(SRC);
      c.structGet(this.bytesType(), OFF);
      c.localGet(S0);
      c.i32Add();
      c.localGet(COUNT);
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(COUNT);
      c.f64ConvertI32S();
      this.mb.setBody(
        idx,
        [F64, I32, I32, I32, I32, I32, I32],
        c.bytes(),
      );
      return idx;
    });
  }

  /* ── encodings (u8 only — the compiler routes only u8 receivers here);
   * stage B. Every encoding name arrives as a compile-time strLit (the
   * lowering never passes a runtime-computed encoding — nodes.ts's
   * bufEncoding fence), so the EMITTER picks the concrete helper by
   * reading the literal at build time; there is no runtime encoding
   * dispatch anywhere in this section, unlike the C runtime's
   * scr_enc_is string-compare ladder. ──────────────────────────────── */

  private strRefN(): ValType {
    return this.deps.strRef();
  }

  private strBufRefNN(): ValType {
    return { kind: "ref", nullable: false, typeIndex: this.deps.strType() };
  }

  /** Pushes the hex digit CHARACTER for the i32 0-15 value in local D
   * (lowercase, matching Node's toString("hex")). */
  private emitHexDigit(c: Code, D: number): void {
    c.localGet(D);
    c.i32Const(10);
    c.i32LtU();
    c.ifResult(I32);
    c.localGet(D);
    c.i32Const(0x30);
    c.i32Add();
    c.else_();
    c.localGet(D);
    c.i32Const(0x61 - 10);
    c.i32Add();
    c.end();
  }

  /** Pushes the 4-bit value of the hex digit UNIT in local U, or -1 for
   * anything else (Node-lenient decode's per-char gate). */
  private emitHexVal(c: Code, U: number): void {
    c.localGet(U);
    c.i32Const(0x30);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x39);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x30);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x61);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x66);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x61 - 10);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x41);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x46);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x41 - 10);
    c.i32Sub();
    c.else_();
    c.i32Const(-1);
    c.end();
    c.end();
    c.end();
  }

  /** Pushes the 6-bit value of the base64(url) alphabet CHAR in local U
   * (standard '+/' AND url '-_' both accepted, matching Node-lenient
   * decode under either spelling), or -1. */
  private emitB64Val(c: Code, U: number): void {
    c.localGet(U);
    c.i32Const(0x41);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x5a);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x41);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x61);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x7a);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x61 - 26);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x30);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x39);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x30 - 52);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x2b); // '+'
    c.i32Eq();
    c.localGet(U);
    c.i32Const(0x2d); // '-'
    c.i32Eq();
    c.i32Or();
    c.ifResult(I32);
    c.i32Const(62);
    c.else_();
    c.localGet(U);
    c.i32Const(0x2f); // '/'
    c.i32Eq();
    c.localGet(U);
    c.i32Const(0x5f); // '_'
    c.i32Eq();
    c.i32Or();
    c.ifResult(I32);
    c.i32Const(63);
    c.else_();
    c.i32Const(-1);
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
  }

  /** Pushes a fresh bytesRef of exactly LEN bytes, copied from
   * SCRATCH[0..LEN) — the "allocate worst-case, decode into it, copy the
   * actual-length prefix" pattern every variable-output decode below
   * uses (the C reference's own scr_bytes_decode_utf8/scr_bytes_from_str
   * shape, ported: malloc worst-case, scr_str_new/return only `o`). TMP
   * is a bufRefNN scratch local. */
  private emitBytesFromScratch(c: Code, SCRATCH: number, LEN: number, TMP: number): void {
    c.localGet(LEN);
    c.arrayNewDefault(this.bufType());
    c.localSet(TMP);
    c.localGet(TMP);
    c.i32Const(0);
    c.localGet(SCRATCH);
    c.i32Const(0);
    c.localGet(LEN);
    c.arrayCopy(this.bufType(), this.bufType());
    c.localGet(TMP);
    c.i32Const(0);
    c.localGet(LEN);
    c.structNew(this.bytesType());
  }

  /** The string twin of emitBytesFromScratch — a fresh strRef of exactly
   * LEN units, copied from SCRATCH[0..LEN). TMP is a strBufRefNN scratch
   * local (a non-null ref to the string array type). */
  private emitStrFromScratch(c: Code, SCRATCH: number, LEN: number, TMP: number): void {
    c.localGet(LEN);
    c.arrayNewDefault(this.deps.strType());
    c.localSet(TMP);
    c.localGet(TMP);
    c.i32Const(0);
    c.localGet(SCRATCH);
    c.i32Const(0);
    c.localGet(LEN);
    c.arrayCopy(this.deps.strType(), this.deps.strType());
    c.localGet(TMP);
  }

  /** %w.bytes.textDecode — (bytes<u8>) → str; WHATWG `new TextDecoder()
   * .decode(bytes)` (utf-8, default options): toStr:utf8's maximal-subpart
   * decode with ONE difference — a leading UTF-8 BOM (EF BB BF) is
   * stripped first (ignoreBOM defaults to false; Buffer.toString keeps it
   * as U+FEFF). scr_text_decode's port. Never throws. */
  textDecodeHelper(): number {
    return this.cached("textDecode", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.strRefN()]), "%w.bytes.textDecode");
      const c = new Code();
      const V = 0;
      const byteAt = (k: number): void => {
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.i32Const(k);
        c.i32Add();
        c.arrayGetU(this.bufType());
      };
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.i32Const(3);
      c.i32GeS();
      c.ifResult(I32);
      byteAt(0);
      c.i32Const(0xef);
      c.i32Eq();
      byteAt(1);
      c.i32Const(0xbb);
      c.i32Eq();
      c.i32And();
      byteAt(2);
      c.i32Const(0xbf);
      c.i32Eq();
      c.i32And();
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      c.localGet(V);
      c.f64Const(3);
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.f64ConvertI32S();
      c.call(this.subarrayHelper("u8"));
      c.localSet(V);
      c.end();
      c.localGet(V);
      c.call(this.toStrHelper("utf8"));
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.toStr:<enc> — (bytes<u8>) → str; the `toString(enc)`
   * decode surface (Buffer.prototype.toString / util.TextDecoder share
   * this — utf8's WHATWG maximal-subpart replacement rule, the OTHER six
   * encodings' simpler element-wise walks). Never throws. */
  toStrHelper(enc: string): number {
    return this.cached(`toStr:${enc}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.strRefN()]), `%w.bytes.toStr:${enc}`);
      const c = new Code();
      if (enc === "hex") {
        const V = 0, LENI = 1, BUFL = 2, OUT = 3, I = 4, BYTE = 5, HI = 6, LO = 7;
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.localSet(LENI);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(LENI);
        c.i32Const(2);
        c.i32Mul();
        c.arrayNewDefault(this.deps.strType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LENI);
        c.i32GeS();
        c.brIf(1);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(BYTE);
        c.localGet(BYTE);
        c.i32Const(4);
        c.i32ShrU();
        c.localSet(HI);
        c.localGet(BYTE);
        c.i32Const(0xf);
        c.i32And();
        c.localSet(LO);
        c.localGet(OUT);
        c.localGet(I);
        c.i32Const(2);
        c.i32Mul();
        this.emitHexDigit(c, HI);
        c.arraySet(this.deps.strType());
        c.localGet(OUT);
        c.localGet(I);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(1);
        c.i32Add();
        this.emitHexDigit(c, LO);
        c.arraySet(this.deps.strType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        this.mb.setBody(idx, [I32, this.bufRefNN(), this.strBufRefNN(), I32, I32, I32, I32], c.bytes());
        return idx;
      }
      if (enc === "base64" || enc === "base64url") {
        const url = enc === "base64url";
        const V = 0, LENI = 1, BUFL = 2, ALPHA = 3, OUTLEN = 4, OUT = 5, I = 6, O = 7, VAL = 8, B0 = 9, B1 = 10, B2 = 11, REM = 12;
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.localSet(LENI);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        this.deps.lit(
          c,
          url
            ? "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
            : "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
        );
        c.localSet(ALPHA);
        if (url) {
          // full*4 + (rem==0?0:rem+1)
          c.localGet(LENI);
          c.i32Const(3);
          c.i32DivS();
          c.i32Const(4);
          c.i32Mul();
          c.localGet(LENI);
          c.i32Const(3);
          c.i32RemS();
          c.ifResult(I32);
          c.localGet(LENI);
          c.i32Const(3);
          c.i32RemS();
          c.i32Const(1);
          c.i32Add();
          c.else_();
          c.i32Const(0);
          c.end();
          c.i32Add();
        } else {
          c.localGet(LENI);
          c.i32Const(2);
          c.i32Add();
          c.i32Const(3);
          c.i32DivS();
          c.i32Const(4);
          c.i32Mul();
        }
        c.localSet(OUTLEN);
        c.localGet(OUTLEN);
        c.arrayNewDefault(this.deps.strType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.i32Const(0);
        c.localSet(O);
        c.block();
        c.loop();
        c.localGet(I);
        c.i32Const(3);
        c.i32Add();
        c.localGet(LENI);
        c.i32GtS();
        c.brIf(1);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(B0);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(B1);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(B2);
        c.localGet(B0);
        c.i32Const(16);
        c.i32Shl();
        c.localGet(B1);
        c.i32Const(8);
        c.i32Shl();
        c.i32Or();
        c.localGet(B2);
        c.i32Or();
        c.localSet(VAL);
        for (let k = 0; k < 4; k++) {
          c.localGet(OUT);
          c.localGet(O);
          if (k > 0) {
            c.i32Const(k);
            c.i32Add();
          }
          c.localGet(ALPHA);
          c.localGet(VAL);
          c.i32Const((3 - k) * 6);
          c.i32ShrU();
          c.i32Const(63);
          c.i32And();
          c.arrayGetU(this.deps.strType());
          c.arraySet(this.deps.strType());
        }
        c.localGet(I);
        c.i32Const(3);
        c.i32Add();
        c.localSet(I);
        c.localGet(O);
        c.i32Const(4);
        c.i32Add();
        c.localSet(O);
        c.br(0);
        c.end();
        c.end();
        c.localGet(LENI);
        c.localGet(I);
        c.i32Sub();
        c.localSet(REM);
        c.localGet(REM);
        c.i32Const(1);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(BUFL);
          c.localGet(V);
          c.structGet(this.bytesType(), OFF);
          c.localGet(I);
          c.i32Add();
          c.arrayGetU(this.bufType());
          c.i32Const(16);
          c.i32Shl();
          c.localSet(VAL);
          c.localGet(OUT);
          c.localGet(O);
          c.localGet(ALPHA);
          c.localGet(VAL);
          c.i32Const(18);
          c.i32ShrU();
          c.i32Const(63);
          c.i32And();
          c.arrayGetU(this.deps.strType());
          c.arraySet(this.deps.strType());
          c.localGet(OUT);
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.localGet(ALPHA);
          c.localGet(VAL);
          c.i32Const(12);
          c.i32ShrU();
          c.i32Const(63);
          c.i32And();
          c.arrayGetU(this.deps.strType());
          c.arraySet(this.deps.strType());
          if (!url) {
            c.localGet(OUT);
            c.localGet(O);
            c.i32Const(2);
            c.i32Add();
            c.i32Const(0x3d);
            c.arraySet(this.deps.strType());
            c.localGet(OUT);
            c.localGet(O);
            c.i32Const(3);
            c.i32Add();
            c.i32Const(0x3d);
            c.arraySet(this.deps.strType());
          }
        }
        c.else_();
        c.localGet(REM);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(BUFL);
          c.localGet(V);
          c.structGet(this.bytesType(), OFF);
          c.localGet(I);
          c.i32Add();
          c.arrayGetU(this.bufType());
          c.i32Const(16);
          c.i32Shl();
          c.localGet(BUFL);
          c.localGet(V);
          c.structGet(this.bytesType(), OFF);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.i32Add();
          c.arrayGetU(this.bufType());
          c.i32Const(8);
          c.i32Shl();
          c.i32Or();
          c.localSet(VAL);
          for (let k = 0; k < 3; k++) {
            c.localGet(OUT);
            c.localGet(O);
            if (k > 0) {
              c.i32Const(k);
              c.i32Add();
            }
            c.localGet(ALPHA);
            c.localGet(VAL);
            c.i32Const((3 - k) * 6);
            c.i32ShrU();
            c.i32Const(63);
            c.i32And();
            c.arrayGetU(this.deps.strType());
            c.arraySet(this.deps.strType());
          }
          if (!url) {
            c.localGet(OUT);
            c.localGet(O);
            c.i32Const(3);
            c.i32Add();
            c.i32Const(0x3d);
            c.arraySet(this.deps.strType());
          }
        }
        c.end();
        c.end();
        c.localGet(OUT);
        this.mb.setBody(
          idx,
          [I32, this.bufRefNN(), this.strRefN(), I32, this.strBufRefNN(), I32, I32, I32, I32, I32, I32, I32],
          c.bytes(),
        );
        return idx;
      }
      if (enc === "latin1" || enc === "ascii") {
        const V = 0, LENI = 1, BUFL = 2, OUT = 3, I = 4, BYTE = 5;
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.localSet(LENI);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(LENI);
        c.arrayNewDefault(this.deps.strType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LENI);
        c.i32GeS();
        c.brIf(1);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(BYTE);
        c.localGet(OUT);
        c.localGet(I);
        c.localGet(BYTE);
        if (enc === "ascii") {
          c.i32Const(0x7f);
          c.i32And();
        }
        c.arraySet(this.deps.strType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        this.mb.setBody(idx, [I32, this.bufRefNN(), this.strBufRefNN(), I32, I32], c.bytes());
        return idx;
      }
      if (enc === "utf16le") {
        const V = 0, LENI = 1, BUFL = 2, OUTLEN = 3, OUT = 4, U = 5;
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.localSet(LENI);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(LENI);
        c.i32Const(2);
        c.i32DivS();
        c.localSet(OUTLEN);
        c.localGet(OUTLEN);
        c.arrayNewDefault(this.deps.strType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(U);
        c.block();
        c.loop();
        c.localGet(U);
        c.localGet(OUTLEN);
        c.i32GeS();
        c.brIf(1);
        c.localGet(OUT);
        c.localGet(U);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(U);
        c.i32Const(2);
        c.i32Mul();
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(U);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(1);
        c.i32Add();
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.i32Const(8);
        c.i32Shl();
        c.i32Or();
        c.arraySet(this.deps.strType());
        c.localGet(U);
        c.i32Const(1);
        c.i32Add();
        c.localSet(U);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        this.mb.setBody(idx, [I32, this.bufRefNN(), I32, this.strBufRefNN(), I32], c.bytes());
        return idx;
      }
      // utf8: WHATWG maximal-subpart replacement decode, ported from
      // scr_bytes_decode_utf8 with the output step changed from
      // re-encoded UTF-8 (the C runtime's own storage) to UTF-16 code
      // units (this tier's storage, S002) — a surrogate pair for
      // cp > 0xFFFF rather than a 4-byte re-encoding. Allocates the
      // worst case (one output unit per input byte — the ratio when
      // every byte is independently invalid) and shrinks via
      // emitStrFromScratch, exactly the C reference's own "malloc
      // worst-case, return only what was used" shape.
      const V = 0,
        LENI = 1,
        BUFL = 2,
        SCRATCH = 3,
        I = 4,
        O = 5,
        CP = 6,
        NEEDED = 7,
        LOWER = 8,
        UPPER = 9,
        BYTE = 10,
        TMP = 11;
      const storeUnit = (push: () => void): void => {
        c.localGet(SCRATCH);
        c.localGet(O);
        push();
        c.arraySet(this.deps.strType());
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        c.localSet(O);
      };
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(LENI);
      c.arrayNewDefault(this.deps.strType());
      c.localSet(SCRATCH);
      c.i32Const(0);
      c.localSet(I);
      c.i32Const(0);
      c.localSet(O);
      c.i32Const(0);
      c.localSet(NEEDED);
      c.i32Const(0x80);
      c.localSet(LOWER);
      c.i32Const(0xbf);
      c.localSet(UPPER);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LENI);
      c.i32GeU();
      c.brIf(1);
      c.localGet(BUFL);
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.localSet(BYTE);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.localGet(NEEDED);
      c.i32Eqz();
      c.ifVoid();
      {
        c.localGet(BYTE);
        c.i32Const(0x7f);
        c.i32LeU();
        c.ifVoid();
        storeUnit(() => c.localGet(BYTE));
        c.else_();
        c.localGet(BYTE);
        c.i32Const(0xc2);
        c.i32GeU();
        c.localGet(BYTE);
        c.i32Const(0xdf);
        c.i32LeU();
        c.i32And();
        c.ifVoid();
        {
          c.i32Const(1);
          c.localSet(NEEDED);
          c.localGet(BYTE);
          c.i32Const(0x1f);
          c.i32And();
          c.localSet(CP);
        }
        c.else_();
        c.localGet(BYTE);
        c.i32Const(0xe0);
        c.i32GeU();
        c.localGet(BYTE);
        c.i32Const(0xef);
        c.i32LeU();
        c.i32And();
        c.ifVoid();
        {
          c.localGet(BYTE);
          c.i32Const(0xe0);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(0xa0);
          c.localSet(LOWER);
          c.end();
          c.localGet(BYTE);
          c.i32Const(0xed);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(0x9f);
          c.localSet(UPPER);
          c.end();
          c.i32Const(2);
          c.localSet(NEEDED);
          c.localGet(BYTE);
          c.i32Const(0xf);
          c.i32And();
          c.localSet(CP);
        }
        c.else_();
        c.localGet(BYTE);
        c.i32Const(0xf0);
        c.i32GeU();
        c.localGet(BYTE);
        c.i32Const(0xf4);
        c.i32LeU();
        c.i32And();
        c.ifVoid();
        {
          c.localGet(BYTE);
          c.i32Const(0xf0);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(0x90);
          c.localSet(LOWER);
          c.end();
          c.localGet(BYTE);
          c.i32Const(0xf4);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(0x8f);
          c.localSet(UPPER);
          c.end();
          c.i32Const(3);
          c.localSet(NEEDED);
          c.localGet(BYTE);
          c.i32Const(0x7);
          c.i32And();
          c.localSet(CP);
        }
        c.else_();
        storeUnit(() => c.i32Const(0xfffd));
        c.end();
        c.end();
        c.end();
        c.end();
      }
      c.else_();
      {
        c.localGet(BYTE);
        c.localGet(LOWER);
        c.i32LtU();
        c.localGet(BYTE);
        c.localGet(UPPER);
        c.i32GtU();
        c.i32Or();
        c.ifVoid();
        {
          storeUnit(() => c.i32Const(0xfffd));
          c.i32Const(0);
          c.localSet(NEEDED);
          c.i32Const(0x80);
          c.localSet(LOWER);
          c.i32Const(0xbf);
          c.localSet(UPPER);
          c.localGet(I);
          c.i32Const(1);
          c.i32Sub();
          c.localSet(I);
        }
        c.else_();
        {
          c.i32Const(0x80);
          c.localSet(LOWER);
          c.i32Const(0xbf);
          c.localSet(UPPER);
          c.localGet(CP);
          c.i32Const(6);
          c.i32Shl();
          c.localGet(BYTE);
          c.i32Const(0x3f);
          c.i32And();
          c.i32Or();
          c.localSet(CP);
          c.localGet(NEEDED);
          c.i32Const(1);
          c.i32Sub();
          c.localSet(NEEDED);
          c.localGet(NEEDED);
          c.i32Eqz();
          c.ifVoid();
          {
            c.localGet(CP);
            c.i32Const(0xffff);
            c.i32LeU();
            c.ifVoid();
            storeUnit(() => c.localGet(CP));
            c.else_();
            {
              c.localGet(CP);
              c.i32Const(0x10000);
              c.i32Sub();
              c.localSet(CP);
              storeUnit(() => {
                c.i32Const(0xd800);
                c.localGet(CP);
                c.i32Const(10);
                c.i32ShrU();
                c.i32Add();
              });
              storeUnit(() => {
                c.i32Const(0xdc00);
                c.localGet(CP);
                c.i32Const(0x3ff);
                c.i32And();
                c.i32Add();
              });
            }
            c.end();
          }
          c.end();
        }
        c.end();
      }
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(NEEDED);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      storeUnit(() => c.i32Const(0xfffd));
      c.end();
      this.emitStrFromScratch(c, SCRATCH, O, TMP);
      this.mb.setBody(
        idx,
        [I32, this.bufRefNN(), this.strBufRefNN(), I32, I32, I32, I32, I32, I32, I32, this.strBufRefNN()],
        c.bytes(),
      );
      return idx;
    });
  }

  /** %w.bytes.fromStr:<enc> — (str) → bytes<u8>; the `Buffer.from(string,
   * enc)` / fillStr / writeStr shared ENCODE surface. Never throws (every
   * encoding here is Node-lenient or total). */
  fromStrHelper(enc: string): number {
    return this.cached(`fromStr:${enc}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefN()], [this.bytesRef()]), `%w.bytes.fromStr:${enc}`);
      const c = new Code();
      if (enc === "latin1" || enc === "ascii") {
        // Node writes charCodeAt(i) & 0xFF for BOTH spellings (measured
        // against Node directly — an astral char's two surrogate units
        // each contribute their own low byte; ascii-ENCODE does NOT mask
        // to 7 bits the way ascii-DECODE does). Fixed output length = N.
        const S = 0, N = 1, OUT = 2, I = 3;
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.arrayNewDefault(this.bufType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(OUT);
        c.localGet(I);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.arraySet(this.bufType());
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
        c.structNew(this.bytesType());
        this.mb.setBody(idx, [I32, this.bufRefNN(), I32], c.bytes());
        return idx;
      }
      if (enc === "utf16le") {
        const S = 0, N = 1, OUT = 2, I = 3, U = 4;
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.i32Const(2);
        c.i32Mul();
        c.arrayNewDefault(this.bufType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.localSet(U);
        c.localGet(OUT);
        c.localGet(I);
        c.i32Const(2);
        c.i32Mul();
        c.localGet(U);
        c.i32Const(0xff);
        c.i32And();
        c.arraySet(this.bufType());
        c.localGet(OUT);
        c.localGet(I);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(1);
        c.i32Add();
        c.localGet(U);
        c.i32Const(8);
        c.i32ShrU();
        c.arraySet(this.bufType());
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
        c.structNew(this.bytesType());
        this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32], c.bytes());
        return idx;
      }
      if (enc === "hex") {
        // Node-lenient: stop at the first invalid pair or the odd tail.
        const S = 0, N = 1, WORST = 2, SCRATCH = 3, I = 4, O = 5, U0 = 6, U1 = 7, HI = 8, LO = 9, TMP = 10;
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.i32Const(2);
        c.i32DivS();
        c.localSet(WORST);
        c.localGet(WORST);
        c.arrayNewDefault(this.bufType());
        c.localSet(SCRATCH);
        c.i32Const(0);
        c.localSet(I);
        c.i32Const(0);
        c.localSet(O);
        c.block();
        c.loop();
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.localGet(N);
        c.i32GtS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.localSet(U0);
        c.localGet(S);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.arrayGetU(this.deps.strType());
        c.localSet(U1);
        this.emitHexVal(c, U0);
        c.localSet(HI);
        this.emitHexVal(c, U1);
        c.localSet(LO);
        c.localGet(HI);
        c.i32Const(0);
        c.i32LtS();
        c.localGet(LO);
        c.i32Const(0);
        c.i32LtS();
        c.i32Or();
        c.brIf(1);
        c.localGet(SCRATCH);
        c.localGet(O);
        c.localGet(HI);
        c.i32Const(4);
        c.i32Shl();
        c.localGet(LO);
        c.i32Or();
        c.arraySet(this.bufType());
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        c.localSet(O);
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.emitBytesFromScratch(c, SCRATCH, O, TMP);
        this.mb.setBody(idx, [I32, I32, this.bufRefNN(), I32, I32, I32, I32, I32, I32, this.bufRefNN()], c.bytes());
        return idx;
      }
      if (enc === "base64" || enc === "base64url") {
        // Node-lenient: skip bytes outside the (standard + url-safe)
        // alphabets; decode 4-char groups, a 2/3-char tail into 1/2 bytes.
        const S = 0, N = 1, WORST = 2, SCRATCH = 3, I = 4, O = 5, ACC = 6, HAVE = 7, U = 8, V = 9, TMP = 10;
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.i32Const(4);
        c.i32DivS();
        c.i32Const(3);
        c.i32Mul();
        c.i32Const(2);
        c.i32Add();
        c.localSet(WORST);
        c.localGet(WORST);
        c.arrayNewDefault(this.bufType());
        c.localSet(SCRATCH);
        c.i32Const(0);
        c.localSet(O);
        c.i32Const(0);
        c.localSet(ACC);
        c.i32Const(0);
        c.localSet(HAVE);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.localSet(U);
        this.emitB64Val(c, U);
        c.localSet(V);
        c.localGet(V);
        c.i32Const(0);
        c.i32GeS();
        c.ifVoid();
        {
          c.localGet(ACC);
          c.i32Const(6);
          c.i32Shl();
          c.localGet(V);
          c.i32Or();
          c.localSet(ACC);
          c.localGet(HAVE);
          c.i32Const(1);
          c.i32Add();
          c.localSet(HAVE);
          c.localGet(HAVE);
          c.i32Const(4);
          c.i32Eq();
          c.ifVoid();
          {
            for (let k = 0; k < 3; k++) {
              c.localGet(SCRATCH);
              c.localGet(O);
              if (k > 0) {
                c.i32Const(k);
                c.i32Add();
              }
              c.localGet(ACC);
              c.i32Const((2 - k) * 8);
              c.i32ShrU();
              c.arraySet(this.bufType());
            }
            c.localGet(O);
            c.i32Const(3);
            c.i32Add();
            c.localSet(O);
            c.i32Const(0);
            c.localSet(ACC);
            c.i32Const(0);
            c.localSet(HAVE);
          }
          c.end();
        }
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(HAVE);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(SCRATCH);
          c.localGet(O);
          c.localGet(ACC);
          c.i32Const(4);
          c.i32ShrU();
          c.arraySet(this.bufType());
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.localSet(O);
        }
        c.else_();
        c.localGet(HAVE);
        c.i32Const(3);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(SCRATCH);
          c.localGet(O);
          c.localGet(ACC);
          c.i32Const(10);
          c.i32ShrU();
          c.arraySet(this.bufType());
          c.localGet(SCRATCH);
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.localGet(ACC);
          c.i32Const(2);
          c.i32ShrU();
          c.arraySet(this.bufType());
          c.localGet(O);
          c.i32Const(2);
          c.i32Add();
          c.localSet(O);
        }
        c.end();
        c.end();
        this.emitBytesFromScratch(c, SCRATCH, O, TMP);
        this.mb.setBody(
          idx,
          [I32, I32, this.bufRefNN(), I32, I32, I32, I32, I32, I32, this.bufRefNN()],
          c.bytes(),
        );
        return idx;
      }
      // utf8: the write-boundary transcode ported from %w.stage
      // (emitter.ts) to target a GC bytes array instead of linear
      // memory — the SAME algorithm (surrogate pairs → one 4-byte
      // sequence, lone surrogates → U+FFFD), which %w.stage already
      // carries every console.log call through, so this is a
      // retargeting, not a new derivation. Worst case 3 bytes/unit
      // (%w.stage's own reserved capacity), shrunk to the actual count.
      const S = 0, N = 1, SCRATCH = 2, I = 3, O = 4, U = 5, NEXT = 6, PAIRED = 7, TMP = 8;
      const storeByte = (off: number, push: () => void): void => {
        c.localGet(SCRATCH);
        c.localGet(O);
        if (off > 0) {
          c.i32Const(off);
          c.i32Add();
        }
        push();
        c.arraySet(this.bufType());
      };
      const advance = (n: number): void => {
        c.localGet(O);
        c.i32Const(n);
        c.i32Add();
        c.localSet(O);
      };
      c.localGet(S);
      c.arrayLen();
      c.localSet(N);
      c.localGet(N);
      c.i32Const(3);
      c.i32Mul();
      c.arrayNewDefault(this.bufType());
      c.localSet(SCRATCH);
      c.i32Const(0);
      c.localSet(I);
      c.i32Const(0);
      c.localSet(O);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.localSet(U);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.localGet(U);
      c.i32Const(0x80);
      c.i32LtU();
      c.ifVoid();
      {
        storeByte(0, () => c.localGet(U));
        advance(1);
      }
      c.else_();
      {
        c.localGet(U);
        c.i32Const(0x800);
        c.i32LtU();
        c.ifVoid();
        {
          storeByte(0, () => {
            c.i32Const(0xc0);
            c.localGet(U);
            c.i32Const(6);
            c.i32ShrU();
            c.i32Or();
          });
          storeByte(1, () => {
            c.i32Const(0x80);
            c.localGet(U);
            c.i32Const(0x3f);
            c.i32And();
            c.i32Or();
          });
          advance(2);
        }
        c.else_();
        {
          c.localGet(U);
          c.i32Const(0xf800);
          c.i32And();
          c.i32Const(0xd800);
          c.i32Eq();
          c.ifVoid();
          {
            c.i32Const(0);
            c.localSet(PAIRED);
            c.localGet(U);
            c.i32Const(0xdc00);
            c.i32LtU();
            c.ifVoid();
            c.localGet(I);
            c.localGet(N);
            c.i32LtU();
            c.ifVoid();
            c.localGet(S);
            c.localGet(I);
            c.arrayGetU(this.deps.strType());
            c.localSet(NEXT);
            c.localGet(NEXT);
            c.i32Const(0xfc00);
            c.i32And();
            c.i32Const(0xdc00);
            c.i32Eq();
            c.ifVoid();
            c.i32Const(1);
            c.localSet(PAIRED);
            c.end();
            c.end();
            c.end();
            c.localGet(PAIRED);
            c.ifVoid();
            {
              c.localGet(U);
              c.i32Const(0xd800);
              c.i32Sub();
              c.i32Const(10);
              c.i32Shl();
              c.localGet(NEXT);
              c.i32Const(0xdc00);
              c.i32Sub();
              c.i32Add();
              c.i32Const(0x10000);
              c.i32Add();
              c.localSet(U);
              storeByte(0, () => {
                c.i32Const(0xf0);
                c.localGet(U);
                c.i32Const(18);
                c.i32ShrU();
                c.i32Or();
              });
              storeByte(1, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(12);
                c.i32ShrU();
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              storeByte(2, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(6);
                c.i32ShrU();
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              storeByte(3, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              advance(4);
              c.localGet(I);
              c.i32Const(1);
              c.i32Add();
              c.localSet(I);
            }
            c.else_();
            {
              storeByte(0, () => c.i32Const(0xef));
              storeByte(1, () => c.i32Const(0xbf));
              storeByte(2, () => c.i32Const(0xbd));
              advance(3);
            }
            c.end();
          }
          c.else_();
          {
            storeByte(0, () => {
              c.i32Const(0xe0);
              c.localGet(U);
              c.i32Const(12);
              c.i32ShrU();
              c.i32Or();
            });
            storeByte(1, () => {
              c.i32Const(0x80);
              c.localGet(U);
              c.i32Const(6);
              c.i32ShrU();
              c.i32Const(0x3f);
              c.i32And();
              c.i32Or();
            });
            storeByte(2, () => {
              c.i32Const(0x80);
              c.localGet(U);
              c.i32Const(0x3f);
              c.i32And();
              c.i32Or();
            });
            advance(3);
          }
          c.end();
        }
        c.end();
      }
      c.end();
      c.br(0);
      c.end();
      c.end();
      this.emitBytesFromScratch(c, SCRATCH, O, TMP);
      this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32, I32, I32, I32, this.bufRefNN()], c.bytes());
      return idx;
    });
  }

  /** Walks K backward over UTF-8 CONTINUATION bytes (top two bits `10`)
   * in ENCD[0..K), stopping at the lead byte of the last (possibly
   * partial) sequence; if that sequence doesn't fully fit before K,
   * backs K off to drop it entirely — scr_bytes_write_str's own
   * boundary rule, ported directly (measured against Node: an astral
   * character that doesn't fit is dropped whole, not split). Leaves the
   * adjusted K in the same local. */
  private emitUtf8WriteBackoff(c: Code, ENCBUF: number, K: number, LEAD: number, NEED: number): void {
    c.localGet(K);
    c.localSet(LEAD);
    c.block();
    c.loop();
    c.localGet(LEAD);
    c.i32Eqz();
    c.brIf(1);
    c.localGet(ENCBUF);
    c.localGet(LEAD);
    c.arrayGetU(this.bufType());
    c.i32Const(0xc0);
    c.i32And();
    c.i32Const(0x80);
    c.i32Ne();
    c.brIf(1);
    c.localGet(LEAD);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(LEAD);
    c.br(0);
    c.end();
    c.end();
    c.localGet(LEAD);
    c.localGet(K);
    c.i32LtS();
    c.ifVoid();
    {
      c.localGet(ENCBUF);
      c.localGet(LEAD);
      c.arrayGetU(this.bufType());
      c.localSet(NEED);
      c.localGet(LEAD);
      c.localGet(NEED);
      c.i32Const(0xf8);
      c.i32And();
      c.i32Const(0xf0);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(4);
      c.else_();
      c.localGet(NEED);
      c.i32Const(0xf0);
      c.i32And();
      c.i32Const(0xe0);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(3);
      c.else_();
      c.localGet(NEED);
      c.i32Const(0xe0);
      c.i32And();
      c.i32Const(0xc0);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(2);
      c.else_();
      c.i32Const(1);
      c.end();
      c.end();
      c.end();
      c.i32Add();
      c.localGet(K);
      c.i32GtS();
      c.ifVoid();
      {
        c.localGet(LEAD);
        c.localSet(K);
      }
      c.end();
    }
    c.end();
  }

  /** %w.bytes.writeStr:<enc> — (b, str s, f64 offset, i32 hasLen, f64
   * length) → f64 (bytes written); scr_bytes_write_str. THROWS via
   * validateOffHelper for offset/length out of [0, b.len]. `hasLen` is a
   * compile-time-known flag (the lowering always backfills `offset`, but
   * `length` is only present when the source actually wrote it) — when
   * false, the budget is simply the remaining space after offset, no
   * length validation at all (measured: `buf.write(s, offset)` never
   * throws ERR_OUT_OF_RANGE for "length"). The boundary truncation is
   * ENCODING-SPECIFIC at COMPILE TIME: utf16le backs K off to an even
   * count; utf8 uses emitUtf8WriteBackoff; every other encoding
   * (hex/base64/base64url/latin1/ascii) never needs adjustment (measured
   * — Node truncates those at any byte boundary). Push order into
   * validateOffHelper: (name, value, max) as always. */
  writeStrHelper(enc: string): number {
    return this.cached(`writeStr:${enc}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.strRefN(), F64, I32, F64], [F64]),
        `%w.bytes.writeStr:${enc}`,
      );
      const c = new Code();
      const B = 0, S = 1, OFFSET = 2, HASLEN = 3, LENGTH = 4;
      const LENI = 5, BUDGET = 6, ENCD = 7, ENCBUF = 8, ENCLEN = 9, K = 10, LEAD = 11, NEED = 12, BUFL = 13;
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      this.deps.lit(c, "offset");
      c.localGet(OFFSET);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.call(this.validateOffHelper());
      c.i32Eqz();
      c.ifVoid();
      {
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(HASLEN);
      c.ifVoid();
      {
        this.deps.lit(c, "length");
        c.localGet(LENGTH);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // budget = min(hasLen ? length : remaining, remaining), remaining = len - offset
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localGet(OFFSET);
      c.f64Sub();
      c.localSet(BUDGET); // BUDGET = remaining (f64, reused as scratch before truncation)
      c.localGet(HASLEN);
      c.ifVoid();
      {
        // budget = min(length, remaining) — BUDGET already holds
        // "remaining"; only overwrite it when length is the smaller one.
        c.localGet(LENGTH);
        c.localGet(BUDGET);
        c.f64Lt();
        c.ifVoid();
        {
          c.localGet(LENGTH);
          c.localSet(BUDGET);
        }
        c.end();
      }
      c.end();
      c.localGet(S);
      c.call(this.fromStrHelper(enc));
      c.localSet(ENCD);
      c.localGet(ENCD);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(ENCLEN);
      c.localGet(ENCD);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(ENCBUF);
      // k = min(enclen, budget-as-i32)
      c.localGet(ENCLEN);
      c.f64ConvertI32S();
      c.localGet(BUDGET);
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(BUDGET);
      c.i32TruncF64S();
      c.else_();
      c.localGet(ENCLEN);
      c.end();
      c.localSet(K);
      c.localGet(K);
      c.localGet(ENCLEN);
      c.i32LtS();
      c.ifVoid();
      {
        if (enc === "utf16le") {
          c.localGet(K);
          c.localGet(K);
          c.i32Const(2);
          c.i32RemS();
          c.i32Sub();
          c.localSet(K);
        } else if (enc === "utf8") {
          this.emitUtf8WriteBackoff(c, ENCBUF, K, LEAD, NEED);
        }
        // hex/base64/base64url/latin1/ascii: no boundary adjustment.
      }
      c.end();
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(BUFL);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localGet(ENCBUF);
      c.localGet(ENCD);
      c.structGet(this.bytesType(), OFF);
      c.localGet(K);
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(K);
      c.f64ConvertI32S();
      this.mb.setBody(
        idx,
        [I32, F64, this.bytesRef(), this.bufRefNN(), I32, I32, I32, I32, this.bufRefNN()],
        c.bytes(),
      );
      return idx;
    });
  }

  /** %w.bytes.byteLenStr:<enc> — (str s) → f64; Buffer.byteLength(s, enc)
   * with enc ALWAYS a compile-time strLit (bufEncoding's own fence at the
   * lowering) — dispatched here at build time, matching toStrHelper's
   * discipline. Formulas measured directly against Node across empty,
   * ASCII, BMP, and astral inputs: utf8 is the TRUE encoded byte count
   * (computed by literally calling fromStrHelper and reading its length —
   * cheaper to reuse the already-correct encoder than re-derive its
   * byte-counting logic separately); latin1/ascii is the UTF-16 unit
   * count (`s.length`); utf16le doubles it; hex halves it (floor).
   *
   * base64/base64url is NOT the naive `(len*3)>>>2` over the raw string
   * length — the corpus caught this (1661-buffer-encodings-full.ts's
   * differential run, not my own unit tests, which never happened to
   * exercise a PADDED base64 string): Node strips up to TWO trailing '='
   * characters first, checking one position at a time — `bytes = len; if
   * (bytes>0 && s[bytes-1]==='=') bytes--; if (bytes>1 && s[bytes-1]===
   * '=') bytes--;` — THEN applies `(bytes*3)>>>2`. Measured across 11
   * cases including multiple/malformed padding runs (`"QQ==="` -> 2,
   * `"===="` -> 1, `"="` -> 0) to pin the exact two-step, position-by-
   * position shape (not "strip every trailing '=' in a loop", which
   * would give the wrong answer for `"QQ==="`).
   *
   * This formula is Node's own ESTIMATE, not the true decode length, and
   * is DELIBERATELY not the same computation `toStrHelper`'s base64
   * decode does — the two disagree on inputs the decoder skips
   * characters from (whitespace, stray junk) that the length-based
   * formula has no way to see. Measured directly (an independent fuzz
   * over base64-alphabet strings with injected whitespace, ~140/205
   * cases disagreeing with `Buffer.from(s,"base64").length`; the gate's
   * reviewer separately fuzzed ~200 plain strings and got 60/200 —
   * different methodologies, same conclusion). Do NOT "fix" this arm to
   * match the decoder's actual output length — that would BE the
   * divergence from Node, which computes exactly this estimate and nothing
   * else for `Buffer.byteLength(str, "base64"/"base64url")`. */
  byteLenStrHelper(enc: string): number {
    return this.cached(`byteLenStr:${enc}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefN()], [F64]), `%w.bytes.byteLenStr:${enc}`);
      const c = new Code();
      const S = 0;
      const N = 1;
      if (enc === "utf8") {
        c.localGet(S);
        c.call(this.fromStrHelper(enc));
        c.structGet(this.bytesType(), BLEN);
        c.f64ConvertI32S();
      } else if (enc === "latin1" || enc === "ascii") {
        c.localGet(S);
        c.arrayLen();
        c.f64ConvertI32S();
      } else if (enc === "utf16le") {
        c.localGet(S);
        c.arrayLen();
        c.i32Const(2);
        c.i32Mul();
        c.f64ConvertI32S();
      } else if (enc === "hex") {
        c.localGet(S);
        c.arrayLen();
        c.i32Const(1);
        c.i32ShrU();
        c.f64ConvertI32S();
      } else {
        // base64 / base64url — strip up to two trailing '=' (0x3D), one
        // position at a time, before the (bytes*3)>>>2 formula. Each
        // check is a NESTED ifVoid, not `cond1 && cond2` via i32And —
        // i32.and has no short-circuit (a standing house lesson), and
        // `arrayGetU(S, N-1)` at N=0 would be an out-of-bounds trap if
        // evaluated unconditionally.
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.i32Const(0);
        c.i32GtS();
        c.ifVoid();
        {
          c.localGet(S);
          c.localGet(N);
          c.i32Const(1);
          c.i32Sub();
          c.arrayGetU(this.deps.strType());
          c.i32Const(0x3d);
          c.i32Eq();
          c.ifVoid();
          {
            c.localGet(N);
            c.i32Const(1);
            c.i32Sub();
            c.localSet(N);
          }
          c.end();
        }
        c.end();
        c.localGet(N);
        c.i32Const(1);
        c.i32GtS();
        c.ifVoid();
        {
          c.localGet(S);
          c.localGet(N);
          c.i32Const(1);
          c.i32Sub();
          c.arrayGetU(this.deps.strType());
          c.i32Const(0x3d);
          c.i32Eq();
          c.ifVoid();
          {
            c.localGet(N);
            c.i32Const(1);
            c.i32Sub();
            c.localSet(N);
          }
          c.end();
        }
        c.end();
        c.localGet(N);
        c.i32Const(3);
        c.i32Mul();
        c.i32Const(2);
        c.i32ShrU();
        c.f64ConvertI32S();
      }
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** Pushes an i32 bool: does the string in local S case-insensitively
   * equal the (already-lowercase) literal `lit`? Fully UNROLLED per
   * character — `lit` is compile-time-known and short (<=10 chars for
   * every candidate below), so there is no runtime loop, just a length
   * check and a fixed chain of char comparisons ANDed together. Each
   * runtime char is ASCII-case-folded inline (`if (65<=ch<=90) ch+=32`)
   * since the wasm tier has no `toLowerCase` yet (`strIntrinsic:
   * toUpperCase` is the corpus's single largest work-queue item) — this
   * is the ONE place in the bytes surface that needs case-insensitivity
   * at all, so a general lowercasing helper isn't worth building for it. */
  private emitCiEqLit(c: Code, S: number, lit: string, CH: number): void {
    c.localGet(S);
    c.arrayLen();
    c.i32Const(lit.length);
    c.i32Eq();
    c.ifResult(I32);
    {
      c.i32Const(1);
      for (let i = 0; i < lit.length; i++) {
        c.localGet(S);
        c.i32Const(i);
        c.arrayGetU(this.deps.strType());
        c.localSet(CH);
        c.localGet(CH);
        c.i32Const(65);
        c.i32GeS();
        c.localGet(CH);
        c.i32Const(90);
        c.i32LeS();
        c.i32And();
        c.ifResult(I32);
        c.localGet(CH);
        c.i32Const(32);
        c.i32Add();
        c.else_();
        c.localGet(CH);
        c.end();
        c.i32Const(lit.charCodeAt(i));
        c.i32Eq();
        c.i32And();
      }
    }
    c.else_();
    c.i32Const(0);
    c.end();
  }

  /** %w.bytes.isEncoding — (str name) → i32 bool; Buffer.isEncoding(name)
   * — the ONE encoding check that reads a genuine RUNTIME string (every
   * other encoding argument in this file is a compile-time strLit).
   * Candidate list and case-insensitivity measured directly against Node
   * 24.18 (`Buffer.isEncoding` over ~28 probes spanning every alias, both
   * cases, and near-miss strings like "ucs-16le"/"utf32le"): utf8/utf-8,
   * hex, base64, base64url, latin1, binary, ascii, utf16le/utf-16le,
   * ucs2/ucs-2 — 12 accepted spellings, everything else false. Never
   * throws. */
  isEncodingHelper(): number {
    return this.cached("isEncoding", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefN()], [I32]), "%w.bytes.isEncoding");
      const c = new Code();
      const S = 0;
      const CH = 1;
      const candidates = [
        "utf8",
        "utf-8",
        "hex",
        "base64",
        "base64url",
        "latin1",
        "binary",
        "ascii",
        "utf16le",
        "utf-16le",
        "ucs2",
        "ucs-2",
      ];
      c.i32Const(0);
      for (const lit of candidates) {
        this.emitCiEqLit(c, S, lit, CH);
        c.i32Or();
      }
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.toStrRange:<enc> — (b, f64 rawStart, f64 rawEnd) → str;
   * `toString(enc, start, end)`'s clamp rule, measured directly against
   * Node and confirmed to be its OWN rule, not slice/subarray's: NaN
   * clamps to 0 (not "start of string" via some other default), and a
   * NEGATIVE value clamps STRAIGHT to 0 — there is no "relative to the
   * end" adjustment the way a negative slice index gets (`buf.toString
   * ("utf8", -2)` returns the WHOLE string, not the last 2 chars).
   * `start > end` (after clamping) — or an omitted end past the buffer,
   * clamped down to `b.len` — answers "" (empty), never throws. Reuses
   * toStrHelper for the actual decode by building a temporary VIEW over
   * exactly [start, end) — the SAME storage array, a fresh $bytes struct
   * — rather than duplicating any decode logic. The emitter pushes
   * `f64Const(0)` for an omitted start and `f64Const(Infinity)` for an
   * omitted end (Infinity is not NaN, so it takes the "truncate" branch
   * unchanged, then clamps down to `b.len` — no separate "omitted"
   * sentinel needed). */
  toStrRangeHelper(enc: string): number {
    return this.cached(`toStrRange:${enc}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [this.strRefN()]),
        `%w.bytes.toStrRange:${enc}`,
      );
      const c = new Code();
      const B = 0, RAWSTART = 1, RAWEND = 2;
      const LENI = 3, START = 4, END = 5, VIEW = 6;
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      // start = isNaN(rawStart) ? 0 : trunc(rawStart); clamp to [0, len]
      c.localGet(RAWSTART);
      c.localGet(RAWSTART);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(RAWSTART);
      c.f64Trunc();
      c.end();
      c.f64Const(0);
      c.f64Max();
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Min();
      c.i32TruncF64S();
      c.localSet(START);
      // end = isNaN(rawEnd) ? 0 : trunc(rawEnd); clamp to [0, len]
      c.localGet(RAWEND);
      c.localGet(RAWEND);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(RAWEND);
      c.f64Trunc();
      c.end();
      c.f64Const(0);
      c.f64Max();
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Min();
      c.i32TruncF64S();
      c.localSet(END);
      // view length = max(0, end - start); a view, not a copy — the SAME
      // storage array, matching subarrayHelper's own aliasing (S002).
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(START);
      c.i32Add();
      c.localGet(END);
      c.localGet(START);
      c.i32LtS();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.end();
      c.structNew(this.bytesType());
      c.localSet(VIEW);
      c.localGet(VIEW);
      c.call(this.toStrHelper(enc));
      this.mb.setBody(idx, [I32, I32, I32, this.bytesRef()], c.bytes());
      return idx;
    });
  }

  private bytesVecRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.deps.bytesVec().struct };
  }

  private bytesVecBufRefNN(): ValType {
    return { kind: "ref", nullable: false, typeIndex: this.deps.bytesVec().bufType };
  }

  /** %w.bytes.concatLen — (list: vec(bytes<u8>), f64 total) → bytes<u8>;
   * Buffer.concat(list, totalLength) (scr_bytes_concat_len). The EMPTY-
   * LIST short-circuit runs BEFORE `total` is even looked at — measured
   * directly: `Buffer.concat([], -1)` and `Buffer.concat([], NaN)` both
   * answer `""`, NEITHER throwing, confirming the C reference's own
   * comment here (unlike this round's two other C-reference divergences
   * — this one held up). Otherwise: `total` validates via
   * validateOffHelper ("length", [0, MAX_SAFE_INTEGER]) — THEN
   * emitByteSizeGuard runs (S034's THIRD call site; `total` is already a
   * BYTE count, esz=1) — the doc comment on that guard requires running
   * it AFTER any catchable-RangeError validation, which this preserves.
   * The copy loop truncates (stops once `total` bytes are written,
   * whichever parts are left over are simply never copied) or zero-pads
   * (a fresh `array.new_default` is already zero-filled by WasmGC —
   * measured: `Buffer.concat([a,b], 8)` on a 5-byte sum zero-pads the
   * trailing 3 bytes, matching the C reference's own memcpy-into-a-
   * calloc'd-buffer shape, which this mirrors for free by construction). */
  concatLenHelper(): number {
    return this.cached("concatLen", () => {
      const v = this.deps.bytesVec();
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesVecRef(), F64], [this.bytesRef()]),
        "%w.bytes.concatLen",
      );
      const c = new Code();
      const LIST = 0, TOTAL = 1;
      const LISTLEN = 2, LISTBUF = 3, TOTALI = 4, OUT = 5, O = 6, I = 7, PART = 8, TAKE = 9;
      c.localGet(LIST);
      c.structGet(v.struct, LEN);
      c.localSet(LISTLEN);
      c.localGet(LISTLEN);
      c.i32Eqz();
      c.ifVoid();
      {
        c.i32Const(0);
        c.arrayNewDefault(this.bufType());
        c.i32Const(0);
        c.i32Const(0);
        c.structNew(this.bytesType());
        c.return_();
      }
      c.end();
      this.deps.lit(c, "length");
      c.localGet(TOTAL);
      c.f64Const(9007199254740991);
      c.call(this.validateOffHelper());
      c.i32Eqz();
      c.ifVoid();
      {
        c.refNull(this.bytesType());
        c.return_();
      }
      c.end();
      this.emitByteSizeGuard(c, 1, () => c.localGet(TOTAL));
      c.localGet(TOTAL);
      c.i32TruncF64S();
      c.localSet(TOTALI);
      c.localGet(TOTALI);
      c.arrayNewDefault(this.bufType());
      c.localSet(OUT);
      c.localGet(LIST);
      c.structGet(v.struct, BUF);
      c.localSet(LISTBUF);
      c.i32Const(0);
      c.localSet(O);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LISTLEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(O);
      c.localGet(TOTALI);
      c.i32GeS();
      c.brIf(1);
      c.localGet(LISTBUF);
      c.localGet(I);
      c.arrayGet(v.bufType);
      c.refAsNonNull();
      c.localSet(PART);
      c.localGet(PART);
      c.structGet(this.bytesType(), BLEN);
      c.localGet(TOTALI);
      c.localGet(O);
      c.i32Sub();
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(TOTALI);
      c.localGet(O);
      c.i32Sub();
      c.else_();
      c.localGet(PART);
      c.structGet(this.bytesType(), BLEN);
      c.end();
      c.localSet(TAKE);
      c.localGet(OUT);
      c.localGet(O);
      c.localGet(PART);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(PART);
      c.structGet(this.bytesType(), OFF);
      c.localGet(TAKE);
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(O);
      c.localGet(TAKE);
      c.i32Add();
      c.localSet(O);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(TOTALI);
      c.structNew(this.bytesType());
      this.mb.setBody(
        idx,
        [I32, this.bytesVecBufRefNN(), I32, this.bufRefNN(), I32, I32, this.bytesRef(), I32],
        c.bytes(),
      );
      return idx;
    });
  }

  /** %w.bytes.concat — (list: vec(bytes<u8>)) → bytes<u8>; Buffer.concat
   * (list) with no explicit length — total is the SUM of every part's
   * length, accumulated in F64 (not i32): each part's length is already
   * < 2^31 individually (S034), but summing enough of them in i32
   * arithmetic could wrap (2 near-cap buffers wraps negative; 3+ can
   * wrap back to a small positive) — accumulating in f64 instead (exact
   * up to 2^53, far past anything reachable here) sidesteps that
   * entirely, so emitByteSizeGuard's own check (reached via
   * concatLenHelper, which this defers to once the total is known) is
   * what decides oversized-or-not, not an accidental wraparound. Never
   * returns the SAME reference as a single-element input — measured:
   * `Buffer.concat([a]) === a` is `false` on Node; concat always copies,
   * with no single-element special case. */
  concatHelper(): number {
    return this.cached("concat", () => {
      const v = this.deps.bytesVec();
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesVecRef()], [this.bytesRef()]), "%w.bytes.concat");
      const c = new Code();
      const LIST = 0;
      const LISTLEN = 1, LISTBUF = 2, TOTAL = 3, I = 4;
      c.localGet(LIST);
      c.structGet(v.struct, LEN);
      c.localSet(LISTLEN);
      c.localGet(LIST);
      c.structGet(v.struct, BUF);
      c.localSet(LISTBUF);
      c.f64Const(0);
      c.localSet(TOTAL);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LISTLEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(TOTAL);
      c.localGet(LISTBUF);
      c.localGet(I);
      c.arrayGet(v.bufType);
      c.refAsNonNull();
      c.structGet(this.bytesType(), BLEN);
      c.f64ConvertI32S();
      c.f64Add();
      c.localSet(TOTAL);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(LIST);
      c.localGet(TOTAL);
      c.call(this.concatLenHelper());
      this.mb.setBody(idx, [I32, this.bytesVecBufRefNN(), F64, I32], c.bytes());
      return idx;
    });
  }

  private parseVarNumKind(kind: string): { signed: boolean; le: boolean } {
    if (kind === "ube") return { signed: false, le: false };
    if (kind === "ule") return { signed: false, le: true };
    if (kind === "ibe") return { signed: true, le: false };
    if (kind === "ile") return { signed: true, le: true };
    throw new Error(`typedarrays.ts bug: readNumVar/writeNumVar kind '${kind}' reached parseVarNumKind unguarded`);
  }

  /** %w.bytes.byteLengthError — (f64 byteLength) → (); readUIntLE/BE's
   * `byteLength` argument ladder (scr_bytes_read_var/write_var explicitly
   * reuse scr_bytes_bounds_error for this, per the C reference — the
   * SAME "and"-spelled message family as boundsErrorHelper, confirmed by
   * measurement: `b.readUIntLE(0, 0)` answers "It must be >= 1 and <= 6"
   * (not "&&"). Fixed name ("byteLength") and bounds (min 1, max 6) —
   * unlike boundsErrorHelper's offset (min 0, cap varies), this ladder's
   * numbers never vary, so no parameters beyond the value itself.
   * "Bad integer" here means `trunc(v) != v` with NO separate isFinite
   * check (matching boundsErrorHelper, NOT validateOffHelper) — measured:
   * `readUIntLE(0, Infinity)` and `readUIntLE(0, -Infinity)` BOTH answer
   * the RANGE message ("must be >= 1 and <= 6"), not "must be an
   * integer" — Infinity trivially satisfies `trunc(v)==v` and falls
   * through to the range check instead, same as boundsErrorHelper's
   * offset case. Voids and returns on failure — caller must check the
   * SAME "already invalid" condition itself before calling in (this
   * helper does not re-derive it), matching boundsErrorHelper's own
   * calling convention exactly (not validateOffHelper's i32-return one —
   * the fixed-bounds case never needs a reusable "skip if omitted"
   * caller pattern, so there is nothing to gain from that contract). */
  byteLengthErrorHelper(): number {
    return this.cached("byteLengthError", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], []), "%w.bytes.byteLengthError");
      const c = new Code();
      const VALUE = 0;
      c.localGet(VALUE);
      c.f64Trunc();
      c.localGet(VALUE);
      c.f64Ne();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, 'The value of "byteLength" is out of range. It must be an integer. Received ');
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.return_();
      }
      c.end();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => {
          this.deps.lit(x, 'The value of "byteLength" is out of range. It must be >= 1 and <= 6. Received ');
          x.localGet(VALUE);
          x.call(this.numReceivedHelper());
          x.call(this.deps.concat());
        },
        "ERR_OUT_OF_RANGE",
      );
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** LE/BE-aware byte assembly into an i64 for a RUNTIME width (1-6) —
   * the var-width twin of emitAssembleI64, which unrolls a COMPILE-TIME
   * width; here `WIDTH` is a local holding a runtime i32, so this emits
   * an actual wasm loop instead. `I` is a scratch i32 local. */
  private emitAssembleI64Runtime(
    c: Code,
    BUFL: number,
    ADDR: number,
    WIDTH: number,
    le: boolean,
    BITS: number,
    I: number,
  ): void {
    c.i64Const(0n);
    c.localSet(BITS);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(WIDTH);
    c.i32GeS();
    c.brIf(1);
    c.localGet(BITS);
    c.localGet(BUFL);
    c.localGet(ADDR);
    if (le) {
      c.localGet(I);
      c.i32Add();
    } else {
      c.localGet(WIDTH);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      c.i32Add();
    }
    c.arrayGetU(this.bufType());
    c.i64ExtendI32U();
    c.localGet(I);
    c.i32Const(8);
    c.i32Mul();
    c.i64ExtendI32U();
    c.i64Shl();
    c.i64Or();
    c.localSet(BITS);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  }

  /** The scatter twin of emitAssembleI64Runtime. */
  private emitScatterI64Runtime(
    c: Code,
    BUFL: number,
    ADDR: number,
    WIDTH: number,
    le: boolean,
    BITS: number,
    I: number,
  ): void {
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(WIDTH);
    c.i32GeS();
    c.brIf(1);
    c.localGet(BUFL);
    c.localGet(ADDR);
    if (le) {
      c.localGet(I);
      c.i32Add();
    } else {
      c.localGet(WIDTH);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      c.i32Add();
    }
    c.localGet(BITS);
    c.localGet(I);
    c.i32Const(8);
    c.i32Mul();
    c.i64ExtendI32U();
    c.i64ShrU();
    c.i32WrapI64();
    c.arraySet(this.bufType());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  }

  /** %w.bytes.readNumVar:<ube|ule|ibe|ile> — (bytes<u8>, f64 offset, f64
   * byteLength) → f64; readUIntLE/BE, readIntLE/BE (scr_bytes_read_var).
   * `byteLength` validates FIRST (Node's own order, measured: an
   * out-of-range byteLength AND an out-of-range offset together always
   * report the byteLength error), via byteLengthErrorHelper, THEN the
   * normal offset ladder (boundsErrorHelper, same as the fixed-width
   * family, cap = `len - byteLength`). Assembly is always i64 (byteLength
   * maxes at 6, comfortably inside 8) via the runtime-loop variant. */
  readNumVarHelper(kind: string): number {
    const { signed, le } = this.parseVarNumKind(kind);
    return this.cached(`readNumVar:${kind}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [F64]),
        `%w.bytes.readNumVar:${kind}`,
      );
      const c = new Code();
      const V = 0, OFFSET = 1, BLRAW = 2;
      const WIDTH = 3, LENI = 4, CAP = 5, ADDR = 6, BUFL = 7, BITS = 8, I = 9, SHIFT = 10;
      // byteLength: bad_integer, then range [1,6].
      c.localGet(BLRAW);
      c.f64Trunc();
      c.localGet(BLRAW);
      c.f64Ne();
      c.ifVoid();
      {
        c.localGet(BLRAW);
        c.call(this.byteLengthErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(BLRAW);
      c.f64Const(1);
      c.f64Lt();
      c.localGet(BLRAW);
      c.f64Const(6);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(BLRAW);
        c.call(this.byteLengthErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(BLRAW);
      c.i32TruncF64S();
      c.localSet(WIDTH);
      // offset ladder — same shape as readNumHelper, width is now runtime.
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localGet(WIDTH);
      c.f64ConvertI32S();
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(OFFSET);
      c.f64Trunc();
      c.localGet(OFFSET);
      c.f64Ne();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.localGet(CAP);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(CAP);
        c.call(this.boundsErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      this.emitAssembleI64Runtime(c, BUFL, ADDR, WIDTH, le, BITS, I);
      if (signed) {
        // Sign-extend across the full i64 from a RUNTIME bit width:
        // shift up to bit 63, then arithmetic-shift back down.
        c.i32Const(64);
        c.localGet(WIDTH);
        c.i32Const(8);
        c.i32Mul();
        c.i32Sub();
        c.localSet(SHIFT);
        c.localGet(BITS);
        c.localGet(SHIFT);
        c.i64ExtendI32U();
        c.i64Shl();
        c.localGet(SHIFT);
        c.i64ExtendI32U();
        c.i64ShrS();
        c.localSet(BITS);
        c.localGet(BITS);
        c.f64ConvertI64S();
      } else {
        c.localGet(BITS);
        c.f64ConvertI64U();
      }
      this.mb.setBody(
        idx,
        [I32, I32, F64, I32, this.bufRefNN(), I64, I32, I32],
        c.bytes(),
      );
      return idx;
    });
  }

  /** %w.bytes.writeNumVar:<ube|ule|ibe|ile> — (bytes<u8>, f64 value, f64
   * offset, f64 byteLength) → f64 (offset + byteLength); writeUIntLE/BE,
   * writeIntLE/BE (scr_bytes_write_var). Node's own check order,
   * measured: byteLength, THEN value, THEN offset. Value range is
   * `[0, 256^byteLength - 1]` (unsigned) or the signed twos-complement
   * split of the same span — computed at RUNTIME via repeated
   * multiplication by 256 (no `**` in this tier), rendered into the
   * RangeError with `f64ToStr` (min/max are no longer compile-time
   * constants the way the fixed-width family's are). NaN passes the
   * range gate (every NaN comparison is false) and must be explicitly
   * zeroed before `i64.trunc_f64_s` — that instruction TRAPS on a NaN
   * operand, which would turn Node's "writes 0, succeeds" case into an
   * uncatchable abort if left unguarded (measured: `writeUIntLE(NaN, 0,
   * 3)` succeeds and writes zero bytes on Node). */
  writeNumVarHelper(kind: string): number {
    const { signed, le } = this.parseVarNumKind(kind);
    return this.cached(`writeNumVar:${kind}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64, F64], [F64]),
        `%w.bytes.writeNumVar:${kind}`,
      );
      const c = new Code();
      const V = 0, VALUE = 1, OFFSET = 2, BLRAW = 3;
      const WIDTH = 4, POW = 5, MAXV = 6, MINV = 7, LENI = 8, CAP = 9, ADDR = 10, BUFL = 11, BITS = 12, I = 13, T = 14;
      c.localGet(BLRAW);
      c.f64Trunc();
      c.localGet(BLRAW);
      c.f64Ne();
      c.ifVoid();
      {
        c.localGet(BLRAW);
        c.call(this.byteLengthErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(BLRAW);
      c.f64Const(1);
      c.f64Lt();
      c.localGet(BLRAW);
      c.f64Const(6);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(BLRAW);
        c.call(this.byteLengthErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(BLRAW);
      c.i32TruncF64S();
      c.localSet(WIDTH);
      // pow = 256 ** width, via a runtime loop (no ** in this tier).
      c.f64Const(1);
      c.localSet(POW);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(WIDTH);
      c.i32GeS();
      c.brIf(1);
      c.localGet(POW);
      c.f64Const(256);
      c.f64Mul();
      c.localSet(POW);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      if (signed) {
        c.localGet(POW);
        c.f64Const(2);
        c.f64Div();
        c.f64Const(1);
        c.f64Sub();
        c.localSet(MAXV);
        c.localGet(POW);
        c.f64Const(2);
        c.f64Div();
        c.f64Const(-1);
        c.f64Mul();
        c.localSet(MINV);
      } else {
        c.localGet(POW);
        c.f64Const(1);
        c.f64Sub();
        c.localSet(MAXV);
        c.f64Const(0);
        c.localSet(MINV);
      }
      c.localGet(VALUE);
      c.localGet(MAXV);
      c.f64Gt();
      c.localGet(VALUE);
      c.localGet(MINV);
      c.f64Lt();
      c.i32Or();
      c.ifVoid();
      {
        // Node's value-range message SWITCHES FORMAT at width > 4 —
        // measured directly, not assumed from the C reference (which
        // doesn't mention this at all): byteLength 1-4 renders the usual
        // decimal "must be >= MIN and <= MAX"; byteLength 5-6 renders a
        // SYMBOLIC "must be >= -(2 ** N) and < 2 ** N" (note also: "<",
        // not "<=", and the literal text "2 ** N", not a computed
        // decimal). `width` is only known at RUNTIME here (unlike the
        // fixed-width family, where each kind is its own compile-time-
        // known width), so this branches in the emitted bytecode itself,
        // not at TS build time. `signed` IS compile-time-known (kind is
        // fixed per interned function), so only the width>4 split needs
        // a real wasm `if`.
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            x.localGet(WIDTH);
            x.i32Const(4);
            x.i32GtS();
            x.ifResult(this.strRefN());
            {
              if (signed) {
                this.deps.lit(x, 'The value of "value" is out of range. It must be >= -(2 ** ');
                x.localGet(WIDTH);
                x.i32Const(8);
                x.i32Mul();
                x.i32Const(1);
                x.i32Sub();
                x.f64ConvertI32S();
                x.call(this.deps.f64ToStr());
                x.call(this.deps.concat());
                this.deps.lit(x, ") and < 2 ** ");
                x.call(this.deps.concat());
                x.localGet(WIDTH);
                x.i32Const(8);
                x.i32Mul();
                x.i32Const(1);
                x.i32Sub();
                x.f64ConvertI32S();
                x.call(this.deps.f64ToStr());
                x.call(this.deps.concat());
              } else {
                this.deps.lit(x, 'The value of "value" is out of range. It must be >= 0 and < 2 ** ');
                x.localGet(WIDTH);
                x.i32Const(8);
                x.i32Mul();
                x.f64ConvertI32S();
                x.call(this.deps.f64ToStr());
                x.call(this.deps.concat());
              }
              this.deps.lit(x, ". Received ");
              x.call(this.deps.concat());
            }
            x.else_();
            {
              this.deps.lit(x, 'The value of "value" is out of range. It must be >= ');
              x.localGet(MINV);
              x.call(this.deps.f64ToStr());
              x.call(this.deps.concat());
              this.deps.lit(x, " and <= ");
              x.call(this.deps.concat());
              x.localGet(MAXV);
              x.call(this.deps.f64ToStr());
              x.call(this.deps.concat());
              this.deps.lit(x, ". Received ");
              x.call(this.deps.concat());
            }
            x.end();
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localGet(WIDTH);
      c.f64ConvertI32S();
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(OFFSET);
      c.f64Trunc();
      c.localGet(OFFSET);
      c.f64Ne();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.localGet(CAP);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(CAP);
        c.call(this.boundsErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      // value -> bits: NaN -> 0 explicitly (i64.trunc_f64_s TRAPS on NaN,
      // which would turn Node's "succeeds, writes 0" case into an abort).
      c.localGet(VALUE);
      c.localGet(VALUE);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(VALUE);
      c.f64Trunc();
      c.end();
      c.localSet(T);
      c.localGet(T);
      c.i64TruncF64S();
      c.localSet(BITS);
      this.emitScatterI64Runtime(c, BUFL, ADDR, WIDTH, le, BITS, I);
      c.localGet(OFFSET);
      c.localGet(WIDTH);
      c.f64ConvertI32S();
      c.f64Add();
      this.mb.setBody(
        idx,
        [I32, F64, F64, F64, I32, F64, I32, this.bufRefNN(), I64, I32, F64],
        c.bytes(),
      );
      return idx;
    });
  }

  /* ── increment 18 stage C, round R1: DataView — dataViewNew, the
   * dvGet* / dvSet* integer + float families, the flat OOB RangeError, and
   * BigUint64/BigInt64-as-Number. DataView collapses to bytes<u8> at the
   * IR level (nodes.ts:1448's contract): any elem kind may be the
   * RECEIVER of dataViewNew via `.buffer` — a DataView views raw bytes
   * regardless of what typed array produced them, and this tier's ONE
   * shared byte-granular $bytes representation makes that aliasing exact
   * for free (no separate "DataView storage" concept needed) — so only
   * dataViewNew is elem-templated; every dvGet* / dvSet* method operates on
   * an ALREADY-CONSTRUCTED u8-elem struct (the view dataViewNew returns),
   * needing no esize scaling of its own.
   *
   * Measured directly against Node before writing anything (this
   * increment's standing rule): DataView's bounds contracts are
   * CONSISTENTLY more lenient than Buffer's stage-B ladders — every
   * offset/length argument ToIndex-truncates toward zero (NOT floor) and
   * treats NaN as 0 BEFORE any range check runs, so a non-integer or NaN
   * offset/length never throws on its own, only an out-of-range
   * TRUNCATED value does. get/set OOB is a single FLAT CONSTANT message,
   * "Offset is outside the bounds of the DataView", identical across
   * every width and both directions — no name/min/max parameterization
   * the way Buffer's readNum/writeNum ladder has. dvSet* integer kinds
   * have NO value-range RangeError at all (measured: `setInt8(0, 300)`
   * succeeds, silently wrapping to 44 via the same modular ToInt32/
   * ToUint32 stage A already implements) — only the offset can throw.
   * dvSetFloat32/64 inherit stage B's bit-exact PASSTHROUGH design
   * unchanged (SEMANTICS.md S036 — NaN provenance is a folding-boundary
   * concern, orthogonal to this file). ───────────────────────────────── */

  /** %w.bytes.dvBoundsError — (); throws Node's CONSTANT "Offset is
   * outside the bounds of the DataView" RangeError — measured flat text,
   * no dynamic parts, identical across every dvGet* / dvSet* method and
   * both directions (unlike Buffer's readNum/writeNum ladder). VOID —
   * mirrors setFromHelper's shared-constant-message shape; every caller
   * pushes its own dummy result (or none, if void) and `return_()`s
   * immediately after. */
  private dvBoundsErrorHelper(): number {
    return this.cached("dvBoundsError", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.bytes.dvBoundsError");
      const c = new Code();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => this.deps.lit(x, "Offset is outside the bounds of the DataView"),
        null,
      );
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** Shared CODEGEN (not a callable wasm function — like emitIndexCheck/
   * emitRelIndex, every caller inlines this) for dvGet* / dvSet*'s offset
   * validation. Computes OFFT (locals: OFFARG in; OFFT/RECVBYTES out,
   * caller-owned) and, on failure, calls dvBoundsErrorHelper, runs
   * `pushDummy` (f64Const(0) for a getter's F64 result; a no-op for a
   * void setter), and `return_()`s. `width` is the access size in bytes
   * (1/2/4/8) — the offset-negative and offset+width-past-the-end cases
   * share the ONE flat message (measured: no separate wording for
   * either cause). */
  private emitDvOffsetCheck(
    c: Code,
    V: number,
    OFFARG: number,
    OFFT: number,
    RECVBYTES: number,
    width: number,
    pushDummy: () => void,
  ): void {
    c.localGet(V);
    c.structGet(this.bytesType(), BLEN);
    c.f64ConvertI32S();
    c.localSet(RECVBYTES);
    c.localGet(OFFARG);
    c.localGet(OFFARG);
    c.f64Ne();
    c.ifResult(F64);
    c.f64Const(0);
    c.else_();
    c.localGet(OFFARG);
    c.f64Trunc();
    c.end();
    c.localSet(OFFT);
    c.localGet(OFFT);
    c.f64Const(0);
    c.f64Lt();
    c.localGet(OFFT);
    c.f64Const(width);
    c.f64Add();
    c.localGet(RECVBYTES);
    c.f64Gt();
    c.i32Or();
    c.ifVoid();
    {
      c.call(this.dvBoundsErrorHelper());
      pushDummy();
      c.return_();
    }
    c.end();
  }

  /** The DataView integer method name → (width, signed, hasLE) — hasLE
   * marks the multi-byte kinds whose wasm signature carries a runtime
   * `littleEndian` i32 (u8/i8 take none, matching DV_GETTERS/DV_SETTERS'
   * own `le` field in lower-containers.ts). */
  private parseDvIntMethod(method: string): { width: number; signed: boolean; hasLE: boolean } {
    switch (method) {
      case "dvGetUint8":
      case "dvSetUint8":
        return { width: 1, signed: false, hasLE: false };
      case "dvGetInt8":
      case "dvSetInt8":
        return { width: 1, signed: true, hasLE: false };
      case "dvGetUint16":
      case "dvSetUint16":
        return { width: 2, signed: false, hasLE: true };
      case "dvGetInt16":
      case "dvSetInt16":
        return { width: 2, signed: true, hasLE: true };
      case "dvGetUint32":
      case "dvSetUint32":
        return { width: 4, signed: false, hasLE: true };
      case "dvGetInt32":
      case "dvSetInt32":
        return { width: 4, signed: true, hasLE: true };
      default:
        throw new Error(`typedarrays.ts bug: dv int method '${method}' reached parseDvIntMethod unguarded`);
    }
  }

  /** %w.bytes.<dvGetUint8|dvGetInt8|dvGetUint16|dvGetInt16|dvGetUint32|
   * dvGetInt32> — (bytes<u8>, f64 offset[, i32 littleEndian]) → f64. The
   * littleEndian param is RUNTIME (unlike Buffer's readNum, whose BE/LE
   * choice is compile-time-known from the method NAME) — assembled via
   * emitAssembleI32 called from BOTH arms of a runtime `if`, each arm
   * writing the SAME BITS local, so no stack-balance trickery is needed
   * to merge the two branches (mirrors writeNumVarHelper's runtime-width
   * pattern). u8/i8 take no LE arg at all — width 1 makes byte order
   * moot, so emitAssembleI32 runs with a fixed `le` (either value gives
   * the same single-byte result). */
  dvGetIntHelper(method: string): number {
    const { width, signed, hasLE } = this.parseDvIntMethod(method);
    return this.cached(method, () => {
      const c = new Code();
      let idx: number;
      if (!hasLE) {
        idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64], [F64]), `%w.bytes.${method}`);
        const V = 0, OFFARG = 1;
        const OFFT = 2, RECVBYTES = 3, ADDR = 4, BUFL = 5, BITS = 6;
        this.emitDvOffsetCheck(c, V, OFFARG, OFFT, RECVBYTES, width, () => c.f64Const(0));
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(OFFT);
        c.i32TruncF64S();
        c.i32Add();
        c.localSet(ADDR);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        this.emitAssembleI32(c, BUFL, ADDR, width, true, BITS);
        if (signed) {
          // width is always 1 here (u8/i8 never carry an LE param) —
          // sign-extend from bit 7 up to bit 31 before f64ConvertI32S,
          // the same shift-up/arithmetic-shift-down pattern the hasLE
          // branch below uses for i16/i32.
          c.localGet(BITS);
          c.i32Const(32 - 8 * width);
          c.i32Shl();
          c.i32Const(32 - 8 * width);
          c.i32ShrS();
          c.localSet(BITS);
        }
        c.localGet(BITS);
        if (signed) c.f64ConvertI32S();
        else c.f64ConvertI32U();
        this.mb.setBody(idx, [F64, F64, I32, this.bufRefNN(), I32], c.bytes());
      } else {
        idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64, I32], [F64]), `%w.bytes.${method}`);
        const V = 0, OFFARG = 1, LE = 2;
        const OFFT = 3, RECVBYTES = 4, ADDR = 5, BUFL = 6, BITS = 7;
        this.emitDvOffsetCheck(c, V, OFFARG, OFFT, RECVBYTES, width, () => c.f64Const(0));
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(OFFT);
        c.i32TruncF64S();
        c.i32Add();
        c.localSet(ADDR);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(LE);
        c.ifVoid();
        this.emitAssembleI32(c, BUFL, ADDR, width, true, BITS);
        c.else_();
        this.emitAssembleI32(c, BUFL, ADDR, width, false, BITS);
        c.end();
        if (signed && width < 4) {
          c.localGet(BITS);
          c.i32Const(32 - 8 * width);
          c.i32Shl();
          c.i32Const(32 - 8 * width);
          c.i32ShrS();
          c.localSet(BITS);
        }
        c.localGet(BITS);
        if (signed) c.f64ConvertI32S();
        else c.f64ConvertI32U();
        this.mb.setBody(idx, [F64, F64, I32, this.bufRefNN(), I32], c.bytes());
      }
      return idx;
    });
  }

  /** %w.bytes.<dvSetUint8|dvSetInt8|dvSetUint16|dvSetInt16|dvSetUint32|
   * dvSetInt32> — (bytes<u8>, f64 offset, f64 value[, i32 littleEndian])
   * → (); the getters' mirror. NO value-range RangeError (measured: DV
   * setters never throw on the VALUE, only the offset) — `deps.toInt32()`
   * (stage A's ECMA ToInt32/ToUint32) is the only value→bits step,
   * exactly like the fixed-width Buffer writers' post-range-check
   * truncation, just without the range check itself. */
  dvSetIntHelper(method: string): number {
    const { width, signed: _signed, hasLE } = this.parseDvIntMethod(method);
    void _signed; // ToInt32 covers both signed/unsigned targets identically (modular truncation)
    return this.cached(method, () => {
      const c = new Code();
      let idx: number;
      if (!hasLE) {
        idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64, F64], []), `%w.bytes.${method}`);
        const V = 0, OFFARG = 1, VALUE = 2;
        const OFFT = 3, RECVBYTES = 4, ADDR = 5, BUFL = 6, BITS = 7;
        this.emitDvOffsetCheck(c, V, OFFARG, OFFT, RECVBYTES, width, () => {});
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(OFFT);
        c.i32TruncF64S();
        c.i32Add();
        c.localSet(ADDR);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(VALUE);
        c.call(this.deps.toInt32());
        c.localSet(BITS);
        this.emitScatterI32(c, BUFL, ADDR, width, true, BITS);
        this.mb.setBody(idx, [F64, F64, I32, this.bufRefNN(), I32], c.bytes());
      } else {
        idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64, F64, I32], []), `%w.bytes.${method}`);
        const V = 0, OFFARG = 1, VALUE = 2, LE = 3;
        const OFFT = 4, RECVBYTES = 5, ADDR = 6, BUFL = 7, BITS = 8;
        this.emitDvOffsetCheck(c, V, OFFARG, OFFT, RECVBYTES, width, () => {});
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(OFFT);
        c.i32TruncF64S();
        c.i32Add();
        c.localSet(ADDR);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(VALUE);
        c.call(this.deps.toInt32());
        c.localSet(BITS);
        c.localGet(LE);
        c.ifVoid();
        this.emitScatterI32(c, BUFL, ADDR, width, true, BITS);
        c.else_();
        this.emitScatterI32(c, BUFL, ADDR, width, false, BITS);
        c.end();
        this.mb.setBody(idx, [F64, F64, I32, this.bufRefNN(), I32], c.bytes());
      }
      return idx;
    });
  }

  /** %w.bytes.<dvGetFloat32|dvGetFloat64> — (bytes<u8>, f64 offset, i32
   * littleEndian) → f64. Both float getters DO carry the LE param
   * (DV_GETTERS' `le: true` for both). Reuses stage B's exact reinterpret
   * primitives (f32ReinterpretI32/f64PromoteF32 for the narrow kind,
   * f64ReinterpretI64 for the wide one) — bit-exact passthrough, no NaN
   * handling of any kind on the READ side (matches readNumFloatHelper). */
  dvGetFloatHelper(method: "dvGetFloat32" | "dvGetFloat64", bits = false): number {
    const width = method === "dvGetFloat32" ? 4 : 8;
    // `bits`: getBig(U)int64's raw i64 (no undefined-pattern rewrite)
    const name = bits ? "dvGetBits64" : method;
    return this.cached(name, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64, I32], [bits ? I64 : F64]), `%w.bytes.${name}`);
      const c = new Code();
      const V = 0, OFFARG = 1, LE = 2;
      const OFFT = 3, RECVBYTES = 4, ADDR = 5, BUFL = 6, BITS32 = 7, BITS64 = 8;
      this.emitDvOffsetCheck(c, V, OFFARG, OFFT, RECVBYTES, width, () => (bits ? c.i64Const(0n) : c.f64Const(0)));
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFT);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      if (width === 4) {
        c.localGet(LE);
        c.ifVoid();
        this.emitAssembleI32(c, BUFL, ADDR, 4, true, BITS32);
        c.else_();
        this.emitAssembleI32(c, BUFL, ADDR, 4, false, BITS32);
        c.end();
        c.localGet(BITS32);
        c.f32ReinterpretI32();
        c.f64PromoteF32();
      } else {
        c.localGet(LE);
        c.ifVoid();
        this.emitAssembleI64(c, BUFL, ADDR, 8, true, BITS64);
        c.else_();
        this.emitAssembleI64(c, BUFL, ADDR, 8, false, BITS64);
        c.end();
        if (bits) c.localGet(BITS64);
        else {
          emitNotUndefBits(c, BITS64);
          c.localGet(BITS64);
          c.f64ReinterpretI64();
        }
      }
      this.mb.setBody(idx, [F64, F64, I32, this.bufRefNN(), I32, I64], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.<dvSetFloat32|dvSetFloat64> — (bytes<u8>, f64 offset, f64
   * value, i32 littleEndian) → (); PASSTHROUGH, no NaN canonicalization
   * (SEMANTICS.md S036 — the fold boundary lives in emitter.ts's emitBin,
   * orthogonal to write-side byte assembly; a runtime-computed NaN's bits
   * pass through here exactly like every other value, matching
   * writeNumFloatHelper's current, REVERTED design). */
  dvSetFloatHelper(method: "dvSetFloat32" | "dvSetFloat64", bits = false): number {
    const width = method === "dvSetFloat32" ? 4 : 8;
    // `bits`: setBig(U)int64's value as a raw i64
    const name = bits ? "dvSetBits64" : method;
    return this.cached(name, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, bits ? I64 : F64, I32], []),
        `%w.bytes.${name}`,
      );
      const c = new Code();
      const V = 0, OFFARG = 1, VALUE = 2, LE = 3;
      const OFFT = 4, RECVBYTES = 5, ADDR = 6, BUFL = 7, BITS32 = 8, BITS64 = 9;
      this.emitDvOffsetCheck(c, V, OFFARG, OFFT, RECVBYTES, width, () => {});
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFT);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      if (width === 4) {
        c.localGet(VALUE);
        if (!bits) c.canonNaN();
        c.f32DemoteF64();
        c.i32ReinterpretF32();
        c.localSet(BITS32);
        c.localGet(LE);
        c.ifVoid();
        this.emitScatterI32(c, BUFL, ADDR, 4, true, BITS32);
        c.else_();
        this.emitScatterI32(c, BUFL, ADDR, 4, false, BITS32);
        c.end();
      } else {
        c.localGet(VALUE);
        if (!bits) {
          c.canonNaN();
          c.i64ReinterpretF64();
        }
        c.localSet(BITS64);
        c.localGet(LE);
        c.ifVoid();
        this.emitScatterI64(c, BUFL, ADDR, 8, true, BITS64);
        c.else_();
        this.emitScatterI64(c, BUFL, ADDR, 8, false, BITS64);
        c.end();
      }
      this.mb.setBody(idx, [F64, F64, I32, this.bufRefNN(), I32, I64], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.<dvGetBigUint64Number|dvGetBigInt64Number> — (bytes<u8>,
   * f64 offset, i32 littleEndian) → f64. Only the COMPOSED
   * `Number(view.getBigUint64/getBigInt64(...))` form ever lowers here
   * (the lowering's own comment, nodes.ts:1459) — the 8-byte integer
   * converts to a double exactly as `Number(bigint)` would (measured:
   * matches plain round-to-nearest-even bigint→double conversion, which
   * is exactly what `f64.convert_i64_u`/`f64.convert_i64_s` are spec-
   * required to do), so this is a NUMERIC conversion (f64.convert_i64_*),
   * NOT the bit-reinterpret the float getters use. No sign-extension
   * needed for the signed kind: an 8-byte assembly already occupies the
   * FULL i64 width, so the raw bit pattern IS the correct two's-
   * complement value as-is. */
  dvGetBigHelper(method: "dvGetBigUint64Number" | "dvGetBigInt64Number"): number {
    const signed = method === "dvGetBigInt64Number";
    return this.cached(method, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64, I32], [F64]), `%w.bytes.${method}`);
      const c = new Code();
      const V = 0, OFFARG = 1, LE = 2;
      const OFFT = 3, RECVBYTES = 4, ADDR = 5, BUFL = 6, BITS64 = 7;
      this.emitDvOffsetCheck(c, V, OFFARG, OFFT, RECVBYTES, 8, () => c.f64Const(0));
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFT);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(LE);
      c.ifVoid();
      this.emitAssembleI64(c, BUFL, ADDR, 8, true, BITS64);
      c.else_();
      this.emitAssembleI64(c, BUFL, ADDR, 8, false, BITS64);
      c.end();
      c.localGet(BITS64);
      if (signed) c.f64ConvertI64S();
      else c.f64ConvertI64U();
      this.mb.setBody(idx, [F64, F64, I32, this.bufRefNN(), I64], c.bytes());
      return idx;
    });
  }

  /** %w.bytes.dataViewNew — (receiver: bytes<any elem>, f64 offsetArg,
   * i32 hasLength, f64 lengthArg) → bytes<u8>; `new DataView(x.buffer,
   * byteOffset?, byteLength?)`. PUSH ORDER for every caller: (receiver,
   * offsetArg [f64Const(0) if the source omitted it — measured IDENTICAL
   * to an explicit 0, so no separate hasOffset flag is needed], hasLength
   * [i32 — whether a length arg was written in source], lengthArg
   * [ignored when hasLength=0]).
   *
   * TWO SEPARATE RangeError messages (measured, not shared): offset uses
   * "Start offset N is outside the bounds of the buffer" (N = the
   * TRUNCATED offset, embeds "Infinity" verbatim for an infinite input);
   * length uses "Invalid DataView length N" (same truncation rule).
   * `hasLength` is a REAL flag, not a convenience default: an EXPLICIT
   * `Infinity` length THROWS ("Invalid DataView length Infinity"), so
   * Infinity cannot double as an "omitted" sentinel the way slice/
   * subarray's clamping semantics allow.
   *
   * NOT elem-templated (unlike slice/subarray/etc.) — and deliberately
   * NOT `receiver.BLEN * esize(elem)` for the bounds cap, even though
   * that was this helper's FIRST (wrong) draft. Caught by the corpus
   * census (1407-dataview-bounds.ts's "a view over a VIEW's .buffer"
   * case): `x.buffer` in JS always resolves to the ROOT ArrayBuffer,
   * even when `x` is itself a narrower view (e.g. another DataView with
   * its own smaller off/len window) — Node validates the new view's
   * offset/length against the OWNER's full capacity, not against
   * whatever window `x` itself currently exposes. `receiver.BLEN` is
   * `x`'s OWN element count (correct for x's own window, wrong for the
   * owner's), so bounding against it silently under-counted the owner's
   * true capacity for exactly this rebasing case. The FIX: `array.len`
   * on the shared STORAGE array directly — storage is always the SAME
   * `array (mut i8)` for the whole ownership chain (subarray/dataViewNew
   * never copy, only view), and being byte-granular by construction
   * (stage A's design), its own length IS the owner's total byte
   * capacity, elem-independent, with no scaling needed for ANY receiver
   * elem kind — which is also why this helper needs no `elem` parameter
   * at all, unlike every other view-constructing helper in this file. */
  dataViewNewHelper(): number {
    return this.cached("dataViewNew", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, I32, F64], [this.bytesRef()]),
        "%w.bytes.dataViewNew",
      );
      const c = new Code();
      const V = 0, OFFARG = 1, HASLEN = 2, LENARG = 3;
      const RECVBYTES = 4, OFFT = 5, CAP = 6, LENT = 7;
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.arrayLen();
      c.f64ConvertI32S();
      c.localSet(RECVBYTES);
      c.localGet(OFFARG);
      c.localGet(OFFARG);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(OFFARG);
      c.f64Trunc();
      c.end();
      c.localSet(OFFT);
      c.localGet(OFFT);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(OFFT);
      c.localGet(RECVBYTES);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, "Start offset ");
            x.localGet(OFFT);
            x.call(this.deps.f64ToStr());
            x.call(this.deps.concat());
            this.deps.lit(x, " is outside the bounds of the buffer");
            x.call(this.deps.concat());
          },
          null,
        );
        c.refNull(this.bytesType());
        c.return_();
      }
      c.end();
      c.localGet(RECVBYTES);
      c.localGet(OFFT);
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(HASLEN);
      c.ifResult(F64);
      {
        c.localGet(LENARG);
        c.localGet(LENARG);
        c.f64Ne();
        c.ifResult(F64);
        c.f64Const(0);
        c.else_();
        c.localGet(LENARG);
        c.f64Trunc();
        c.end();
      }
      c.else_();
      c.localGet(CAP);
      c.end();
      c.localSet(LENT);
      c.localGet(HASLEN);
      c.ifVoid();
      {
        c.localGet(LENT);
        c.f64Const(0);
        c.f64Lt();
        c.localGet(LENT);
        c.localGet(CAP);
        c.f64Gt();
        c.i32Or();
        c.ifVoid();
        {
          this.deps.throwError(
            c,
            "%RangeError",
            "RangeError",
            (x) => {
              this.deps.lit(x, "Invalid DataView length ");
              x.localGet(LENT);
              x.call(this.deps.f64ToStr());
              x.call(this.deps.concat());
            },
            null,
          );
          c.refNull(this.bytesType());
          c.return_();
        }
        c.end();
      }
      c.end();
      // OFFT is ROOT-relative already — `.buffer`'s coordinate system is
      // the ROOT ArrayBuffer's, exactly like RECVBYTES above, so the
      // result's OFF is OFFT directly, NOT `receiver.OFF + OFFT`. Adding
      // receiver.OFF here was this helper's SECOND bug (the sibling of
      // the RECVBYTES one): for a receiver that owns its storage
      // (receiver.OFF == 0, the common case) the two are numerically
      // identical, which is exactly why the "view over a VIEW's .buffer"
      // corpus case (1407-dataview-bounds.ts's "rebased" line — a
      // DataView constructed from ANOTHER DataView's `.buffer`, which
      // has its own nonzero OFF) was the only thing that could expose
      // it: double-counting receiver.OFF put the result's window past
      // the storage array's real end, an out-of-bounds struct that only
      // faulted later, on the first dvGet*/dvSet* call through it.
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(OFFT);
      c.i32TruncF64S();
      c.localGet(LENT);
      c.i32TruncF64S();
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [F64, F64, F64, F64], c.bytes());
      return idx;
    });
  }
}

/** Unit U (SEMANTICS.md S119): a double read from bytes whose bits are the
 * f64 slot's undefined pattern reads as that NaN QUIETED (the quiet bit
 * set) — a NaN, never the undefined. Rewrites the i64 bits in `bits`. */
function emitNotUndefBits(c: Code, bits: number): void {
  c.localGet(bits);
  c.i64Const(UNDEF_F64_BITS);
  c.i64Eq();
  c.ifVoid();
  c.localGet(bits);
  c.i64Const(1n << 51n);
  c.i64Or();
  c.localSet(bits);
  c.end();
}
