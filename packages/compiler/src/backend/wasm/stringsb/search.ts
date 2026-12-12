/* StrBuilder part: substring search: the match test at an index,
 * indexOf, endsWith and lastIndexOf.
 *
 * Installed on StrBuilder.prototype by installPart (strings.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import type { StrBuilder } from "../strings.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const strSearchPart = {
  /** %w.str.matchAt — (s, needle, i32 at) → i32: does needle occur at
   * unit index `at`? Bounds-checked (overflow-safe: compares against
   * len - at, never at + nlen). startsWith IS this helper with at 0. */
  matchAt(): number {
    return this.cached("matchAt", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef(), I32], [I32]),
        "%w.str.matchAt",
      );
      const c = new Code();
      const S = 0, N = 1, AT = 2, L = 3, NL = 4, J = 5;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(N);
      c.arrayLen();
      c.localSet(NL);
      c.localGet(AT);
      c.localGet(L);
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(NL);
      c.localGet(L);
      c.localGet(AT);
      c.i32Sub();
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(NL);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(AT);
      c.localGet(J);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localGet(N);
      c.localGet(J);
      c.arrayGetU(this.strType);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.indexOf — (s, needle, f64 from) → f64: StringIndexOf with the
   * spec's fromIndex clamp to [0, len]; the empty needle is found at the
   * clamped position itself. includes (both arg forms) is this ≠ -1 at
   * the call site, the spec's own routing. */
  indexOf(): number {
    return this.cached("indexOf", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef(), F64], [F64]),
        "%w.str.indexOf",
      );
      const c = new Code();
      const S = 0, N = 1, X = 2, L = 3, NL = 4, I = 5;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(N);
      c.arrayLen();
      c.localSet(NL);
      this.emitToIntInf(c, X);
      // I = clamp(X, 0, L)
      c.localGet(X);
      c.f64Const(0);
      c.f64Le();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifResult(I32);
      c.localGet(L);
      c.else_();
      c.localGet(X);
      c.i32TruncF64S();
      c.end();
      c.end();
      c.localSet(I);
      c.localGet(NL);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.f64ConvertI32S();
      c.return_();
      c.end();
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.localGet(NL);
      c.i32Sub();
      c.i32GtS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(N);
      c.localGet(I);
      c.call(this.matchAt());
      c.ifVoid();
      c.localGet(I);
      c.f64ConvertI32S();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.f64Const(-1);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.endsWith — (s, needle) → i32: the suffix match (matchAt at
   * len - nlen; a longer needle never matches). */
  endsWith(): number {
    return this.cached("endsWith", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef()], [I32]),
        "%w.str.endsWith",
      );
      const c = new Code();
      const S = 0, N = 1, L = 2, NL = 3;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(N);
      c.arrayLen();
      c.localSet(NL);
      c.localGet(NL);
      c.localGet(L);
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(N);
      c.localGet(L);
      c.localGet(NL);
      c.i32Sub();
      c.call(this.matchAt());
      this.mb.setBody(idx, [I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.lastIndexOf — (s, needle) → f64: the ONE-ARGUMENT form only
   * (CP1 §1 — `fromIndex` is fenced in the frontend, before any IR
   * exists: lowering/builtins/string-statics.ts's own "lastIndexOf with a fromIndex
   * argument" refusal; the position argument's ToNumber-not-
   * ToIntegerOrInfinity distinction v6 §5.4 describes is the DYN path's
   * own concern, unreachable through this static key). `matchAt` run
   * BACKWARD from len-nlen: the empty needle answers `len` (matchAt(s,
   * "", len) is vacuously true — CP1 §3.5/§12 M-6); absent or a needle
   * longer than the haystack both answer -1 because the start index goes
   * negative and the loop's own `I < 0` guard exits BEFORE ever calling
   * matchAt with it — matchAt itself has no such guard on the low end
   * (only `at > len`) and reads `s[at+j]` unconditionally, an
   * out-of-bounds GC array access that TRAPS on a negative `at`, so this
   * guard is load-bearing, not defensive. */
  lastIndexOf(): number {
    return this.cached("lastIndexOf", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef()], [F64]),
        "%w.str.lastIndexOf",
      );
      const c = new Code();
      const S = 0,
        N = 1,
        L = 2,
        NL = 3,
        I = 4;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(N);
      c.arrayLen();
      c.localSet(NL);
      c.localGet(L);
      c.localGet(NL);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(N);
      c.localGet(I);
      c.call(this.matchAt());
      c.ifVoid();
      c.localGet(I);
      c.f64ConvertI32S();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.f64Const(-1);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StrBuilder> & PartMethods;

declare module "../strings.js" {
  interface StrBuilder {
    matchAt: (typeof strSearchPart)["matchAt"];
    indexOf: (typeof strSearchPart)["indexOf"];
    endsWith: (typeof strSearchPart)["endsWith"];
    lastIndexOf: (typeof strSearchPart)["lastIndexOf"];
  }
}
