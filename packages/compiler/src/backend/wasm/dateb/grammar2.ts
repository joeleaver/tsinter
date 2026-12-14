/* DateBuilder part: date.parseGetTime's grammar 2, the ECMA Date Time
 * String Format, and its shared bound-check-and-assemble tail.
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateGrammar2Part = {
  /** `%w.date.g2Finish(yy, bare, mo, d, hh, mi, ss, ms, off) -> (ok,
   * value)` — grammar 2's shared bound-check-and-assemble tail, called
   * from BOTH the date-only early return (hh=mi=ss=ms=0, off=0.0) and
   * the full date-time path. `bare` is 1 for a plain 4-digit year, 0 for
   * a signed 6-digit expanded year — the D-delta guard below applies
   * ONLY to bare years (this file's header; measured, not assumed: the
   * reinterpretation is V8's legacy fallback, which the expanded-year
   * grammar never reaches). `off` is already signed and in
   * milliseconds; D-beta means TimeClip is checked exactly ONCE, here,
   * on `days*... - off` — never inside a shared day/time helper. */
  g2FinishHelper(): number {
    return this.cached(
      "g2Finish",
      [I32, I32, I32, I32, I32, I32, I32, I32, F64, I32],
      [I32, F64],
      (idx) => {
        const c = new Code();
        const YY = 0, BARE = 1, MO = 2, D = 3, HH = 4, MI = 5, SS = 6, MS = 7; // i32 params
        const OFF = 8; // f64 param
        const LOCALZ = 9; // i32 param: 1 = no offset was written (local time, S113)
        const DAYS = 10; // i32
        const DAYSF = 11, T = 12; // f64
        const locals: ValType[] = [I32, F64, F64];

        const fail = (): void => {
          c.i32Const(0);
          c.f64Const(0);
          c.return_();
        };
        const nan = (): void => {
          c.i32Const(1);
          c.f64Const(NaN);
          c.return_();
        };
        // D-delta guard: bare year in [1,12] with an invalid mo/d ->
        // fence (V8's legacy parser rereads the year as the month);
        // every other year, or an expanded year, -> NODE-NaN.
        const deltaGuardOrNaN = (): void => {
          c.localGet(BARE);
          c.localGet(YY);
          c.i32Const(1);
          c.i32GeS();
          c.i32And();
          c.localGet(YY);
          c.i32Const(12);
          c.i32LeS();
          c.i32And();
          c.ifVoid();
          fail();
          c.end();
          nan();
        };

        c.localGet(MO);
        c.i32Const(1);
        c.i32LtS();
        c.localGet(MO);
        c.i32Const(12);
        c.i32GtS();
        c.i32Or();
        c.ifVoid();
        deltaGuardOrNaN();
        c.end();

        c.localGet(D);
        c.i32Const(1);
        c.i32LtS();
        c.localGet(D);
        c.i32Const(31);
        c.i32GtS();
        c.i32Or();
        c.ifVoid();
        deltaGuardOrNaN();
        c.end();

        // hh/mi/ss/T24-remainder bound (exhaustive over years 0000-9999
        // both zones — CP1 ACK's own E-2/CP1-addendum: this arm HOLDS
        // universally, unlike the mo/d arm just above).
        c.localGet(HH);
        c.i32Const(24);
        c.i32GtS();
        c.localGet(MI);
        c.i32Const(59);
        c.i32GtS();
        c.i32Or();
        c.localGet(SS);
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
        c.localGet(MS);
        c.i32Const(0);
        c.i32Ne();
        c.i32Or();
        c.i32And();
        c.i32Or();
        c.ifVoid();
        nan();
        c.end();

        c.localGet(YY);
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
        c.localGet(MS);
        c.f64ConvertI32S();
        c.f64Add();
        c.localSet(DAYSF); // DAYSF now holds the PRE-offset total ms (name kept for local budget)

        // D-beta: subtract the offset, THEN TimeClip — once, here. An
        // offset-less date-time is LOCAL (SEMANTICS.md S113): V8's
        // ParseDateTimeString bounds the local value, then ToUTC.
        // (A module without tzCall never passes LOCALZ — tryGrammar2 fences
        // that arm there — so it builds no local conversion at all.)
        if (this.deps.tzCall() !== null) {
          c.localGet(LOCALZ);
          c.ifResult(F64);
          c.localGet(DAYSF);
          c.call(this.localToUtcHelper());
          c.else_();
        }
        c.localGet(DAYSF);
        c.localGet(OFF);
        c.f64Sub();
        if (this.deps.tzCall() !== null) c.end();
        c.localSet(T);
        c.localGet(T);
        c.f64Abs();
        c.f64Const(8640000000000000);
        c.f64Gt();
        c.ifVoid();
        nan();
        c.end();

        c.i32Const(1);
        c.localGet(T);
        this.mb.setBody(idx, locals, c.bytes());
      },
    );
  },

  /** `%w.date.tryGrammar2(s) -> (ok, value)` — the strict ECMA Date Time
   * String Format. D-alpha (offset bound), D-gamma (the "-000000"
   * structural non-match) are handled here; D-beta and D-delta live in
   * `g2FinishHelper` (shared with the date-only early return). */
  tryGrammar2Helper(): number {
    return this.cached("tryGrammar2", [this.strRef()], [I32, F64], (idx) => {
      const strType = this.strType();
      const c = new Code();
      const S = 0;
      const LEN = 1,
        POS = 2,
        BARE = 3,
        SIGN = 4,
        YY = 5,
        MO = 6,
        D = 7,
        HH = 8,
        MI = 9,
        SS = 10,
        MS = 11,
        NEWPOS = 12,
        VAL = 13,
        OFFSIGN = 14,
        OH = 15,
        OM = 16;
      const OFF = 17; // f64
      const locals: ValType[] = [
        I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, F64,
      ];

      const fail = (): void => {
        c.i32Const(0);
        c.f64Const(0);
        c.return_();
      };

      c.localGet(S);
      c.arrayLen();
      c.localSet(LEN);
      c.i32Const(0);
      c.localSet(POS);
      c.i32Const(1);
      c.localSet(MO);
      c.i32Const(1);
      c.localSet(D);

      // sign + 6-digit expanded year, OR a bare 4-digit year.
      this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x2b); // '+'
      this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x2d); // '-'
      c.i32Or();
      c.ifVoid();
      {
        this.pushCharAt(c, strType, S, POS);
        c.i32Const(0x2b);
        c.i32Eq();
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.i32Const(-1);
        c.end();
        c.localSet(SIGN);
        c.i32Const(0);
        c.localSet(BARE);
        c.localGet(POS);
        c.i32Const(1);
        c.i32Add();
        c.localSet(POS);
        c.localGet(S);
        c.localGet(POS);
        c.i32Const(6);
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
        // D-gamma: "-000000" is a structural non-match.
        c.localGet(SIGN);
        c.i32Const(-1);
        c.i32Eq();
        c.localGet(VAL);
        c.i32Eqz();
        c.i32And();
        c.ifVoid();
        fail();
        c.end();
        c.localGet(SIGN);
        c.localGet(VAL);
        c.i32Mul();
        c.localSet(YY);
      }
      c.else_();
      {
        c.i32Const(1);
        c.localSet(BARE);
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
        c.localSet(YY);
      }
      c.end();

      // optional -MM[-DD].
      this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x2d);
      c.ifVoid();
      {
        c.localGet(POS);
        c.i32Const(1);
        c.i32Add();
        c.localSet(POS);
        c.localGet(S);
        c.localGet(POS);
        c.i32Const(2);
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
        c.localSet(MO);
        this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x2d);
        c.ifVoid();
        {
          c.localGet(POS);
          c.i32Const(1);
          c.i32Add();
          c.localSet(POS);
          c.localGet(S);
          c.localGet(POS);
          c.i32Const(2);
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
        }
        c.end();
      }
      c.end();

      // date-only: UTC, defaults completed.
      c.localGet(POS);
      c.localGet(LEN);
      c.i32Eq();
      c.ifVoid();
      c.localGet(YY);
      c.localGet(BARE);
      c.localGet(MO);
      c.localGet(D);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.f64Const(0);
      c.i32Const(0);
      c.call(this.g2FinishHelper());
      c.return_();
      c.end();

      this.expectChar(c, strType, S, LEN, POS, 0x54, fail); // 'T'
      this.readTwoDigits(c, strType, S, POS, HH, fail);
      this.expectChar(c, strType, S, LEN, POS, 0x3a, fail); // ':'
      this.readTwoDigits(c, strType, S, POS, MI, fail);
      c.i32Const(0);
      c.localSet(SS);
      c.i32Const(0);
      c.localSet(MS);
      this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x3a);
      c.ifVoid();
      {
        c.localGet(POS);
        c.i32Const(1);
        c.i32Add();
        c.localSet(POS);
        this.readTwoDigits(c, strType, S, POS, SS, fail);
        this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x2e);
        c.ifVoid();
        {
          c.localGet(POS);
          c.i32Const(1);
          c.i32Add();
          c.localSet(POS);
          c.localGet(S);
          c.localGet(POS);
          c.i32Const(3);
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
          c.localSet(MS);
        }
        c.end();
      }
      c.end();

      // offset-less date-time: LOCAL time through the host's zone
      // (tzCall, SEMANTICS.md S113). A module whose every parse site is a
      // literal with a zone has no tzCall; this arm is unreachable there
      // and keeps the fence (D6-ii).
      c.localGet(POS);
      c.localGet(LEN);
      c.i32Eq();
      c.ifVoid();
      if (this.deps.tzCall() === null) {
        fail();
        c.end();
      } else {
      c.localGet(YY);
      c.localGet(BARE);
      c.localGet(MO);
      c.localGet(D);
      c.localGet(HH);
      c.localGet(MI);
      c.localGet(SS);
      c.localGet(MS);
      c.f64Const(0);
      c.i32Const(1);
      c.call(this.g2FinishHelper());
      c.return_();
      c.end();
      }

      c.f64Const(0);
      c.localSet(OFF);
      this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x5a); // 'Z'
      c.ifVoid();
      c.localGet(POS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(POS);
      c.else_();
      {
        this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x2b);
        this.pushCharAtGuarded(c, strType, S, POS, LEN, 0x2d);
        c.i32Or();
        c.ifVoid();
        {
          this.pushCharAt(c, strType, S, POS);
          c.i32Const(0x2b);
          c.i32Eq();
          c.ifResult(I32);
          c.i32Const(1);
          c.else_();
          c.i32Const(-1);
          c.end();
          c.localSet(OFFSIGN);
          c.localGet(POS);
          c.i32Const(1);
          c.i32Add();
          c.localSet(POS);
          c.localGet(S);
          c.localGet(POS);
          c.i32Const(2);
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
          c.localSet(OH);
          this.expectChar(c, strType, S, LEN, POS, 0x3a, fail);
          c.localGet(S);
          c.localGet(POS);
          c.i32Const(2);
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
          c.localSet(OM);
          // D-alpha: bounded offset, a check absent from the C.
          c.localGet(OH);
          c.i32Const(23);
          c.i32GtS();
          c.localGet(OM);
          c.i32Const(59);
          c.i32GtS();
          c.i32Or();
          c.ifVoid();
          c.i32Const(1);
          c.f64Const(NaN);
          c.return_();
          c.end();
          c.localGet(OFFSIGN);
          c.f64ConvertI32S();
          c.localGet(OH);
          c.i32Const(60);
          c.i32Mul();
          c.localGet(OM);
          c.i32Add();
          c.f64ConvertI32S();
          c.f64Const(60000);
          c.f64Mul();
          c.f64Mul();
          c.localSet(OFF);
        }
        c.else_();
        fail();
        c.end();
      }
      c.end();

      // trailing garbage.
      c.localGet(POS);
      c.localGet(LEN);
      c.i32Ne();
      c.ifVoid();
      fail();
      c.end();

      c.localGet(YY);
      c.localGet(BARE);
      c.localGet(MO);
      c.localGet(D);
      c.localGet(HH);
      c.localGet(MI);
      c.localGet(SS);
      c.localGet(MS);
      c.localGet(OFF);
      c.i32Const(0);
      c.call(this.g2FinishHelper());
      this.mb.setBody(idx, locals, c.bytes());
    });
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    g2FinishHelper: (typeof dateGrammar2Part)["g2FinishHelper"];
    tryGrammar2Helper: (typeof dateGrammar2Part)["tryGrammar2Helper"];
  }
}
