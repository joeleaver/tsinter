/* JsonBuilder part: the dynamic path's Number.prototype.toPrecision
 * over the exact decimal expansion.
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbPrecisionPart = {
  /** `%w.toPrecision(x, p)` → str — the DYN-PATH-ONLY toPrecision helper
   * (D4-ii, INC-25 P4, CP1 §7 / v6 §2.5): NOT a static key (no static
   * lowering exists — v6 §7.8), called from dyn.ts's invoke ladder AND
   * (R11) the placeholder-call site, both AFTER the caller has already
   * handled `p === undefined` (-> `f64ToStr(x)`, oracle: `(5).toPrecision()`
   * = "5") — this function only ever sees a REAL `p`.
   * ORDER, from builtins-number.cc NumberPrototypeToPrecision: (1)
   * ToIntegerOrInfinity(p); (2) NaN(x) -> "NaN", Infinity(x) -> its text
   * — BEFORE the range check (the OPPOSITE order to toFixed, both
   * lead-measured); (3) `p<1 || p>100` -> RangeError "toPrecision()
   * argument must be between 1 and 100"; (4) sign from `x<0` (computed
   * at the SAME point V8 computes it — before any zero/rounding — so
   * -0 is NOT negative, matching `(-0).toPrecision(3)` = "0.00", no
   * sign); (5) `x==0` -> "0" padded to p digits, no sign; (6) else
   * ASSIGN(x) + `sdcRoundInBuffer(p, mode 1)` (SIGNIFICANT-digit
   * position, not `dp+f`) + `e = dp-1` READ AFTER rounding (the carry
   * can bump it — `(9.5).toPrecision(1)` = "1e+1") + `e<-6 || e>=p` ->
   * exponential form (p significant digits, zero-padded via
   * `sdcDigitAt`'s own out-of-range-is-0 rule — no separate padding
   * step needed) else fixed form (p significant digits, same padding
   * rule for the fractional tail). */
  toPrecision(): number {
    return this.cached("toPrecision", [F64, F64], [this.deps.strRef()], (idx) => {
      const DP = this.i32Global("dp");
      const strRef = this.deps.strRef();
      const strType = this.deps.strType();
      const c = new Code();
      const X = 0, P = 1;
      const PI = 2, NEG = 3, PII = 4, DPV = 5, E = 6, INTCOUNT = 7, INTSTART = 8, TOTALLEN = 9;
      const OUT = 10, IDX = 11, I = 12;
      const locals: ValType[] = [F64, I32, I32, I32, I32, I32, I32, I32, strRef, I32, I32];

      // (1) ToIntegerOrInfinity(P).
      c.localGet(P);
      c.localGet(P);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(P);
      c.f64Trunc();
      c.end();
      c.localSet(PI);

      // (2) NaN / Infinity, BEFORE the range check.
      c.localGet(X);
      c.localGet(X);
      c.f64Ne();
      c.ifVoid();
      this.deps.lit(c, "NaN");
      c.return_();
      c.end();
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.localSet(NEG);
      c.localGet(X);
      c.i64ReinterpretF64();
      c.i64Const(0x7fffffffffffffffn);
      c.i64And();
      c.f64ReinterpretI64();
      c.f64Const(Infinity);
      c.f64Eq();
      c.ifVoid();
      c.localGet(NEG);
      c.ifResult(strRef);
      this.deps.lit(c, "-Infinity");
      c.else_();
      this.deps.lit(c, "Infinity");
      c.end();
      c.return_();
      c.end();

      // (3) range check.
      c.localGet(PI);
      c.f64Const(1);
      c.f64Lt();
      c.localGet(PI);
      c.f64Const(100);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) =>
        this.deps.lit(x, "toPrecision() argument must be between 1 and 100"),
      );
      c.refNull(strType);
      c.return_();
      c.end();
      c.localGet(PI);
      c.i32TruncF64S();
      c.localSet(PII);

      // (4) sign (already computed above as NEG); negate X to its magnitude.
      c.localGet(NEG);
      c.ifVoid();
      c.localGet(X);
      c.f64Neg();
      c.localSet(X);
      c.end();

      // (5) literal zero: "0" padded to p digits, NO sign (matches NEG's
      // own -0-is-not-negative computation above).
      c.localGet(X);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.localGet(PII);
      c.i32Const(1);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(PII);
      c.i32Const(1);
      c.i32Add();
      c.else_();
      c.i32Const(1);
      c.end();
      c.localSet(TOTALLEN);
      c.localGet(TOTALLEN);
      c.arrayNewDefault(strType);
      c.localSet(OUT);
      c.localGet(OUT);
      c.i32Const(0);
      c.i32Const(0x30);
      c.arraySet(strType);
      c.localGet(PII);
      c.i32Const(1);
      c.i32GtS();
      c.ifVoid();
      c.localGet(OUT);
      c.i32Const(1);
      c.i32Const(0x2e);
      c.arraySet(strType);
      c.i32Const(2);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(TOTALLEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OUT);
      c.localGet(I);
      c.i32Const(0x30);
      c.arraySet(strType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      c.localGet(OUT);
      c.return_();
      c.end();

      // (6) general path.
      c.localGet(X);
      c.call(this.sdcAssignF64());
      c.localGet(PII);
      c.i32Const(1);
      c.call(this.sdcRoundInBuffer());
      c.globalGet(DP);
      c.localSet(DPV);
      c.localGet(DPV);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(E);

      c.localGet(E);
      c.i32Const(-6);
      c.i32LtS();
      c.localGet(E);
      c.localGet(PII);
      c.i32GeS();
      c.i32Or();
      c.ifVoid();
      // EXPONENTIAL: sign + d[0] + ('.' + d[1..p) if p>1) + "e" + expsign + |E|.
      c.localGet(NEG);
      c.ifResult(strRef);
      this.deps.lit(c, "-");
      c.else_();
      this.deps.lit(c, "");
      c.end();
      c.i32Const(0x30);
      c.i32Const(0);
      c.call(this.sdcDigitAt());
      c.i32Add();
      c.localSet(IDX); // reuse IDX as a scratch i32 for the first digit char
      c.localGet(IDX);
      c.arrayNewFixed(strType, 1);
      c.call(this.deps.concat());
      c.localGet(PII);
      c.i32Const(1);
      c.i32GtS();
      c.ifResult(strRef);
      this.deps.lit(c, ".");
      c.localGet(PII);
      c.i32Const(1);
      c.i32Sub();
      c.arrayNewDefault(strType);
      c.localSet(OUT);
      c.i32Const(1);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(PII);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OUT);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.i32Const(0x30);
      c.localGet(I);
      c.call(this.sdcDigitAt());
      c.i32Add();
      c.arraySet(strType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      c.call(this.deps.concat());
      c.else_();
      this.deps.lit(c, "");
      c.end();
      c.call(this.deps.concat());
      this.deps.lit(c, "e");
      c.call(this.deps.concat());
      c.localGet(E);
      c.i32Const(0);
      c.i32LtS();
      c.ifResult(strRef);
      this.deps.lit(c, "-");
      c.else_();
      this.deps.lit(c, "+");
      c.end();
      c.call(this.deps.concat());
      c.localGet(E);
      c.i32Const(0);
      c.i32LtS();
      c.ifResult(I32);
      c.i32Const(0);
      c.localGet(E);
      c.i32Sub();
      c.else_();
      c.localGet(E);
      c.end();
      c.f64ConvertI32S();
      c.call(this.deps.f64ToStr());
      c.call(this.deps.concat());
      c.return_();
      c.end();

      // FIXED: sign + int digits [intStart, dp) + ('.' + digits [dp, p) if dp < p).
      c.localGet(DPV);
      c.i32Const(1);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(DPV);
      c.else_();
      c.i32Const(1);
      c.end();
      c.localSet(INTCOUNT);
      c.localGet(DPV);
      c.localGet(INTCOUNT);
      c.i32Sub();
      c.localSet(INTSTART);

      c.localGet(NEG);
      c.localGet(INTCOUNT);
      c.i32Add();
      c.localGet(DPV);
      c.localGet(PII);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(PII);
      c.localGet(DPV);
      c.i32Sub();
      c.i32Const(1);
      c.i32Add();
      c.else_();
      c.i32Const(0);
      c.end();
      c.i32Add();
      c.localSet(TOTALLEN);
      c.localGet(TOTALLEN);
      c.arrayNewDefault(strType);
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(IDX);
      c.localGet(NEG);
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(IDX);
      c.i32Const(0x2d);
      c.arraySet(strType);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX);
      c.end();

      c.localGet(INTSTART);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(DPV);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OUT);
      c.localGet(IDX);
      c.i32Const(0x30);
      c.localGet(I);
      c.call(this.sdcDigitAt());
      c.i32Add();
      c.arraySet(strType);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(DPV);
      c.localGet(PII);
      c.i32LtS();
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(IDX);
      c.i32Const(0x2e);
      c.arraySet(strType);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX);
      c.localGet(DPV);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(PII);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OUT);
      c.localGet(IDX);
      c.i32Const(0x30);
      c.localGet(I);
      c.call(this.sdcDigitAt());
      c.i32Add();
      c.arraySet(strType);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();

      c.localGet(OUT);
      this.mb.setBody(idx, locals, c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    toPrecision: (typeof jbPrecisionPart)["toPrecision"];
  }
}
