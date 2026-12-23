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
 * are `length`/`byteOffset`, which read only the elem-kind-independent
 * struct fields and are DELIBERATELY interned ONCE, shared across every
 * elem kind — there is no representation for them to vary over — and
 * `equals`, which reads only raw storage bytes and so is interned once per
 * element SIZE (it compares `len × esize` bytes, typed-equals.ts).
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
 * truncation — verified bit-identical to the C runtime's u32
 * conversion (NaN/Inf→0, trunc, mod 2^32 wrap): both compute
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
 * fillNum, fillStr, copy and writeStr are all wired in the typed/ parts,
 * sharing Node's ERR_OUT_OF_RANGE validateOffset ladder (%w.bytes.validateOff,
 * typed/buffer-fill.ts, called from fillCore, compareBuf, copy, and writeStr's own
 * offset checks). Rows measured against a hashed Node oracle agree on
 * every sampled case, including the two-call distinction at start>len
 * (throws with an explicit end, silently no-ops without one) and the
 * wrap-mod-256 numeric-fill arm. */
import { bytesElemSize, type IrBytesElem } from "../../ir/nodes.js";
import type { VecInfo } from "./arrays.js";
import { Code } from "./code.js";
import { BYTES_MARK, BytesMarkState } from "./codeb/bytes-marks.js";
import type { BytesKind, BytesStructType } from "./codeb/bytes-struct.js";
import { addNullTailType, addOwnAllocatorType, addZeroTailType } from "./codeb/state.js";
import { I32, ModuleBuilder, type FieldType, type ValType } from "./module.js";
import { BYTES_LEVEL } from "./typed/bytes-fields.js";
import { EQ_HEAP } from "./dynb/layout.js";
import { installPart } from "../../partial-class/install-part.js";
import { bytesElementPart } from "./typed/element.js";
import { bytesArrayBufferPart } from "./typed/array-buffer.js";
import { bytesConstructPart } from "./typed/construct.js";
import { bytesArrayMethodsPart } from "./typed/array-methods.js";
import { bytesErrorsPart } from "./typed/errors.js";
import { bytesBufferIntPart } from "./typed/buffer-int.js";
import { bytesBufferFloatPart } from "./typed/buffer-float.js";
import { bytesBufferVarPart } from "./typed/buffer-var.js";
import { bytesBufferSearchPart } from "./typed/buffer-search.js";
import { bytesBufferFillPart } from "./typed/buffer-fill.js";
import { bytesBufferCompareCopyPart } from "./typed/buffer-compare-copy.js";
import { bytesEncodingPart } from "./typed/encoding.js";
import { bytesToStringPart } from "./typed/to-string.js";
import { bytesFromStringPart } from "./typed/from-string.js";
import { bytesWriteStringPart } from "./typed/write-string.js";
import { bytesConcatPart } from "./typed/concat.js";
import { bytesDataViewPart } from "./typed/data-view.js";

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
  /** %w.insp.str's index — util.inspect of a string: (str) → str. */
  inspectStr: () => number;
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
   * fills the exception cell — assembler/errors/set-cell.ts's emitSetCellError, which does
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
  /** Pushes an i32: does the exception cell hold a throw? */
  pending: (c: Code) => void;
}

