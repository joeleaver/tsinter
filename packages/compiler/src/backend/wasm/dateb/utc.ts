/* DateBuilder part: date.utc (Date.UTC), and its test for a non-finite
 * argument.
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateUtcPart = {
  /** Pushes 1 (i32) if the f64 already on top of the stack is NaN or
   * ±Infinity, else 0 — leaves the operand consumed. One comparison
   * catches both: `fabs(x) < Infinity` is true for every finite x and
   * false for NaN (comparisons with NaN are always false) and for
   * ±Infinity (not STRICTLY less than itself); negate it. */
  pushIsNonFinite(c: Code): void {
    c.f64Abs();
    c.f64Const(Infinity);
    c.f64Lt();
    c.i32Eqz();
  },

  /* ── date.utc (scr_date_utc, ~3424) ───────────────────────────────────
   * Pure, never throws. `d` (the day-of-month argument) is UNBOUNDED —
   * the C's own call always passes day=1 into scr_days_from_civil and
   * adds `(d - 1.0)` SEPARATELY, in DOUBLE domain, exactly so an
   * arbitrarily large `d` (a real, unbounded f64 the frontend never
   * narrows) cannot overflow the i32-domain civil-calendar arithmetic —
   * mirrored here verbatim, not "helpfully" passed straight into
   * `daysFromCivilHelper`'s own i32 `d` parameter (which is safe for
   * D-3's grammar-bounded day fields, 1-2 parsed digits, but would NOT
   * be safe for this key's unbounded one). */
  utcHelper(): number {
    return this.cached(
      "utc",
      [F64, F64, F64, F64, F64, F64, F64],
      [F64],
      (idx) => {
        const c = new Code();
        const Y = 0, MO = 1, D = 2, H = 3, MI = 4, S = 5, MS = 6; // f64 params
        const YM = 7, MNF = 8, DAYSF = 9, T = 10; // f64 locals
        const MN = 11, YM32 = 12, DAYSBASE = 13; // i32 locals
        const locals: ValType[] = [F64, F64, F64, F64, I32, I32, I32];

        // any non-finite -> NaN.
        const nf = (local: number): void => {
          c.localGet(local);
          this.pushIsNonFinite(c);
        };
        nf(Y);
        nf(MO);
        nf(D);
        nf(H);
        nf(MI);
        nf(S);
        nf(MS);
        c.i32Or();
        c.i32Or();
        c.i32Or();
        c.i32Or();
        c.i32Or();
        c.i32Or();
        c.ifVoid();
        c.f64Const(NaN);
        c.return_();
        c.end();

        // trunc each.
        const trunc = (local: number): void => {
          c.localGet(local);
          c.f64Trunc();
          c.localSet(local);
        };
        trunc(Y);
        trunc(MO);
        trunc(D);
        trunc(H);
        trunc(MI);
        trunc(S);
        trunc(MS);

        // y in [0,99] -> +1900.
        c.localGet(Y);
        c.f64Const(0);
        c.f64Ge();
        c.localGet(Y);
        c.f64Const(99);
        c.f64Le();
        c.i32And();
        c.ifVoid();
        c.localGet(Y);
        c.f64Const(1900);
        c.f64Add();
        c.localSet(Y);
        c.end();

        // ym = y + floor(mo/12); mn = mo - floor(mo/12)*12 (0..11).
        c.localGet(MO);
        c.f64Const(12);
        c.f64Div();
        c.f64Floor();
        c.localSet(MNF); // MNF temporarily holds floor(mo/12)
        c.localGet(Y);
        c.localGet(MNF);
        c.f64Add();
        c.localSet(YM);
        c.localGet(MO);
        c.localGet(MNF);
        c.f64Const(12);
        c.f64Mul();
        c.f64Sub();
        c.localSet(MNF); // MNF now holds mn as f64, 0..11
        c.localGet(MNF);
        c.i32TruncF64S();
        c.localSet(MN);

        // the ±1e6 MakeDay safety bound (arithmetic-domain safety for
        // daysFromCivilHelper's own i32 math at extreme ym — CONFIRMED
        // unobservable past TimeClip, CP1 §(e) Class 2 / §(h) D-2: kept
        // for safety only, never for a distinguishable Node-matching
        // value).
        c.localGet(YM);
        c.f64Abs();
        c.f64Const(1000000);
        c.f64Gt();
        c.ifVoid();
        c.f64Const(NaN);
        c.return_();
        c.end();
        c.localGet(YM);
        c.i32TruncF64S();
        c.localSet(YM32);

        // days_from_civil(ym, mn+1, DAY=1) — the C's own fixed-day-1
        // call — then add (d - 1.0) in F64 domain (see this helper's
        // own header comment: `d` is unbounded, `daysFromCivilHelper`'s
        // i32 domain is not).
        c.localGet(YM32);
        c.localGet(MN);
        c.i32Const(1);
        c.i32Add();
        c.i32Const(1);
        c.call(this.daysFromCivilHelper());
        c.localSet(DAYSBASE);
        c.localGet(DAYSBASE);
        c.f64ConvertI32S();
        c.localGet(D);
        c.f64Const(1);
        c.f64Sub();
        c.f64Add();
        c.localSet(DAYSF);

        // t = days*86400000 + h*3600000 + mi*60000 + s*1000 + ms.
        c.localGet(DAYSF);
        c.f64Const(86400000);
        c.f64Mul();
        c.localGet(H);
        c.f64Const(3600000);
        c.f64Mul();
        c.f64Add();
        c.localGet(MI);
        c.f64Const(60000);
        c.f64Mul();
        c.f64Add();
        c.localGet(S);
        c.f64Const(1000);
        c.f64Mul();
        c.f64Add();
        c.localGet(MS);
        c.f64Add();
        c.localSet(T);

        // TimeClip.
        c.localGet(T);
        c.f64Abs();
        c.f64Const(8640000000000000);
        c.f64Gt();
        c.ifVoid();
        c.f64Const(NaN);
        c.return_();
        c.end();

        // normalize -0 -> +0 (TimeClip's own rule).
        c.localGet(T);
        c.f64Const(0);
        c.f64Eq();
        c.ifResult(F64);
        c.f64Const(0);
        c.else_();
        c.localGet(T);
        c.end();
        this.mb.setBody(idx, locals, c.bytes());
      },
    );
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    pushIsNonFinite: (typeof dateUtcPart)["pushIsNonFinite"];
    utcHelper: (typeof dateUtcPart)["utcHelper"];
  }
}
