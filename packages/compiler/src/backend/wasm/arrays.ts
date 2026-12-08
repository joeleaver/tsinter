/* JS arrays over WasmGC: a per-element-type VECTOR — (struct (mut len)
 * (mut buf)) over a growable (array (mut elem)) — because JS arrays
 * grow (arraySet at i == length appends, push exists) and GC arrays are
 * fixed-length. Capacity doubles on append; length is the observable
 * truth and buf.len the capacity.
 *
 * Index semantics are the register's: reads and writes validate that the
 * f64 index is an integer in bounds ([0, len) for reads, [0, len] for
 * writes — i == len appends) and TRAP otherwise (S003's stance — an
 * UNCATCHABLE abort on every tier, scr_trap's native parity; the
 * may-throw analysis counts runtime traps as aborts, so the exception
 * protocol deliberately does NOT catch these). Ref-element reads trap
 * on an absent (null) slot, SEMANTICS.md 46's arrayNewLen rule.
 *
 * Unit U (deps.undefSlots — every module compile() builds; SEMANTICS.md
 * S119): an element can hold its kind's undefined (f64: the signaling-NaN
 * pattern, bool: 2, ref: null). `getOrUndef` answers it for an index
 * naming no element, `set` grows the array past its end with the gap
 * holding it (and raises the module's holes flag), and an absent ref slot
 * reads as it — except in a union vector, whose undefined is an interned
 * instance the emitter maps at its arrayGet.
 *
 * Everything is keyed by the element's VALUE representation: one struct,
 * one buffer type, one helper family per distinct element type, interned.
 * The emitter injects what element formatting needs (strEq for string
 * equality, f64ToStr and literal pushing for join). */
import { addZeroTailType, Code } from "./code.js";
import { F64, I32, ModuleBuilder, type FieldType, type StorageType, type ValType } from "./module.js";
import { emitFlat } from "./strings.js";
import { MAX_STRING_LENGTH } from "./ropes.js";
import { UNDEF_BOOL, UNDEF_F64_BITS } from "./undef.js";
import { emitVecCopy, emitVecRead, type DynElemHooks } from "./dyn-array.js";
import { emitCapClamp, emitDoubledCap, emitGrowNeedCheck, type VecGrowLimit } from "./vec-grow.js";

export interface VecDeps {
  /** %w.strEq's index (content equality for string elements). */
  strEq: () => number;
  /** Flatten the string value on the stack to `$chars` (strings.ts
   * emitFlat) — string elements are stored as string VALUES. */
  flat: (c: Code) => void;
  /** Strings unit S3, a module with slice views: a string value's length
   * without flattening (ropes.ts %w.str.len) and its copy into a flat
   * array straight from its window (slices.ts %w.str.copyInto: dest,
   * pos, value → units copied) — join then never materialises a view. */
  strViews?: { len: () => number; copyInto: () => number };
  /** The flat string type `(ref null $chars)`. */
  strRef: () => ValType;
  /** %w.f64ToStr's index (join over number elements). */
  f64ToStr: () => number;
  /** BigInt elements (the "vec(bigint)" vector): `===` by value
   * (bigint.ts), for indexOf/includes. */
  bigEq?: () => number;
  /** %w.concat's index (join accumulates by concatenation). */
  concat: () => number;
  /** Push an interned string literal onto `c`'s stack. */
  lit: (c: Code, s: string) => void;
  /** Builds a class-error instance and fills the exception cell — the
   * SAME emitSetCellError route typed/array-methods.ts's BytesBuilder.withHelper
   * uses for the array `with`'s catchable RangeError (INC-27 U2): the
   * caller pushes a dummy result and returns immediately;
   * the outer emitter call site does the pending-check-and-propagate
   * half via emitPendingCheck after the `call`, exactly as the bytes
   * `with` call site already does. */
  throwError: (
    c: Code,
    className: string,
    name: string,
    pushMessage: (c: Code) => void,
    codeLit: string | null,
  ) => void;
  /** Unit U (SEMANTICS.md S119): elements can hold their kind's undefined
   * — a read past the end answers it, a write past the end grows the
   * array with holes, and an absent ref slot reads as undefined. */
  undefSlots?: boolean;
  /** Unit U: the module's "a hole was made" flag (an i32 global set by
   * the first write past an array's end). */
  holesFlag?: () => number;
  /** Unit U: the reserved-tag union instance (unions.ts), a union vector's
   * hole — every union observer reads it as undefined. */
  unionUndefGlobal?: () => number;
  /** Object keys (docs/design/object-keys.md): vectors carry the
   * identity-hash slot (VEC_IDH). */
  idSlot?: boolean;
  /** GH #214: a dyn-slot vector's element reads and value-making copies,
   * by accessor class (dyn-array.ts); absent, every read is raw. */
  dynElems?: DynElemHooks;
}

/** How elements compare (===/SameValueZero) and format (join). */
export type ElemKind = "f64" | "bool" | "string" | "ref";

export interface VecInfo {
  key: string;
  struct: number;
  bufType: number;
  storage: StorageType;
  elemVal: ValType;
  elemKind: ElemKind;
  /** Ref-typed elements trap on absent-slot reads. */
  refElem: boolean;
}

// Vec struct field indices — exported so callers holding a bare
// (struct, bufType) pair from VecInfo (maps.ts's addAll/toArray, which
// read/write a caller-supplied seed/target vec directly rather than
// going through this builder's own methods) don't have to hardcode the
// layout as an undocumented assumption (review MINOR-2).
export const LEN = 0;
export const BUF = 1;
/** The identity-hash slot, in a module with identity-keyed containers. */
export const VEC_IDH = 2;

