/* FetchBuilder part: AbortSignal: its listeners, abort, AbortSignal.timeout's
 * timer, and AbortSignal.abort().
 *
 * Installed on FetchBuilder.prototype by installPart (fetch.ts). */
import { A, Fn, type X } from "../asm.js";
import { DK, DYN_NUM } from "../dynb/layout.js";
import { F64, I32 } from "../module.js";
import { OP_ABORT } from "./abi.js";
import { TAG_SIGNAL, R_H, R_STATE, G_ABORTED, G_REASON, G_LIS, G_LISN } from "./layout.js";
import type { FetchBuilder } from "../fetch.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fetchSignalPart = {
  /* ── AbortSignal ───────────────────────────────────────────────────── */

  /** `(sig, req)` — the signal will abort req. */
  sigListenFn(): number {
    return this.fn("sigListen", [this.ref(this.sigT()), this.ref(this.reqT())], [], (f, $) => {
      const GT = this.sigT();
      const AT = this.reqArrT();
      const NEW = f.local(this.ref(AT));
      const N = f.local(I32);
      $.put(N, $.get(GT, G_LISN, $.l(0)));
      $.if($.orElse($.isNull($.get(GT, G_LIS, $.l(0))), $.geU($.l(N), $.alen($.get(GT, G_LIS, $.l(0))))), () => {
        $.put(NEW, $.anew(AT, $.add($.shl($.l(N), $.i(1)), $.i(4))));
        $.if($.notNull($.get(GT, G_LIS, $.l(0))), () => {
          $.do($.l(NEW), $.i(0), $.get(GT, G_LIS, $.l(0)), $.i(0), $.l(N));
          $.c.arrayCopy(AT, AT);
        });
        $.set(GT, G_LIS, $.l(0), $.l(NEW));
      });
      $.aset(AT, $.get(GT, G_LIS, $.l(0)), $.l(N), $.l(1));
      $.set(GT, G_LISN, $.l(0), $.add($.l(N), $.i(1)));
    });
  },

  /** `(sig, reason)` — abort: every request still running is aborted at
   * the host and rejects with the reason, fetch() before its head and the
   * body readers after it. */
  sigAbortFn(): number {
    return this.fn("sigAbort", [this.ref(this.sigT()), this.errRef], [], (f, $) => {
      const GT = this.sigT();
      const RT = this.reqT();
      const I = f.local(I32);
      const REQ = f.local(this.ref(RT));
      $.if($.get(GT, G_ABORTED, $.l(0)), () => $.ret());
      $.set(GT, G_ABORTED, $.l(0), $.i(1));
      $.set(GT, G_REASON, $.l(0), $.l(1));
      $.for(I, $.i(0), $.get(GT, G_LISN, $.l(0)), () => {
        $.put(REQ, $.aget(this.reqArrT(), $.get(GT, G_LIS, $.l(0)), $.l(I)));
        $.if($.ne($.get(RT, R_STATE, $.l(REQ)), $.i(2)), () => {
          // A module without fetch() has no request to abort (no listener
          // was ever added), so it carries no ABORT and no import.
          const fc = this.deps.fetchCallFunc();
          if (fc !== null) $.drop($.call(fc, $.i(OP_ABORT), $.i(0), $.i(0), $.get(RT, R_H, $.l(REQ)), $.i(0)));
          $.run(this.failFn(), $.l(REQ), $.l(1));
        });
      });
      $.set(GT, G_LISN, $.l(0), $.i(0));
      $.set(GT, G_LIS, $.l(0), $.nul(this.reqArrT()));
    });
  },

  /** The timer callback: `(clos)`. */
  sigTimerFn(): number {
    const pair = this.deps.voidClos();
    const hit = this.fns.get("sigTimer");
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(pair.fn, "%w.fetch.sigTimer");
    this.fns.set("sigTimer", idx);
    const f = new Fn(1);
    const $ = new A(f);
    $.run(
      this.sigAbortFn(),
      $.get(this.sigClosT(), 1, $.cast(this.sigClosT(), $.l(0))),
      $.call(this.deps.domexNew(), this.boxStr($, this.lit($, "The operation was aborted due to timeout")), this.boxStr($, this.lit($, "TimeoutError"))),
    );
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  },

  newSig($: A): X {
    return $.new_(this.sigT(), $.i(0), $.nul(this.deps.errT()), $.nul(this.reqArrT()), $.i(0), $.i(0), $.i(0));
  },

  /** `%w.fetch.timeout(delay) -> dyn` — AbortSignal.timeout(delay):
   * validateUint32(delay, 'delay'), then an unref'd timer that aborts the
   * signal with a TimeoutError DOMException. */
  timeoutFn(): number {
    return this.fn("timeout", [this.dynRef], [this.dynRef], (f, $) => {
      const D = f.local(F64);
      const SIG = f.local(this.ref(this.sigT()));
      const dyn = this.dyn;
      $.if($.not(this.isKind($, $.l(0), DK.NUM)), () => {
        this.throwErr(
          $,
          "%TypeError",
          "TypeError",
          this.cat($, this.lit($, 'The "delay" argument must be of type number. Received '), $.call(dyn.specificType(), $.l(0))),
          "ERR_INVALID_ARG_TYPE",
        );
        $.ret($.nul(dyn.dynT()));
      });
      $.put(D, $.get(dyn.dynT(), DYN_NUM, $.l(0)));
      // Number.isInteger: finite and equal to its truncation.
      $.if($.not($.raw((c) => {
        c.localGet(D);
        c.localGet(D);
        c.f64Trunc();
        c.f64Eq();
        c.localGet(D);
        c.f64Abs();
        c.f64Const(Infinity);
        c.f64Ne();
        c.i32And();
      })), () => {
        this.throwErr(
          $,
          "%RangeError",
          "RangeError",
          this.cat($, this.lit($, 'The value of "delay" is out of range. It must be an integer. Received '), $.call(this.deps.numReceived(), $.l(D))),
          "ERR_OUT_OF_RANGE",
        );
        $.ret($.nul(dyn.dynT()));
      });
      $.if($.either($.dlt($.l(D), $.d(0)), $.dgt($.l(D), $.d(4294967295))), () => {
        this.throwErr(
          $,
          "%RangeError",
          "RangeError",
          this.cat($, this.lit($, 'The value of "delay" is out of range. It must be >= 0 && <= 4294967295. Received '), $.call(this.deps.numReceived(), $.l(D))),
          "ERR_OUT_OF_RANGE",
        );
        $.ret($.nul(dyn.dynT()));
      });
      $.put(SIG, this.newSig($));
      const fn = this.sigTimerFn();
      this.mb.declareFuncRef(fn);
      $.drop(
        $.call(
          this.deps.unrefTimer(),
          $.call(
            this.deps.setTimeoutHandle(),
            $.raw((c) => {
              c.refFunc(fn);
              c.localGet(SIG);
              c.structNew(this.sigClosT());
            }),
            $.l(D),
          ),
        ),
      );
      $.do(this.boxHandle($, TAG_SIGNAL, $.l(SIG)));
    });
  },

  /** `%w.fetch.abortNow() -> dyn` — AbortSignal.abort(): already aborted,
   * its reason an AbortError DOMException. */
  abortNowFn(): number {
    return this.fn("abortNow", [], [this.dynRef], (f, $) => {
      const SIG = f.local(this.ref(this.sigT()));
      $.put(SIG, this.newSig($));
      $.run(
        this.sigAbortFn(),
        $.l(SIG),
        $.call(this.deps.domexNew(), this.boxStr($, this.lit($, "This operation was aborted")), this.boxStr($, this.lit($, "AbortError"))),
      );
      $.do(this.boxHandle($, TAG_SIGNAL, $.l(SIG)));
    });
  },
} satisfies ThisType<FetchBuilder> & PartMethods;

declare module "../fetch.js" {
  interface FetchBuilder {
    sigListenFn: (typeof fetchSignalPart)["sigListenFn"];
    sigAbortFn: (typeof fetchSignalPart)["sigAbortFn"];
    sigTimerFn: (typeof fetchSignalPart)["sigTimerFn"];
    newSig: (typeof fetchSignalPart)["newSig"];
    timeoutFn: (typeof fetchSignalPart)["timeoutFn"];
    abortNowFn: (typeof fetchSignalPart)["abortNowFn"];
  }
}
