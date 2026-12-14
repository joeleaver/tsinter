/* DateBuilder part: the host zone through tzCall: its offset at an
 * instant, Date#getTimezoneOffset, a local time to UTC, and the trap
 * for an answer outside tzCall's contract.
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import { Code } from "../code.js";
import { TZ_OP_OFFSET } from "../abi.js";
import { F64 } from "../module.js";
import { MAX_TIME_BEFORE_UTC_MS } from "./limits.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateZonePart = {
  /** The named trap for a tzCall answer outside its contract (abi.ts). */
  emitTzHostFailure(c: Code): void {
    this.deps.namedTrap(c, "tzCall: host failure");
    c.unreachable();
  },

  /** `%w.date.zoneOffset(t) -> f64` — the host zone's offset (local -
   * UTC, milliseconds) at the UTC instant `t`, through `tzCall` OFFSET
   * (abi.ts). `t` is clamped into TimeClip's range first: the host is only
   * ever asked about an instant its own Date can represent, and the
   * clamped query differs only where a zone transition falls within a day
   * of ±8.64e15 (SEMANTICS.md S113). An answer that is not an integer of
   * magnitude below one day (NaN and the infinities included) is the named
   * trap "tzCall: host failure" — never a NaN or far-off date. */
  zoneOffsetHelper(): number {
    return this.cached("zoneOffset", [F64], [F64], (idx) => {
      const c = new Code();
      const T = 0, V = 1;
      c.i32Const(TZ_OP_OFFSET);
      c.localGet(T);
      c.f64Const(-8640000000000000);
      c.f64Max();
      c.f64Const(8640000000000000);
      c.f64Min();
      c.i32Const(0);
      c.i32Const(0);
      c.call(this.deps.tzCall()!);
      c.localSet(V);
      c.localGet(V);
      c.localGet(V);
      c.f64Trunc();
      c.f64Sub();
      c.f64Const(0);
      c.f64Ne();
      c.localGet(V);
      c.f64Abs();
      c.f64Const(86400000);
      c.f64Ge();
      c.i32Or();
      c.ifVoid();
      this.deps.namedTrap(c, "tzCall: host failure");
      c.unreachable();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [F64], c.bytes());
    });
  },

  /** `%w.date.tzOffsetMin(t) -> f64` — Date#getTimezoneOffset of the
   * instant t: V8's DateCache::TimezoneOffset, (t - local) / msPerMinute
   * as an integer division (truncating toward zero, never -0); NaN for an
   * invalid date. The offset is the host zone's (tzCall OFFSET). */
  tzOffsetMinHelper(): number {
    return this.cached("tzOffsetMin", [F64], [F64], (idx) => {
      const c = new Code();
      const T = 0;
      c.localGet(T);
      c.localGet(T);
      c.f64Ne(); // NaN
      c.localGet(T);
      c.f64Abs();
      c.f64Const(8.64e15);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      c.f64Const(NaN);
      c.return_();
      c.end();
      c.localGet(T);
      c.call(this.zoneOffsetHelper());
      c.f64Neg();
      c.f64Const(60000);
      c.f64Div();
      c.f64Trunc();
      c.f64Const(0);
      c.f64Add(); // -0 + 0 is +0: V8's int has no -0
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.date.localToUtc(local) -> f64` — V8's ParseDateTimeString local
   * arm: NaN outside ±kMaxTimeBeforeUTCInMs, else DateCache::ToUTC — the
   * local time minus ICU's offset with UCAL_TZ_LOCAL_FORMER for both a
   * skipped and a repeated local time (V8's ICUTimezoneCache::
   * LocalTimeOffset). FORMER means: a local time inside a transition's
   * gap or overlap takes the offset in force BEFORE the transition, so a
   * local time L takes the later offset exactly when L - max(before,
   * after) is at or past the transition instant. With `before` and
   * `after` sampled a day either side of L, that is one more question:
   * the offset at L - max(before, after). The caller TimeClips. */
  localToUtcHelper(): number {
    return this.cached("localToUtc", [F64], [F64], (idx) => {
      const c = new Code();
      const L = 0, M = 1;
      c.localGet(L);
      c.f64Abs();
      c.f64Const(MAX_TIME_BEFORE_UTC_MS);
      c.f64Gt();
      c.ifVoid();
      c.f64Const(NaN);
      c.return_();
      c.end();
      c.localGet(L);
      c.f64Const(86400000);
      c.f64Sub();
      c.call(this.zoneOffsetHelper());
      c.localGet(L);
      c.f64Const(86400000);
      c.f64Add();
      c.call(this.zoneOffsetHelper());
      c.f64Max();
      c.localSet(M);
      c.localGet(L);
      c.localGet(L);
      c.localGet(M);
      c.f64Sub();
      c.call(this.zoneOffsetHelper());
      c.f64Sub();
      this.mb.setBody(idx, [F64], c.bytes());
    });
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    emitTzHostFailure: (typeof dateZonePart)["emitTzHostFailure"];
    zoneOffsetHelper: (typeof dateZonePart)["zoneOffsetHelper"];
    tzOffsetMinHelper: (typeof dateZonePart)["tzOffsetMinHelper"];
    localToUtcHelper: (typeof dateZonePart)["localToUtcHelper"];
  }
}
