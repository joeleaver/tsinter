/* Assembler part: string-to-number coercion, the decimal scanners. The
 * mantissa scan, the whole-string and prefix decimal conversions, and
 * the Infinity match.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const decimalScanPart = {
  /** The mantissa/int-digit/frac-digit scan both decimal parsers below
   * share: from I (positioned at the first candidate char) accumulate
   * decimal digits, an optional single '.', more decimal digits. Leaves
   * I just past the last digit consumed, MANT the accumulated value
   * (digit-by-digit — exact under the same ≤2^53 argument as the radix
   * scanner), INTCNT/FRACCNT the digit counts on each side (both zero
   * means "no digits at all", the caller's invalid case: "." alone). */
  emitDecimalMantissaScan(
    c: Code,
    S: number,
    I: number,
    END: number,
    MANT: number,
    INTCNT: number,
    FRACCNT: number,
    D: number,
  ): void {
    const scanDigits = (cntLocal: number): void => {
      c.i32Const(0);
      c.localSet(cntLocal);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(END);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localTee(D);
      c.i32Const(0x30);
      c.i32Sub();
      c.i32Const(9);
      c.i32GtU();
      c.brIf(1);
      c.localGet(MANT);
      c.f64Const(10);
      c.f64Mul();
      c.localGet(D);
      c.i32Const(0x30);
      c.i32Sub();
      c.f64ConvertI32S();
      c.f64Add();
      c.localSet(MANT);
      c.localGet(cntLocal);
      c.i32Const(1);
      c.i32Add();
      c.localSet(cntLocal);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
    };
    c.f64Const(0);
    c.localSet(MANT);
    scanDigits(INTCNT);
    c.localGet(I);
    c.localGet(END);
    c.i32LtS();
    c.ifResult(I32);
    c.localGet(S);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.i32Const(0x2e); // '.'
    c.i32Eq();
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    scanDigits(FRACCNT);
    c.else_();
    c.i32Const(0);
    c.localSet(FRACCNT);
    c.end();
  },

  /** %w.decimalWhole(s, start: i32, end: i32) → f64 — StringToNumber's
   * StrDecimalLiteral arm, WHOLE-match required: `DecimalDigits '.'?
   * DecimalDigits? | '.' DecimalDigits` `('e'|'E') ('+'|'-')? DecimalDigits`?,
   * covering the entire [start,end) span with nothing left over (a
   * malformed/partial exponent like "1e" fails the WHOLE literal — NaN,
   * not a 1-digit fallback; that backoff is parseFloat's rule, below).
   * No digits anywhere (mantissa AND fraction both empty, e.g. "." alone)
   * is also NaN. Oracle-verified corners: "5." → 5, ".5" → 0.5, "1." → 1,
   * "." → NaN, "1e" → NaN (scratchpad/oracle/strtonum.mjs). */
  decimalWholeHelper(): number {
    if (this.decimalWholeFunc !== null) return this.decimalWholeFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef, I32, I32], [F64]), "%w.decimalWhole");
    this.decimalWholeFunc = idx;
    const c = new Code();
    const S = 0, START = 1, END = 2;
    const I = 3, MANT = 4, INTCNT = 5, FRACCNT = 6, D = 7, EXP = 8, EXPSIGN = 9, EXPDIGITS = 10, EXPVAL = 11;
    c.localGet(START);
    c.localSet(I);
    this.emitDecimalMantissaScan(c, S, I, END, MANT, INTCNT, FRACCNT, D);
    c.localGet(INTCNT);
    c.i32Eqz();
    c.localGet(FRACCNT);
    c.i32Eqz();
    c.i32And();
    c.ifResult(F64);
    c.f64Const(CANONICAL_NAN);
    c.else_();
    c.i32Const(0);
    c.localSet(EXP);
    c.localGet(I);
    c.localGet(END);
    c.i32LtS();
    c.ifResult(I32);
    c.localGet(S);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.localTee(D);
    c.i32Const(0x65); // 'e'
    c.i32Eq();
    c.localGet(D);
    c.i32Const(0x45); // 'E'
    c.i32Eq();
    c.i32Or();
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifResult(F64);
    {
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.i32Const(1);
      c.localSet(EXPSIGN);
      c.localGet(I);
      c.localGet(END);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.strType);
        c.localTee(D);
        c.i32Const(0x2b); // '+'
        c.i32Eq();
        c.localGet(D);
        c.i32Const(0x2d); // '-'
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        {
          c.localGet(D);
          c.i32Const(0x2d);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(-1);
          c.localSet(EXPSIGN);
          c.end();
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
        }
        c.end();
      }
      c.end();
      c.i32Const(0);
      c.localSet(EXPDIGITS);
      c.f64Const(0);
      c.localSet(EXPVAL);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(END);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localTee(D);
      c.i32Const(0x30);
      c.i32Sub();
      c.i32Const(9);
      c.i32GtU();
      c.brIf(1);
      c.localGet(EXPVAL);
      c.f64Const(10);
      c.f64Mul();
      c.localGet(D);
      c.i32Const(0x30);
      c.i32Sub();
      c.f64ConvertI32S();
      c.f64Add();
      c.localSet(EXPVAL);
      c.localGet(EXPDIGITS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(EXPDIGITS);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(EXPDIGITS);
      c.i32Eqz();
      c.ifResult(F64);
      c.f64Const(CANONICAL_NAN);
      c.else_();
      c.localGet(EXPVAL);
      c.localGet(EXPSIGN);
      c.f64ConvertI32S();
      c.f64Mul();
      c.i32TruncF64S();
      c.localSet(EXP);
      c.localGet(I);
      c.localGet(END);
      c.i32Ne();
      c.ifResult(F64);
      c.f64Const(CANONICAL_NAN);
      c.else_();
      // The full span [START,END) is a VALIDATED StrDecimalLiteral —
      // `sdc` (jsonb/sdc.ts's correctly-rounded Simple-Decimal-Conversion
      // fallback, the SAME machinery `JSON.parse` uses past its own
      // ≤15-sig-digit fast path — see its header for the exactness
      // argument and the reentrancy invariant this bridge relies on)
      // re-scans it and gives the CORRECTLY ROUNDED double directly,
      // unconditionally — the old MANT/EXP chained-multiply
      // approximation (a small-integer-power table, `pow10Int`, deleted
      // review round 2 rider R-b: dead since SB1) is gone (SB1: "0.3"/
      // "1.005"/"1e-7"/"1e30"/"123456789.123456789" all round exactly
      // now, where the naive scaling could accumulate ULP error past
      // ~15 significant digits or a large exponent). The span never
      // includes a sign (the caller strips and multiplies it back in
      // separately), so `sdc` always sees a non-negative literal here.
      this.json.setSrcForNumberParse(c, (x) => x.localGet(S));
      c.localGet(START);
      c.localGet(END);
      c.call(this.json.sdc());
      c.end();
      c.end();
    }
    c.else_();
    {
      c.localGet(I);
      c.localGet(END);
      c.i32Ne();
      c.ifResult(F64);
      c.f64Const(CANONICAL_NAN);
      c.else_();
      this.json.setSrcForNumberParse(c, (x) => x.localGet(S));
      c.localGet(START);
      c.localGet(END);
      c.call(this.json.sdc());
      c.end();
    }
    c.end();
    c.end();
    this.mb.setBody(idx, [I32, F64, I32, I32, I32, I32, I32, I32, F64], c.bytes());
    return idx;
  },

  /** %w.decimalPrefix(s, start: i32, end: i32) → f64 — parseFloat's
   * StrDecimalLiteral arm: the LONGEST valid prefix from `start`, with
   * BACKOFF on a malformed exponent (`"1e"` → `1`, the exponent marker
   * and everything after it un-consumed — oracle-confirmed,
   * scratchpad/oracle/strtonum2.mjs) rather than decimalWholeHelper's
   * whole-or-NaN rule. NaN when NO digits are found anywhere (mantissa
   * AND fraction both empty — parseFloat's OWN caller handles the
   * "Infinity" fallback for that case, matchInfinityHelper(prefix)). */
  decimalPrefixHelper(): number {
    if (this.decimalPrefixFunc !== null) return this.decimalPrefixFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef, I32, I32], [F64]), "%w.decimalPrefix");
    this.decimalPrefixFunc = idx;
    const c = new Code();
    const S = 0, START = 1, END = 2;
    const I = 3, MANT = 4, INTCNT = 5, FRACCNT = 6, D = 7, EXP = 8, EXPSIGN = 9, EXPDIGITS = 10, EXPVAL = 11;
    const SAVEI = 12;
    c.localGet(START);
    c.localSet(I);
    this.emitDecimalMantissaScan(c, S, I, END, MANT, INTCNT, FRACCNT, D);
    c.localGet(INTCNT);
    c.i32Eqz();
    c.localGet(FRACCNT);
    c.i32Eqz();
    c.i32And();
    c.ifResult(F64);
    c.f64Const(CANONICAL_NAN);
    c.else_();
    {
      c.i32Const(0);
      c.localSet(EXP);
      c.localGet(I);
      c.localSet(SAVEI);
      c.localGet(I);
      c.localGet(END);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.strType);
        c.localTee(D);
        c.i32Const(0x65); // 'e'
        c.i32Eq();
        c.localGet(D);
        c.i32Const(0x45); // 'E'
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        {
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.i32Const(1);
          c.localSet(EXPSIGN);
          c.localGet(I);
          c.localGet(END);
          c.i32LtS();
          c.ifVoid();
          {
            c.localGet(S);
            c.localGet(I);
            c.arrayGetU(this.strType);
            c.localTee(D);
            c.i32Const(0x2b); // '+'
            c.i32Eq();
            c.localGet(D);
            c.i32Const(0x2d); // '-'
            c.i32Eq();
            c.i32Or();
            c.ifVoid();
            {
              c.localGet(D);
              c.i32Const(0x2d);
              c.i32Eq();
              c.ifVoid();
              c.i32Const(-1);
              c.localSet(EXPSIGN);
              c.end();
              c.localGet(I);
              c.i32Const(1);
              c.i32Add();
              c.localSet(I);
            }
            c.end();
          }
          c.end();
          c.i32Const(0);
          c.localSet(EXPDIGITS);
          c.f64Const(0);
          c.localSet(EXPVAL);
          c.block();
          c.loop();
          c.localGet(I);
          c.localGet(END);
          c.i32GeS();
          c.brIf(1);
          c.localGet(S);
          c.localGet(I);
          c.arrayGetU(this.strType);
          c.localTee(D);
          c.i32Const(0x30);
          c.i32Sub();
          c.i32Const(9);
          c.i32GtU();
          c.brIf(1);
          c.localGet(EXPVAL);
          c.f64Const(10);
          c.f64Mul();
          c.localGet(D);
          c.i32Const(0x30);
          c.i32Sub();
          c.f64ConvertI32S();
          c.f64Add();
          c.localSet(EXPVAL);
          c.localGet(EXPDIGITS);
          c.i32Const(1);
          c.i32Add();
          c.localSet(EXPDIGITS);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
          // BACKOFF: a marker with no valid exponent digits un-commits —
          // I resets to SAVEI, exp stays 0.
          c.localGet(EXPDIGITS);
          c.i32Eqz();
          c.ifVoid();
          c.localGet(SAVEI);
          c.localSet(I);
          c.else_();
          c.localGet(EXPVAL);
          c.localGet(EXPSIGN);
          c.f64ConvertI32S();
          c.f64Mul();
          c.i32TruncF64S();
          c.localSet(EXP);
          c.end();
        }
        c.end();
      }
      c.end();
      // [START, I) is the recognized (possibly backed-off) prefix — a
      // VALIDATED StrDecimalLiteral. SB1: the SAME `sdc` correctly-
      // rounded fallback decimalWholeHelper now uses, not the naive
      // MANT×(small-integer-power-of-10) chained multiply the deleted
      // `pow10Int` helper once fed (unused EXP/FRACCNT locals above are
      // the exponent SCAN's own bookkeeping, still needed to find where
      // the valid prefix ENDS — `sdc` re-derives the value itself from
      // the raw text once that end is known).
      this.json.setSrcForNumberParse(c, (x) => x.localGet(S));
      c.localGet(START);
      c.localGet(I);
      c.call(this.json.sdc());
    }
    c.end();
    this.mb.setBody(
      idx,
      [I32, F64, I32, I32, I32, I32, I32, I32, F64, I32],
      c.bytes(),
    );
    return idx;
  },

  /** %w.matchInfinity{Whole,Prefix}(s, pos: i32, len: i32) → i32 — does
   * `s[pos..)` spell "Infinity" (case-sensitive, exactly — "infinity" is
   * NOT a match, oracle-confirmed)? `whole` requires len-pos==8 exactly
   * (StringToNumber's rule: "Infinityxyz" is NaN, no trailing chars
   * allowed); `prefix` only requires len-pos>=8 (parseFloat's rule:
   * "Infinityxyz" → Infinity, oracle-confirmed). Length-guards BEFORE any
   * char read — an unguarded read past `len` would trap the array
   * access, which is not this function's job to risk. */
  matchInfinityHelper(whole: boolean): number {
    const cached = whole ? this.matchInfinityWholeFunc : this.matchInfinityPrefixFunc;
    if (cached !== null) return cached;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, I32, I32], [I32]),
      whole ? "%w.matchInfinityWhole" : "%w.matchInfinityPrefix",
    );
    if (whole) this.matchInfinityWholeFunc = idx;
    else this.matchInfinityPrefixFunc = idx;
    const c = new Code();
    const S = 0, POS = 1, LEN = 2;
    c.localGet(LEN);
    c.localGet(POS);
    c.i32Sub();
    c.i32Const(8);
    if (whole) c.i32Ne();
    else c.i32LtS();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    const codes = [0x49, 0x6e, 0x66, 0x69, 0x6e, 0x69, 0x74, 0x79]; // "Infinity"
    codes.forEach((code, k) => {
      c.localGet(S);
      c.localGet(POS);
      if (k > 0) {
        c.i32Const(k);
        c.i32Add();
      }
      c.arrayGetU(this.strType);
      c.i32Const(code);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
    });
    c.i32Const(1);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitDecimalMantissaScan: (typeof decimalScanPart)["emitDecimalMantissaScan"];
    decimalWholeHelper: (typeof decimalScanPart)["decimalWholeHelper"];
    decimalPrefixHelper: (typeof decimalScanPart)["decimalPrefixHelper"];
    matchInfinityHelper: (typeof decimalScanPart)["matchInfinityHelper"];
  }
}
