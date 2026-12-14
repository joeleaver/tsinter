/* Assembler part: string-to-number coercion, the radix scanners. The
 * digit loop, the power-of-two radix test, and the whole-string (0x/0o/0b)
 * and prefix (parseInt) radix scans.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const radixScanPart = {
  /** A digit-accumulation loop: from local I (already positioned) up to
   * END, accumulate VAL = VAL*radix + digit while `digitVal(unit) <
   * radix`; leaves I past the last digit consumed and CNT holding how
   * many were taken. THIS HEADER USED TO CLAIM "no divergence is
   * introduced" — THAT WAS FALSE (board #123, INC-25 P3): digit-by-digit
   * f64 accumulation is measurably wrong on every radix once the running
   * value needs more than 53 significant bits (`parseInt("9".repeat(30))`
   * diverges from Node; V8 does NOT "round through f64 arithmetic" the
   * same way — non-power-of-two radices go through
   * `NumberParseIntHelper::HandleGenericCase`'s chunked uint32 multiply-
   * add, and power-of-two radices go through the correctly-rounded
   * `InternalStringToIntDouble`; neither is this loop). As of P3, this
   * function survives ONLY as arm (a)'s boundary-finder for radix 10 (its
   * OWN VAL output is discarded there — only the resulting I/CNT are
   * used, and `%w.decimalWhole` values the determined span correctly) and
   * as unreachable defensive fallback code inside radixScanWholeHelper/
   * radixScanPrefixHelper for a radix their real callers never pass (every
   * radix 2..36 other than 10 is routed to `%w.radixIntPow2` or
   * `%w.radixIntGeneric` before reaching here). It is NOT used to compute
   * any VALUE parseInt/StringToNumber actually returns anymore. */
  emitRadixDigitLoop(
    c: Code,
    S: number,
    I: number,
    END: number,
    RADIX: number,
    VAL: number,
    CNT: number,
    D: number,
  ): void {
    c.f64Const(0);
    c.localSet(VAL);
    c.i32Const(0);
    c.localSet(CNT);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(END);
    c.i32GeS();
    c.brIf(1);
    c.localGet(S);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.call(this.digitValHelper());
    c.localTee(D);
    c.i32Const(0);
    c.i32LtS();
    c.localGet(D);
    c.localGet(RADIX);
    c.i32GeS();
    c.i32Or();
    c.brIf(1);
    c.localGet(VAL);
    c.localGet(RADIX);
    c.f64ConvertI32S();
    c.f64Mul();
    c.localGet(D);
    c.f64ConvertI32S();
    c.f64Add();
    c.localSet(VAL);
    c.localGet(CNT);
    c.i32Const(1);
    c.i32Add();
    c.localSet(CNT);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  },

  /** %w.log2Pow2Radix(radix) -> i32 — log2(radix) for radix in {2,4,8,16,
   * 32}, or -1 for any other radix. The dispatch key both radix scanners
   * below use to route into arm (b)'s InternalStringToIntDouble
   * transcription. */
  log2Pow2RadixHelper(): number {
    if (this.log2Pow2RadixFunc !== null) return this.log2Pow2RadixFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.log2Pow2Radix");
    this.log2Pow2RadixFunc = idx;
    const c = new Code();
    const RADIX = 0;
    c.localGet(RADIX);
    c.i32Const(2);
    c.i32Eq();
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    c.localGet(RADIX);
    c.i32Const(4);
    c.i32Eq();
    c.ifResult(I32);
    c.i32Const(2);
    c.else_();
    c.localGet(RADIX);
    c.i32Const(8);
    c.i32Eq();
    c.ifResult(I32);
    c.i32Const(3);
    c.else_();
    c.localGet(RADIX);
    c.i32Const(16);
    c.i32Eq();
    c.ifResult(I32);
    c.i32Const(4);
    c.else_();
    c.localGet(RADIX);
    c.i32Const(32);
    c.i32Eq();
    c.ifResult(I32);
    c.i32Const(5);
    c.else_();
    c.i32Const(-1);
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.radixIntWhole(s, start: i32, end: i32, radix: i32) → f64 — the
   * [start,end) span must be ENTIRELY valid base-`radix` digits with at
   * least one digit, or the result is NaN (StringToNumber's 0x/0o/0b
   * arms: "0x1Fg" is NaN, not 31 — trailing garbage fails the WHOLE
   * literal, unlike parseInt's prefix rule below). INC-25 P3 arm (b):
   * this helper is called ONLY for 0x/0o/0b (radix always 16/8/2 in
   * practice — every caller checked), so the pow2 branch below is the
   * live path; the non-pow2 fallback (still the OLD f64 accumulation
   * loop) is defensive dead code for a radix this helper's real callers
   * never pass. */
  radixScanWholeHelper(): number {
    if (this.radixScanWholeFunc !== null) return this.radixScanWholeFunc;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, I32, I32, I32], [F64]),
      "%w.radixIntWhole",
    );
    this.radixScanWholeFunc = idx;
    const c = new Code();
    const S = 0,
      START = 1,
      END = 2,
      RADIX = 3;
    const LOG2 = 4,
      ENDPOS = 5,
      VALPOW2 = 6,
      I = 7,
      VAL = 8,
      CNT = 9,
      D = 10;
    c.localGet(RADIX);
    c.call(this.log2Pow2RadixHelper());
    c.localSet(LOG2);
    c.localGet(LOG2);
    c.i32Const(0);
    c.i32GeS();
    c.ifResult(F64);
    {
      c.localGet(S);
      c.localGet(START);
      c.localGet(END);
      c.localGet(LOG2);
      c.call(this.radixIntPow2Helper());
      c.localSet(ENDPOS);
      c.localSet(VALPOW2);
      c.localGet(ENDPOS);
      c.localGet(END);
      c.i32Ne();
      c.ifResult(F64);
      c.f64Const(CANONICAL_NAN);
      c.else_();
      c.localGet(VALPOW2);
      c.end();
    }
    c.else_();
    {
      c.localGet(START);
      c.localSet(I);
      this.emitRadixDigitLoop(c, S, I, END, RADIX, VAL, CNT, D);
      c.localGet(CNT);
      c.i32Eqz();
      c.localGet(I);
      c.localGet(END);
      c.i32Ne();
      c.i32Or();
      c.ifResult(F64);
      c.f64Const(CANONICAL_NAN);
      c.else_();
      c.localGet(VAL);
      c.end();
    }
    c.end();
    this.mb.setBody(idx, [I32, I32, F64, I32, F64, I32, I32], c.bytes());
    return idx;
  },

  /** %w.radixIntPrefix(s, start: i32, end: i32, radix: i32) → f64 — the
   * LONGEST valid base-`radix` digit PREFIX from `start` (leftover chars
   * after it are ignored, parseInt's own rule: "42abc" → 42); NaN when
   * zero digits are found at `start`. INC-25 P3: routes to arm (b) for a
   * power-of-two radix (endPos dropped — a prefix scan never cares where
   * it stopped); radix 10 to arm (a) — the digit-prefix span valued
   * through %w.decimalWhole's correctly-rounded path; every other radix
   * to arm (c) — %w.radixIntGeneric, the HandleGenericCase transcription.
   * emitRadixDigitLoop is used here ONLY for its scanning half (where the
   * digit run ends); its f64 accumulation is never this helper's result
   * (board #123's fix, INC-25 P3; header corrected under board #128). */
  radixScanPrefixHelper(): number {
    if (this.radixScanPrefixFunc !== null) return this.radixScanPrefixFunc;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, I32, I32, I32], [F64]),
      "%w.radixIntPrefix",
    );
    this.radixScanPrefixFunc = idx;
    const c = new Code();
    const S = 0,
      START = 1,
      END = 2,
      RADIX = 3;
    const LOG2 = 4,
      ENDPOS = 5,
      I = 6,
      VAL = 7,
      CNT = 8,
      D = 9;
    c.localGet(RADIX);
    c.call(this.log2Pow2RadixHelper());
    c.localSet(LOG2);
    c.localGet(LOG2);
    c.i32Const(0);
    c.i32GeS();
    c.ifResult(F64);
    {
      c.localGet(S);
      c.localGet(START);
      c.localGet(END);
      c.localGet(LOG2);
      c.call(this.radixIntPow2Helper());
      c.localSet(ENDPOS); // dropped: a prefix scan ignores where it stopped
      // value is left on the stack
    }
    c.else_();
    {
      // arm (a), radix 10 (radix 0 already resolved to 10 by parseIntHelper
      // before this call): scan the decimal-digit PREFIX with
      // emitRadixDigitLoop's own SCANNING half (its VAL output is the OLD
      // f64 accumulation and is DISCARDED — only the resulting I/CNT are
      // used), then value the determined span through %w.decimalWhole,
      // which owns its own bridge (B1's condition: no new
      // setSrcForNumberParse site is added here). Narrowing decimalWhole's
      // END to the digit run's own end (not the original string's end)
      // is what keeps a trailing "e5"/"." out of its exponent scanner —
      // parseInt("123e5",10) must stay 123, and it does because
      // decimalWhole never sees past the digit run at all.
      // arm (c), every other radix: HandleGenericCase's own transcription.
      c.localGet(RADIX);
      c.i32Const(10);
      c.i32Eq();
      c.ifResult(F64);
      {
        c.localGet(START);
        c.localSet(I);
        this.emitRadixDigitLoop(c, S, I, END, RADIX, VAL, CNT, D);
        c.localGet(CNT);
        c.i32Eqz();
        c.ifResult(F64);
        c.f64Const(CANONICAL_NAN);
        c.else_();
        c.localGet(S);
        c.localGet(START);
        c.localGet(I);
        c.call(this.decimalWholeHelper());
        c.end();
      }
      c.else_();
      {
        c.localGet(S);
        c.localGet(START);
        c.localGet(END);
        c.localGet(RADIX);
        c.call(this.radixIntGenericHelper());
        c.localSet(ENDPOS); // dropped: a prefix scan ignores where it stopped
        // value is left on the stack
      }
      c.end();
    }
    c.end();
    this.mb.setBody(idx, [I32, I32, I32, F64, I32, I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitRadixDigitLoop: (typeof radixScanPart)["emitRadixDigitLoop"];
    log2Pow2RadixHelper: (typeof radixScanPart)["log2Pow2RadixHelper"];
    radixScanWholeHelper: (typeof radixScanPart)["radixScanWholeHelper"];
    radixScanPrefixHelper: (typeof radixScanPart)["radixScanPrefixHelper"];
  }
}
