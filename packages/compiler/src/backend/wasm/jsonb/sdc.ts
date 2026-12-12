/* JsonBuilder part: the Simple Decimal Conversion itself: reading a
 * literal into the buffer (sdcInit), the shift table (powtab), the
 * correctly-rounded double (sdc) and the raw digit read the
 * formatters use (sdcDigitAt).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { F64, I32, I64 } from "../module.js";
import { SDC_DIGITS } from "./sdc-bounds.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbSdcPart = {
  /** `%w.json.sdcInit(start, end)` — read the (already validated) literal
   * span into the exact decimal buffer. Leading zeros shift the decimal
   * point rather than occupying a slot, and digits past the buffer set the
   * sticky bit. */
  sdcInit(): number {
    return this.cached("sdcInit", [I32, I32], [], (idx) => {
      const ND = this.i32Global("nd");
      const DP = this.i32Global("dp");
      const c = new Code();
      const I = 2;
      const U = 3;
      const SAWDOT = 4;
      const ESIGN = 5;
      const EV = 6;
      c.i32Const(0);
      c.globalSet(ND);
      c.i32Const(0);
      c.globalSet(DP);
      c.i32Const(0);
      c.globalSet(this.i32Global("trunc"));
      c.i32Const(0);
      c.globalSet(this.i32Global("neg"));
      c.i32Const(0);
      c.localSet(SAWDOT);
      c.localGet(0);
      c.localSet(I);
      this.pushAt(c, (x) => x.localGet(I));
      c.i32Const(0x2d);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.globalSet(this.i32Global("neg"));
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.end();
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(1);
      c.i32GeS();
      c.brIf(1);
      this.pushAt(c, (x) => x.localGet(I));
      c.localSet(U);
      c.localGet(U);
      c.i32Const(0x2e); // '.'
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(SAWDOT);
      c.globalGet(ND);
      c.globalSet(DP);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(1); // CONTINUE: if(0), loop(1), block(2)
      c.end();
      this.pushIsDigit(c, (x) => x.localGet(U));
      c.i32Eqz();
      c.brIf(1); // 'e' / 'E' ends the mantissa
      c.localGet(U);
      c.i32Const(0x30);
      c.i32Eq();
      c.globalGet(ND);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      // A leading zero moves the point instead of taking a slot.
      c.globalGet(DP);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(DP);
      c.else_();
      c.globalGet(ND);
      c.i32Const(SDC_DIGITS);
      c.i32LtS();
      c.ifVoid();
      this.setDigit(c, (x) => x.globalGet(ND), (x) => {
        x.localGet(U);
        x.i32Const(0x30);
        x.i32Sub();
      });
      c.globalGet(ND);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(ND);
      c.else_();
      c.localGet(U);
      c.i32Const(0x30);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(1);
      c.globalSet(this.i32Global("trunc"));
      c.end();
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(SAWDOT);
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(ND);
      c.globalSet(DP);
      c.end();
      // The explicit exponent just moves the point.
      c.localGet(I);
      c.localGet(1);
      c.i32LtS();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.i32Const(1);
      c.localSet(ESIGN);
      this.pushAt(c, (x) => x.localGet(I));
      c.i32Const(0x2b);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.end();
      this.pushAt(c, (x) => x.localGet(I));
      c.i32Const(0x2d);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(-1);
      c.localSet(ESIGN);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.end();
      c.i32Const(0);
      c.localSet(EV);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(1);
      c.i32GeS();
      c.brIf(1);
      c.localGet(EV);
      c.i32Const(100000);
      c.i32LtS();
      c.ifVoid();
      c.localGet(EV);
      c.i32Const(10);
      c.i32Mul();
      this.pushAt(c, (x) => x.localGet(I));
      c.i32Const(0x30);
      c.i32Sub();
      c.i32Add();
      c.localSet(EV);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(DP);
      c.localGet(EV);
      c.localGet(ESIGN);
      c.i32Mul();
      c.i32Add();
      c.globalSet(DP);
      c.end();
      c.call(this.sdcTrim());
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
    });
  },

  powtab(): { global: number; type: number } {
    if (this.powtabG === null) {
      const t = this.mb.arrayType(I32, false);
      this.powtabT = t;
      this.powtabG = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: t }, false, (w) => {
        for (const v of [1, 3, 6, 9, 13, 16, 19, 23, 26]) {
          w.u8(0x41);
          w.sleb(v);
        }
        w.u8(0xfb);
        w.uleb(0x08);
        w.uleb(t);
        w.uleb(9);
      });
    }
    return { global: this.powtabG, type: this.powtabT! };
  },

  /** `%w.json.sdc(start, end)` → the correctly-rounded double for the
   * validated literal in that span. */
  sdc(): number {
    return this.cached("sdc", [I32, I32], [F64], (idx) => {
      const ND = this.i32Global("nd");
      const DP = this.i32Global("dp");
      const NEG = this.i32Global("neg");
      const c = new Code();
      const EXP = 2;
      const MANT = 3; // i64
      const N = 4;
      const BITS = 5; // i64
      const pushSigned = (mk: (c: Code) => void): void => {
        c.globalGet(NEG);
        c.ifResult(F64);
        mk(c);
        c.f64Neg();
        c.else_();
        mk(c);
        c.end();
      };
      c.localGet(0);
      c.localGet(1);
      c.call(this.sdcInit());
      // Zero, and the ranges no double can reach.
      c.globalGet(ND);
      c.i32Eqz();
      c.globalGet(DP);
      c.i32Const(-330);
      c.i32LtS();
      c.i32Or();
      c.ifVoid();
      pushSigned((x) => x.f64Const(0));
      c.return_();
      c.end();
      c.globalGet(DP);
      c.i32Const(310);
      c.i32GtS();
      c.ifVoid();
      pushSigned((x) => x.f64Const(Infinity));
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(EXP);
      // Scale down into [0.5, 1).
      c.block();
      c.loop();
      c.globalGet(DP);
      c.i32Const(0);
      c.i32LeS();
      c.brIf(1);
      c.globalGet(DP);
      c.i32Const(9);
      c.i32GeS();
      c.ifResult(I32);
      c.i32Const(27);
      c.else_();
      c.globalGet(this.powtab().global);
      c.globalGet(DP);
      c.arrayGet(this.powtab().type);
      c.end();
      c.localSet(N);
      c.i32Const(0);
      c.localGet(N);
      c.i32Sub();
      c.call(this.sdcShift());
      c.localGet(EXP);
      c.localGet(N);
      c.i32Add();
      c.localSet(EXP);
      c.br(0);
      c.end();
      c.end();
      // ...and up, until the leading digit is at least 5.
      c.block();
      c.loop();
      c.globalGet(DP);
      c.i32Const(0);
      c.i32LtS();
      c.globalGet(DP);
      c.i32Eqz();
      this.pushDigit(c, (x) => x.i32Const(0));
      c.i32Const(5);
      c.i32LtS();
      c.i32And();
      c.i32Or();
      c.i32Eqz();
      c.brIf(1);
      c.i32Const(0);
      c.globalGet(DP);
      c.i32Sub();
      c.i32Const(9);
      c.i32GeS();
      c.ifResult(I32);
      c.i32Const(27);
      c.else_();
      c.globalGet(this.powtab().global);
      c.i32Const(0);
      c.globalGet(DP);
      c.i32Sub();
      c.arrayGet(this.powtab().type);
      c.end();
      c.localSet(N);
      c.localGet(N);
      c.call(this.sdcShift());
      c.localGet(EXP);
      c.localGet(N);
      c.i32Sub();
      c.localSet(EXP);
      c.br(0);
      c.end();
      c.end();
      // [0.5,1) -> [1,2).
      c.localGet(EXP);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(EXP);
      // Subnormals: move back up to the minimum exponent.
      c.localGet(EXP);
      c.i32Const(-1022);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(-1022);
      c.localGet(EXP);
      c.i32Sub();
      c.localSet(N);
      c.i32Const(0);
      c.localGet(N);
      c.i32Sub();
      c.call(this.sdcShift());
      c.localGet(EXP);
      c.localGet(N);
      c.i32Add();
      c.localSet(EXP);
      c.end();
      c.localGet(EXP);
      c.i32Const(1023);
      c.i32Add();
      c.i32Const(2047);
      c.i32GeS();
      c.ifVoid();
      pushSigned((x) => x.f64Const(Infinity));
      c.return_();
      c.end();
      // Extract 1 + 52 bits and round ONCE.
      c.i32Const(53);
      c.call(this.sdcShift());
      c.call(this.sdcRoundedInt());
      c.localSet(MANT);
      c.localGet(MANT);
      c.i64Const(1n << 53n);
      c.i64Eq();
      c.ifVoid();
      c.localGet(MANT);
      c.i64Const(1n);
      c.i64ShrU();
      c.localSet(MANT);
      c.localGet(EXP);
      c.i32Const(1);
      c.i32Add();
      c.localSet(EXP);
      c.localGet(EXP);
      c.i32Const(1023);
      c.i32Add();
      c.i32Const(2047);
      c.i32GeS();
      c.ifVoid();
      pushSigned((x) => x.f64Const(Infinity));
      c.return_();
      c.end();
      c.end();
      // A missing hidden bit means the result is subnormal.
      c.localGet(MANT);
      c.i64Const(1n << 52n);
      c.i64And();
      c.i64Eqz();
      c.ifVoid();
      c.i32Const(-1023);
      c.localSet(EXP);
      c.end();
      c.localGet(MANT);
      c.i64Const((1n << 52n) - 1n);
      c.i64And();
      c.localGet(EXP);
      c.i32Const(1023);
      c.i32Add();
      c.i32Const(2047);
      c.i32And();
      c.i64ExtendI32U();
      c.i64Const(52n);
      c.i64Shl();
      c.i64Or();
      c.localSet(BITS);
      c.globalGet(NEG);
      c.ifVoid();
      c.localGet(BITS);
      c.i64Const(-(1n << 63n)); // the sign bit, as sleb's signed spelling
      c.i64Or();
      c.localSet(BITS);
      c.end();
      c.localGet(BITS);
      c.f64ReinterpretI64();
      this.mb.setBody(idx, [I32, I64, I32, I64], c.bytes());
    });
  },

  /** `%w.json.sdcDigitAt(position)` → the RAW digit value (0-9) at that
   * buffer position, or 0 outside `[0, nd)` — the READER (INC-25 P4, CP1
   * §2), the one piece of the expansion that reads OUT of the buffer
   * rather than into it. `position` can be negative (leading zeros
   * before the first significant digit) or `>= nd` (trailing zeros in
   * the integer part, or past the fractional digits requested) — both
   * are the SAME "outside the stored data" case, no separate handling. */
  sdcDigitAt(): number {
    return this.cached("sdcDigitAt", [I32], [I32], (idx) => {
      const ND = this.i32Global("nd");
      const c = new Code();
      c.localGet(0);
      c.i32Const(0);
      c.i32LtS();
      c.localGet(0);
      c.globalGet(ND);
      c.i32GeS();
      c.i32Or();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      this.pushDigit(c, (x) => x.localGet(0));
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    sdcInit: (typeof jbSdcPart)["sdcInit"];
    powtab: (typeof jbSdcPart)["powtab"];
    sdc: (typeof jbSdcPart)["sdc"];
    sdcDigitAt: (typeof jbSdcPart)["sdcDigitAt"];
  }
}