export class VecBuilder {
  private readonly infos = new Map<string, VecInfo>();
  private readonly fns = new Map<string, number>();

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly deps: VecDeps,
  ) {}

  /** The vector types for one element representation, interned. */
  info(key: string, elemVal: ValType, storage: StorageType, elemKind: ElemKind): VecInfo {
    const existing = this.infos.get(key);
    if (existing !== undefined) return existing;
    const bufType = this.mb.arrayType(storage, true);
    const fields: FieldType[] = [
      { storage: I32, mutable: true },
      { storage: { kind: "ref", nullable: false, typeIndex: bufType }, mutable: true },
      // Object keys: the identity-hash slot (VEC_IDH), zeroed at every
      // struct.new by code.ts's zero-tail rule.
      ...(this.deps.idSlot === true ? [{ storage: I32, mutable: true }] : []),
    ];
    // Interned apart (module.ts idSlotStructType) so the zero tail rewrites
    // no other struct.new of an identical layout.
    const struct = this.deps.idSlot === true ? this.mb.idSlotStructType(fields) : this.mb.structType(fields);
    if (this.deps.idSlot === true) addZeroTailType(struct);
    const made: VecInfo = {
      key,
      struct,
      bufType,
      storage,
      elemVal,
      elemKind,
      refElem: elemVal.kind === "ref",
    };
    this.infos.set(key, made);
    return made;
  }

  vecRef(v: VecInfo): ValType {
    return { kind: "ref", nullable: true, typeIndex: v.struct };
  }

  private cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  /** buf[i] with the storage-appropriate get, plus the absent-slot trap
   * for ref elements. Expects (buf, i) on the stack. */
  emitElemRead(c: Code, v: VecInfo): void {
    emitVecRead(c, v, this.deps.dynElems, "get");
    // Unit U: an absent ref slot IS the element's undefined (null) — except
    // in a union-element vector, whose undefined is an interned instance
    // (the emitter's arrayGet maps null to it; other readers stay loud).
    if (v.refElem && !(this.deps.undefSlots === true && v.key !== "vec(union)")) c.refAsNonNull();
  }

  /** Unit U: pushes the element kind's undefined (f64: the signaling-NaN
   * pattern; bool: 2; ref: null — a union vector's caller maps it). */
  emitUndef(c: Code, v: VecInfo): void {
    // A dyn slot's undefined is the undefined box: a null slot is a hole.
    if (this.deps.dynElems?.owns(v) === true) {
      this.deps.dynElems.undef(c);
      return;
    }
    if (v.key === "vec(union)" && this.deps.unionUndefGlobal !== undefined) {
      c.globalGet(this.deps.unionUndefGlobal());
      return;
    }
    if (v.elemKind === "f64") {
      c.i64Const(UNDEF_F64_BITS);
      c.f64ReinterpretI64();
    } else if (v.elemKind === "bool") {
      c.i32Const(UNDEF_BOOL);
    } else {
      if (v.elemVal.kind !== "ref") throw new Error("emitUndef on a non-ref element");
      c.refNull(v.elemVal.typeIndex);
    }
  }

  /** %w.vec.hasUndef — (vec) → i32: unit U's scan for an element holding
   * its kind's undefined (f64: the signaling-NaN pattern; bool: 2; ref:
   * null — in a union vector only a hole is null). */
  hasUndef(v: VecInfo, unionUndefTag = -1): number {
    return this.cached(`${v.key}:hasUndef:${unionUndefTag}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.vecRef(v)], [I32]), `%w.vec.hasUndef:${v.key}:${unionUndefTag}`);
      const c = new Code();
      const V = 0;
      const I = 1;
      const N = 2;
      const E = 3;
      const T = 4;
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      emitVecRead(c, v, this.deps.dynElems, "has");
      if (v.elemKind === "f64") {
        c.i64ReinterpretF64();
        c.i64Const(UNDEF_F64_BITS);
        c.i64Eq();
      } else if (v.elemKind === "bool") {
        c.i32Const(UNDEF_BOOL);
        c.i32Eq();
      } else if (v.key === "vec(union)") {
        // a union element: null (a grown gap), the reserved tag (-1), or
        // the union's own undefined arm (an elision's or an explicit one)
        c.localTee(E);
        c.refIsNull();
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(E);
        if (v.elemVal.kind !== "ref") throw new Error("union vector element is not a ref");
        c.structGet(v.elemVal.typeIndex, 0);
        c.localTee(T);
        c.i32Const(-1);
        c.i32Eq();
        c.localGet(T);
        c.i32Const(unionUndefTag);
        c.i32Eq();
        c.i32Or();
        c.end();
      } else {
        c.refIsNull();
      }
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [I32, I32, v.elemVal, I32], c.bytes());
      return idx;
    });
  }

  /** %w.vec.getU — (vec, f64) → elem: unit U's `a[i]`. An integer index in
   * [0, len) reads the element; any other index — past the end, negative,
   * fractional, NaN — names no element, and JS answers undefined
   * (SEMANTICS.md S119; the native lanes keep S003's trap). */
  getOrUndef(v: VecInfo): number {
    return this.cached(`${v.key}:getU`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64], [v.elemVal]),
        `%w.vec.getU:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const X = 1;
      const I = 2;
      // in range: i = trunc_sat(x) names x exactly (fractions, NaN and
      // out-of-i32 values fail) and 0 <= i < len (unsigned: negatives fail)
      c.localGet(X);
      c.i32TruncSatF64S();
      c.localTee(I);
      c.f64ConvertI32S();
      c.localGet(X);
      c.f64Eq();
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.i32LtU();
      c.i32And();
      c.ifResult(v.elemVal);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      this.emitElemRead(c, v);
      c.else_();
      this.emitUndef(c, v);
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.vec.getUi — getOrUndef with an i32 index (perf unit P1: an index
   * the emitter proved int32-valued). The same answer as getOrUndef for
   * that integer: in [0, len) reads, anything else is undefined. */
  getOrUndefI32(v: VecInfo): number {
    return this.cached(`${v.key}:getUi`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.vecRef(v), I32], [v.elemVal]), `%w.vec.getUi:${v.key}`);
      const c = new Code();
      const V = 0;
      const I = 1;
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.i32LtU();
      c.ifResult(v.elemVal);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      this.emitElemRead(c, v);
      c.else_();
      this.emitUndef(c, v);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** Validates the f64 index in local X: an integer, ≥ 0, and ≤ the limit
   * `pushLimitF64` pushes. Traps otherwise (S003); leaves the i32 index
   * in local I. */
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

  /** if (slot L is beyond capacity) → fresh buffer at max(4, 2*cap), old
   * LEN elements copied over, installed. NB is a (ref null buf) local. */
  private emitEnsureCapacity(c: Code, v: VecInfo, V: number, L: number, NB: number): void {
    c.localGet(L);
    c.localGet(V);
    c.structGet(v.struct, BUF);
    c.arrayLen();
    c.i32GeS();
    c.ifVoid();
    {
      // ncap = (cap * 2) | 4 — doubles, and lifts the cap-0 empty case
      // to 4; L == len ≤ cap keeps the slot inside the new buffer. A dyn
      // vector stops past its limit and caps the doubling (vec-grow.ts).
      const lim = this.growLimit(v);
      emitGrowNeedCheck(c, lim, (x) => { x.localGet(L); x.i32Const(1); x.i32Add(); });
      emitCapClamp(c, lim, (x) => emitDoubledCap(x, (y) => { y.localGet(V); y.structGet(v.struct, BUF); y.arrayLen(); }));
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.arrayCopy(v.bufType, v.bufType);
      c.localGet(V);
      c.localGet(NB);
      c.refAsNonNull();
      c.structSet(v.struct, BUF);
    }
    c.end();
  }

  /** A dyn-slot vector's length limit (vec-grow.ts); none for others. */
  private growLimit(v: VecInfo): VecGrowLimit | undefined {
    return this.deps.dynElems?.owns(v) === true ? this.deps.dynElems.growLimit : undefined;
  }

  private nullableBuf(v: VecInfo): ValType {
    return { kind: "ref", nullable: true, typeIndex: v.bufType };
  }

  /** %w.vec.newLen — (f64) → vec of n ABSENT slots (arrayNewLen: ref
   * elements start null, reads trap until assigned — SEMANTICS.md 46).
   * The bound truncates; negative/NaN give an empty array; a bound at or
   * past 2^31 traps (allocation that size is unrepresentable anyway). */
  newLen(v: VecInfo): number {
    return this.cached(`${v.key}:newLen`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.vecRef(v)]), `%w.vec.newLen:${v.key}`);
      const c = new Code();
      const X = 0;
      const N = 1; // i32
      c.localGet(X);
      c.f64Const(1);
      c.f64Ge();
      c.ifResult(I32);
      {
        c.localGet(X);
        c.f64Const(2147483648);
        c.f64Ge();
        c.ifVoid();
        c.unreachable();
        c.end();
        c.localGet(X);
        c.f64Trunc();
        c.i32TruncF64S();
      }
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(N);
      c.localGet(N);
      c.localGet(N);
      c.arrayNewDefault(v.bufType);
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.vec.get — (vec, f64) → elem; traps outside [0, len). */
  get(v: VecInfo): number {
    return this.cached(`${v.key}:get`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64], [v.elemVal]),
        `%w.vec.get:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const X = 1;
      const I = 2;
      this.emitIndexCheck(c, X, I, () => {
        c.localGet(V);
        c.structGet(v.struct, LEN);
        c.i32Const(1);
        c.i32Sub();
        c.f64ConvertI32S();
      });
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      this.emitElemRead(c, v);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.vec.getFlat:<key> — `get` over a string[] whose element arrives
   * FLAT (`$chars`, deps.flat): the element read for helpers that walk a
   * string array's code units (path.join, argv/env vectors, spawn args). */
  getFlat(v: VecInfo): number {
    return this.cached(`${v.key}:getFlat`, () => {
      const strRefT = this.deps.strRef();
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64], [strRefT]),
        `%w.vec.getFlat:${v.key}`,
      );
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.call(this.get(v));
      this.deps.flat(c);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.vec.flatBuf:<key> — (vec) → a fresh `(array (mut (ref null
   * $chars)))` the size of a string[]'s buffer, every slot flattened
   * (deps.flat; an absent slot stays null). The crossing for helpers that
   * take a string array's raw buffer (http's header lists): their own
   * flat string array, never the vector's string-VALUE buffer. A COPY:
   * sound because every such consumer only reads it (http.ts
   * resWriteHeadNV/resWriteHeadPairs/writeHeadOdd/clientRequestNew read
   * names and values with array.get, never array.set), and the copy is
   * never handed back to user code. */
  flatBuf(v: VecInfo): number {
    return this.cached(`${v.key}:flatBuf`, () => {
      const strRefT = this.deps.strRef();
      const flatT = this.mb.arrayType(strRefT, true);
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v)], [{ kind: "ref", nullable: true, typeIndex: flatT }]),
        `%w.vec.flatBuf:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const B = 1;
      const N = 2;
      const I = 3;
      const OUT = 4;
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localTee(B);
      c.arrayLen();
      c.localTee(N);
      c.arrayNewDefault(flatT);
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
      c.localGet(B);
      c.localGet(I);
      c.arrayGet(v.bufType);
      this.deps.flat(c);
      c.arraySet(flatT);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      this.mb.setBody(idx, [this.nullableBuf(v), I32, I32, { kind: "ref", nullable: true, typeIndex: flatT }], c.bytes());
      return idx;
    });
  }

  /** %w.vec.fromFlatBuf:<key> — (flat string array) → a string[] of
   * exactly its elements: flatBuf's inverse, for helpers that build their
   * own `(array (mut (ref null $chars)))` (http's raw header lists). A
   * flat string IS a string value, so this is one array.copy into a
   * value buffer. */
  fromFlatBuf(v: VecInfo): number {
    return this.cached(`${v.key}:fromFlatBuf`, () => {
      const flatT = this.mb.arrayType(this.deps.strRef(), true);
      const idx = this.mb.declareFunc(
        this.mb.funcType([{ kind: "ref", nullable: true, typeIndex: flatT }], [this.vecRef(v)]),
        `%w.vec.fromFlatBuf:${v.key}`,
      );
      const c = new Code();
      const SRC = 0;
      const N = 1;
      const B = 2;
      c.localGet(SRC);
      c.arrayLen();
      c.localTee(N);
      c.arrayNewDefault(v.bufType);
      c.localTee(B);
      c.i32Const(0);
      c.localGet(SRC);
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(v.bufType, flatT);
      c.localGet(N);
      c.localGet(B);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }

  /** %w.vec.set — (vec, f64, elem) → (); [0, len] with i == len append. */
  set(v: VecInfo): number {
    return this.cached(`${v.key}:set`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, v.elemVal], []),
        `%w.vec.set:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const X = 1;
      const E = 2;
      const I = 3;
      const NB = 4;
      if (this.deps.undefSlots === true) {
        // Unit U (SEMANTICS.md S119): any integer index up to 2^31 - 2 is
        // writable — a write at or past the end goes out of line
        // (setGrow: the append, or the growth past the end that leaves
        // holes), so the in-range write stays the one store. A negative or
        // fractional index (an ordinary property in JS, not an element)
        // still traps.
        this.emitIndexCheck(c, X, I, () => c.f64Const(2147483646));
        c.localGet(I);
        c.localGet(V);
        c.structGet(v.struct, LEN);
        c.i32GeS();
        c.ifVoid();
        c.localGet(V);
        c.localGet(I);
        c.call(this.setGrow(v));
        c.end();
        c.localGet(V);
        c.structGet(v.struct, BUF);
        c.localGet(I);
        c.localGet(E);
        c.arraySet(v.bufType);
        this.mb.setBody(idx, [I32, this.nullableBuf(v)], c.bytes());
        return idx;
      }
      this.emitIndexCheck(c, X, I, () => {
        c.localGet(V);
        c.structGet(v.struct, LEN);
        c.f64ConvertI32S();
      });
      // Append: grow capacity if needed, then bump len.
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.i32Eq();
      c.ifVoid();
      this.emitEnsureCapacity(c, v, V, I, NB);
      c.localGet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.structSet(v.struct, LEN);
      c.end();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      c.localGet(E);
      c.arraySet(v.bufType);
      this.mb.setBody(idx, [I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }

  /** %w.vec.setGrow — (vec, i32 i) → (), i ≥ length: unit U's out-of-line
   * half of `a[i] = x` — the gap (growGap) when i > length, then the
   * append's capacity and length (the caller stores slot i). */
  private setGrow(v: VecInfo): number {
    return this.cached(`${v.key}:setGrow`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.vecRef(v), I32], []), `%w.vec.setGrow:${v.key}`);
      const c = new Code();
      const V = 0;
      const I = 1;
      const NB = 2;
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.i32GtS();
      c.ifVoid();
      c.localGet(V);
      c.localGet(I);
      c.call(this.growGap(v));
      c.end();
      this.emitEnsureCapacity(c, v, V, I, NB);
      c.localGet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.structSet(v.struct, LEN);
      this.mb.setBody(idx, [this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }

  /** %w.vec.growGap — (vec, i32 i) → (): unit U's write past the end (i >
   * length). JS grows the array to i + 1 and leaves HOLES at [length, i),
   * which read as undefined: the gap holds the element's undefined, the
   * length becomes i (the caller's append path then takes slot i), and
   * the module's holes flag is raised (SEMANTICS.md S119 (b)). */
  private growGap(v: VecInfo): number {
    return this.cached(`${v.key}:growGap`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.vecRef(v), I32], []), `%w.vec.growGap:${v.key}`);
      const c = new Code();
      const V = 0;
      const I = 1;
      const NB = 2;
      const J = 3;
      // capacity for slot I: grow to max(2 * cap | 4, I + 1), within a
      // dyn vector's limit (vec-grow.ts)
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.arrayLen();
      c.i32GeS();
      c.ifVoid();
      const lim = this.growLimit(v);
      emitGrowNeedCheck(c, lim, (x) => { x.localGet(I); x.i32Const(1); x.i32Add(); });
      emitCapClamp(c, lim, (x) => {
        emitDoubledCap(x, (y) => { y.localGet(V); y.structGet(v.struct, BUF); y.arrayLen(); });
        x.localTee(J);
        x.localGet(I);
        x.i32Const(1);
        x.i32Add();
        x.localGet(J);
        x.localGet(I);
        x.i32GtS();
        x.select();
      });
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.arrayCopy(v.bufType, v.bufType);
      c.localGet(V);
      c.localGet(NB);
      c.refAsNonNull();
      c.structSet(v.struct, BUF);
      c.end();
      // fill [len, I) with the element's undefined
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(I);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(J);
      this.emitUndef(c, v);
      c.arraySet(v.bufType);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      c.localGet(I);
      c.structSet(v.struct, LEN);
      if (this.deps.holesFlag !== undefined) {
        c.i32Const(1);
        c.globalSet(this.deps.holesFlag());
      }
      this.mb.setBody(idx, [this.nullableBuf(v), I32], c.bytes());
      return idx;
    });
  }

  /** %w.vec.push1 — (vec, elem) → (); the unchecked append. */
  pushOne(v: VecInfo): number {
    return this.cached(`${v.key}:push1`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), v.elemVal], []),
        `%w.vec.push1:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const E = 1;
      const L = 2;
      const NB = 3;
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      this.emitEnsureCapacity(c, v, V, L, NB);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(L);
      c.localGet(E);
      c.arraySet(v.bufType);
      c.localGet(V);
      c.localGet(L);
      c.i32Const(1);
      c.i32Add();
      c.structSet(v.struct, LEN);
      this.mb.setBody(idx, [I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }

  /** %w.vec.pushN — (vec, srcVec) → (); append a whole array (spread). */
  pushSpread(v: VecInfo): number {
    return this.cached(`${v.key}:pushN`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), this.vecRef(v)], []),
        `%w.vec.pushN:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const S = 1;
      const L = 2;
      const N = 3;
      const NB = 4;
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      c.localGet(S);
      c.structGet(v.struct, LEN);
      c.localSet(N);
      // Ensure the last new slot (L + N - 1) fits; a doubling may not
      // suffice for a large source, so grow to exactly the need then.
      c.localGet(L);
      c.localGet(N);
      c.i32Add();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.arrayLen();
      c.i32GtS();
      c.ifVoid();
      {
        // ncap = max(2*cap | 4, L + N), within a dyn vector's limit
        // (vec-grow.ts)
        const lim = this.growLimit(v);
        const need = (x: Code): void => { x.localGet(L); x.localGet(N); x.i32Add(); };
        const doubled = (x: Code): void => emitDoubledCap(x, (y) => { y.localGet(V); y.structGet(v.struct, BUF); y.arrayLen(); });
        emitGrowNeedCheck(c, lim, need);
        emitCapClamp(c, lim, (x) => {
          need(x);
          doubled(x);
          need(x);
          doubled(x);
          x.i32GtS();
          x.select();
        });
        c.arrayNewDefault(v.bufType);
        c.localSet(NB);
        c.localGet(NB);
        c.i32Const(0);
        c.localGet(V);
        c.structGet(v.struct, BUF);
        c.i32Const(0);
        c.localGet(L);
        c.arrayCopy(v.bufType, v.bufType);
        c.localGet(V);
        c.localGet(NB);
        c.refAsNonNull();
        c.structSet(v.struct, BUF);
      }
      c.end();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(L);
      c.localGet(S);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(N);
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      c.localGet(V);
      c.localGet(L);
      c.localGet(N);
      c.i32Add();
      c.structSet(v.struct, LEN);
      this.mb.setBody(idx, [I32, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }

  /** Pushes elem-equality of (a: elemVal, b: elemVal) from locals — ===
   * for indexOf, SameValueZero for includes (NaN equals NaN). */
  private emitElemEq(c: Code, v: VecInfo, A: number, B: number, sameValueZero: boolean): void {
    switch (v.elemKind) {
      case "f64":
        if (this.deps.undefSlots === true) {
          // Unit U: undefined (the signaling-NaN pattern) equals only
          // undefined — and, for SameValueZero, is not "a NaN".
          const isU = (L: number): void => {
            c.localGet(L);
            c.i64ReinterpretF64();
            c.i64Const(UNDEF_F64_BITS);
            c.i64Eq();
          };
          isU(A);
          isU(B);
          c.i32And();
          isU(A);
          isU(B);
          c.i32Or();
          c.i32Eqz();
          c.localGet(A);
          c.localGet(B);
          c.f64Eq();
          if (sameValueZero) {
            c.localGet(A);
            c.localGet(A);
            c.f64Ne();
            c.localGet(B);
            c.localGet(B);
            c.f64Ne();
            c.i32And();
            c.i32Or();
          }
          c.i32And();
          c.i32Or();
          return;
        }
        c.localGet(A);
        c.localGet(B);
        c.f64Eq();
        if (sameValueZero) {
          c.localGet(A);
          c.localGet(A);
          c.f64Ne();
          c.localGet(B);
          c.localGet(B);
          c.f64Ne();
          c.i32And();
          c.i32Or();
        }
        return;
      case "bool":
        c.localGet(A);
        c.localGet(B);
        c.i32Eq();
        return;
      case "string":
        // An absent (null) slot is unequal to every needle — and must not
        // reach strEq, whose arrayLen would trap on it.
        c.localGet(A);
        c.refIsNull();
        c.ifResult(I32);
        if (this.deps.undefSlots === true) {
          // Unit U: an undefined element equals an undefined needle.
          c.localGet(B);
          c.refIsNull();
        } else {
          c.i32Const(0);
        }
        c.else_();
        c.localGet(A);
        this.deps.flat(c);
        c.localGet(B);
        this.deps.flat(c);
        c.call(this.deps.strEq());
        c.end();
        return;
      case "ref":
        if (v.key === "vec(bigint)" && this.deps.bigEq !== undefined) {
          // by value; an absent (null) slot equals only another
          c.localGet(A);
          c.refIsNull();
          c.localGet(B);
          c.refIsNull();
          c.i32Or();
          c.ifResult(I32);
          c.localGet(A);
          c.localGet(B);
          c.refEq();
          c.else_();
          c.localGet(A);
          c.localGet(B);
          c.call(this.deps.bigEq());
          c.end();
          return;
        }
        c.localGet(A);
        c.localGet(B);
        c.refEq();
        return;
    }
  }

  /** %w.vec.indexOf / includes — (vec, needle, from f64) → f64/i32.
   * `from` is JS's relative fromIndex (negative = len + from, clamped). */
  search(v: VecInfo, includes: boolean): number {
    const name = includes ? "includes" : "indexOf";
    return this.cached(`${v.key}:${name}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), v.elemVal, F64], [includes ? I32 : F64]),
        `%w.vec.${name}:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const NEEDLE = 1;
      const FROM = 2;
      const L = 3; // i32 len
      const I = 4; // i32 cursor
      const E = 5; // elem scratch
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      // start = the relative/clamped fromIndex (NaN reads as 0).
      this.emitRelIndex(c, FROM, L);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      // Raw element read: an absent slot must not trap a SEARCH — it is
      // simply unequal to any needle (the needle itself is never null).
      emitVecRead(c, v, this.deps.dynElems, includes ? "get" : "has");
      c.localSet(E);
      this.emitElemEq(c, v, E, NEEDLE, includes);
      c.ifVoid();
      if (includes) c.i32Const(1);
      else {
        c.localGet(I);
        c.f64ConvertI32S();
      }
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      if (includes) c.i32Const(0);
      else c.f64Const(-1);
      this.mb.setBody(idx, [I32, I32, v.elemVal], c.bytes());
      return idx;
    });
  }

  /** %w.vec.join — (vec, sep) → str. Scalar/string elements format
   * inline; a "ref" elemKind element (INC-27 U2: a union of
   * {number,string,boolean}∪{null,undefined} arms, the front end's own
   * join element fence (lowering/containers/array-method.ts) —
   * a record/class/nested-array/function element is refused at the
   * front end before it ever reaches here) formats via `refJoinToStr`,
   * the caller's per-arm ToString helper index (unions.ts's
   * toStrForJoin) — arrays.ts stays element-representation-agnostic and
   * never itself inspects a union's arm list. A "ref" elemKind array
   * reaching here with `refJoinToStr` still null is an emitter bug (the
   * refusal belongs at the call site, before this helper is even
   * requested). CACHE KEY: `vecKeyFor`'s `v.key` is deliberately ONE
   * shared "vec(union)" key for EVERY union-element array (every union
   * value is a ref to the same base struct — vecKeyFor's own documented
   * reason), so `${v.key}:join` alone would collide TWO DIFFERENT
   * unions' join calls onto the SAME cached function (measured:
   * `(string|undefined)[]` and `(number|string|null)[]` join
   * calls in one module shared one cached `%w.vec.join:vec(union)` and
   * the SECOND union's runtime tag hit the FIRST union's arm casts —
   * "illegal cast"). `refJoinToStr` is called EAGERLY (outside the
   * lazy `cached` builder) so its own already-interned helper INDEX can
   * fold into the join helper's cache key — never re-deriving a
   * "structural union identity" arrays.ts has no business knowing. */
  join(v: VecInfo, strRefT: ValType, refJoinToStr: (() => number) | null = null): number {
    const refIdx = refJoinToStr === null ? null : refJoinToStr();
    return this.cached(`${v.key}:join:${refIdx ?? "-"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), strRefT], [strRefT]),
        `%w.vec.join:${v.key}`,
      );
      // Board #291: measure, then copy ONCE. The old body accumulated
      // with %w.concat per element — every step copied everything built
      // so far, O(total * count), which made a global regex replace (its
      // result is a join of the pieces) quadratic. Pass 1 formats each
      // element (a string element is read as is; any other kind is
      // formatted once into PARTS so pass 2 never formats twice) and sums
      // the lengths; pass 2 copies separator and parts into one fresh
      // array. Element order, the formatter calls and the absent-slot
      // trap are unchanged.
      const strType = (strRefT as { typeIndex: number }).typeIndex;
      const partsType = this.mb.arrayType(strRefT, true);
      const partsRefT: ValType = { kind: "ref", nullable: true, typeIndex: partsType };
      const c = new Code();
      const V = 0;
      const SEP = 1;
      const L = 2; // i32
      const I = 3; // i32
      const TOT = 4; // i32
      const POS = 5; // i32
      const S = 6; // str
      const DEST = 7; // str
      const PARTS = 8; // parts (non-string elements only)
      const S0 = 9; // f64 (unit U scratch)
      const B0 = 10; // i32 (unit U scratch)
      const EQ = 11; // the element value (unit U scratch)
      const stringElems = v.elemKind === "string";
      const views = stringElems ? this.deps.strViews : undefined;
      const undef = this.deps.undefSlots === true;
      /** Unit U: an undefined string element (null) joins as "". */
      const emptyIfUndef = (): void => {
        if (!undef || !stringElems) return;
        c.localTee(EQ);
        c.refIsNull();
        c.ifResult(v.elemVal);
        this.deps.lit(c, "");
        c.else_();
        c.localGet(EQ);
        c.end();
      };
      /** A string element's VALUE (views: measured and copied in place). */
      const elemValue = (): void => {
        c.localGet(V);
        c.structGet(v.struct, BUF);
        c.localGet(I);
        this.emitElemRead(c, v);
        emptyIfUndef();
      };
      const pushElem = (): void => {
        if (stringElems) {
          c.localGet(V);
          c.structGet(v.struct, BUF);
          c.localGet(I);
          this.emitElemRead(c, v);
          emptyIfUndef();
          emitFlat(c, strType);
        } else {
          c.localGet(PARTS);
          c.localGet(I);
          c.arrayGet(partsType);
        }
      };
      const forEach = (body: () => void): void => {
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(L);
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
      c.structGet(v.struct, LEN);
      c.localSet(L);
      if (!stringElems) {
        c.localGet(L);
        c.arrayNewDefault(partsType);
        c.localSet(PARTS);
      }
      // A result past V8's String::kMaxLength is Node's RangeError: a trap
      // here (S008), checked in f64 so no i32 sum can wrap first.
      const tooLong = (): void => {
        c.f64Const(MAX_STRING_LENGTH);
        c.f64Gt();
        c.ifVoid();
        c.unreachable();
        c.end();
      };
      c.localGet(L);
      c.i32Const(1);
      c.i32Sub();
      c.f64ConvertI32S();
      c.localGet(SEP);
      c.arrayLen();
      c.f64ConvertI32S();
      c.f64Mul();
      tooLong();
      // separators: (L - 1) * |sep| when L > 0
      c.localGet(L);
      c.ifResult(I32);
      c.localGet(L);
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
        if (views !== undefined) {
          elemValue();
          c.call(views.len());
        } else if (stringElems) {
          pushElem();
          c.arrayLen();
        } else {
          c.localGet(V);
          c.structGet(v.struct, BUF);
          c.localGet(I);
          this.emitElemRead(c, v);
          switch (v.elemKind) {
            case "f64":
              if (undef) {
                // Unit U: an undefined element joins as "".
                c.localTee(S0);
                c.i64ReinterpretF64();
                c.i64Const(UNDEF_F64_BITS);
                c.i64Eq();
                c.ifResult(strRefT);
                this.deps.lit(c, "");
                c.else_();
                c.localGet(S0);
                c.call(this.deps.f64ToStr());
                c.end();
                break;
              }
              c.call(this.deps.f64ToStr());
              break;
            case "bool":
              if (undef) {
                // Unit U: 2 is undefined, joined as "".
                c.localTee(B0);
                c.i32Const(UNDEF_BOOL);
                c.i32Eq();
                c.ifResult(strRefT);
                this.deps.lit(c, "");
                c.else_();
                c.localGet(B0);
                c.ifResult(strRefT);
                this.deps.lit(c, "true");
                c.else_();
                this.deps.lit(c, "false");
                c.end();
                c.end();
                break;
              }
              c.ifResult(strRefT);
              this.deps.lit(c, "true");
              c.else_();
              this.deps.lit(c, "false");
              c.end();
              break;
            case "ref":
              if (refIdx === null) throw new Error("join over ref elements needs refJoinToStr (emitter bug)");
              c.call(refIdx);
              break;
          }
          c.localSet(S);
          c.localGet(PARTS);
          c.localGet(I);
          c.localGet(S);
          c.arraySet(partsType);
          c.localGet(S);
          c.arrayLen();
        }
        c.localGet(TOT);
        c.i32Add();
        c.localTee(TOT);
        c.f64ConvertI32U();
        tooLong();
      });
      c.localGet(TOT);
      c.arrayNewDefault(strType);
      c.localSet(DEST);
      c.i32Const(0);
      c.localSet(POS);
      forEach(() => {
        c.localGet(I);
        c.ifVoid();
        c.localGet(DEST);
        c.localGet(POS);
        c.localGet(SEP);
        c.i32Const(0);
        c.localGet(SEP);
        c.arrayLen();
        c.arrayCopy(strType, strType);
        c.localGet(POS);
        c.localGet(SEP);
        c.arrayLen();
        c.i32Add();
        c.localSet(POS);
        c.end();
        if (views !== undefined) {
          c.localGet(DEST);
          c.localGet(POS);
          elemValue();
          c.call(views.copyInto());
          c.localGet(POS);
          c.i32Add();
          c.localSet(POS);
          return;
        }
        pushElem();
        c.localSet(S);
        c.localGet(DEST);
        c.localGet(POS);
        c.localGet(S);
        c.i32Const(0);
        c.localGet(S);
        c.arrayLen();
        c.arrayCopy(strType, strType);
        c.localGet(POS);
        c.localGet(S);
        c.arrayLen();
        c.i32Add();
        c.localSet(POS);
      });
      c.localGet(DEST);
      this.mb.setBody(idx, [I32, I32, I32, I32, strRefT, strRefT, partsRefT, F64, I32, v.elemVal], c.bytes());
      return idx;
    });
  }

  /** Pushes trunc+relative+clamped i32 from the f64 in local X: negative
   * means len + x, then clamp to [0, len]. ±Infinity clamps too (the
   * frontend fills omitted ends with +Infinity), and NaN reads as 0 —
   * ToIntegerOrInfinity, which a bare i32.trunc would trap on. */
  private emitRelIndex(c: Code, X: number, L: number): void {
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
    c.localGet(L);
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
    c.localGet(L);
    c.f64ConvertI32S();
    c.f64Ge();
    c.ifResult(I32);
    c.localGet(L);
    c.else_();
    c.localGet(X);
    c.i32TruncF64S();
    c.end();
    c.end();
  }

  /** %w.vec.slice — (vec, start f64, end f64) → fresh vec. */
  slice(v: VecInfo): number {
    return this.cached(`${v.key}:slice`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, F64], [this.vecRef(v)]),
        `%w.vec.slice:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const S = 1;
      const E = 2;
      const L = 3; // i32 len
      const A = 4; // i32 start
      const N = 5; // i32 count
      const NB = 6; // new buf
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      this.emitRelIndex(c, S, L);
      c.localSet(A);
      this.emitRelIndex(c, E, L);
      c.localGet(A);
      c.i32Sub();
      c.localSet(N);
      c.localGet(N);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(N);
      c.end();
      c.localGet(N);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(N);
      c.arrayCopy(v.bufType, v.bufType);
      c.localGet(N);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, I32, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }

  /** %w.vec.splice — (vec, start f64, count f64) → the removed vec; the
   * receiver compacts in place. Removal forms only (the IR fences
   * insertion). */
  splice(v: VecInfo): number {
    return this.cached(`${v.key}:splice`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, F64], [this.vecRef(v)]),
        `%w.vec.splice:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const S = 1;
      const CNT = 2;
      const L = 3; // i32 len
      const A = 4; // i32 start
      const N = 5; // i32 removal count
      const NB = 6; // removed buf
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      this.emitRelIndex(c, S, L);
      c.localSet(A);
      // n = clamp(trunc(count), 0, len - start); +Infinity → to the end,
      // NaN → 0 (ToIntegerOrInfinity; a bare trunc would trap).
      c.localGet(CNT);
      c.localGet(CNT);
      c.f64Ne();
      c.ifVoid();
      c.f64Const(0);
      c.localSet(CNT);
      c.end();
      c.localGet(CNT);
      c.f64Trunc();
      c.localSet(CNT);
      c.localGet(CNT);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(CNT);
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifResult(I32);
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.else_();
      c.localGet(CNT);
      c.i32TruncF64S();
      c.end();
      c.end();
      c.localSet(N);
      // removed = fresh vec over buf[A, A+N)
      c.localGet(N);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(N);
      c.arrayCopy(v.bufType, v.bufType);
      // compact the tail left (array.copy is memmove-safe on overlap)
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(N);
      c.i32Add();
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.localGet(N);
      c.i32Sub();
      c.arrayCopy(v.bufType, v.bufType);
      c.localGet(V);
      c.localGet(L);
      c.localGet(N);
      c.i32Sub();
      c.structSet(v.struct, LEN);
      c.localGet(N);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, I32, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }

  /** %w.vec.toReversed — (vec) → fresh vec, elements in reverse order;
   * the receiver is UNCHANGED (ES2023 copier — INC-27 U2). Every
   * ElemKind: a raw element copy (arrayGet/arraySet), no per-kind
   * formatting needed (unlike join). */
  toReversedHelper(v: VecInfo): number {
    return this.cached(`${v.key}:toReversed`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v)], [this.vecRef(v)]),
        `%w.vec.toReversed:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const L = 1; // i32 len
      const NB = 2; // new buf
      const I = 3; // loop cursor
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      // NB[i] = V.buf[L - 1 - i] — a raw slot copy (no absent-slot trap:
      // a receiver's own [0, len) slots are always populated).
      c.localGet(NB);
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(L);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      emitVecRead(c, v, this.deps.dynElems, "get");
      c.arraySet(v.bufType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(L);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, this.nullableBuf(v), I32], c.bytes());
      return idx;
    });
  }

  /** %w.vec.toSpliced — (vec, start f64, deleteCount f64, items vec) →
   * fresh vec; the receiver is UNCHANGED (ES2023 copier — INC-27 U2).
   * `start`/`deleteCount` clamp exactly as splice's own (start via
   * emitRelIndex, deleteCount via the same NaN/negative/+Infinity
   * clamp splice uses) — the frontend has already canonicalised the
   * omitted-argument forms (lowering/containers/array-method.ts's toSpliced lowering:
   * no args → (0, 0, []); start only → (start, +Infinity, [])). `items`
   * arrives as an already-built vec of the SAME VecInfo (an arrayLit
   * IR node walked like any array literal), never a spread. */
  toSplicedHelper(v: VecInfo): number {
    return this.cached(`${v.key}:toSpliced`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, F64, this.vecRef(v)], [this.vecRef(v)]),
        `%w.vec.toSpliced:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const S = 1;
      const CNT = 2;
      const ITEMS = 3;
      const L = 4; // i32 len
      const A = 5; // i32 start
      const N = 6; // i32 delete count
      const IL = 7; // i32 items len
      const NL = 8; // i32 new len
      const NB = 9; // new buf
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      this.emitRelIndex(c, S, L);
      c.localSet(A);
      // n = clamp(trunc(count), 0, len - start); +Infinity → to the end,
      // NaN → 0 — the SAME clamp splice() uses (a bare trunc would trap
      // on +/-Infinity).
      c.localGet(CNT);
      c.localGet(CNT);
      c.f64Ne();
      c.ifVoid();
      c.f64Const(0);
      c.localSet(CNT);
      c.end();
      c.localGet(CNT);
      c.f64Trunc();
      c.localSet(CNT);
      c.localGet(CNT);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(CNT);
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifResult(I32);
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.else_();
      c.localGet(CNT);
      c.i32TruncF64S();
      c.end();
      c.end();
      c.localSet(N);
      c.localGet(ITEMS);
      c.structGet(v.struct, LEN);
      c.localSet(IL);
      // newLen = len - n + itemsLen
      c.localGet(L);
      c.localGet(N);
      c.i32Sub();
      c.localGet(IL);
      c.i32Add();
      c.localSet(NL);
      // S152: inserted items can take a dynamic element vector past the
      // dense limit; stop by name before allocating (no-op for typed
      // element kinds, whose growLimit is undefined)
      emitGrowNeedCheck(c, this.growLimit(v), (x) => x.localGet(NL));
      c.localGet(NL);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      // NB[0, A) = V.buf[0, A)
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(A);
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      // NB[A, A+IL) = ITEMS.buf[0, IL)
      c.localGet(NB);
      c.localGet(A);
      c.localGet(ITEMS);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(IL);
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      // NB[A+IL, NL) = V.buf[A+N, L)
      c.localGet(NB);
      c.localGet(A);
      c.localGet(IL);
      c.i32Add();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(N);
      c.i32Add();
      c.localGet(L);
      c.localGet(A);
      c.localGet(N);
      c.i32Add();
      c.i32Sub();
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      c.localGet(NL);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }

  /** %w.vec.with — (vec, index f64, value elem) → fresh vec, one element
   * replaced (ES2023 copier — INC-27 U2). THROWS Node's catchable
   * RangeError "Invalid index : " + the ORIGINAL argument's
   * Number::toString on an out-of-range relative index — the SAME
   * throwError route and message shape
   * typed/array-methods.ts's BytesBuilder.withHelper already uses for
   * Uint8Array, ported to a GC vec instead of linear-memory bytes. The
   * index arrives as f64 (ToNumber is the boundary's, not the site's):
   * trunc, NaN → 0, negative → + len, then a range check that
   * THROWS (not clamps, unlike slice/splice's emitRelIndex). */
  withHelper(v: VecInfo): number {
    return this.cached(`${v.key}:with`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, v.elemVal], [this.vecRef(v)]),
        `%w.vec.with:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const IDX = 1;
      const VAL = 2;
      const L = 3; // i32 len
      const REL = 4; // f64 relative index
      const ACTUAL = 5; // i32 actual index
      const NB = 6; // new buf
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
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
      c.localGet(L);
      c.f64ConvertI32S();
      c.localGet(REL);
      c.f64Add();
      c.localSet(REL);
      c.end();
      c.localGet(REL);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(REL);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (mc) => {
          this.deps.lit(mc, "Invalid index : ");
          mc.localGet(IDX);
          mc.call(this.deps.f64ToStr());
          mc.call(this.deps.concat());
        },
        null,
      );
      c.refNull(v.struct);
      c.return_();
      c.end();
      c.localGet(REL);
      c.i32TruncF64S();
      c.localSet(ACTUAL);
      c.localGet(L);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(L);
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      c.localGet(NB);
      c.localGet(ACTUAL);
      c.localGet(VAL);
      c.arraySet(v.bufType);
      c.localGet(L);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, F64, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  }
}
