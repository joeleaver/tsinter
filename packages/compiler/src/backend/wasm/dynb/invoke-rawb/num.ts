/* invokeRaw's NUM arm (dynb/invoke-raw.ts runs it after str.ts). */
import { F64 } from "../../module.js";
import { DK, DYN_KIND, DYN_NUM } from "../layout.js";
import { NUM_METHODS } from "../names.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeFrame } from "./frame.js";

/** NUM: the Number.prototype methods. */
export function emitNumArm(this: DynBuilder, f: InvokeFrame): void {
  const { method, dynT, c, K, F0, F1, M, J, argAt, throwUnsupported } = f;
  // Number.prototype (increment 21 stage B, gate 2/review round 1):
  // toString (base-10 fast path via f64ToStr; an EXPLICIT non-10
  // radix FENCES loudly rather than silently answering the base-10
  // text — SB2: fractional-radix formatting is V8-internals
  // (DoubleToRadixCString) with zero measured corpus need, and a
  // wrong-base digit string is exactly the "silently wrong" shape
  // the project's absolute rule forbids) and toFixed (2084/761/
  // 765's measured need, ECMA-262 Number::toFixed ported to
  // %w.dyn.toFixed). A name Number.prototype (or Boolean's) declares
  // and this lane has no form for stops by name; one it does not
  // declare falls through to `throwNotFn()` at invokeRaw's end,
  // Node's own answer for a missing method.
  if (method === "toExponential" || method === "toLocaleString") this.arm(c, K, [DK.NUM], () => throwUnsupported("Number"));
  if (method === "toLocaleString") this.arm(c, K, [DK.BOOL], () => throwUnsupported("Boolean"));
  if (NUM_METHODS.has(method)) {
    this.arm(c, K, [DK.NUM], () => {
      if (method === "toFixed") {
        // The RECEIVER is already NUM-kind (this arm's own guard);
        // the DIGITS argument gets the full ToNumber conversion
        // (SB4, review round 1: `(5).toFixed("2")` → "5.00",
        // oracle-measured — a bare DYN_NUM read on a non-NUM
        // argument would read the union's OTHER field, garbage).
        this.boxStr(c, (x) => {
          x.localGet(0);
          x.structGet(dynT, DYN_NUM);
          argAt(0);
          x.call(this.deps.jsToNumber());
          x.call(this.deps.toFixed());
        });
        return;
      }
      if (method === "toPrecision") {
        // p undefined -> f64ToStr(x) (`(5).toPrecision()` = "5"),
        // the SAME rule the placeholder-call site's own toPrecision
        // branch applies (D4-ii, INC-25 P4); else ToNumber(p) then
        // the shared helper.
        argAt(0);
        c.localTee(M);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.ifResult(this.dynRef());
        this.boxStr(c, (x) => {
          x.localGet(0);
          x.structGet(dynT, DYN_NUM);
          x.call(this.deps.f64ToStr());
        });
        c.else_();
        this.boxStr(c, (x) => {
          x.localGet(0);
          x.structGet(dynT, DYN_NUM);
          x.localGet(M);
          x.call(this.deps.jsToNumber());
          x.call(this.deps.toPrecision());
        });
        c.end();
        return;
      }
      // toString (D4-iii, INC-25 P4): an ABSENT radix defaults to
      // 10 BEFORE any ToNumber coercion (ECMA-262's own default
      // parameter, not `ToNumber(undefined)` which would be NaN) —
      // f64ToStr directly. Otherwise ToNumber + ToIntegerOrInfinity
      // the radix ONCE; a coerced value of exactly 10 (however
      // spelled — `"10"`, `10.0`, the receiver's own fast path)
      // ALSO takes the f64ToStr route, matching Torque's
      // Number.prototype.toString, which never enters
      // DoubleToRadixCString for radix 10 by any spelling. Range
      // check [2,36] next; then NaN(x)->"NaN", Infinity(x)->its
      // text, ±0(x)->"0" (measured: `(-0).toString(2)` = "0" — the
      // caller's own special cases, `%w.toRadix` itself REQUIRES a
      // finite nonzero `x`); else `%w.toRadix(x, ri)`.
      argAt(0);
      c.localTee(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifVoid();
      this.boxStr(c, (x) => {
        x.localGet(0);
        x.structGet(dynT, DYN_NUM);
        x.call(this.deps.f64ToStr());
      });
      c.return_();
      c.end();
      c.localGet(M);
      c.call(this.deps.jsToNumber());
      c.localSet(F0);
      c.localGet(F0);
      c.localGet(F0);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(F0);
      c.f64Trunc();
      c.end();
      c.localSet(F0);
      c.localGet(F0);
      c.f64Const(10);
      c.f64Eq();
      c.ifVoid();
      this.boxStr(c, (x) => {
        x.localGet(0);
        x.structGet(dynT, DYN_NUM);
        x.call(this.deps.f64ToStr());
      });
      c.return_();
      c.end();
      c.localGet(F0);
      c.f64Const(2);
      c.f64Lt();
      c.localGet(F0);
      c.f64Const(36);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) =>
        this.deps.lit(x, "toString() radix argument must be between 2 and 36"),
      );
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(F0);
      c.i32TruncF64S();
      c.localSet(J);
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.localSet(F1);
      c.localGet(F1);
      c.localGet(F1);
      c.f64Ne();
      c.ifVoid();
      this.boxStr(c, (x) => this.deps.lit(x, "NaN"));
      c.return_();
      c.end();
      c.localGet(F1);
      c.i64ReinterpretF64();
      c.i64Const(0x7fffffffffffffffn);
      c.i64And();
      c.f64ReinterpretI64();
      c.f64Const(Infinity);
      c.f64Eq();
      c.ifVoid();
      this.boxStr(c, (x) => {
        x.localGet(F1);
        x.f64Const(0);
        x.f64Lt();
        x.ifResult(this.deps.strRef());
        this.deps.lit(x, "-Infinity");
        x.else_();
        this.deps.lit(x, "Infinity");
        x.end();
      });
      c.return_();
      c.end();
      c.localGet(F1);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      this.boxStr(c, (x) => this.deps.lit(x, "0"));
      c.return_();
      c.end();
      this.boxStr(c, (x) => {
        x.localGet(F1);
        x.localGet(J);
        x.call(this.deps.toRadix());
      });
    });
  }
}
