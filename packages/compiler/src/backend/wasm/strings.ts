/* The UTF-16-exact string method surface (strIntrinsic) over the wasm
 * tier's faithful (array (mut i16)) storage — scr_string.c's semantics
 * with the UTF-8 index translation deleted: code-unit indexing IS the
 * storage here, so the ports keep the ECMA clamps and edge cases and drop
 * the byte walking entirely.
 *
 * Where upstream's well-formed UTF-8 storage forced its divergence 2
 * (U+FFFD standing in for the lone surrogate halves charAt/split("")/pad
 * truncation can produce), this backend is JS-EXACT: S002 removed that
 * divergence class, lone surrogates live in storage with identity, and
 * only the write boundary substitutes. The same faithfulness makes
 * isWellFormed/toWellFormed REAL scans here where the C runtime answers
 * the constant its storage invariant guarantees.
 *
 * Helpers BORROW everything (the GC owns storage); string results are
 * fresh arrays except the documented identity returns (pad at or below
 * the target, toWellFormed of well-formed input) and one-unit results,
 * which come from the shared single-character table (%w.str.unit, #299)
 * — string identity is unobservable for JS primitives, and no helper
 * writes into an array it did not allocate itself. RangeError sites (repeat's negative or
 * infinite count, repeat/pad results past V8's string length limit) TRAP — the
 * S003 bridge, exit 1 like Node's uncaught RangeError; Node's own
 * threshold is lower (~2^29 units) but everything between traps on
 * allocation anyway. toLowerCase/toUpperCase are NOT here: ECMA Default
 * Case Conversion wants libunicode's tables (the lre-backed pair), and
 * the emitter refuses them by member. */
import { Code } from "./code.js";
import { F64, I32, ModuleBuilder, type ValType } from "./module.js";
import type { VecInfo } from "./arrays.js";
import { BUF, LEN } from "./vec/layout.js";
import { MAX_STRING_LENGTH } from "./ropes.js";
import type { BytesElem } from "./typedarrays.js";

/** The module being emitted's flatten crossing (strings unit S2): the
 * flat array type and the rope-aware helpers (ropes.ts) behind emitFlat
 * and emitFlatCast. Set by the Assembler as it starts a module — one
 * module is emitted at a time, synchronously from construction to
 * finish (code.ts's `ourMem` has the same lifetime) — and cleared when
 * it ends. A body built while a DIFFERENT string type's crossing is live
 * fails loudly instead of calling the wrong helper.
 *
 * With no crossing set the module is not the Assembler's (a helper
 * builder exercised on its own module, as the unit tests do): nothing in
 * such a module can build a concatenation node — %w.str.cat exists only
 * beside a registered crossing — so every string in it is flat, and the
 * crossing is the S1 cast. */
interface FlatCrossing {
  strType: number;
  flat(): number;
  flatCast(): number;
}
let crossing: FlatCrossing | null = null;

export function setFlatCrossing(x: FlatCrossing | null): void {
  crossing = x;
}

function crossingFor(strType: number): FlatCrossing | null {
  if (crossing !== null && crossing.strType !== strType) {
    throw new Error(`wasm emitter bug: string flatten for $chars type ${strType} while type ${crossing.strType}'s module is being emitted`);
  }
  return crossing;
}

/** Flatten-if-needed (strings units S1/S2/S3): the string VALUE on top of
 * the stack (read from value storage typed `(ref null eq)`, or from
 * generic eqref/anyref storage, nullable) becomes the `(ref null $chars)`
 * flat array every reader of code units takes — a flat array answers
 * itself, a concatenation node (ropes.ts) is flattened once and caches
 * the result in place, a slice view (slices.ts) is materialised once
 * and re-pointed at its copy. EVERY site that turns a string value into code
 * units must come through here (a raw `$chars` use of value storage
 * fails validation; this is the one sanctioned crossing). */
export function emitFlat(c: Code, strType: number): void {
  const x = crossingFor(strType);
  if (x === null) c.castChars(strType, true);
  else c.call(x.flat());
}

/** emitFlat with its flat test inlined: `scratch` is an eqref local the
 * caller owns for the duration. A flat array (or null) is cast in place;
 * only a concatenation node takes the call. */
export function emitFlatInline(c: Code, strType: number, scratch: number): void {
  c.localTee(scratch);
  c.refTestNull(strType);
  c.ifResult({ kind: "ref", nullable: true, typeIndex: strType });
  c.localGet(scratch);
  c.castChars(strType, true);
  c.else_();
  c.localGet(scratch);
  emitFlat(c, strType);
  c.end();
}

/** Strings unit S3's inline fast path for a window reader: with the
 * string VALUE in local `x` (an eqref), `flatArm` runs with x as
 * `(ref $chars)` on the stack when it is flat, `nodeArm` with x itself
 * otherwise (a view or a rope, read by the window helper); both leave a
 * `result`. */
export function emitIfFlat(c: Code, strType: number, x: number, result: ValType, flatArm: () => void, nodeArm: () => void): void {
  c.localGet(x);
  c.refTest(strType);
  c.ifResult(result);
  c.localGet(x);
  c.castChars(strType, false);
  flatArm();
  c.else_();
  c.localGet(x);
  nodeArm();
  c.end();
}

/** emitFlat for a string recovered from GENERIC storage (an anyref/eqref
 * slot whose tag says it holds a string: a dyn box, the exception cell, a
 * promise payload, an event argument): flatten, and trap on null as the
 * `ref.cast $chars` it replaces always did (a string value may have
 * reached such a slot without passing walkExpr). */
export function emitFlatCast(c: Code, strType: number): void {
  const x = crossingFor(strType);
  if (x === null) c.castChars(strType, false);
  else c.call(x.flatCast());
}

