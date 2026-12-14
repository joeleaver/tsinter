/* DateBuilder part: the shared civil-calendar arithmetic (Howard
 * Hinnant's algorithm, both directions): days since the epoch to
 * (year, month, day) and back.
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateCivilPart = {
  /* ── the shared civil-calendar arithmetic (Howard Hinnant's algorithm,
   * both directions; scr_lib.c's scr_date_to_iso / scr_days_from_civil) ── */

  /** `%w.date.civilFromDays(days) -> (y, m, d)` — days since the epoch to
   * a proleptic-Gregorian (year, 1-based month, 1-based day). i32
   * throughout: TimeClip bounds |days| <= 1e8 (scr_date_to_iso's own
   * comment), so `era` (days/146097) stays under ~685, `era*146097`
   * under ~1e8, and `doe`/`yoe*365`/`doy` all stay under ~1.5e5 — every
   * intermediate is comfortably inside i32 range. */
  civilFromDaysHelper(): number {
    return this.cached("civilFromDays", [I32], [I32, I32, I32], (idx) => {
      const c = new Code();
      const DAYS = 0, Z = 1, ERA = 2, DOE = 3, YOE = 4, Y = 5, DOY = 6, MP = 7, D = 8, M = 9;
      const locals: ValType[] = [I32, I32, I32, I32, I32, I32, I32, I32, I32];
      // z = days + 719468
      c.localGet(DAYS);
      c.i32Const(719468);
      c.i32Add();
      c.localSet(Z);
      // era = (z >= 0 ? z : z - 146096) / 146097  (truncating i32 division
      // matches the C's `long long` division exactly; the C's own
      // `z - 146096` pre-adjustment for negative z is there BECAUSE C's
      // integer division also truncates toward zero, so it carries over
      // unchanged, not re-derived).
      c.localGet(Z);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(I32);
      c.localGet(Z);
      c.else_();
      c.localGet(Z);
      c.i32Const(146096);
      c.i32Sub();
      c.end();
      c.i32Const(146097);
      c.i32DivS();
      c.localSet(ERA);
      // doe = z - era*146097  (always in [0, 146096])
      c.localGet(Z);
      c.localGet(ERA);
      c.i32Const(146097);
      c.i32Mul();
      c.i32Sub();
      c.localSet(DOE);
      // yoe = (doe - doe/1460 + doe/36524 - doe/146096) / 365
      c.localGet(DOE);
      c.localGet(DOE);
      c.i32Const(1460);
      c.i32DivS();
      c.i32Sub();
      c.localGet(DOE);
      c.i32Const(36524);
      c.i32DivS();
      c.i32Add();
      c.localGet(DOE);
      c.i32Const(146096);
      c.i32DivS();
      c.i32Sub();
      c.i32Const(365);
      c.i32DivS();
      c.localSet(YOE);
      // y = yoe + era*400
      c.localGet(YOE);
      c.localGet(ERA);
      c.i32Const(400);
      c.i32Mul();
      c.i32Add();
      c.localSet(Y);
      // doy = doe - (365*yoe + yoe/4 - yoe/100)
      c.localGet(DOE);
      c.i32Const(365);
      c.localGet(YOE);
      c.i32Mul();
      c.localGet(YOE);
      c.i32Const(4);
      c.i32DivS();
      c.i32Add();
      c.localGet(YOE);
      c.i32Const(100);
      c.i32DivS();
      c.i32Sub();
      c.i32Sub();
      c.localSet(DOY);
      // mp = (5*doy + 2) / 153
      c.i32Const(5);
      c.localGet(DOY);
      c.i32Mul();
      c.i32Const(2);
      c.i32Add();
      c.i32Const(153);
      c.i32DivS();
      c.localSet(MP);
      // d = doy - (153*mp+2)/5 + 1
      c.localGet(DOY);
      c.i32Const(153);
      c.localGet(MP);
      c.i32Mul();
      c.i32Const(2);
      c.i32Add();
      c.i32Const(5);
      c.i32DivS();
      c.i32Sub();
      c.i32Const(1);
      c.i32Add();
      c.localSet(D);
      // m = mp < 10 ? mp+3 : mp-9
      c.localGet(MP);
      c.i32Const(10);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(MP);
      c.i32Const(3);
      c.i32Add();
      c.else_();
      c.localGet(MP);
      c.i32Const(9);
      c.i32Sub();
      c.end();
      c.localSet(M);
      // if (m <= 2) y += 1
      c.localGet(M);
      c.i32Const(2);
      c.i32LeS();
      c.ifVoid();
      c.localGet(Y);
      c.i32Const(1);
      c.i32Add();
      c.localSet(Y);
      c.end();
      // results: (y, m, d)
      c.localGet(Y);
      c.localGet(M);
      c.localGet(D);
      this.mb.setBody(idx, locals, c.bytes());
    });
  },

  /** `%w.date.daysFromCivil(y, m, d) -> days` — the inverse walk
   * (scr_days_from_civil). `m` is 1-based; NO bound checks here (the
   * caller applies whatever bound/rollover rule its own grammar needs —
   * this function extrapolates linearly for any i32 input, which is
   * exactly the C's own "V8 accepts days 1..31 in every month and rolls
   * over past the month's end" behaviour, e.g. Feb 30 -> Mar 2). */
  daysFromCivilHelper(): number {
    return this.cached("daysFromCivil", [I32, I32, I32], [I32], (idx) => {
      const c = new Code();
      const Y = 0, M = 1, D = 2, ERA = 3, YOE = 4, DOY = 5;
      const locals: ValType[] = [I32, I32, I32, I32];
      // y -= (m <= 2)
      c.localGet(M);
      c.i32Const(2);
      c.i32LeS();
      c.ifVoid();
      c.localGet(Y);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(Y);
      c.end();
      // era = (y >= 0 ? y : y - 399) / 400
      c.localGet(Y);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(I32);
      c.localGet(Y);
      c.else_();
      c.localGet(Y);
      c.i32Const(399);
      c.i32Sub();
      c.end();
      c.i32Const(400);
      c.i32DivS();
      c.localSet(ERA);
      // yoe = y - era*400
      c.localGet(Y);
      c.localGet(ERA);
      c.i32Const(400);
      c.i32Mul();
      c.i32Sub();
      c.localSet(YOE);
      // doy = (153*(m + (m>2 ? -3 : 9)) + 2)/5 + d - 1
      c.i32Const(153);
      c.localGet(M);
      c.localGet(M);
      c.i32Const(2);
      c.i32GtS();
      c.ifResult(I32);
      c.i32Const(-3);
      c.else_();
      c.i32Const(9);
      c.end();
      c.i32Add();
      c.i32Mul();
      c.i32Const(2);
      c.i32Add();
      c.i32Const(5);
      c.i32DivS();
      c.localGet(D);
      c.i32Add();
      c.i32Const(1);
      c.i32Sub();
      c.localSet(DOY);
      // return era*146097 + (yoe*365 + yoe/4 - yoe/100 + doy) - 719468
      c.localGet(ERA);
      c.i32Const(146097);
      c.i32Mul();
      c.localGet(YOE);
      c.i32Const(365);
      c.i32Mul();
      c.localGet(YOE);
      c.i32Const(4);
      c.i32DivS();
      c.i32Add();
      c.localGet(YOE);
      c.i32Const(100);
      c.i32DivS();
      c.i32Sub();
      c.localGet(DOY);
      c.i32Add();
      c.i32Add();
      c.i32Const(719468);
      c.i32Sub();
      this.mb.setBody(idx, locals, c.bytes());
    });
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    civilFromDaysHelper: (typeof dateCivilPart)["civilFromDaysHelper"];
    daysFromCivilHelper: (typeof dateCivilPart)["daysFromCivilHelper"];
  }
}
