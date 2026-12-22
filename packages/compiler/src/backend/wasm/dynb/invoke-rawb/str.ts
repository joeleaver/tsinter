/* invokeRaw's STR arm (dynb/invoke-raw.ts runs it after arr.ts). */
import { emitFlatCast } from "../../stringsb/flat.js";
import { DK, DYN_KIND, DYN_REF } from "../layout.js";
import { STR_METHODS } from "../names.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeFrame } from "./frame.js";

/** STR: the String.prototype methods. */
export function emitStrArm(this: DynBuilder, f: InvokeFrame): void {
  const { method, dynT, c, K, ARGC, MSG, S, F0, F1, M, bailIfPending, throwUnsupported } = f;
  if (STR_METHODS.has(method)) {
    this.arm(c, K, [DK.STR], () => {
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localSet(S);
      if (method === "slice") {
        c.localGet(1);
        c.i32Const(0);
        c.f64Const(0);
        c.f64Const(0);
        c.f64Const(0);
        c.localGet(2);
        c.call(this.idxArg());
        c.localSet(F0);
        bailIfPending();
        // The end's undefined case IS its default here too.
        c.localGet(1);
        c.i32Const(1);
        c.localGet(S);
        c.arrayLen();
        c.f64ConvertI32U();
        c.localGet(S);
        c.arrayLen();
        c.f64ConvertI32U();
        c.f64Const(0);
        c.localGet(2);
        c.call(this.idxArg());
        c.localSet(F1);
        bailIfPending();
        this.boxStr(c, (x) => {
          x.localGet(S);
          x.localGet(F0);
          x.localGet(F1);
          x.call(this.deps.strSlice());
        });
        return;
      }
      if (method === "at") {
        // Mirrors the ARRAY "at" arm (dyn-arr-invoke.ts) exactly (idxArg's
        // relative-index resolve, negative-wraps-from-end,
        // out-of-range → undefined — lowering/surfaces/island.ts's own note: the
        // validated exit throws Node's catchable TypeError for
        // THAT case, not this op), reading a UTF-16 code UNIT
        // slice instead of an array element (1113's measured
        // need: `.at()` on a plain ASCII string — code-unit vs.
        // code-point indexing is not a distinguishable question
        // for it, and no target program exercises an astral
        // index here).
        c.localGet(1);
        c.i32Const(0);
        c.f64Const(0);
        c.f64Const(0);
        c.f64Const(0);
        c.localGet(2);
        c.call(this.idxArg());
        c.localSet(F0);
        bailIfPending();
        c.localGet(F0);
        c.f64Const(0);
        c.f64Lt();
        c.ifVoid();
        c.localGet(S);
        c.arrayLen();
        c.f64ConvertI32U();
        c.localGet(F0);
        c.f64Add();
        c.localSet(F0);
        c.end();
        c.localGet(F0);
        c.f64Const(0);
        c.f64Lt();
        c.localGet(F0);
        c.localGet(S);
        c.arrayLen();
        c.f64ConvertI32U();
        c.f64Ge();
        c.i32Or();
        c.ifVoid();
        c.globalGet(this.undefinedGlobal());
        c.return_();
        c.end();
        this.boxStr(c, (x) => {
          x.localGet(S);
          x.localGet(F0);
          x.localGet(F0);
          x.f64Const(1);
          x.f64Add();
          x.call(this.deps.strSlice());
        });
        return;
      }
      if (method === "concat") {
        throwUnsupported("String");
        return;
      }
      if (method === "charAt") {
        // Oracle-measured (unlike `.at`): NO negative wrap, and
        // out-of-range answers "" rather than undefined —
        // `"hello".charAt(-1)` and `.charAt(10)` are both "",
        // `.charAt()` (no arg, ToIntegerOrInfinity default 0) is
        // "h". `idxArg`'s own default-0 behavior on a missing/
        // undefined argument already matches this.
        c.localGet(1);
        c.i32Const(0);
        c.f64Const(0);
        c.f64Const(0);
        c.f64Const(0);
        c.localGet(2);
        c.call(this.idxArg());
        c.localSet(F0);
        bailIfPending();
        c.localGet(F0);
        c.f64Const(0);
        c.f64Lt();
        c.localGet(F0);
        c.localGet(S);
        c.arrayLen();
        c.f64ConvertI32U();
        c.f64Ge();
        c.i32Or();
        c.ifResult(this.dynRef());
        this.boxStr(c, (x) => this.deps.lit(x, ""));
        c.else_();
        this.boxStr(c, (x) => {
          x.localGet(S);
          x.localGet(F0);
          x.localGet(F0);
          x.f64Const(1);
          x.f64Add();
          x.call(this.deps.strSlice());
        });
        c.end();
        return;
      }
      if (method === "replace" || method === "replaceAll") {
        // lowering/surfaces/island.ts's ISLAND_SURFACE table declares both STRING-
        // only (`args: [STRING, STRING]`, no regex form) — the
        // island-surface call sites (1113/1114) always marshal
        // real strings; a non-STR argument is not a reachable
        // shape from that path, checked anyway (the same
        // discipline indexOf/lastIndexOf/includes use below) so a
        // future genuinely-dynamic caller fences loudly rather
        // than trapping a bad refCast.
        c.localGet(ARGC);
        c.i32Const(2);
        c.i32GeU();
        c.ifVoid();
        this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
        c.localTee(M);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Eq();
        this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(1), "arg");
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.i32And();
        c.ifVoid();
        this.boxStr(c, (x) => {
          x.localGet(S);
          x.localGet(M);
          x.structGet(dynT, DYN_REF);
          emitFlatCast(x, this.deps.strType());
          this.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(1), "arg");
          x.structGet(dynT, DYN_REF);
          emitFlatCast(x, this.deps.strType());
          x.call(this.strReplaceHelper(method === "replaceAll"));
        });
        c.return_();
        c.end();
        c.end();
        throwUnsupported("String");
        return;
      }
      // indexOf / lastIndexOf / includes: real when the needle is
      // itself a string, the loud fence otherwise (Node ToStrings
      // it; this tier has no coercion — C's exact split).
      c.localGet(ARGC);
      c.i32Const(1);
      c.i32GeU();
      c.ifVoid();
      this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
      c.localTee(M);
      if (this.deps.streamTexts()) {
        // A program that takes a Readable.from chunk for the Buffer its
        // types say searches it for a Buffer: ToString, as Node.
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.BYTES);
        c.i32Eq();
        c.ifVoid();
        this.boxStr(c, (x) => {
          x.localGet(M);
          x.call(this.toStr());
        });
        c.localSet(M);
        c.end();
        c.localGet(M);
      }
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(M);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localSet(MSG);
      // Argument 1 is the position. A STRING's is CLAMPED to
      // [0, len] rather than taken relatively — `"abcabc"
      // .indexOf("a", -2)` is 0, where the array method's -2 would
      // count from the end. Both callees below own that clamp
      // (%w.str.indexOf documents its own; `strLastIdx` mirrors
      // it), so the raw double goes straight through.
      c.localGet(1);
      c.i32Const(1);
      if (method === "lastIndexOf") {
        // ...and lastIndexOf takes ToNumber, not
        // ToIntegerOrInfinity: a missing position, an explicit
        // `undefined` and an explicit NaN all mean +∞, which the
        // clamp turns into `len` — the whole string, JS-exact.
        // (Unlike the ARRAY method in dyn-arr-invoke.ts, presence changes
        // nothing here: ToNumber(undefined) is NaN either way.)
        c.f64Const(Infinity);
        c.f64Const(Infinity);
        c.f64Const(Infinity);
      } else {
        c.f64Const(0);
        c.f64Const(0);
        c.f64Const(0);
      }
      c.localGet(2);
      c.call(this.idxArg());
      c.localSet(F0);
      bailIfPending();
      if (method === "lastIndexOf") {
        this.boxNum(c, (x) => {
          x.localGet(S);
          x.localGet(MSG);
          x.localGet(F0);
          x.call(this.strLastIdx());
        });
      } else if (method === "includes") {
        this.boxBool(c, (x) => {
          x.localGet(S);
          x.localGet(MSG);
          x.localGet(F0);
          x.call(this.deps.strIndexOf());
          x.f64Const(-1);
          x.f64Ne();
        });
      } else {
        this.boxNum(c, (x) => {
          x.localGet(S);
          x.localGet(MSG);
          x.localGet(F0);
          x.call(this.deps.strIndexOf());
        });
      }
      c.return_();
      c.end();
      c.end();
      throwUnsupported("String");
    });
  }
}
