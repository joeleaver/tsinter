/* FsLaddersBuilder part: fs._toUnixTimestamp's ladder (numeric strings,
 * then finite numbers, else ERR_INVALID_ARG_TYPE).
 *
 * Installed on FsLaddersBuilder.prototype by installPart (fs-ladders.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../dynb/layout.js";
import type { FsLaddersBuilder } from "../fs-ladders.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fslTimestampPart = {
  /** fs._toUnixTimestamp(t) -> f64 (scr_fs_to_unix_timestamp, :241).
   * Order is the content (rev-29 R-12): numeric STRINGS answer their own
   * ToNumber value FIRST; then finite NUMBERS (negatives via wallClock);
   * everything else throws. */
  toUnixTimestamp(): number {
    return this.cached("toUnixTimestamp", [this.deps.dynRef()], [F64], (idx) => {
      const c = new Code();
      const T = 0; // param: the dyn time value
      const K = 1;
      const N = 2;
      const dynT = this.deps.dynT();

      c.localGet(T);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);

      // (1) STR: strToNum, then `n == n` (ToNumber's own NaN-fails gate —
      // +time == time in the C, equivalent because a value parsed BY
      // ToNumber loosely equals its own source string by construction).
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(T);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.call(this.deps.strToNum());
      c.localSet(N);
      c.localGet(N);
      c.localGet(N);
      c.f64Eq();
      c.ifVoid();
      c.localGet(N);
      c.return_();
      c.end();
      c.end();

      // (2) finite NUMBER: negative -> now()/1000; else the value itself.
      c.localGet(K);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.ifVoid();
      c.localGet(T);
      c.structGet(dynT, DYN_NUM);
      c.localSet(N);
      // isfinite(n): not NaN, not +Infinity, not -Infinity — three pure
      // comparisons on the SAME local, no buffer index/deref/call on
      // either side, so a bare i32.and is safe (path.ts's own audit rule).
      c.localGet(N);
      c.localGet(N);
      c.f64Eq();
      c.localGet(N);
      c.f64Const(Number.POSITIVE_INFINITY);
      c.f64Ne();
      c.i32And();
      c.localGet(N);
      c.f64Const(Number.NEGATIVE_INFINITY);
      c.f64Ne();
      c.i32And();
      c.ifVoid();
      c.localGet(N);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(F64);
      c.call(this.deps.wallClockFunc());
      c.f64Const(1000);
      c.f64Div();
      c.else_();
      c.localGet(N);
      c.end();
      c.return_();
      c.end();
      c.end();

      // (3) else: Node's exact throw, its own typo preserved verbatim.
      this.throwArgType(c, "time", "an instance of Date or an Time in seconds", (cc) => cc.localGet(T));
      c.f64Const(0); // placeholder — the caller's emitPendingCheck unwinds first
      this.mb.setBody(idx, [I32, F64], c.bytes());
    });
  },
} satisfies ThisType<FsLaddersBuilder> & PartMethods;

declare module "../fs-ladders.js" {
  interface FsLaddersBuilder {
    toUnixTimestamp: (typeof fslTimestampPart)["toUnixTimestamp"];
  }
}
