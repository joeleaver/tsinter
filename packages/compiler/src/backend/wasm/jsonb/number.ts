/* JsonBuilder part: number literals: the digit tests, the exact powers
 * of ten of Clinger's fast path (pow10) and the number itself
 * (jnumber), which hands long digit strings to the Simple Decimal
 * Conversion (sdc-*.ts).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { F64, I32, I64 } from "../module.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbNumberPart = {
  /** `unit` is an ASCII digit. */
  pushIsDigit(c: Code, pushUnit: (c: Code) => void): void {
    pushUnit(c);
    c.i32Const(0x30);
    c.i32Sub();
    c.i32Const(9);
    c.i32LeU();
  },

  /** A digit at pos (false at end of input — see pushCurOr0). */
  pushCurIsDigit(c: Code): void {
    this.pushIsDigit(c, (x) => this.pushCurOr0(x));
  },

  pow10(): { global: number; type: number } {
    if (this.pow10G === null) {
      const t = this.mb.arrayType(F64, false);
      this.pow10ArrT = t;
      this.pow10G = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: t }, false, (w) => {
        for (let k = 0; k <= 22; k++) {
          w.u8(0x44);
          w.f64(Number(`1e${k}`));
        }
        w.u8(0xfb);
        w.uleb(0x08); // array.new_fixed
        w.uleb(t);
        w.uleb(23);
      });
    }
    return { global: this.pow10G, type: this.pow10ArrT! };
  },

  /** `%w.json.number()` → the number literal at `pos` as a dyn NUM.
   * Grammar validation and mantissa accumulation in ONE pass, exactly as
   * `scr_json_number` does it — see the header for the two-stage
   * exactness argument. */
  jnumber(): number {
    return this.cached("number", [], [this.deps.dyn().dynRef()], (idx) => {
      const dyn = this.deps.dyn();
      const c = new Code();
      const MANT = 0; // i64
      const NDIG = 1;
      const EXP = 2;
      const NEG = 3;
      const PREC = 4;
      const D = 5;
      const EV = 6;
      const ENEG = 7;
      const V = 8; // f64
      const START = 9;
      c.globalGet(this.pos());
      c.localSet(START);
      c.i64Const(0n);
      c.localSet(MANT);
      c.i32Const(0);
      c.localSet(NDIG);
      c.i32Const(0);
      c.localSet(EXP);
      c.i32Const(0);
      c.localSet(NEG);
      c.i32Const(1);
      c.localSet(PREC);
      // '-'
      this.pushCur(c);
      c.i32Const(0x2d);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(NEG);
      this.bump(c, 1);
      this.pushCurIsDigit(c);
      c.i32Eqz();
      c.ifVoid();
      this.emitThrowAtLit(c, "No number after minus sign", (x) => x.globalGet(this.pos()));
      c.refNull(dyn.dynT());
      c.return_();
      c.end();
      c.end();
      // integer part: a leading '0' stands alone
      this.pushCur(c);
      c.i32Const(0x30);
      c.i32Eq();
      c.ifVoid();
      this.bump(c, 1);
      c.else_();
      c.block();
      c.loop();
      this.pushCurIsDigit(c);
      c.i32Eqz();
      c.brIf(1);
      this.pushCur(c);
      c.i32Const(0x30);
      c.i32Sub();
      c.localSet(D);
      c.localGet(NDIG);
      c.i32Const(15);
      c.i32LtU();
      c.ifVoid();
      c.localGet(MANT);
      c.i64Const(10n);
      c.i64Mul();
      c.localGet(D);
      c.i64ExtendI32U();
      c.i64Add();
      c.localSet(MANT);
      c.localGet(NDIG);
      c.i32Const(1);
      c.i32Add();
      c.localSet(NDIG);
      c.else_();
      c.i32Const(0);
      c.localSet(PREC);
      c.end();
      this.bump(c, 1);
      c.br(0);
      c.end();
      c.end();
      c.end();
      // fraction
      this.pushCurOr0(c);
      c.i32Const(0x2e);
      c.i32Eq();
      c.ifVoid();
      this.bump(c, 1);
      this.pushCurIsDigit(c);
      c.i32Eqz();
      c.ifVoid();
      this.emitThrowAtLit(c, "Unterminated fractional number", (x) => x.globalGet(this.pos()));
      c.refNull(dyn.dynT());
      c.return_();
      c.end();
      c.block();
      c.loop();
      this.pushCurIsDigit(c);
      c.i32Eqz();
      c.brIf(1);
      this.pushCur(c);
      c.i32Const(0x30);
      c.i32Sub();
      c.localSet(D);
      // Leading fractional zeros scale without consuming a digit slot.
      c.localGet(MANT);
      c.i64Eqz();
      c.localGet(D);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(EXP);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(EXP);
      c.else_();
      c.localGet(NDIG);
      c.i32Const(15);
      c.i32LtU();
      c.ifVoid();
      c.localGet(MANT);
      c.i64Const(10n);
      c.i64Mul();
      c.localGet(D);
      c.i64ExtendI32U();
      c.i64Add();
      c.localSet(MANT);
      c.localGet(NDIG);
      c.i32Const(1);
      c.i32Add();
      c.localSet(NDIG);
      c.localGet(EXP);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(EXP);
      c.else_();
      c.i32Const(0);
      c.localSet(PREC);
      c.end();
      c.end();
      this.bump(c, 1);
      c.br(0);
      c.end();
      c.end();
      c.end();
      // exponent
      this.pushCurOr0(c);
      c.i32Const(0x65);
      c.i32Eq();
      this.pushCurOr0(c);
      c.i32Const(0x45);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.bump(c, 1);
      c.i32Const(0);
      c.localSet(ENEG);
      this.pushCurOr0(c);
      c.i32Const(0x2b);
      c.i32Eq();
      this.pushCurOr0(c);
      c.i32Const(0x2d);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.pushCur(c);
      c.i32Const(0x2d);
      c.i32Eq();
      c.localSet(ENEG);
      this.bump(c, 1);
      c.end();
      this.pushCurIsDigit(c);
      c.i32Eqz();
      c.ifVoid();
      this.emitThrowAtLit(c, "Exponent part is missing a number", (x) => x.globalGet(this.pos()));
      c.refNull(dyn.dynT());
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(EV);
      c.block();
      c.loop();
      this.pushCurIsDigit(c);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(EV);
      c.i32Const(100000);
      c.i32LtU();
      c.ifVoid();
      c.localGet(EV);
      c.i32Const(10);
      c.i32Mul();
      this.pushCur(c);
      c.i32Const(0x30);
      c.i32Sub();
      c.i32Add();
      c.localSet(EV);
      c.end();
      this.bump(c, 1);
      c.br(0);
      c.end();
      c.end();
      c.localGet(EXP);
      c.localGet(ENEG);
      c.ifResult(I32);
      c.i32Const(0);
      c.localGet(EV);
      c.i32Sub();
      c.else_();
      c.localGet(EV);
      c.end();
      c.i32Add();
      c.localSet(EXP);
      c.end();
      // V8 alone: a completed number immediately followed by a digit is
      // "Unexpected number" (the leading-zero form, `01`). C reports the
      // enclosing container's expectation instead.
      this.pushCurIsDigit(c);
      c.ifVoid();
      this.emitThrowAtLit(c, "Unexpected number", (x) => x.globalGet(this.pos()));
      c.refNull(dyn.dynT());
      c.return_();
      c.end();
      // Stage 1 of the value: Clinger's fast path.
      c.localGet(PREC);
      c.localGet(EXP);
      c.i32Const(-22);
      c.i32GeS();
      c.i32And();
      c.localGet(EXP);
      c.i32Const(22);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      c.localGet(MANT);
      c.f64ConvertI64U(); // exact: mant < 10^15 < 2^53
      c.localSet(V);
      c.localGet(EXP);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(V);
      c.globalGet(this.pow10().global);
      c.localGet(EXP);
      c.arrayGet(this.pow10().type);
      c.f64Mul();
      c.localSet(V);
      c.else_();
      c.localGet(EXP);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.localGet(V);
      c.globalGet(this.pow10().global);
      c.i32Const(0);
      c.localGet(EXP);
      c.i32Sub();
      c.arrayGet(this.pow10().type);
      c.f64Div();
      c.localSet(V);
      c.end();
      c.end();
      dyn.boxSureNum(c, (x) => {
        x.localGet(NEG);
        x.ifResult(F64);
        x.localGet(V);
        x.f64Neg();
        x.else_();
        x.localGet(V);
        x.end();
      });
      c.return_();
      c.end();
      // Stage 2: Simple Decimal Conversion over the validated span. The
      // sign is read there too, so the box takes its answer directly.
      dyn.boxSureNum(c, (x) => {
        x.localGet(START);
        x.globalGet(this.pos());
        x.call(this.sdc());
      });
      this.mb.setBody(
        idx,
        [I64, I32, I32, I32, I32, I32, I32, I32, F64, I32],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    pushIsDigit: (typeof jbNumberPart)["pushIsDigit"];
    pushCurIsDigit: (typeof jbNumberPart)["pushCurIsDigit"];
    pow10: (typeof jbNumberPart)["pow10"];
    jnumber: (typeof jbNumberPart)["jnumber"];
  }
}