export class BytesBuilder {
  structField: BytesStructType | null = null;
  bufField: number | null = null;
  /** Do the module's byte arrays carry their class (`withMarks`)? */
  marks = new BytesMarkState(false);
  private markedField: BytesStructType | null = null;
  levelLive = false;
  /** Does $bytes carry a replaced prototype (`withProto`)? */
  protoLive = false;
  readonly fns = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: BytesDeps,
  ) {}

  /** The ONE byte-storage array type, shared by every bytes value of
   * every elem kind (the design doc's forced byte-granular storage). */
  bufType(): number {
    this.bufField ??= this.mb.arrayType("i8", true);
    return this.bufField;
  }

  bufRefNN(): ValType {
    return { kind: "ref", nullable: false, typeIndex: this.bufType() };
  }

  /** The ONE $bytes struct type, shared by every elem kind — elem kind is
   * static from the IR type and never stored (the design doc's stance).
   * Open (a keyed root) where byte arrays carry their class (`withMarks`;
   * markedType subtypes it), else final. */
  bytesType(): BytesStructType {
    if (this.structField === null) {
      this.structField = (this.marks.live
        ? this.mb.openStructType("bytes", this.bytesFields())
        : this.mb.structType(this.bytesFields())) as BytesStructType;
      addOwnAllocatorType(this.structField);
      // The integrity level starts 0 (extensible): every `struct.new` of
      // $bytes pushes it in codeb/gc.ts structNewOwn, so no allocation site spells it.
      if (this.levelLive) addZeroTailType(this.structField);
      // The replaced prototype starts null (none), pushed there too.
      if (this.protoLive) addNullTailType(this.structField);
    }
    return this.structField;
  }

  /** Makes a `$bytes` of the storage, byte offset and element count on
   * the stack: the only place one is made (codeb/bytes-struct.ts). `kind`
   * is what the program gets in Node for this value. With the marks
   * (codeb/bytes-marks.ts) a Buffer or a DataView is a `$bytesMarked`, and
   * so is a value of another one's class, which only the run knows.
   * `proven` is for %w.bytes.proven alone. */
  alloc(c: Code, kind: BytesKind, proven?: "proven"): void {
    if (typeof kind === "string") this.marks.note(kind);
    if (!this.marks.live || kind === "Uint8Array" || kind === "internal") {
      c.structNewOwn(this.bytesType());
      return;
    }
    // The tail structNewOwn fills in for `$bytes` itself comes before the
    // subtype's own field.
    if (this.levelLive) c.i32Const(0);
    if (this.protoLive) c.refNull(EQ_HEAP);
    if (kind === "Buffer" || kind === "DataView") {
      c.i32Const(BYTES_MARK[kind]);
    } else {
      this.pushMark(c, "receiver" in kind ? kind.receiver : kind.clone);
      if ("clone" in kind) {
        // A DataView's clone is one; a Buffer's is a Uint8Array.
        c.i32Const(BYTES_MARK.DataView);
        c.i32And();
      }
    }
    c.i32Const(proven === undefined ? 0 : 1);
    c.structNewOwn(this.markedType());
  }

  /** `$bytesMarked`: `$bytes` plus the class (an i32 of BYTES_MARK, or 0
   * for a plain Uint8Array) and whether the source proves it a Buffer. */
  markedType(): BytesStructType {
    if (this.markedField !== null) return this.markedField;
    const bt = this.bytesType();
    this.markedField = this.mb.subStructType("bytesMarked", [...this.bytesFields(), { storage: I32, mutable: false }, { storage: I32, mutable: false }], bt) as BytesStructType;
    return this.markedField;
  }

  /** Pushes the BYTES_MARK of the bytes value in local `v`, 0 for a plain
   * Uint8Array. Only in a module with the marks. */
  pushMark(c: Code, v: number): void {
    this.pushMarkedField(c, v, 0);
  }

  /** Pushes i32: does the source prove the bytes value in local `v` a
   * Buffer? Only in a module with the marks. */
  pushProven(c: Code, v: number): void {
    this.pushMarkedField(c, v, 1);
  }

  /** `$bytesMarked`'s own field `i`, 0 for a `$bytes` that is none. */
  private pushMarkedField(c: Code, v: number, i: number): void {
    const mt = this.markedType();
    c.localGet(v);
    c.refTest(mt);
    c.ifResult(I32);
    c.localGet(v);
    c.refCast(mt);
    c.structGet(mt, this.bytesFields().length + i);
    c.else_();
    c.i32Const(0);
    c.end();
  }

  /** $bytes's fields: storage, offset in bytes, length in elements, and
   * (only where `withIntegrityLevel` ran) the integrity level and (only
   * where `withProto` ran) the replaced prototype. */
  bytesFields(): FieldType[] {
    return [
      { storage: this.bufRefNN(), mutable: false },
      { storage: I32, mutable: false }, // off, in BYTES from storage start
      { storage: I32, mutable: false }, // len, in ELEMENTS
      ...(this.levelLive ? [{ storage: I32, mutable: true }] : []), // BYTES_LEVEL
      ...(this.protoLive ? [{ storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP } as const, mutable: true }] : []),
    ];
  }

  /** Emit the module's byte arrays with their class on them, or not. Must
   * run before the type is first asked for. */
  withMarks(live: boolean): void {
    if (this.structField !== null) throw new Error("emitter bug: $bytes declared before the bytes-mark liveness was known");
    this.marks = new BytesMarkState(live);
  }

  /** Give $bytes its integrity level (GH #382, dyn-typed-integrity.ts;
   * SEMANTICS.md S156 for typed code): a mutable i32 tail, 0 extensible,
   * 1 not. Only a module that can freeze, seal or preventExtensions a
   * dynamic value (`om.integrity` reachable), or a typed array that
   * something then asks about, has it (assembler/integrity/
   * typed-containers.ts bytesLevelLive); elsewhere no typed array loses
   * its extensibility where anything can see it, and $bytes is unchanged.
   * Must run before the type is first asked for. */
  withIntegrityLevel(): void {
    if (this.structField !== null) throw new Error("emitter bug: $bytes declared before the integrity-level liveness was known");
    this.levelLive = true;
  }

  /** The integrity level's field index in $bytes, or null where it has
   * none. */
  levelField(): number | null {
    return this.levelLive ? BYTES_LEVEL : null;
  }

  /** Give $bytes a slot for the prototype `Object.setPrototypeOf` gave it
   * (GH #904): a `$dyn` (null or an object), or a null ref while it has its
   * own. Only a module that can call that on a dynamic byte array has it.
   * Must run before the type is first asked for. */
  withProto(): void {
    if (this.structField !== null) throw new Error("emitter bug: $bytes declared before it was known whether its prototype can be replaced");
    this.protoLive = true;
  }

  /** The replaced prototype's field index in $bytes (its last), or null
   * where it has none. */
  protoField(): number | null {
    return this.protoLive ? this.bytesFields().length - 1 : null;
  }

  bytesRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bytesType() };
  }

  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  esize(elem: BytesElem): number {
    return bytesElemSize(elem);
  }
}

/* BytesBuilder's methods that live in part files (typed/, partial-class/install-part.ts). */
installPart(BytesBuilder, bytesElementPart);
installPart(BytesBuilder, bytesArrayBufferPart);
installPart(BytesBuilder, bytesConstructPart);
installPart(BytesBuilder, bytesArrayMethodsPart);
installPart(BytesBuilder, bytesErrorsPart);
installPart(BytesBuilder, bytesBufferIntPart);
installPart(BytesBuilder, bytesBufferFloatPart);
installPart(BytesBuilder, bytesBufferVarPart);
installPart(BytesBuilder, bytesBufferSearchPart);
installPart(BytesBuilder, bytesBufferFillPart);
installPart(BytesBuilder, bytesBufferCompareCopyPart);
installPart(BytesBuilder, bytesEncodingPart);
installPart(BytesBuilder, bytesToStringPart);
installPart(BytesBuilder, bytesFromStringPart);
installPart(BytesBuilder, bytesWriteStringPart);
installPart(BytesBuilder, bytesConcatPart);
installPart(BytesBuilder, bytesDataViewPart);
