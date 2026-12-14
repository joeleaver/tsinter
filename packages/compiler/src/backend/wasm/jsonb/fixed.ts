/* JsonBuilder part: Number.prototype.toFixed over the exact decimal
 * expansion (toFixed, and toFixed0 for no digits).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbFixedPart = {
  /** `%w.toFixed(x, f)` → str — `num.toFixed` [F64,F64]->STRING
   * (ir/validate.ts:220), and (INC-25 P4 CP1 ack R12, the MERGE) the
   * SAME function `%w.dyn.toFixed`'s thin wrapper calls, so the fence at
   * dyn.ts's own port fires nowhere and there is exactly one
   * implementation of this method. `num.toFixed0` (f == 0) is a THIN
   * WRAPPER, below.
   * ORDER, from the CALLER (builtins-number.cc NumberPrototypeToFixed):
   * (1) `f`'s ToIntegerOrInfinity, RangeError [0,100] BEFORE `x` is
   * inspected at all; (2) NaN -> "NaN"; (3) sign from `x < 0` ALONE,
   * extracted and `x` negated to its magnitude — UNCONDITIONALLY, before
   * any zero/1e21 check, so the sign is never lost on any later branch;
   * (4) `|x| >= 1e21` (this ALSO catches ±Infinity, since Infinity >=
   * 1e21) -> `f64ToStr` on the ORIGINAL SIGNED value (reconstructed from
   * the extracted sign + the now-abs `x`, since `f64ToStr` re-derives
   * its own sign from `x < 0` and must see the true value); (5) `x == 0`
   * (the LITERAL-zero special case, distinct from "rounds to zero" —
   * that path is (6) below reaching an empty buffer) -> sign + "0" +
   * padding; (6) else ASSIGN(x) + `sdcRoundInBuffer(dp + fi, mode 1)`
   * (ties away from zero) + READ. */
  toFixed(): number {
    return this.cached("toFixed", [F64, F64], [this.deps.strRef()], (idx) => {
      // Kept for its side effect: the first i32Global("nd") call adds the module global,
      // and dropping it could renumber the globals that follow.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const ND = this.i32Global("nd");
      const DP = this.i32Global("dp");
      const strRef = this.deps.strRef();
      const strType = this.deps.strType();
      const c = new Code();
      const X = 0, F = 1;
      const FI = 2, NEG = 3, FII = 4, POS = 5, DPV = 6, INTCOUNT = 7, INTSTART = 8, TOTALLEN = 9;
      const OUT = 10, IDX = 11, I = 12;
      const locals: ValType[] = [F64, I32, I32, I32, I32, I32, I32, I32, strRef, I32, I32];

      // (1) ToIntegerOrInfinity(F), then the RangeError, BEFORE X is examined.
      c.localGet(F);
      c.localGet(F);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(F);
      c.f64Trunc();
      c.end();
      c.localSet(FI);
      c.localGet(FI);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(FI);
      c.f64Const(100);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) =>
        this.deps.lit(x, "toFixed() digits argument must be between 0 and 100"),
      );
      c.refNull(strType);
      c.return_();
      c.end();
      c.localGet(FI);
      c.i32TruncF64S();
      c.localSet(FII);

      // (2) NaN.
      c.localGet(X);
      c.localGet(X);
      c.f64Ne();
      c.ifVoid();
      this.deps.lit(c, "NaN");
      c.return_();
      c.end();

      // (3) sign, unconditional and first.
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.localSet(NEG);
      c.localGet(NEG);
      c.ifVoid();
      c.localGet(X);
      c.f64Neg();
      c.localSet(X);
      c.end();

      // (4) |x| >= 1e21 (Infinity included).
      c.localGet(X);
      c.f64Const(1e21);
      c.f64Ge();
      c.ifVoid();
      c.localGet(NEG);
      c.ifResult(F64);
      c.localGet(X);
      c.f64Neg();
      c.else_();
      c.localGet(X);
      c.end();
      c.call(this.deps.f64ToStr());
      c.return_();
      c.end();

      // (5) literal zero.
      c.localGet(X);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.localGet(NEG);
      c.i32Const(1);
      c.i32Add();
      c.localGet(FII);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(FII);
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
      c.localGet(OUT);
      c.localGet(IDX);
      c.i32Const(0x30);
      c.arraySet(strType);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX);
      c.localGet(FII);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(IDX);
      c.i32Const(0x2e);
      c.arraySet(strType);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX);
      c.localGet(FII);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(OUT);
      c.localGet(IDX);
      c.i32Const(0x30);
      c.arraySet(strType);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      c.localGet(OUT);
      c.return_();
      c.end();

      // (6) the general path: exact expansion, round, read.
      c.localGet(X);
      c.call(this.sdcAssignF64());
      c.globalGet(DP);
      c.localGet(FII);
      c.i32Add();
      c.localSet(POS);
      c.localGet(POS);
      c.i32Const(1);
      c.call(this.sdcRoundInBuffer());
      c.globalGet(DP);
      c.localSet(DPV);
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
      c.localGet(FII);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(FII);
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

      c.localGet(FII);
      c.i32Const(0);
      c.i32GtS();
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
      c.localGet(DPV);
      c.localGet(FII);
      c.i32Add();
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

  /** `%w.toFixed0(x)` → str — `num.toFixed0` [F64]->STRING
   * (ir/validate.ts:219): the same formatter at f = 0, a thin wrapper
   * (v6 §2.5: "the same helper at f = 0"). */
  toFixed0(): number {
    return this.cached("toFixed0", [F64], [this.deps.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.f64Const(0);
      c.call(this.toFixed());
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    toFixed: (typeof jbFixedPart)["toFixed"];
    toFixed0: (typeof jbFixedPart)["toFixed0"];
  }
}
