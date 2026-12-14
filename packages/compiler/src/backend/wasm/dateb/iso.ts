/* DateBuilder part: date.toISOString, and the fixed-width digit and
 * character writers it builds the string with.
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateIsoPart = {
  /* ── date.toISOString (scr_date_to_iso, ~3240) ───────────────────────── */

  /** `%w.date.toISO(ms) -> str`. The RangeError arm is the CALLER's: this
   * function only ever returns a valid string (never null, never sets the
   * exception cell) — validate.ts's key is `[F64]->STRING`, and the
   * RangeError check (`|ms| <= 8.64e15`) is cheap enough to duplicate at
   * the call site (emitter.ts), matching how the call site owns the
   * pending-check half of every other may-throw arm in this pass (P4's
   * toFixed precedent) rather than this file reaching into the exception
   * cell itself. */
  toISOHelper(): number {
    return this.cached("toISO", [F64], [this.strRef()], (idx) => {
      const strType = this.strType();
      const strRef = this.strRef();
      const c = new Code();
      const MS = 0; // f64 param
      const T = 1, DAYD = 2; // f64
      const DAYS = 3,
        MSDAY = 4,
        Y = 5,
        M = 6,
        D = 7,
        HH = 8,
        MI = 9,
        SS = 10,
        SSS = 11,
        PLAIN = 12,
        O = 13,
        IDX = 14,
        ABSY = 15;
      const locals: ValType[] = [
        F64,
        F64,
        I32,
        I32,
        I32,
        I32,
        I32,
        I32,
        I32,
        I32,
        I32,
        I32,
        strRef,
        I32,
        I32,
      ];
      // t = trunc(ms)
      c.localGet(MS);
      c.f64Trunc();
      c.localSet(T);
      // dayd = floor(t / 86400000)
      c.localGet(T);
      c.f64Const(86400000);
      c.f64Div();
      c.f64Floor();
      c.localSet(DAYD);
      // days = i32(dayd); msday = i32(t - dayd*86400000)  (both i32-safe,
      // |dayd| <= 1e8, |msday| < 86400000 — see this file's own header).
      c.localGet(DAYD);
      c.i32TruncF64S();
      c.localSet(DAYS);
      c.localGet(T);
      c.localGet(DAYD);
      c.f64Const(86400000);
      c.f64Mul();
      c.f64Sub();
      c.i32TruncF64S();
      c.localSet(MSDAY);
      // (y, m, d) = civilFromDays(days)
      c.localGet(DAYS);
      c.call(this.civilFromDaysHelper());
      c.localSet(D);
      c.localSet(M);
      c.localSet(Y);
      // hh/mi/ss/sss from msday (all non-negative, i32-safe division).
      c.localGet(MSDAY);
      c.i32Const(3600000);
      c.i32DivS();
      c.localSet(HH);
      c.localGet(MSDAY);
      c.i32Const(60000);
      c.i32DivS();
      c.i32Const(60);
      c.i32RemS();
      c.localSet(MI);
      c.localGet(MSDAY);
      c.i32Const(1000);
      c.i32DivS();
      c.i32Const(60);
      c.i32RemS();
      c.localSet(SS);
      c.localGet(MSDAY);
      c.i32Const(1000);
      c.i32RemS();
      c.localSet(SSS);

      // Assemble the exact-length ASCII shape (three variants — the C's
      // own three snprintf formats): y in [0,9999] is 24 bytes
      // ("YYYY-MM-DDTHH:mm:ss.sssZ"); y<0 or y>9999 is 27 bytes
      // ("+YYYYYY-MM-DDTHH:mm:ss.sssZ", sign + 6-digit year). No trim
      // needed — the length is exact by construction (unlike numfmt.ts's
      // variable-width assembly).
      c.localGet(Y);
      c.i32Const(0);
      c.i32GeS();
      c.localGet(Y);
      c.i32Const(9999);
      c.i32LeS();
      c.i32And();
      c.localSet(PLAIN);
      c.i32Const(0);
      c.localSet(IDX);
      c.localGet(PLAIN);
      c.ifVoid();
      {
        c.i32Const(24);
        c.arrayNewDefault(strType);
        c.localSet(O);
        this.writeFixedDigits(c, strType, O, IDX, Y, 4);
      }
      c.else_();
      {
        c.i32Const(27);
        c.arrayNewDefault(strType);
        c.localSet(O);
        c.localGet(Y);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        this.writeChar(c, strType, O, IDX, 0x2d); // '-'
        c.i32Const(0);
        c.localGet(Y);
        c.i32Sub();
        c.localSet(ABSY);
        c.else_();
        this.writeChar(c, strType, O, IDX, 0x2b); // '+'
        c.localGet(Y);
        c.localSet(ABSY);
        c.end();
        this.writeFixedDigits(c, strType, O, IDX, ABSY, 6);
      }
      c.end();
      // the tail is identical in both branches, at whatever IDX is now.
      this.writeChar(c, strType, O, IDX, 0x2d); // '-'
      this.writeFixedDigits(c, strType, O, IDX, M, 2);
      this.writeChar(c, strType, O, IDX, 0x2d); // '-'
      this.writeFixedDigits(c, strType, O, IDX, D, 2);
      this.writeChar(c, strType, O, IDX, 0x54); // 'T'
      this.writeFixedDigits(c, strType, O, IDX, HH, 2);
      this.writeChar(c, strType, O, IDX, 0x3a); // ':'
      this.writeFixedDigits(c, strType, O, IDX, MI, 2);
      this.writeChar(c, strType, O, IDX, 0x3a); // ':'
      this.writeFixedDigits(c, strType, O, IDX, SS, 2);
      this.writeChar(c, strType, O, IDX, 0x2e); // '.'
      this.writeFixedDigits(c, strType, O, IDX, SSS, 3);
      this.writeChar(c, strType, O, IDX, 0x5a); // 'Z'
      c.localGet(O);
      this.mb.setBody(idx, locals, c.bytes());
    });
  },

  /** Writes `width` zero-padded ASCII decimal digits of the i32 local
   * `valueLocal` into `out[idxLocal..idxLocal+width)`, advancing
   * `idxLocal` by `width`. `valueLocal` must be non-negative and fit in
   * `width` decimal digits (every caller here already guarantees that —
   * a 4-digit year in [0,9999], a 6-digit |year|, or a 2/3-digit
   * time-of-day field). Unrolled (width is always a small compile-time
   * constant): each digit is `(value / 10^i) % 10`, independent of the
   * others, so no running remainder needs to be threaded through. */
  writeFixedDigits(
    c: Code,
    strType: number,
    outLocal: number,
    idxLocal: number,
    valueLocal: number,
    width: number,
  ): void {
    for (let i = width - 1; i >= 0; i--) {
      const divisor = 10 ** i;
      c.localGet(outLocal);
      c.localGet(idxLocal);
      c.localGet(valueLocal);
      if (divisor !== 1) {
        c.i32Const(divisor);
        c.i32DivS();
      }
      c.i32Const(10);
      c.i32RemS();
      c.i32Const(0x30); // '0'
      c.i32Add();
      c.arraySet(strType);
      c.localGet(idxLocal);
      c.i32Const(1);
      c.i32Add();
      c.localSet(idxLocal);
    }
  },

  /** Writes one literal ASCII byte at `out[idxLocal]`, advancing
   * `idxLocal` by 1. */
  writeChar(c: Code, strType: number, outLocal: number, idxLocal: number, ch: number): void {
    c.localGet(outLocal);
    c.localGet(idxLocal);
    c.i32Const(ch);
    c.arraySet(strType);
    c.localGet(idxLocal);
    c.i32Const(1);
    c.i32Add();
    c.localSet(idxLocal);
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    toISOHelper: (typeof dateIsoPart)["toISOHelper"];
    writeFixedDigits: (typeof dateIsoPart)["writeFixedDigits"];
    writeChar: (typeof dateIsoPart)["writeChar"];
  }
}
