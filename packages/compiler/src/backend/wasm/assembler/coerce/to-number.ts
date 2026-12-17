/* Assembler part: string-to-number coercion, the entry points.
 * parseFloat, parseInt, StringToNumber, ToNumber over a dynamic value,
 * and whether ToPrimitive of a dynamic value is a string.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const toNumberPart = {
  /** %w.parseFloat(s) → f64 — Number.parseFloat/global parseFloat (the
   * spec ALIASES them — lowering/surfaces/island.ts's own note, and 1421's measured
   * corpus need is the `Number.parseFloat` spelling specifically, byte-
   * compared against Node). Leading-whitespace trim only (`strs.trim
   * ("start")` — a trailing-whitespace need never arises: the greedy
   * prefix scan simply stops before it). */
  parseFloatHelper(): number {
    if (this.parseFloatFunc !== null) return this.parseFloatFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [F64]), "%w.parseFloat");
    this.parseFloatFunc = idx;
    const c = new Code();
    const S = 0;
    const T = 1, L = 2, POS = 3, SIGN = 4, C0 = 5;
    c.localGet(S);
    c.call(this.strs.trim("start"));
    c.localSet(T);
    c.localGet(T);
    c.arrayLen();
    c.localSet(L);
    c.i32Const(0);
    c.localSet(POS);
    c.f64Const(1);
    c.localSet(SIGN);
    c.localGet(L);
    c.i32Const(0);
    c.i32GtS();
    c.ifVoid();
    {
      c.localGet(T);
      c.i32Const(0);
      c.arrayGetU(this.strType);
      c.localTee(C0);
      c.i32Const(0x2b); // '+'
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(POS);
      c.else_();
      c.localGet(C0);
      c.i32Const(0x2d); // '-'
      c.i32Eq();
      c.ifVoid();
      c.f64Const(-1);
      c.localSet(SIGN);
      c.i32Const(1);
      c.localSet(POS);
      c.end();
      c.end();
    }
    c.end();
    c.localGet(T);
    c.localGet(POS);
    c.localGet(L);
    c.call(this.matchInfinityHelper(false));
    c.ifResult(F64);
    c.localGet(SIGN);
    c.f64Const(Infinity);
    c.f64Mul();
    c.else_();
    c.localGet(SIGN);
    c.localGet(T);
    c.localGet(POS);
    c.localGet(L);
    c.call(this.decimalPrefixHelper());
    c.f64Mul();
    c.end();
    this.mb.setBody(idx, [this.strRef, I32, I32, F64, I32], c.bytes());
    return idx;
  },

  /** %w.parseInt(s, radix: f64) → f64 — Number.parseInt/global parseInt
   * (spec-aliased, same note as parseFloat). Radix 0/NaN (omitted or
   * explicit `undefined`) auto-detects a "0x"/"0X" prefix as 16, else
   * 10; an EXPLICIT 16 also strips that prefix if present (oracle-
   * measured: `parseInt("0x1f", 16)` → 31, same as radix-omitted); no
   * OTHER radix auto-strips a prefix (`parseInt("0b11", 2)` → 0, NOT a
   * binary-literal reader — parseInt has no octal/binary auto-detection
   * at any radix, unlike StringToNumber's `0o`/`0b` grammar). */
  parseIntHelper(): number {
    if (this.parseIntFunc !== null) return this.parseIntFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef, F64], [F64]), "%w.parseInt");
    this.parseIntFunc = idx;
    const c = new Code();
    const S = 0, RADIXARG = 1;
    const T = 2, L = 3, POS = 4, SIGN = 5, C0 = 6, RADIX = 7, C1 = 8, RTRUNC = 9;
    c.localGet(S);
    c.call(this.strs.trim("start"));
    c.localSet(T);
    c.localGet(T);
    c.arrayLen();
    c.localSet(L);
    c.i32Const(0);
    c.localSet(POS);
    c.f64Const(1);
    c.localSet(SIGN);
    c.localGet(L);
    c.i32Const(0);
    c.i32GtS();
    c.ifVoid();
    {
      c.localGet(T);
      c.i32Const(0);
      c.arrayGetU(this.strType);
      c.localTee(C0);
      c.i32Const(0x2b); // '+'
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(POS);
      c.else_();
      c.localGet(C0);
      c.i32Const(0x2d); // '-'
      c.i32Eq();
      c.ifVoid();
      c.f64Const(-1);
      c.localSet(SIGN);
      c.i32Const(1);
      c.localSet(POS);
      c.end();
      c.end();
    }
    c.end();
    // radix, ToInt32's MODULAR WRAP (INC-25 P3 arm (d) — replaces a signed
    // i32 truncation that TRAPPED for |x| >= 2^31, board #123b). Not-finite
    // (NaN or +-Infinity — emitIsFiniteCheck covers both, where the OLD
    // guard here only caught NaN) maps to 0 ("auto") per spec's ToInt32;
    // otherwise truncate toward zero, reduce into [0, 2^32) via an f64
    // floor-based remainder (t - floor(t/2^32)*2^32 — EXACT for every
    // finite double: verified directly against 1e21 (remainder
    // 3735027712), 2^63, 2^64 and MAX_VALUE (all remainder 0, since a
    // double that large has already lost every bit below its own ULP,
    // which exceeds 2^32), and every finite int32-range value), then let
    // i32.trunc_f64_u's raw bit pattern stand as the signed i32 result
    // DIRECTLY — a remainder in [2^31, 2^32) truncates to the identical
    // 32-bit pattern ToInt32's own "subtract 2^32" step would produce, so
    // no further sign adjustment is needed.
    this.emitIsFiniteCheck(c, RADIXARG);
    c.ifResult(I32);
    c.localGet(RADIXARG);
    c.f64Trunc();
    c.localSet(RTRUNC);
    c.localGet(RTRUNC);
    c.localGet(RTRUNC);
    c.f64Const(4294967296);
    c.f64Div();
    c.f64Floor();
    c.f64Const(4294967296);
    c.f64Mul();
    c.f64Sub();
    c.i32TruncF64U();
    c.else_();
    c.i32Const(0);
    c.end();
    c.localSet(RADIX);
    // "0x"/"0X" prefix: strips under radix 0 (auto) OR explicit 16.
    c.localGet(RADIX);
    c.i32Eqz();
    c.localGet(RADIX);
    c.i32Const(16);
    c.i32Eq();
    c.i32Or();
    c.localGet(L);
    c.localGet(POS);
    c.i32Sub();
    c.i32Const(2);
    c.i32GeS();
    c.i32And();
    c.ifVoid();
    {
      c.localGet(T);
      c.localGet(POS);
      c.arrayGetU(this.strType);
      c.i32Const(0x30); // '0'
      c.i32Eq();
      c.localGet(T);
      c.localGet(POS);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localTee(C1);
      c.i32Const(0x78); // 'x'
      c.i32Eq();
      c.localGet(C1);
      c.i32Const(0x58); // 'X'
      c.i32Eq();
      c.i32Or();
      c.i32And();
      c.ifVoid();
      {
        c.localGet(RADIX);
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(16);
        c.localSet(RADIX);
        c.end();
        c.localGet(POS);
        c.i32Const(2);
        c.i32Add();
        c.localSet(POS);
      }
      c.end();
    }
    c.end();
    c.localGet(RADIX);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(10);
    c.localSet(RADIX);
    c.end();
    c.localGet(RADIX);
    c.i32Const(2);
    c.i32LtS();
    c.localGet(RADIX);
    c.i32Const(36);
    c.i32GtS();
    c.i32Or();
    c.ifResult(F64);
    c.f64Const(CANONICAL_NAN);
    c.else_();
    c.localGet(SIGN);
    c.localGet(T);
    c.localGet(POS);
    c.localGet(L);
    c.localGet(RADIX);
    c.call(this.radixScanPrefixHelper());
    c.f64Mul();
    c.end();
    this.mb.setBody(idx, [this.strRef, I32, I32, F64, I32, I32, I32, F64], c.bytes());
    return idx;
  },

  /** %w.strToNum(s) → f64 — StringToNumber (ECMA-262 7.1.4.1.1): the
   * ENTIRE trimmed string must be one StrNumericLiteral, or the result is
   * NaN — a stricter, whole-match cousin of parseFloat/parseInt below.
   * Empty (after trim) → 0. "Infinity"/±"Infinity" → ±∞ (exact match, no
   * trailing chars). 0x/0X, 0o/0O, 0b/0B integer literals ONLY when NO
   * sign was consumed (oracle: "-0x1F" → NaN, unlike parseInt's hex
   * auto-detect, which DOES allow a sign — different functions, different
   * grammars, confirmed both ways in scratchpad/oracle/strtonum.mjs).
   * Otherwise the general StrDecimalLiteral path, signed. */
  strToNumHelper(): number {
    if (this.strToNumFunc !== null) return this.strToNumFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [F64]), "%w.strToNum");
    this.strToNumFunc = idx;
    const c = new Code();
    const S = 0;
    const T = 1, L = 2, POS = 3, SIGN = 4, C0 = 5, C1 = 6;
    c.localGet(S);
    c.call(this.strs.trim("both"));
    c.localSet(T);
    c.localGet(T);
    c.arrayLen();
    c.localTee(L);
    c.i32Eqz();
    c.ifVoid();
    c.f64Const(0);
    c.return_();
    c.end();
    c.i32Const(0);
    c.localSet(POS);
    c.f64Const(1);
    c.localSet(SIGN);
    c.localGet(T);
    c.i32Const(0);
    c.arrayGetU(this.strType);
    c.localTee(C0);
    c.i32Const(0x2b); // '+'
    c.i32Eq();
    c.ifVoid();
    c.i32Const(1);
    c.localSet(POS);
    c.else_();
    c.localGet(C0);
    c.i32Const(0x2d); // '-'
    c.i32Eq();
    c.ifVoid();
    c.f64Const(-1);
    c.localSet(SIGN);
    c.i32Const(1);
    c.localSet(POS);
    c.end();
    c.end();
    c.localGet(T);
    c.localGet(POS);
    c.localGet(L);
    c.call(this.matchInfinityHelper(true));
    c.ifVoid();
    c.localGet(SIGN);
    c.f64Const(Infinity);
    c.f64Mul();
    c.return_();
    c.end();
    c.localGet(POS);
    c.i32Eqz();
    c.localGet(L);
    c.i32Const(2);
    c.i32GeS();
    c.i32And();
    c.ifVoid();
    {
      c.localGet(T);
      c.i32Const(0);
      c.arrayGetU(this.strType);
      c.i32Const(0x30); // '0'
      c.i32Eq();
      c.ifVoid();
      c.localGet(T);
      c.i32Const(1);
      c.arrayGetU(this.strType);
      c.localTee(C1);
      c.i32Const(0x78); // 'x'
      c.i32Eq();
      c.localGet(C1);
      c.i32Const(0x58); // 'X'
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(T);
      c.i32Const(2);
      c.localGet(L);
      c.i32Const(16);
      c.call(this.radixScanWholeHelper());
      c.return_();
      c.end();
      c.localGet(C1);
      c.i32Const(0x6f); // 'o'
      c.i32Eq();
      c.localGet(C1);
      c.i32Const(0x4f); // 'O'
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(T);
      c.i32Const(2);
      c.localGet(L);
      c.i32Const(8);
      c.call(this.radixScanWholeHelper());
      c.return_();
      c.end();
      c.localGet(C1);
      c.i32Const(0x62); // 'b'
      c.i32Eq();
      c.localGet(C1);
      c.i32Const(0x42); // 'B'
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(T);
      c.i32Const(2);
      c.localGet(L);
      c.i32Const(2);
      c.call(this.radixScanWholeHelper());
      c.return_();
      c.end();
      c.end();
    }
    c.end();
    c.localGet(SIGN);
    c.localGet(T);
    c.localGet(POS);
    c.localGet(L);
    c.call(this.decimalWholeHelper());
    c.f64Mul();
    this.mb.setBody(idx, [this.strRef, I32, I32, F64, I32, I32], c.bytes());
    return idx;
  },

  /** %w.jsToNumber(d: dyn) → f64 — ToNumber over a dyn payload (ECMA-262
   * 7.1.4): NUM/BOOL read the shared num slot directly (boxBool already
   * stores 0.0/1.0 there); UNDEF → NaN; NULL → +0; STR → strToNum; every
   * OTHER kind (OBJ/ARR/FUNC/PROMISE/HANDLE/BYTES, and the dead JSVAL arm)
   * goes through ToPrimitive first — which in this closed island world
   * (no valueOf hook exists on any of these kinds; Object.prototype's own
   * valueOf returns the receiver itself, so OrdinaryToPrimitive always
   * falls through to toString) is exactly `dyn.toStr()`, so ToNumber of a
   * composite is `strToNum(toStr(d))` — the SAME toStr the design doc
   * calls out for `add`'s default-hint ToPrimitive. Never throws (no
   * possible input reaches a throwing path — ToNumber itself never
   * throws in the spec, and nothing here can trap: strToNum's own
   * grammar failure is NaN, not an exception). */
  jsToNumberHelper(): number {
    if (this.jsToNumberFunc !== null) return this.jsToNumberFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [F64]), "%w.jsToNumber");
    this.jsToNumberFunc = idx;
    const c = new Code();
    const dynT = this.dyn.dynT();
    const K = 1;
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);
    c.localGet(K);
    c.i32Const(DK.NUM);
    c.i32Eq();
    c.localGet(K);
    c.i32Const(DK.BOOL);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    c.localGet(0);
    c.structGet(dynT, DYN_NUM);
    c.return_();
    c.end();
    c.localGet(K);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    c.f64Const(CANONICAL_NAN);
    c.return_();
    c.end();
    c.localGet(K);
    c.i32Const(DK.NULL);
    c.i32Eq();
    c.ifVoid();
    c.f64Const(0);
    c.return_();
    c.end();
    c.localGet(K);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.ifVoid();
    c.localGet(0);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.strType);
    c.call(this.strToNumHelper());
    c.return_();
    c.end();
    // Everything else: OrdinaryToPrimitive falls through to toString.
    c.localGet(0);
    c.call(this.dyn.toStr());
    c.call(this.strToNumHelper());
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },

  /** %w.jsIsStrLike(d: dyn) → i32 — over a ToPrimitive answer (dyn
   * to-primitive.ts), is it a String? True for STR itself and for every
   * kind still composite (an object whose inherited toString answers, a
   * handle: each converts to string via toStr); false for the other
   * primitives — NUM/BOOL/UNDEF/NULL, BIGINT and SYMBOL — which stay
   * their own kind. Used by `add` (string-concat vs numeric-add) and the
   * relational ops (string code-unit compare vs numeric compare). */
  jsIsStrLikeHelper(): number {
    if (this.jsIsStrLikeFunc !== null) return this.jsIsStrLikeFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [I32]), "%w.jsIsStrLike");
    this.jsIsStrLikeFunc = idx;
    const c = new Code();
    const dynT = this.dyn.dynT();
    const K = 1;
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);
    c.localGet(K);
    c.i32Const(DK.NUM);
    c.i32Eq();
    c.localGet(K);
    c.i32Const(DK.BOOL);
    c.i32Eq();
    c.i32Or();
    c.localGet(K);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.i32Or();
    c.localGet(K);
    c.i32Const(DK.NULL);
    c.i32Eq();
    c.i32Or();
    c.localGet(K);
    c.i32Const(DK.BIGINT);
    c.i32Eq();
    c.i32Or();
    c.localGet(K);
    c.i32Const(DK.SYMBOL);
    c.i32Eq();
    c.i32Or();
    c.i32Eqz();
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    parseFloatHelper: (typeof toNumberPart)["parseFloatHelper"];
    parseIntHelper: (typeof toNumberPart)["parseIntHelper"];
    strToNumHelper: (typeof toNumberPart)["strToNumHelper"];
    jsToNumberHelper: (typeof toNumberPart)["jsToNumberHelper"];
    jsIsStrLikeHelper: (typeof toNumberPart)["jsIsStrLikeHelper"];
  }
}
