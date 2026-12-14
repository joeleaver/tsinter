/* CasingBuilder part: a whole string's case conversion: the
 * surrogate-pair-aware UTF-16 walk in both directions, Final_Sigma,
 * the shared worker, and toLowerCase/toUpperCase.
 *
 * Installed on CasingBuilder.prototype by installPart (casing.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { CasingBuilder } from "../casing.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const casingStringPart = {
  /** %w.str.caseDecodeFwd(s, i) → (cp, adv) — string_getc's shape
   * (quickjs.c:4516): decode the code point starting at `i`, surrogate-
   * pair-aware. The "is there a low-surrogate partner" check is REAL
   * nested control flow (the `i+1 < len` guard is a genuine `if`, not an
   * i32.and operand) — the array read at i+1 is only valid once that
   * guard holds. Falls through to identity/adv=1 by default (covers lone
   * surrogates automatically, no special-casing — S002; verified against
   * Node: identity both directions, all 2048 surrogate-range values). */
  decodeFwd(): number {
    return this.cached("decodeFwd", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), I32], [I32, I32]),
        "%w.str.caseDecodeFwd",
      );
      const c = new Code();
      const S = 0,
        I = 1,
        U = 2,
        U2 = 3;
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);

      // high surrogate range check — pure scalar compares on U, SAFE and.
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeU();
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeU();
      c.i32And();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(S);
      c.arrayLen();
      c.i32LtS();
      c.ifVoid();
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localSet(U2);
      c.localGet(U2);
      c.i32Const(0xdc00);
      c.i32GeU();
      c.localGet(U2);
      c.i32Const(0xdfff);
      c.i32LeU();
      c.i32And();
      c.ifVoid();
      c.i32Const(0x10000);
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32Sub();
      c.i32Const(10);
      c.i32Shl();
      c.i32Add();
      c.localGet(U2);
      c.i32Const(0xdc00);
      c.i32Sub();
      c.i32Add();
      c.i32Const(2);
      c.return_();
      c.end();
      c.end();
      c.end();

      c.localGet(U);
      c.i32Const(1);
      this.mb.setBody(idx, [I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.caseDecodeBack(s, k) → (cp, newK) — string_prevc's shape,
   * bounded to a 2-unit lookback (simpler than the C lane's open-ended
   * UTF-8 continuation scan). Precondition: k >= 1 (every caller, exactly
   * like the C reference, checks k > 0 BEFORE calling — matches
   * scr_case_prev's own contract, no redundant internal guard). */
  decodeBack(): number {
    return this.cached("decodeBack", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), I32], [I32, I32]),
        "%w.str.caseDecodeBack",
      );
      const c = new Code();
      const S = 0,
        K = 1,
        U = 2,
        U2 = 3;

      c.localGet(K);
      c.i32Const(2);
      c.i32GeS();
      c.ifVoid();
      c.localGet(S);
      c.localGet(K);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.localSet(U); // s[k-1]
      c.localGet(U);
      c.i32Const(0xdc00);
      c.i32GeU();
      c.localGet(U);
      c.i32Const(0xdfff);
      c.i32LeU();
      c.i32And();
      c.ifVoid();
      c.localGet(S);
      c.localGet(K);
      c.i32Const(2);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.localSet(U2); // s[k-2]
      c.localGet(U2);
      c.i32Const(0xd800);
      c.i32GeU();
      c.localGet(U2);
      c.i32Const(0xdbff);
      c.i32LeU();
      c.i32And();
      c.ifVoid();
      c.i32Const(0x10000);
      c.localGet(U2);
      c.i32Const(0xd800);
      c.i32Sub();
      c.i32Const(10);
      c.i32Shl();
      c.i32Add();
      c.localGet(U);
      c.i32Const(0xdc00);
      c.i32Sub();
      c.i32Add();
      c.localGet(K);
      c.i32Const(2);
      c.i32Sub();
      c.return_();
      c.end();
      c.end();
      c.end();

      c.localGet(S);
      c.localGet(K);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.localSet(U);
      c.localGet(U);
      c.localGet(K);
      c.i32Const(1);
      c.i32Sub();
      this.mb.setBody(idx, [I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.finalSigma(s, sigmaOff, nextOff) → i32 bool —
   * scr_final_sigma/test_final_sigma's back/forward scans, ported to
   * UTF-16 code-unit stepping via decodeBack/decodeFwd. Pair-aware
   * stepping in BOTH scans is load-bearing (rev-inc20's astral
   * discriminating pins: a naive one-unit step at a lone-surrogate-half
   * read gives the WRONG verdict, in both directions).
   *
   * DESIGN ADDENDUM v2.1 (rev-inc20): the back-scan's `k == 0 -> return
   * false` guard runs BEFORE every call to decodeBack, never after —
   * this is deliberate and must not be simplified into "just call
   * decodeBack and check what it returns at the boundary". quickjs's own
   * string_prevc returns 0 (the code point value, not a sentinel) when
   * idx <= 0, which is INDISTINGUISHABLE from a real U+0000 in the
   * input. That collision is harmless today only by table accident
   * (U+0000 is neither Cased nor Case_Ignorable, so treating a spurious
   * 0 as "a real NUL, not ignorable, not cased" happens to short-circuit
   * the scan the same way an explicit k==0 check would) — but it is
   * UNPINNABLE: no corpus program or pin in this suite can tell a
   * correct guard-before-step port apart from one that dropped the
   * guard and relied on the accident, because both produce identical
   * output on every input this decoder can construct. The guard exists
   * so correctness doesn't depend on that accident holding. */
  finalSigma(): number {
    return this.cached("finalSigma", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), I32, I32], [I32]),
        "%w.str.finalSigma",
      );
      const c = new Code();
      const S = 0,
        SIGMA_OFF = 1,
        NEXT_OFF = 2,
        K = 3,
        CP = 4,
        ADV = 5;
      const decodeBack = this.decodeBack();
      const decodeFwd = this.decodeFwd();
      const isCaseIgnorable = this.isCaseIgnorable();
      const isCased = this.isCased();

      // back-scan: skip case-ignorable, require a cased char before Σ.
      // Guard BEFORE step, deliberately — see the NUL-collision note on
      // this function's doc comment; never rewrite this to "step then
      // check what decodeBack returned".
      c.localGet(SIGMA_OFF);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(K);
      c.call(decodeBack);
      c.localSet(K); // top = newK
      c.localSet(CP); // next = cp
      c.localGet(CP);
      c.call(isCaseIgnorable);
      c.i32Eqz();
      c.brIf(1); // not ignorable -> stop scanning
      c.br(0);
      c.end();
      c.end();
      c.localGet(CP);
      c.call(isCased);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();

      // forward-scan: skip case-ignorable, require NO cased char after.
      c.localGet(NEXT_OFF);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(S);
      c.arrayLen();
      c.i32GeS();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(K);
      c.call(decodeFwd);
      c.localSet(ADV); // top = adv
      c.localSet(CP); // next = cp
      c.localGet(K);
      c.localGet(ADV);
      c.i32Add();
      c.localSet(K);
      c.localGet(CP);
      c.call(isCaseIgnorable);
      c.i32Eqz();
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
      c.localGet(CP);
      c.call(isCased);
      c.i32Eqz();
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.caseConv(s, convType) → str — the full walk: decode forward,
   * Final_Sigma special-case on Σ+lower, else caseConvCp; write 1-3
   * result code points (re-encoding astral results as surrogate pairs)
   * into a scratch buffer sized 3*inputUnits (measured exact bound —
   * shrink never observed, max growth +2 units at U+0390, over all
   * 1,114,112 code points both directions), then trim to the exact used
   * length (jsonb/string.ts's jstring() over/under-allocate-then-trim idiom).
   * The `3 * len` overflow guard mirrors repeat()'s f64 pre-check
   * (strings.ts:638-646) — S003-bridge trap, not a silent wraparound. */
  caseConvWorker(): number {
    return this.cached("caseConv", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), I32], [this.strRef()]),
        "%w.str.caseConv",
      );
      const c = new Code();
      const S = 0,
        CONV = 1,
        L = 2,
        OUT = 3,
        N = 4,
        I = 5,
        CP = 6,
        ADV = 7,
        IS_SIGMA_LOWER = 8,
        CNT = 9,
        R0 = 10,
        R1 = 11,
        R2 = 12,
        TMPCP = 13,
        R = 14;
      const decodeFwd = this.decodeFwd();
      const finalSigma = this.finalSigma();
      const caseConvCp = this.caseConvCp();

      const emitWriteCp = (pushCp: () => void): void => {
        pushCp();
        c.localSet(TMPCP);
        c.localGet(TMPCP);
        c.i32Const(0x10000);
        c.i32LtU();
        c.ifVoid();
        c.localGet(OUT);
        c.localGet(N);
        c.localGet(TMPCP);
        c.arraySet(this.strType);
        c.localGet(N);
        c.i32Const(1);
        c.i32Add();
        c.localSet(N);
        c.else_();
        c.localGet(OUT);
        c.localGet(N);
        c.i32Const(0xd800);
        c.localGet(TMPCP);
        c.i32Const(0x10000);
        c.i32Sub();
        c.i32Const(10);
        c.i32ShrU();
        c.i32Add();
        c.arraySet(this.strType);
        c.localGet(OUT);
        c.localGet(N);
        c.i32Const(1);
        c.i32Add();
        c.i32Const(0xdc00);
        c.localGet(TMPCP);
        c.i32Const(0x10000);
        c.i32Sub();
        c.i32Const(0x3ff);
        c.i32And();
        c.i32Add();
        c.arraySet(this.strType);
        c.localGet(N);
        c.i32Const(2);
        c.i32Add();
        c.localSet(N);
        c.end();
      };

      c.localGet(S);
      c.arrayLen();
      c.localSet(L);

      // scratch-size overflow guard (repeat()'s f64 pre-check precedent).
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Const(3);
      c.f64Mul();
      c.f64Const(2147483648);
      c.f64Ge();
      c.ifVoid();
      c.unreachable();
      c.end();

      c.localGet(L);
      c.i32Const(3);
      c.i32Mul();
      c.arrayNewDefault(this.strType);
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(N);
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
      c.call(decodeFwd);
      c.localSet(ADV); // top = adv
      c.localSet(CP); // next = cp

      c.i32Const(0);
      c.localSet(IS_SIGMA_LOWER);
      c.localGet(CP);
      c.i32Const(0x3a3);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CONV);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(S);
      c.localGet(I);
      c.localGet(I);
      c.localGet(ADV);
      c.i32Add();
      c.call(finalSigma);
      c.ifVoid();
      c.i32Const(1);
      c.localSet(IS_SIGMA_LOWER);
      c.end();
      c.end();
      c.end();

      c.localGet(IS_SIGMA_LOWER);
      c.ifVoid();
      c.i32Const(1);
      c.localSet(CNT);
      c.i32Const(0x3c2);
      c.localSet(R0);
      c.else_();
      c.localGet(CP);
      c.localGet(CONV);
      c.call(caseConvCp);
      c.localSet(R2);
      c.localSet(R1);
      c.localSet(R0);
      c.localSet(CNT);
      c.end();

      emitWriteCp(() => c.localGet(R0));
      c.localGet(CNT);
      c.i32Const(2);
      c.i32GeS();
      c.ifVoid();
      emitWriteCp(() => c.localGet(R1));
      c.end();
      c.localGet(CNT);
      c.i32Const(3);
      c.i32GeS();
      c.ifVoid();
      emitWriteCp(() => c.localGet(R2));
      c.end();

      c.localGet(I);
      c.localGet(ADV);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(N);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.localGet(R);
      c.i32Const(0);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(this.strType, this.strType);
      c.localGet(R);
      this.mb.setBody(
        idx,
        [I32, this.strRef(), I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, this.strRef()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** %w.str.toLower — (s) → str, convType=1. Thin wrapper over the
   * shared worker (matches scr_str_to_lower/scr_str_to_upper's own shape:
   * two trivial wrappers around one shared conv routine). */
  toLowerCase(): number {
    return this.cached("toLower", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRef()], [this.strRef()]), "%w.str.toLower");
      const c = new Code();
      c.localGet(0);
      c.i32Const(1);
      c.call(this.caseConvWorker());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.str.toUpper — (s) → str, convType=0. */
  toUpperCase(): number {
    return this.cached("toUpper", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRef()], [this.strRef()]), "%w.str.toUpper");
      const c = new Code();
      c.localGet(0);
      c.i32Const(0);
      c.call(this.caseConvWorker());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<CasingBuilder> & PartMethods;

declare module "../casing.js" {
  interface CasingBuilder {
    decodeFwd: (typeof casingStringPart)["decodeFwd"];
    decodeBack: (typeof casingStringPart)["decodeBack"];
    finalSigma: (typeof casingStringPart)["finalSigma"];
    caseConvWorker: (typeof casingStringPart)["caseConvWorker"];
    toLowerCase: (typeof casingStringPart)["toLowerCase"];
    toUpperCase: (typeof casingStringPart)["toUpperCase"];
  }
}
