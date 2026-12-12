/* DateBuilder part: date.parseGetTime's grammar 1, the ASN1_TIME_print
 * shape (`MMM [D]D HH:MM:SS YYYY GMT`).
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { MONTHS } from "./months.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateGrammar1Part = {
  /** `%w.date.tryGrammar1(s) -> (ok, value)` — the ASN1_TIME_print shape
   * (`MMM [D]D HH:MM:SS YYYY GMT`), a WHOLE-STRING structural match
   * before any bound check (this file's own header, Finding 1): every
   * `return_()` before "STRUCTURAL MATCH CONFIRMED" below is a
   * NON-match (ok=0), never a disposition. Six corrections beyond
   * `scr_date_parse_get_time`'s own text (this file's header):
   *   - ss>59 is UNCONDITIONALLY ok=0 (Node reinterprets it as a
   *     two-digit year at every tested year — never NODE-NaN).
   *   - day==0 or day>31, ONLY when the parsed year is in [1,31], is
   *     ok=0 (the year field reread as the day by V8's legacy
   *     fallback — CP1 ACK DELTA-2's own wording fix: stated as the
   *     CONJUNCTION with the day violation, not the year range alone).
   *   - on a fully-matched string, the parsed year gets V8's OWN
   *     two-digit-year remap (0-49 -> 2000-2049, 50-99 -> 1950-1999),
   *     which is NOT `date.utc`'s ECMA MakeFullYear rule (always
   *     1900+y) — CP1 ACK DELTA-1, BLOCKING, board #134. Modelled as
   *     its own two comparisons and an add, never by calling into
   *     `date.utc`'s own year-normalisation. */
  tryGrammar1Helper(): number {
    return this.cached("tryGrammar1", [this.strRef()], [I32, F64], (idx) => {
      const strType = this.strType();
      const c = new Code();
      const S = 0; // param
      const LEN = 1,
        POS = 2,
        PACKED = 3,
        MO = 4,
        D = 5,
        HH = 6,
        MI = 7,
        SS = 8,
        YEAR = 9,
        NEWPOS = 10,
        VAL = 11,
        EFFYEAR = 12,
        DAYS = 13;
      const T = 15; // f64
      const locals: ValType[] = [
        I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, F64,
      ];

      const fail = (): void => {
        c.i32Const(0);
        c.f64Const(0);
        c.return_();
      };
      const lower = (): void => {
        // ( already-pushed char ) | 0x20 — the standard ASCII
        // lowercase-if-uppercase idiom; safe here because the only
        // values this result is ever compared against are the 12
        // all-lowercase month packings (this file's header comment on
        // `matchMonthName`'s design).
        c.i32Const(0x20);
        c.i32Or();
      };

      c.localGet(S);
      c.arrayLen();
      c.localSet(LEN);
      c.localGet(LEN);
      c.i32Const(3);
      c.i32LtS();
      c.ifVoid();
      fail();
      c.end();

      // packed = lower(s[0])<<16 | lower(s[1])<<8 | lower(s[2])
      c.i32Const(0);
      c.localSet(POS);
      this.pushCharAt(c, strType, S, POS);
      lower();
      c.i32Const(16);
      c.i32Shl();
      c.i32Const(1);
      c.localSet(POS);
      this.pushCharAt(c, strType, S, POS);
      lower();
      c.i32Const(8);
      c.i32Shl();
      c.i32Or();
      c.i32Const(2);
      c.localSet(POS);
      this.pushCharAt(c, strType, S, POS);
      lower();
      c.i32Or();
      c.localSet(PACKED);

      c.i32Const(0);
      c.localSet(MO);
      MONTHS.forEach((name, i) => {
        const packedConst =
          (name.charCodeAt(0) << 16) | (name.charCodeAt(1) << 8) | name.charCodeAt(2);
        c.localGet(PACKED);
        c.i32Const(packedConst);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(i + 1);
        c.localSet(MO);
        c.end();
      });
      c.localGet(MO);
      c.i32Eqz();
      c.ifVoid();
      fail();
      c.end();

      c.i32Const(3);
      c.localSet(POS);
      // one or two spaces (the "%2d" padding shape). pushCharAtGuarded
      // pushes ITS OWN "pos<len && s[pos]==ch" combined result — no
      // extra AND needed at the call site.
      this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x20);
      c.ifVoid();
      c.localGet(POS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(POS);
      c.end();
      this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x20);
      c.ifVoid();
      c.localGet(POS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(POS);
      c.end();

      // day: one digit, then an optional second digit.
      c.localGet(S);
      c.localGet(POS);
      c.i32Const(1);
      c.call(this.readDigitsHelper());
      c.localSet(VAL);
      c.localSet(NEWPOS);
      c.localGet(VAL);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      fail();
      c.end();
      c.localGet(NEWPOS);
      c.localSet(POS);
      c.localGet(VAL);
      c.localSet(D);
      c.localGet(POS);
      c.localGet(LEN);
      c.i32LtS();
      c.ifResult(I32);
      this.pushCharAt(c, strType, S, POS);
      c.i32Const(0x30);
      c.i32GeS();
      c.localGet(S);
      c.localGet(POS);
      c.arrayGetU(strType);
      c.i32Const(0x39);
      c.i32LeS();
      c.i32And();
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      c.localGet(S);
      c.localGet(POS);
      c.i32Const(1);
      c.call(this.readDigitsHelper());
      c.localSet(VAL);
      c.localSet(NEWPOS);
      c.localGet(NEWPOS);
      c.localSet(POS);
      c.localGet(D);
      c.i32Const(10);
      c.i32Mul();
      c.localGet(VAL);
      c.i32Add();
      c.localSet(D);
      c.end();

      // single space, then HH:MM:SS.
      this.expectChar(c, strType, S, LEN, POS, 0x20, fail);
      this.readTwoDigits(c, strType, S, POS, HH, fail);
      this.expectChar(c, strType, S, LEN, POS, 0x3a, fail);
      this.readTwoDigits(c, strType, S, POS, MI, fail);
      this.expectChar(c, strType, S, LEN, POS, 0x3a, fail);
      this.readTwoDigits(c, strType, S, POS, SS, fail);
      this.expectChar(c, strType, S, LEN, POS, 0x20, fail);

      // 4-digit year, then exactly " GMT" to the end of the string.
      c.localGet(S);
      c.localGet(POS);
      c.i32Const(4);
      c.call(this.readDigitsHelper());
      c.localSet(VAL);
      c.localSet(NEWPOS);
      c.localGet(VAL);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      fail();
      c.end();
      c.localGet(NEWPOS);
      c.localSet(POS);
      c.localGet(VAL);
      c.localSet(YEAR);

      c.localGet(LEN);
      c.localGet(POS);
      c.i32Sub();
      c.i32Const(4);
      c.i32Ne();
      c.ifVoid();
      fail();
      c.end();
      const gmt = [0x20, 0x47, 0x4d, 0x54]; // ' GMT'
      gmt.forEach((ch, i) => {
        c.localGet(S);
        c.localGet(POS);
        c.i32Const(i);
        c.i32Add();
        c.arrayGetU(strType);
        c.i32Const(ch);
        c.i32Ne();
        c.ifVoid();
        fail();
        c.end();
      });

      // STRUCTURAL MATCH CONFIRMED.
      c.localGet(SS);
      c.i32Const(59);
      c.i32GtS();
      c.ifVoid();
      fail();
      c.end();

      c.localGet(D);
      c.i32Const(1);
      c.i32LtS();
      c.localGet(D);
      c.i32Const(31);
      c.i32GtS();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(YEAR);
        c.i32Const(1);
        c.i32GeS();
        c.localGet(YEAR);
        c.i32Const(31);
        c.i32LeS();
        c.i32And();
        c.ifVoid();
        fail();
        c.end();
        c.i32Const(1);
        c.f64Const(NaN);
        c.return_();
      }
      c.end();

      c.localGet(HH);
      c.i32Const(24);
      c.i32GtS();
      c.localGet(MI);
      c.i32Const(59);
      c.i32GtS();
      c.i32Or();
      c.localGet(HH);
      c.i32Const(24);
      c.i32Eq();
      c.localGet(MI);
      c.i32Const(0);
      c.i32Ne();
      c.localGet(SS);
      c.i32Const(0);
      c.i32Ne();
      c.i32Or();
      c.i32And();
      c.i32Or();
      c.ifVoid();
      c.i32Const(1);
      c.f64Const(NaN);
      c.return_();
      c.end();

      // DELTA-1: grammar 1's OWN two-digit-year remap.
      c.localGet(YEAR);
      c.i32Const(99);
      c.i32LeS();
      c.ifResult(I32);
      c.localGet(YEAR);
      c.i32Const(49);
      c.i32LeS();
      c.ifResult(I32);
      c.i32Const(2000);
      c.localGet(YEAR);
      c.i32Add();
      c.else_();
      c.i32Const(1900);
      c.localGet(YEAR);
      c.i32Add();
      c.end();
      c.else_();
      c.localGet(YEAR);
      c.end();
      c.localSet(EFFYEAR);

      c.localGet(EFFYEAR);
      c.localGet(MO);
      c.localGet(D);
      c.call(this.daysFromCivilHelper());
      c.localSet(DAYS);
      c.localGet(DAYS);
      c.f64ConvertI32S();
      c.f64Const(86400000);
      c.f64Mul();
      c.localGet(HH);
      c.f64ConvertI32S();
      c.f64Const(3600000);
      c.f64Mul();
      c.f64Add();
      c.localGet(MI);
      c.f64ConvertI32S();
      c.f64Const(60000);
      c.f64Mul();
      c.f64Add();
      c.localGet(SS);
      c.f64ConvertI32S();
      c.f64Const(1000);
      c.f64Mul();
      c.f64Add();
      c.localSet(T);
      // TimeClip never fires here (this file's own header: the max
      // representable year via a 4-digit field, even after the remap,
      // is far inside TimeClip's +-275760-year reach) — no check.
      c.i32Const(1);
      c.localGet(T);
      this.mb.setBody(idx, locals, c.bytes());
    });
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    tryGrammar1Helper: (typeof dateGrammar1Part)["tryGrammar1Helper"];
  }
}