export interface StrDeps {
  /** The string[] vector machinery for split: the interned vec(str) info
   * plus %w.vec.push1's index (growth included). */
  vecStr: () => { info: VecInfo; push1: number };
  /** INC-25 P5: the interned vec(f64) info — string.fromCharCode's
   * packed-argument form (`String.fromCharCode(a, b, c)` and the plain
   * `[...codes]` spread both lower to `array<f64>`, validate.ts's
   * `argTypes: [null]` first arm). The SAME VecInfo math.maxArr/minArr's
   * own inline `vecInfoFor(arrayOf(F64), ...)` call interns under the
   * identical "vec(f64)" key — sharing the one struct/bufType, not
   * minting a second. */
  vecF64: () => VecInfo;
  /** %w.concat's index — INC-25 P5's string.raw needs it (piece-by-piece
   * accumulation, dyn.ts's own toStr() precedent: "the only string-
   * building primitive the tier has"). */
  concat: () => number;
  /** GH #93: repeat's RangeErrors, left pending in the cell. */
  repeatRange: (c: Code, countLocal: number) => void;
  repeatTooLong: (c: Code) => void;
  /** INC-25 P5's fromCharCodeBytes: typed/element.ts's own (bytes, f64
   * index) -> f64 element read (already widened/sign-extended per elem
   * kind — CP1 §10's enumeration, all four kinds validate.ts's `bytes`
   * arg type can carry), the elem-independent bytes struct ref, and the
   * elem-independent element-count reader. */
  bytesRef: () => ValType;
  bytesGet: (elem: BytesElem) => number;
  bytesLength: () => number;
  /** Strings unit S3: slices.ts %w.str.span — ($chars, i32 off, i32 cnt)
   * → a str value (a view at 13 units or more) — when the module holds
   * slice views; split's pieces are then values. Absent: flat copies. */
  span?: () => number;
}

