/* JsonBuilder part: the Simple Decimal Conversion's digit buffer and
 * its scalars, digit writes, trimming, and the exact shifts by powers
 * of two (sdcRShift, sdcLShift, sdcShift).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32, I64 } from "../module.js";
import { SDC_DIGITS, SDC_MAX_SHIFT } from "./sdc-bounds.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbSdcShiftPart = {
  sdcBuf(): { global: number; type: number } {
    if (this.sdcBufG === null) {
      const t = this.mb.arrayType("i8", true);
      this.sdcBufT = t;
      this.sdcBufG = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: t }, false, (w) => {
        w.u8(0x41);
        w.sleb(SDC_DIGITS);
        w.u8(0xfb);
        w.uleb(0x07); // array.new_default
        w.uleb(t);
      });
    }
    return { global: this.sdcBufG, type: this.sdcBufT! };
  },

  i32Global(slot: "nd" | "dp" | "trunc" | "neg"): number {
    const key = `sdc${slot}` as const;
    const cur =
      key === "sdcnd" ? this.sdcNdG
      : key === "sdcdp" ? this.sdcDpG
      : key === "sdctrunc" ? this.sdcTruncG
      : this.sdcNegG;
    if (cur !== null) return cur;
    const g = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    if (key === "sdcnd") this.sdcNdG = g;
    else if (key === "sdcdp") this.sdcDpG = g;
    else if (key === "sdctrunc") this.sdcTruncG = g;
    else this.sdcNegG = g;
    return g;
  },

  pushDigit(c: Code, pushIndex: (c: Code) => void): void {
    c.globalGet(this.sdcBuf().global);
    pushIndex(c);
    c.arrayGetU(this.sdcBuf().type);
  },

  setDigit(c: Code, pushIndex: (c: Code) => void, pushVal: (c: Code) => void): void {
    c.globalGet(this.sdcBuf().global);
    pushIndex(c);
    pushVal(c);
    c.arraySet(this.sdcBuf().type);
  },

  /** Drop trailing zero digits, and collapse an all-zero value to nd == 0
   * (which the driver reads as "this is zero"). */
  sdcTrim(): number {
    return this.cached("sdcTrim", [], [], (idx) => {
      const c = new Code();
      const ND = this.i32Global("nd");
      c.block();
      c.loop();
      // Guarded, not `nd > 0 && d[nd-1] == 0`: i32.and evaluates both
      // sides, so the natural spelling reads d[-1] at nd == 0.
      c.globalGet(ND);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(I32);
      this.pushDigit(c, (x) => {
        x.globalGet(ND);
        x.i32Const(1);
        x.i32Sub();
      });
      c.i32Eqz();
      c.else_();
      c.i32Const(0);
      c.end();
      c.i32Eqz();
      c.brIf(1);
      c.globalGet(ND);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(ND);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(ND);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.globalSet(this.i32Global("dp"));
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.json.sdcRShift(k)` — divide the exact value by 2^k. */
  sdcRShift(): number {
    return this.cached("sdcRShift", [I32], [], (idx) => {
      const ND = this.i32Global("nd");
      const DP = this.i32Global("dp");
      const c = new Code();
      const R = 1;
      const W = 2;
      const N = 3; // i64
      const MASK = 4; // i64
      const DIG = 5; // i64
      c.i32Const(0);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(W);
      c.i64Const(0n);
      c.localSet(N);
      // Pull digits in until the accumulator covers 2^k.
      c.block();
      c.loop();
      c.localGet(N);
      c.localGet(0);
      c.i64ExtendI32U();
      c.i64ShrU();
      c.i64Eqz();
      c.i32Eqz();
      c.brIf(1);
      c.localGet(R);
      c.globalGet(ND);
      c.i32GeS();
      c.ifVoid();
      // Ran out of digits: a zero accumulator means the value is zero.
      c.localGet(N);
      c.i64Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.globalSet(ND);
      c.return_();
      c.end();
      c.block();
      c.loop();
      c.localGet(N);
      c.localGet(0);
      c.i64ExtendI32U();
      c.i64ShrU();
      c.i64Eqz();
      c.i32Eqz();
      c.brIf(1);
      c.localGet(N);
      c.i64Const(10n);
      c.i64Mul();
      c.localSet(N);
      c.localGet(R);
      c.i32Const(1);
      c.i32Add();
      c.localSet(R);
      c.br(0);
      c.end();
      c.end();
      c.br(1);
      c.end();
      c.localGet(N);
      c.i64Const(10n);
      c.i64Mul();
      this.pushDigit(c, (x) => x.localGet(R));
      c.i64ExtendI32U();
      c.i64Add();
      c.localSet(N);
      c.localGet(R);
      c.i32Const(1);
      c.i32Add();
      c.localSet(R);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(DP);
      c.localGet(R);
      c.i32Const(1);
      c.i32Sub();
      c.i32Sub();
      c.globalSet(DP);
      c.i64Const(1n);
      c.localGet(0);
      c.i64ExtendI32U();
      c.i64Shl();
      c.i64Const(1n);
      c.i64Sub();
      c.localSet(MASK);
      // Emit quotient digits while consuming the rest of the input.
      c.block();
      c.loop();
      c.localGet(R);
      c.globalGet(ND);
      c.i32GeS();
      c.brIf(1);
      c.localGet(N);
      c.localGet(0);
      c.i64ExtendI32U();
      c.i64ShrU();
      c.localSet(DIG);
      c.localGet(N);
      c.localGet(MASK);
      c.i64And();
      c.localSet(N);
      this.setDigit(c, (x) => x.localGet(W), (x) => {
        x.localGet(DIG);
        x.i32WrapI64();
      });
      c.localGet(W);
      c.i32Const(1);
      c.i32Add();
      c.localSet(W);
      c.localGet(N);
      c.i64Const(10n);
      c.i64Mul();
      this.pushDigit(c, (x) => x.localGet(R));
      c.i64ExtendI32U();
      c.i64Add();
      c.localSet(N);
      c.localGet(R);
      c.i32Const(1);
      c.i32Add();
      c.localSet(R);
      c.br(0);
      c.end();
      c.end();
      // Drain the accumulator; digits past the buffer set the sticky bit.
      c.block();
      c.loop();
      c.localGet(N);
      c.i64Eqz();
      c.brIf(1);
      c.localGet(N);
      c.localGet(0);
      c.i64ExtendI32U();
      c.i64ShrU();
      c.localSet(DIG);
      c.localGet(N);
      c.localGet(MASK);
      c.i64And();
      c.localSet(N);
      c.localGet(W);
      c.i32Const(SDC_DIGITS);
      c.i32LtS();
      c.ifVoid();
      this.setDigit(c, (x) => x.localGet(W), (x) => {
        x.localGet(DIG);
        x.i32WrapI64();
      });
      c.localGet(W);
      c.i32Const(1);
      c.i32Add();
      c.localSet(W);
      c.else_();
      c.localGet(DIG);
      c.i64Eqz();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.globalSet(this.i32Global("trunc"));
      c.end();
      c.end();
      c.localGet(N);
      c.i64Const(10n);
      c.i64Mul();
      c.localSet(N);
      c.br(0);
      c.end();
      c.end();
      c.localGet(W);
      c.globalSet(ND);
      c.call(this.sdcTrim());
      this.mb.setBody(idx, [I32, I32, I64, I64, I64], c.bytes());
    });
  },

  /** `%w.json.sdcLShift(k)` — multiply the exact value by 2^k. Carries
   * right-to-left into headroom at the top of the buffer, then slides the
   * result back to index 0; that avoids the reference implementation's
   * precomputed table for "how many digits does 2^k add", at the cost of
   * one copy. The headroom bound is ceil(k * log10 2), 17 at k = 56. */
  sdcLShift(): number {
    return this.cached("sdcLShift", [I32], [], (idx) => {
      const ND = this.i32Global("nd");
      const DP = this.i32Global("dp");
      const c = new Code();
      const R = 1;
      const W = 2;
      const N = 3; // i64
      const DELTA = 4;
      const END = 5;
      // delta = ceil(k * log10(2)); k <= 56 so 17 always suffices.
      c.i32Const(17);
      c.localSet(DELTA);
      c.globalGet(ND);
      c.localGet(DELTA);
      c.i32Add();
      c.localSet(END);
      // The buffer must hold nd + delta; if it cannot, the tail digits are
      // already beyond anything a double can see — drop them (sticky) so
      // the shift still fits.
      c.localGet(END);
      c.i32Const(SDC_DIGITS);
      c.i32GtS();
      c.ifVoid();
      c.block();
      c.loop();
      c.globalGet(ND);
      c.localGet(DELTA);
      c.i32Add();
      c.i32Const(SDC_DIGITS);
      c.i32LeS();
      c.brIf(1);
      this.pushDigit(c, (x) => {
        x.globalGet(ND);
        x.i32Const(1);
        x.i32Sub();
      });
      c.i32Eqz();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.globalSet(this.i32Global("trunc"));
      c.end();
      c.globalGet(ND);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(ND);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(ND);
      c.localGet(DELTA);
      c.i32Add();
      c.localSet(END);
      c.end();
      c.localGet(END);
      c.localSet(W);
      c.i64Const(0n);
      c.localSet(N);
      c.globalGet(ND);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(R);
      c.block();
      c.loop();
      c.localGet(R);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(N);
      this.pushDigit(c, (x) => x.localGet(R));
      c.i64ExtendI32U();
      c.localGet(0);
      c.i64ExtendI32U();
      c.i64Shl();
      c.i64Add();
      c.localSet(N);
      c.localGet(W);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(W);
      this.setDigit(c, (x) => x.localGet(W), (x) => {
        x.localGet(N);
        x.i64Const(10n);
        x.i64RemU();
        x.i32WrapI64();
      });
      c.localGet(N);
      c.i64Const(10n);
      c.i64DivU();
      c.localSet(N);
      c.localGet(R);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(R);
      c.br(0);
      c.end();
      c.end();
      c.block();
      c.loop();
      c.localGet(N);
      c.i64Eqz();
      c.brIf(1);
      c.localGet(W);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(W);
      this.setDigit(c, (x) => x.localGet(W), (x) => {
        x.localGet(N);
        x.i64Const(10n);
        x.i64RemU();
        x.i32WrapI64();
      });
      c.localGet(N);
      c.i64Const(10n);
      c.i64DivU();
      c.localSet(N);
      c.br(0);
      c.end();
      c.end();
      // Slide [W, END) down to 0 and account for the digits gained.
      c.globalGet(DP);
      c.localGet(END);
      c.localGet(W);
      c.i32Sub();
      c.globalGet(ND);
      c.i32Sub();
      c.i32Add();
      c.globalSet(DP);
      c.localGet(END);
      c.localGet(W);
      c.i32Sub();
      c.globalSet(ND);
      c.globalGet(this.sdcBuf().global);
      c.i32Const(0);
      c.globalGet(this.sdcBuf().global);
      c.localGet(W);
      c.globalGet(ND);
      c.arrayCopy(this.sdcBuf().type, this.sdcBuf().type);
      c.call(this.sdcTrim());
      this.mb.setBody(idx, [I32, I32, I64, I32, I32], c.bytes());
    });
  },

  /** `%w.json.sdcShift(k)` — signed, in bounded steps. */
  sdcShift(): number {
    return this.cached("sdcShift", [I32], [], (idx) => {
      const c = new Code();
      const K = 0;
      c.globalGet(this.i32Global("nd"));
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      const step = (dir: 1 | -1): void => {
        c.block();
        c.loop();
        c.localGet(K);
        c.i32Const(dir * SDC_MAX_SHIFT);
        if (dir > 0) c.i32LeS();
        else c.i32GeS();
        c.brIf(1);
        c.i32Const(SDC_MAX_SHIFT);
        c.call(dir > 0 ? this.sdcLShift() : this.sdcRShift());
        c.localGet(K);
        c.i32Const(dir * SDC_MAX_SHIFT);
        c.i32Sub();
        c.localSet(K);
        c.br(0);
        c.end();
        c.end();
      };
      c.localGet(K);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      step(1);
      c.localGet(K);
      c.call(this.sdcLShift());
      c.else_();
      c.localGet(K);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      step(-1);
      c.i32Const(0);
      c.localGet(K);
      c.i32Sub();
      c.call(this.sdcRShift());
      c.end();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    sdcBuf: (typeof jbSdcShiftPart)["sdcBuf"];
    i32Global: (typeof jbSdcShiftPart)["i32Global"];
    pushDigit: (typeof jbSdcShiftPart)["pushDigit"];
    setDigit: (typeof jbSdcShiftPart)["setDigit"];
    sdcTrim: (typeof jbSdcShiftPart)["sdcTrim"];
    sdcRShift: (typeof jbSdcShiftPart)["sdcRShift"];
    sdcLShift: (typeof jbSdcShiftPart)["sdcLShift"];
    sdcShift: (typeof jbSdcShiftPart)["sdcShift"];
  }
}