export class StrBuilder {
  private readonly fns = new Map<string, number>();

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly strType: number,
    private readonly deps: StrDeps,
  ) {}

  private strRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.strType };
  }

  private cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  /** %w.str.unit — (i32 u) → str: THE one-code-unit string for u (u in
   * [0, 0xFFFF]), from a module-level table filled on first use — V8's
   * single-character string cache (board #299). Every producer whose
   * result is a single code unit (charAt, `s[i]`, the string iterator's
   * BMP step under for-of/spread, `split("")`, a one-unit fromCharCode,
   * a one-unit slice/substring/trim/split piece) answers from here, so a
   * per-character walk over a big string allocates nothing per step
   * instead of one array each (millions of small arrays were what made
   * `[...s]`/`split("")` super-linear on wasm above 1 MB).
   *
   * Sharing is safe because strings are immutable on this tier: every
   * helper writes only into an array it allocated itself, before the
   * array escapes — the same invariant that already lets one string be
   * held by many variables, array slots and map keys. Identity is not
   * observable for JS primitives (=== compares contents; strings are
   * never WeakMap keys or memo identities here), so no behaviour moves.
   *
   * Shape: a 256-entry directory of lazily made 256-entry pages, each
   * slot filled on its first request — the whole BMP is cached, but only
   * the pages a program touches exist (V8 caches Latin-1 only; caching
   * more is unobservable and spares CJK text the same churn). */
  unit(): number {
    return this.cached("unit", () => {
      const pageT = this.mb.arrayType(this.strRef(), true);
      const pageRef: ValType = { kind: "ref", nullable: true, typeIndex: pageT };
      const dirT = this.mb.arrayType(pageRef, true);
      const dirRef: ValType = { kind: "ref", nullable: true, typeIndex: dirT };
      const g = this.mb.addGlobal(dirRef, true, (w) => {
        w.u8(0xd0); // ref.null $dir
        w.sleb(dirT);
      });
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [this.strRef()]), "%w.str.unit");
      const c = new Code();
      const U = 0, D = 1, P = 2, R = 3;
      c.globalGet(g);
      c.localTee(D);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(256);
      c.arrayNewDefault(dirT);
      c.localTee(D);
      c.globalSet(g);
      c.end();
      c.localGet(D);
      c.localGet(U);
      c.i32Const(8);
      c.i32ShrU();
      c.arrayGet(dirT);
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(256);
      c.arrayNewDefault(pageT);
      c.localSet(P);
      c.localGet(D);
      c.localGet(U);
      c.i32Const(8);
      c.i32ShrU();
      c.localGet(P);
      c.arraySet(dirT);
      c.end();
      c.localGet(P);
      c.localGet(U);
      c.i32Const(0xff);
      c.i32And();
      c.arrayGet(pageT);
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.localGet(U);
      c.arrayNewFixed(this.strType, 1);
      c.localSet(R);
      c.localGet(P);
      c.localGet(U);
      c.i32Const(0xff);
      c.i32And();
      c.localGet(R);
      c.arraySet(pageT);
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [dirRef, pageRef, this.strRef()], c.bytes());
      return idx;
    });
  }

  /** ECMA ToIntegerOrInfinity on the f64 in local X, in place: NaN → +0,
   * otherwise truncate toward zero, ±Infinity preserved. */
  emitToIntInf(c: Code, X: number): void {
    c.localGet(X);
    c.localGet(X);
    c.f64Ne(); // NaN is the only x != x
    c.ifVoid();
    c.f64Const(0);
    c.localSet(X);
    c.end();
    c.localGet(X);
    c.f64Trunc();
    c.localSet(X);
  }

  /** ECMA ToUint16 on the f64 in local X, leaving the i32 result in OUT
   * (INC-25 P5, string.fromCharCode — CP1 §9's own measurement: NaN/±0/
   * ±Infinity → 0, otherwise truncate toward zero then reduce modulo
   * 2^16 into an UNSIGNED 16-bit value). The reduction stays in the f64
   * domain until the very end — `i32.trunc_f64_s` TRAPS outside the i32
   * range (2^32+5 is already past it) and `i32.trunc_sat_f64_s`
   * SATURATES instead of wrapping (±Infinity would land on ±0x7FFFFFFF,
   * not the ToUint16 answer) — the CP1 addendum's M-5' mutation names
   * exactly this pair of wrong primitives, which is why neither is used
   * unconditionally here: the non-finite check happens FIRST (giving
   * ToUint16's own +0), and the floor-based mod-65536 (n - 65536*floor(n
   * /65536), which stays correct for negative n too — e.g. n=-1 gives
   * m=65535) always leaves a value in [0, 65535] before the ONE i32
   * conversion this function performs. */
  private emitToUint16(c: Code, X: number, OUT: number): void {
    c.localGet(X);
    c.localGet(X);
    c.f64Ne(); // NaN
    c.localGet(X);
    c.f64Const(Number.POSITIVE_INFINITY);
    c.f64Eq();
    c.i32Or();
    c.localGet(X);
    c.f64Const(Number.NEGATIVE_INFINITY);
    c.f64Eq();
    c.i32Or();
    c.ifVoid();
    c.i32Const(0);
    c.localSet(OUT);
    c.else_();
    c.localGet(X);
    c.f64Trunc();
    c.localSet(X); // X now a finite whole number
    c.localGet(X);
    c.localGet(X);
    c.f64Const(65536);
    c.f64Div();
    c.f64Floor();
    c.f64Const(65536);
    c.f64Mul();
    c.f64Sub(); // m = X - 65536*floor(X/65536), in [0, 65535]
    c.i32TruncF64U();
    c.localSet(OUT);
    c.end();
  }

  /** s[F, F+CNT) — a fresh copy, or the shared one-unit string when CNT
   * is 1 (callers only return or store the result, never write into it)
   * — onto the stack. S/F/CNT are
   * locals (CNT computed by the caller); R is a (ref null $str) scratch. */
  private emitCopySpan(c: Code, S: number, F: number, CNT: number, R: number): void {
    // One unit: the shared single-character string (%w.str.unit, #299).
    c.localGet(CNT);
    c.i32Const(1);
    c.i32Eq();
    c.ifResult(this.strRef());
    c.localGet(S);
    c.localGet(F);
    c.arrayGetU(this.strType);
    c.call(this.unit());
    c.else_();
    c.localGet(CNT);
    c.arrayNewDefault(this.strType);
    c.localSet(R);
    c.localGet(R);
    c.i32Const(0);
    c.localGet(S);
    c.localGet(F);
    c.localGet(CNT);
    c.arrayCopy(this.strType, this.strType);
    c.localGet(R);
    c.end();
  }

  /** A split piece s[F, F+CNT) onto the stack: with slice views live
   * (strings unit S3, slices.ts) the cheapest VALUE — a view at 13 units
   * or more — else emitCopySpan's flat copy. */
  private emitPiece(c: Code, S: number, F: number, CNT: number, R: number): void {
    const span = this.deps.span;
    if (span === undefined) {
      this.emitCopySpan(c, S, F, CNT, R);
      return;
    }
    c.localGet(S);
    c.localGet(F);
    c.localGet(CNT);
    c.call(span());
  }

  /** %w.str.isWs — (i32 unit) → i32: exact ECMA-262 WhiteSpace ∪
   * LineTerminator membership. The whole set is BMP, so unit-wise
   * membership IS code-point membership (surrogate halves are not in it). */
  isWs(): number {
    return this.cached("isWs", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.str.isWs");
      const c = new Code();
      const U = 0;
      const singles = [0x0009, 0x000a, 0x000b, 0x000c, 0x000d, 0x0020, 0x00a0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff];
      c.localGet(U);
      c.i32Const(singles[0]!);
      c.i32Eq();
      for (const k of singles.slice(1)) {
        c.localGet(U);
        c.i32Const(k);
        c.i32Eq();
        c.i32Or();
      }
      c.localGet(U);
      c.i32Const(0x2000);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0x200a);
      c.i32LeS();
      c.i32And();
      c.i32Or();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.str.matchAt — (s, needle, i32 at) → i32: does needle occur at
   * unit index `at`? Bounds-checked (overflow-safe: compares against
   * len - at, never at + nlen). startsWith IS this helper with at 0. */
  matchAt(): number {
    return this.cached("matchAt", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef(), I32], [I32]),
        "%w.str.matchAt",
      );
      const c = new Code();
      const S = 0, N = 1, AT = 2, L = 3, NL = 4, J = 5;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(N);
      c.arrayLen();
      c.localSet(NL);
      c.localGet(AT);
      c.localGet(L);
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(NL);
      c.localGet(L);
      c.localGet(AT);
      c.i32Sub();
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(NL);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(AT);
      c.localGet(J);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localGet(N);
      c.localGet(J);
      c.arrayGetU(this.strType);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.charCodeAt — (s, f64) → f64: the unit as a number, NaN out of
   * [0, len). Faithful storage: a surrogate half answers its own code. */
  charCodeAt(): number {
    return this.cached("charCodeAt", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64], [F64]),
        "%w.str.charCodeAt",
      );
      const c = new Code();
      const S = 0, X = 1, L = 2;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, X);
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.f64Const(Number.NaN);
      c.return_();
      c.end();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      c.f64Const(Number.NaN);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(X);
      c.i32TruncF64S();
      c.arrayGetU(this.strType);
      c.f64ConvertI32U();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.charAt — (s, f64) → str: the single unit as a 1-length
   * string, "" out of range. JS-exact on astral middles: the lone
   * surrogate half comes back AS ITSELF (upstream's U+FFFD divergence
   * does not exist on this storage). */
  charAt(): number {
    return this.cached("charAt", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64], [this.strRef()]),
        "%w.str.charAt",
      );
      const c = new Code();
      const S = 0, X = 1, L = 2;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, X);
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(X);
      c.i32TruncF64S();
      c.arrayGetU(this.strType);
      c.call(this.unit());
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.cpAt — (s, f64) → str: the string iterator's step, the full
   * code POINT at a unit index (a paired high surrogate brings its low
   * half along; an unpaired half comes back alone, JS's iterator contract
   * on ill-formed strings). "" out of range. */
  cpAt(): number {
    return this.cached("cpAt", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64], [this.strRef()]),
        "%w.str.cpAt",
      );
      const c = new Code();
      const S = 0, X = 1, L = 2, I = 3, U = 4, U2 = 5;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, X);
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.i32TruncF64S();
      c.localSet(I);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      // A high surrogate with a following low half → the two-unit char.
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeS();
      c.i32And();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(L);
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localSet(U2);
      c.localGet(U2);
      c.i32Const(0xdc00);
      c.i32GeS();
      c.localGet(U2);
      c.i32Const(0xdfff);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      c.localGet(U);
      c.localGet(U2);
      c.arrayNewFixed(this.strType, 2);
      c.return_();
      c.end();
      c.end();
      c.localGet(U);
      c.call(this.unit());
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.chars — (s) → vec(str): the string iterator run to the end
   * in one pass, `[...s]` / `Array.from(s)` (the frontend's lifted
   * `%str.chars` helper gets this as its body — emitter.ts
   * emitStrCharsBody). Exactly cpAt's stepping: a high surrogate followed
   * by a low half is one two-unit piece, anything else (a lone half
   * included) one unit, from the shared table (#299). The buffer is sized
   * to the unit count up front — an upper bound on the piece count, the
   * slack staying vec capacity — so no growth step runs per piece. */
  chars(): number {
    return this.cached("chars", () => {
      const { info } = this.deps.vecStr();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
      const bufRef: ValType = { kind: "ref", nullable: true, typeIndex: info.bufType };
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRef()], [vecRef]), "%w.str.chars");
      const c = new Code();
      const S = 0, L = 1, B = 2, I = 3, N = 4, U = 5, U2 = 6;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(info.bufType);
      c.localSet(B);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      c.localGet(B);
      c.localGet(N);
      // A high surrogate with a following low half → the two-unit char.
      c.localGet(U);
      c.i32Const(0xfc00);
      c.i32And();
      c.i32Const(0xd800);
      c.i32Eq();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(L);
      c.i32LtS();
      c.i32And();
      {
        c.ifResult(I32);
        c.localGet(S);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.arrayGetU(this.strType);
        c.localTee(U2);
        c.i32Const(0xfc00);
        c.i32And();
        c.i32Const(0xdc00);
        c.i32Eq();
        c.else_();
        c.i32Const(0);
        c.end();
      }
      c.ifResult(this.strRef());
      c.localGet(U);
      c.localGet(U2);
      c.arrayNewFixed(this.strType, 2);
      c.localGet(I);
      c.i32Const(2);
      c.i32Add();
      c.localSet(I);
      c.else_();
      c.localGet(U);
      c.call(this.unit());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.end();
      c.arraySet(info.bufType);
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.localSet(N);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.localGet(B);
      c.refAsNonNull();
      c.structNew(info.struct);
      this.mb.setBody(idx, [I32, bufRef, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.indexOf — (s, needle, f64 from) → f64: StringIndexOf with the
   * spec's fromIndex clamp to [0, len]; the empty needle is found at the
   * clamped position itself. includes (both arg forms) is this ≠ -1 at
   * the call site, the spec's own routing. */
  indexOf(): number {
    return this.cached("indexOf", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef(), F64], [F64]),
        "%w.str.indexOf",
      );
      const c = new Code();
      const S = 0, N = 1, X = 2, L = 3, NL = 4, I = 5;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(N);
      c.arrayLen();
      c.localSet(NL);
      this.emitToIntInf(c, X);
      // I = clamp(X, 0, L)
      c.localGet(X);
      c.f64Const(0);
      c.f64Le();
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
      c.localSet(I);
      c.localGet(NL);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.f64ConvertI32S();
      c.return_();
      c.end();
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.localGet(NL);
      c.i32Sub();
      c.i32GtS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(N);
      c.localGet(I);
      c.call(this.matchAt());
      c.ifVoid();
      c.localGet(I);
      c.f64ConvertI32S();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.f64Const(-1);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.endsWith — (s, needle) → i32: the suffix match (matchAt at
   * len - nlen; a longer needle never matches). */
  endsWith(): number {
    return this.cached("endsWith", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef()], [I32]),
        "%w.str.endsWith",
      );
      const c = new Code();
      const S = 0, N = 1, L = 2, NL = 3;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(N);
      c.arrayLen();
      c.localSet(NL);
      c.localGet(NL);
      c.localGet(L);
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(N);
      c.localGet(L);
      c.localGet(NL);
      c.i32Sub();
      c.call(this.matchAt());
      this.mb.setBody(idx, [I32, I32], c.bytes());
      return idx;
    });
  }

  /** One slice() boundary out of the f64 in local X (already through
   * ToIntegerOrInfinity): negatives are relative to the end, then clamp
   * to [0, len]. Leaves the i32 on the stack; clobbers X. */
  emitSliceBoundary(c: Code, X: number, L: number): void {
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifResult(I32);
    c.localGet(X);
    c.localGet(L);
    c.f64ConvertI32S();
    c.f64Add();
    c.localSet(X); // t = x + len (-Infinity stays itself)
    c.localGet(X);
    c.f64Const(0);
    c.f64Le();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(X);
    c.i32TruncF64S();
    c.end();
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

  /** %w.str.slice — (s, f64 start, f64 end) → str: relative boundaries
   * (negatives from the end), empty when they cross. Defaults (start 0,
   * end +Infinity) are the CALLER's fill, the IR convention. */
  slice(): number {
    return this.cached("slice", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64, F64], [this.strRef()]),
        "%w.str.slice",
      );
      const c = new Code();
      const S = 0, A = 1, B = 2, L = 3, F = 4, T = 5, R = 6;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, A);
      this.emitToIntInf(c, B);
      this.emitSliceBoundary(c, A, L);
      c.localSet(F);
      this.emitSliceBoundary(c, B, L);
      c.localSet(T);
      c.localGet(F);
      c.localGet(T);
      c.i32GeS();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(T);
      c.localGet(F);
      c.i32Sub();
      c.localSet(T); // count
      this.emitCopySpan(c, S, F, T, R);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  }

  /** One substring() boundary: ToIntegerOrInfinity'd X clamped ABSOLUTE
   * to [0, len] (no relative negatives — substring's contract). */
  emitAbsBoundary(c: Code, X: number, L: number): void {
    c.localGet(X);
    c.f64Const(0);
    c.f64Le();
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

  /** %w.str.substring — (s, f64, f64) → str: slice's clamp-and-swap
   * sibling — both boundaries clamp to [0, len], then swap when crossed
   * (scr_str_substring's delegation, with the copy inlined). */
  substring(): number {
    return this.cached("substring", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64, F64], [this.strRef()]),
        "%w.str.substring",
      );
      const c = new Code();
      const S = 0, A = 1, B = 2, L = 3, F = 4, T = 5, TMP = 6, R = 7;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, A);
      this.emitToIntInf(c, B);
      this.emitAbsBoundary(c, A, L);
      c.localSet(F);
      this.emitAbsBoundary(c, B, L);
      c.localSet(T);
      c.localGet(F);
      c.localGet(T);
      c.i32GtS();
      c.ifVoid();
      c.localGet(F);
      c.localSet(TMP);
      c.localGet(T);
      c.localSet(F);
      c.localGet(TMP);
      c.localSet(T);
      c.end();
      c.localGet(T);
      c.localGet(F);
      c.i32Sub();
      c.localSet(T); // count (≥ 0 after the swap)
      this.emitCopySpan(c, S, F, T, R);
      this.mb.setBody(idx, [I32, I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  }

  /** %w.str.repeat — (s, f64 count) → str. A negative or infinite count
   * throws Node's RangeError ("Invalid count value: <count>"); a result
   * longer than V8's String::kMaxLength (ropes.ts MAX_STRING_LENGTH) throws
   * "Invalid string length" (GH #93). Both leave the exception pending and
   * answer "": the caller checks. */
  repeat(): number {
    return this.cached("repeat", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64], [this.strRef()]),
        "%w.str.repeat",
      );
      const c = new Code();
      const S = 0, X = 1, L = 2, N = 3, TOT = 4, K = 5, R = 6, ORIG = 7;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(X);
      c.localSet(ORIG);
      this.emitToIntInf(c, X);
      const bad = (): void => {
        this.deps.repeatRange(c, ORIG);
        c.i32Const(0);
        c.arrayNewDefault(this.strType);
        c.return_();
      };
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      bad();
      c.end();
      c.localGet(X);
      c.f64Const(Number.POSITIVE_INFINITY);
      c.f64Eq();
      c.ifVoid();
      bad();
      c.end();
      // count 0 or the empty receiver → "" (BEFORE the size cap: a huge
      // finite count over "" is legal JS and returns "").
      c.localGet(X);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(L);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Mul();
      c.f64Const(MAX_STRING_LENGTH);
      c.f64Gt();
      c.ifVoid();
      this.deps.repeatTooLong(c);
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.i32TruncF64S();
      c.localSet(N);
      c.localGet(N);
      c.localGet(L);
      c.i32Mul();
      c.localSet(TOT);
      c.localGet(TOT);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(R);
      c.localGet(K);
      c.localGet(L);
      c.i32Mul();
      c.localGet(S);
      c.i32Const(0);
      c.localGet(L);
      c.arrayCopy(this.strType, this.strType);
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, I32, I32, I32, this.strRef(), F64], c.bytes());
      return idx;
    });
  }

  /** %w.str.trim:<mode> — (s) → str: the ECMA whitespace scans, one-sided
   * for the trimStart/trimEnd halves. Always a fresh copy. */
  trim(mode: "both" | "start" | "end"): number {
    return this.cached(`trim:${mode}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef()], [this.strRef()]),
        `%w.str.trim:${mode}`,
      );
      const c = new Code();
      const S = 0, L = 1, B = 2, E = 3, R = 4;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.i32Const(0);
      c.localSet(B);
      c.localGet(L);
      c.localSet(E);
      if (mode !== "end") {
        c.block();
        c.loop();
        c.localGet(B);
        c.localGet(E);
        c.i32GeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(B);
        c.arrayGetU(this.strType);
        c.call(this.isWs());
        c.i32Eqz();
        c.brIf(1);
        c.localGet(B);
        c.i32Const(1);
        c.i32Add();
        c.localSet(B);
        c.br(0);
        c.end();
        c.end();
      }
      if (mode !== "start") {
        c.block();
        c.loop();
        c.localGet(E);
        c.localGet(B);
        c.i32LeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(E);
        c.i32Const(1);
        c.i32Sub();
        c.arrayGetU(this.strType);
        c.call(this.isWs());
        c.i32Eqz();
        c.brIf(1);
        c.localGet(E);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(E);
        c.br(0);
        c.end();
        c.end();
      }
      c.localGet(E);
      c.localGet(B);
      c.i32Sub();
      c.localSet(E); // count
      this.emitCopySpan(c, S, B, E, R);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  }

  /** %w.str.split — (s, sep) → vec(str), ECMA-262's string-separator
   * form, no limit: the empty separator splits per UTF-16 CODE UNIT
   * ("".split("") is []) — JS-exact, an astral char DOES yield its two
   * lone halves here (upstream's U+FFFD substitution is gone with the
   * storage that forced it); a non-empty separator keeps empty pieces at
   * the ends and between adjacent matches, and an empty subject answers
   * [""]. */
  split(): number {
    return this.cached("split", () => {
      const { info, push1 } = this.deps.vecStr();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef()], [vecRef]),
        "%w.str.split",
      );
      const c = new Code();
      const S = 0, SEP = 1, L = 2, SL = 3, OUT = 4, I = 5, START = 6, CNT = 7, R = 8, B = 9;
      const bufRef: ValType = { kind: "ref", nullable: true, typeIndex: info.bufType };
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(SEP);
      c.arrayLen();
      c.localSet(SL);
      c.i32Const(0);
      c.i32Const(0);
      c.arrayNewDefault(info.bufType);
      c.structNew(info.struct);
      c.localSet(OUT);
      c.localGet(SL);
      c.i32Eqz();
      c.ifVoid();
      {
        // Per-unit pieces into a buffer sized up front (the count IS the
        // length), each the shared one-unit string (#299); the loop body
        // IS "".split("")'s [] for free.
        c.localGet(L);
        c.arrayNewDefault(info.bufType);
        c.localSet(B);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(L);
        c.i32GeS();
        c.brIf(1);
        c.localGet(B);
        c.localGet(I);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.strType);
        c.call(this.unit());
        c.arraySet(info.bufType);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(L);
        c.localGet(B);
        c.refAsNonNull();
        c.structNew(info.struct);
        c.return_();
      }
      c.end();
      c.i32Const(0);
      c.localSet(START);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.localGet(SL);
      c.i32Sub();
      c.i32GtS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(SEP);
      c.localGet(I);
      c.call(this.matchAt());
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(I);
      c.localGet(START);
      c.i32Sub();
      c.localSet(CNT);
      this.emitPiece(c, S, START, CNT, R);
      c.call(push1);
      c.localGet(I);
      c.localGet(SL);
      c.i32Add();
      c.localSet(START);
      c.localGet(START);
      c.localSet(I);
      c.br(1); // continue the scan loop (0 is this if)
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      c.localGet(L);
      c.localGet(START);
      c.i32Sub();
      c.localSet(CNT);
      this.emitPiece(c, S, START, CNT, R);
      c.call(push1);
      c.localGet(OUT);
      this.mb.setBody(idx, [I32, I32, vecRef, I32, I32, I32, this.strRef(), bufRef], c.bytes());
      return idx;
    });
  }

  /** %w.str.pad — (s, f64 target, fill, i32 atStart) → str: StringPad,
   * target in UTF-16 units. At-or-below-target and empty-fill answer the
   * RECEIVER (identity — unobservable for primitives); the truncated
   * final fill keeps its first rem units EXACTLY (a split astral pair
   * keeps the lone high half, JS's answer — no U+FFFD here). Targets
   * past MAX_STRING_LENGTH trap (the repeat() policy, S008). */
  pad(): number {
    return this.cached("pad", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64, this.strRef(), I32], [this.strRef()]),
        "%w.str.pad",
      );
      const c = new Code();
      const S = 0, X = 1, FILL = 2, AT = 3, L = 4, FL = 5, T = 6, PAD = 7, REPS = 8, REM = 9, K = 10, R = 11, OFF = 12;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(FILL);
      c.arrayLen();
      c.localSet(FL);
      this.emitToIntInf(c, X);
      // !(target > len) → identity (NaN → 0 rode ToIntegerOrInfinity).
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Gt();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.localGet(FL);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.localGet(X);
      c.f64Const(MAX_STRING_LENGTH);
      c.f64Gt();
      c.ifVoid();
      c.unreachable(); // past V8's String::kMaxLength — RangeError's trap (S008)
      c.end();
      c.localGet(X);
      c.i32TruncF64S();
      c.localSet(T);
      c.localGet(T);
      c.localGet(L);
      c.i32Sub();
      c.localSet(PAD);
      c.localGet(PAD);
      c.localGet(FL);
      c.i32DivS();
      c.localSet(REPS);
      c.localGet(PAD);
      c.localGet(FL);
      c.i32RemS();
      c.localSet(REM);
      c.localGet(T);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      // The filler's start: 0 padding the front, len padding the back.
      c.localGet(AT);
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(L);
      c.end();
      c.localSet(OFF);
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(REPS);
      c.i32GeS();
      c.brIf(1);
      c.localGet(R);
      c.localGet(OFF);
      c.localGet(K);
      c.localGet(FL);
      c.i32Mul();
      c.i32Add();
      c.localGet(FILL);
      c.i32Const(0);
      c.localGet(FL);
      c.arrayCopy(this.strType, this.strType);
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      c.localGet(OFF);
      c.localGet(REPS);
      c.localGet(FL);
      c.i32Mul();
      c.i32Add();
      c.localGet(FILL);
      c.i32Const(0);
      c.localGet(REM);
      c.arrayCopy(this.strType, this.strType);
      // The receiver lands after front padding, or at 0 padding the back.
      c.localGet(R);
      c.localGet(AT);
      c.ifResult(I32);
      c.localGet(PAD);
      c.else_();
      c.i32Const(0);
      c.end();
      c.localGet(S);
      c.i32Const(0);
      c.localGet(L);
      c.arrayCopy(this.strType, this.strType);
      c.localGet(R);
      this.mb.setBody(
        idx,
        [I32, I32, I32, I32, I32, I32, I32, this.strRef(), I32],
        c.bytes(),
      );
      return idx;
    });
  }

  /** %w.str.isWellFormed — (s) → i32: a REAL scan here (every surrogate
   * paired), where the C runtime's storage invariant let it answer a
   * constant. */
  isWellFormed(): number {
    return this.cached("isWellFormed", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRef()], [I32]), "%w.str.isWellFormed");
      const c = new Code();
      const S = 0, L = 1, I = 2, U = 3;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      {
        // A high surrogate needs a low one right behind it.
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localGet(L);
        c.i32GeS();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(S);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.arrayGetU(this.strType);
        c.localSet(U);
        c.localGet(U);
        c.i32Const(0xdc00);
        c.i32LtS();
        c.localGet(U);
        c.i32Const(0xdfff);
        c.i32GtS();
        c.i32Or();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.localSet(I);
      }
      c.else_();
      {
        // A bare low surrogate is ill-formed on its own.
        c.localGet(U);
        c.i32Const(0xdc00);
        c.i32GeS();
        c.localGet(U);
        c.i32Const(0xdfff);
        c.i32LeS();
        c.i32And();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      }
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.toWellFormed — (s) → str: identity on well-formed input, else
   * a fresh copy with every UNPAIRED surrogate replaced by U+FFFD (paired
   * ones copy through) — the spec's algorithm over faithful storage. */
  toWellFormed(): number {
    return this.cached("toWellFormed", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef()], [this.strRef()]),
        "%w.str.toWellFormed",
      );
      const c = new Code();
      const S = 0, L = 1, I = 2, U = 3, R = 4;
      c.localGet(S);
      c.call(this.isWellFormed());
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      // A high surrogate with its low half: both units copy through.
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeS();
      c.i32And();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(L);
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.i32Const(0xfc00);
      c.i32And();
      c.i32Const(0xdc00);
      c.i32Eq();
      c.ifVoid();
      c.localGet(R);
      c.localGet(I);
      c.localGet(U);
      c.arraySet(this.strType);
      c.localGet(R);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.arraySet(this.strType);
      c.localGet(I);
      c.i32Const(2);
      c.i32Add();
      c.localSet(I);
      c.br(2); // continue the copy loop (0 this if, 1 the outer if)
      c.end();
      c.end();
      // Anything else: the unit itself, or U+FFFD when it is a surrogate.
      c.localGet(R);
      c.localGet(I);
      c.localGet(U);
      c.i32Const(0xf800);
      c.i32And();
      c.i32Const(0xd800);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(0xfffd);
      c.else_();
      c.localGet(U);
      c.end();
      c.arraySet(this.strType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  }

  /* ── INC-25 pass P5: string.fromCharCode / string.lastIndexOf /
   * string.raw (design-number-v6.txt §5.4/§7.6, CP1 §1/§9/§10) — the
   * "string.*" IR-key family's three siblings of matchAt/indexOf/etc.
   * above. The "str.*" family (the URI codecs, atob/btoa) is a
   * DIFFERENT, structurally new subsystem and lives in its own file,
   * uri.ts (CP1 §8's own reasoning: two throw-disposition UTF-8 walks
   * this tier never had, versus these three mechanical siblings). ── */

  /** %w.str.fromCharCode — (array<f64>) → str: String.fromCharCode's
   * PACKED-ARGUMENT form (plain args and the `[...codes]`/plain-array
   * spread both lower to `array<f64>` — lowering/builtins/string-statics.ts). Each element
   * takes ECMA ToUint16 (emitToUint16 above — CP1 §9's measured truth
   * table). A lone surrogate produced this way is NOT combined with
   * anything and NOT substituted: S002's storage keeps it verbatim,
   * exactly as any other code unit — ir/nodes.ts's own doc comment for
   * this key claims pairs "combine" and lone surrogates "become U+FFFD",
   * which is the C RUNTIME's contract and is WRONG for this tier (CP1
   * §15(a)/addendum §E — not fixed here, ir/* does not move this pass).
   * The `bytes<u8/u32/i32/f32>` spread form (validate.ts's OTHER arm for
   * this key, `String.fromCharCode(...someTypedArray)`) is NOT built by
   * this method — CP1 §10 enumerated all four elem kinds as needed, but
   * that wiring is deferred past this skeleton; a bytes-typed spread
   * still refuses by name until it lands. */
  fromCharCode(): number {
    return this.cached("fromCharCode", () => {
      const v = this.deps.vecF64();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: v.struct };
      const idx = this.mb.declareFunc(this.mb.funcType([vecRef], [this.strRef()]), "%w.str.fromCharCode");
      const c = new Code();
      const V = 0,
        L = 1,
        R = 2,
        I = 3,
        X = 4,
        OUT = 5;
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      // One code unit: the shared single-character string (#299).
      c.localGet(L);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.arrayGet(v.bufType);
      c.localSet(X);
      this.emitToUint16(c, X, OUT);
      c.localGet(OUT);
      c.call(this.unit());
      c.return_();
      c.end();
      c.localGet(L);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.i32Const(0);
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
      c.arrayGet(v.bufType);
      c.localSet(X);
      this.emitToUint16(c, X, OUT);
      c.localGet(R);
      c.localGet(I);
      c.localGet(OUT);
      c.arraySet(this.strType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, this.strRef(), I32, F64, I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.fromCharCode:bytes:<elem> — (bytes<elem>) → str: String.
   * fromCharCode's OTHER argument shape (validate.ts's own special check
   * — a typed-array/Buffer SPREAD, `String.fromCharCode(...someTyped
   * Array)`), one specialized function per elem kind (CP1 §10: all four
   * — u8/u32/i32/f32 — since validate.ts's bytes argtype is not narrowed
   * to u8; 1454's own corpus source exercises u8 via both Uint8Array.
   * slice and Buffer.from, and u32 via `new Uint32Array([...66376...])`
   * — a live ToUint16-wrap witness sourced from a u32 element; i32/f32
   * are unexercised by any corpus program but handled identically since
   * `bytesB.get(elem)` already returns the widened f64 VALUE regardless
   * of storage width, so this loop needs no elem-specific bit-twiddling
   * of its own). Same ToUint16 reduction (emitToUint16 above) as the
   * packed-f64-array sibling. */
  fromCharCodeBytes(elem: BytesElem): number {
    return this.cached(`fromCharCode:bytes:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.deps.bytesRef()], [this.strRef()]),
        `%w.str.fromCharCode:bytes:${elem}`,
      );
      const c = new Code();
      const B = 0,
        L = 1,
        R = 2,
        I = 3,
        X = 4,
        OUT = 5;
      c.localGet(B);
      c.call(this.deps.bytesLength());
      c.i32TruncF64S();
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(B);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.bytesGet(elem));
      c.localSet(X);
      this.emitToUint16(c, X, OUT);
      c.localGet(R);
      c.localGet(I);
      c.localGet(OUT);
      c.arraySet(this.strType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, this.strRef(), I32, F64, I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.lastIndexOf — (s, needle) → f64: the ONE-ARGUMENT form only
   * (CP1 §1 — `fromIndex` is fenced in the frontend, before any IR
   * exists: lowering/builtins/string-statics.ts's own "lastIndexOf with a fromIndex
   * argument" refusal; the position argument's ToNumber-not-
   * ToIntegerOrInfinity distinction v6 §5.4 describes is the DYN path's
   * own concern, unreachable through this static key). `matchAt` run
   * BACKWARD from len-nlen: the empty needle answers `len` (matchAt(s,
   * "", len) is vacuously true — CP1 §3.5/§12 M-6); absent or a needle
   * longer than the haystack both answer -1 because the start index goes
   * negative and the loop's own `I < 0` guard exits BEFORE ever calling
   * matchAt with it — matchAt itself has no such guard on the low end
   * (only `at > len`) and reads `s[at+j]` unconditionally, an
   * out-of-bounds GC array access that TRAPS on a negative `at`, so this
   * guard is load-bearing, not defensive. */
  lastIndexOf(): number {
    return this.cached("lastIndexOf", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef()], [F64]),
        "%w.str.lastIndexOf",
      );
      const c = new Code();
      const S = 0,
        N = 1,
        L = 2,
        NL = 3,
        I = 4;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(N);
      c.arrayLen();
      c.localSet(NL);
      c.localGet(L);
      c.localGet(NL);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(N);
      c.localGet(I);
      c.call(this.matchAt());
      c.ifVoid();
      c.localGet(I);
      c.f64ConvertI32S();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.f64Const(-1);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.str.raw — (raw: array<string>, subs: array<string>) → str:
   * String.raw's own OBJECT-ARGUMENT call form (`String.raw({raw:[...]},
   * ...subs)` — validate.ts's two `arrayOf(STRING)` args). This is NOT
   * the tagged-template call (`` String.raw`...` ``), which folds
   * through an entirely different, already-existing frontend mechanism
   * and never reaches this libCall at all (CP1 addendum §B2 — 1563/1564
   * already claim at base via that other path; a mutation to THIS
   * function reddens neither of them, which is why, not a sign the edit
   * silently failed). Interleaves raw[i] with subs[i] for every SLOT
   * (there are raw.length-1 of them): extra substitutions (subs.length >
   * raw.length-1) are never read past the last slot and so drop; missing
   * ones (subs.length < raw.length-1) leave a slot with nothing appended
   * — skipped, never stringified as "undefined". Substitutions arrive
   * ALREADY ToString'd and type-fenced by the frontend (lower-
   * builtins.ts wraps non-string arguments in a `toString` IR node
   * before packing) — this helper performs no coercion of its own, only
   * concatenation (`%w.concat` — dyn.ts's toStr() precedent: "the only
   * string-building primitive the tier has"). Never throws. An empty
   * `raw` array (no template pieces at all) answers "" directly, before
   * the first read that would otherwise be out of bounds. */
  raw(): number {
    return this.cached("raw", () => {
      const { info } = this.deps.vecStr();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
      const idx = this.mb.declareFunc(this.mb.funcType([vecRef, vecRef], [this.strRef()]), "%w.str.raw");
      const c = new Code();
      const RAW = 0,
        SUBS = 1,
        RL = 2,
        SL = 3,
        I = 4,
        ACC = 5;
      c.localGet(RAW);
      c.structGet(info.struct, LEN);
      c.localSet(RL);
      c.localGet(RL);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(SUBS);
      c.structGet(info.struct, LEN);
      c.localSet(SL);
      c.localGet(RAW);
      c.structGet(info.struct, BUF);
      c.i32Const(0);
      c.arrayGet(info.bufType);
      c.refAsNonNull();
      emitFlat(c, this.strType);
      c.localSet(ACC);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(RL);
      c.i32Const(1);
      c.i32Sub();
      c.i32GeS(); // I >= RL-1: no slot follows this piece — nothing left to append
      c.brIf(1);
      c.localGet(I);
      c.localGet(SL);
      c.i32LtS();
      c.ifVoid();
      c.localGet(ACC);
      c.localGet(SUBS);
      c.structGet(info.struct, BUF);
      c.localGet(I);
      c.arrayGet(info.bufType);
      c.refAsNonNull();
      emitFlat(c, this.strType);
      c.call(this.deps.concat());
      c.localSet(ACC);
      c.end();
      c.localGet(ACC);
      c.localGet(RAW);
      c.structGet(info.struct, BUF);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGet(info.bufType);
      c.refAsNonNull();
      emitFlat(c, this.strType);
      c.call(this.deps.concat());
      c.localSet(ACC);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ACC);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  }
}
