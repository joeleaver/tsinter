/* StrBuilder part: cutting a string into pieces: slice and substring
 * with their index clamps, and split.
 *
 * Installed on StrBuilder.prototype by installPart (strings.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { StrBuilder } from "../strings.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const strSlicePart = {
  /** One slice() boundary out of the f64 in local X (already through
   * ToIntegerOrInfinity): negatives are relative to the end, then clamp
   * to [0, len]. Leaves the i32 on the stack; clobbers X. */
  emitSliceBoundary(c: Code, X: number, L: number): void {
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifResult(I32);
    c.localGet(X);
    c.localGet(L);
    c.f64ConvertI32S();
    c.f64Add();
    c.localSet(X); // t = x + len (-Infinity stays itself)
    c.localGet(X);
    c.f64Const(0);
    c.f64Le();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(X);
    c.i32TruncF64S();
    c.end();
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
  },

  /** %w.str.slice — (s, f64 start, f64 end) → str: relative boundaries
   * (negatives from the end), empty when they cross. Defaults (start 0,
   * end +Infinity) are the CALLER's fill, the IR convention. */
  slice(): number {
    return this.cached("slice", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64, F64], [this.strRef()]),
        "%w.str.slice",
      );
      const c = new Code();
      const S = 0, A = 1, B = 2, L = 3, F = 4, T = 5, R = 6;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, A);
      this.emitToIntInf(c, B);
      this.emitSliceBoundary(c, A, L);
      c.localSet(F);
      this.emitSliceBoundary(c, B, L);
      c.localSet(T);
      c.localGet(F);
      c.localGet(T);
      c.i32GeS();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(T);
      c.localGet(F);
      c.i32Sub();
      c.localSet(T); // count
      this.emitCopySpan(c, S, F, T, R);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  },

  /** One substring() boundary: ToIntegerOrInfinity'd X clamped ABSOLUTE
   * to [0, len] (no relative negatives — substring's contract). */
  emitAbsBoundary(c: Code, X: number, L: number): void {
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
  },

  /** %w.str.substring — (s, f64, f64) → str: slice's clamp-and-swap
   * sibling — both boundaries clamp to [0, len], then swap when crossed
   * (scr_str_substring's delegation, with the copy inlined). */
  substring(): number {
    return this.cached("substring", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64, F64], [this.strRef()]),
        "%w.str.substring",
      );
      const c = new Code();
      const S = 0, A = 1, B = 2, L = 3, F = 4, T = 5, TMP = 6, R = 7;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, A);
      this.emitToIntInf(c, B);
      this.emitAbsBoundary(c, A, L);
      c.localSet(F);
      this.emitAbsBoundary(c, B, L);
      c.localSet(T);
      c.localGet(F);
      c.localGet(T);
      c.i32GtS();
      c.ifVoid();
      c.localGet(F);
      c.localSet(TMP);
      c.localGet(T);
      c.localSet(F);
      c.localGet(TMP);
      c.localSet(T);
      c.end();
      c.localGet(T);
      c.localGet(F);
      c.i32Sub();
      c.localSet(T); // count (≥ 0 after the swap)
      this.emitCopySpan(c, S, F, T, R);
      this.mb.setBody(idx, [I32, I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  },

  /** %w.str.split — (s, sep) → vec(str), ECMA-262's string-separator
   * form, no limit: the empty separator splits per UTF-16 CODE UNIT
   * ("".split("") is []) — JS-exact, an astral char DOES yield its two
   * lone halves here (upstream's U+FFFD substitution is gone with the
   * storage that forced it); a non-empty separator keeps empty pieces at
   * the ends and between adjacent matches, and an empty subject answers
   * [""]. */
  split(): number {
    return this.cached("split", () => {
      const { info, push1 } = this.deps.vecStr();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), this.strRef()], [vecRef]),
        "%w.str.split",
      );
      const c = new Code();
      const S = 0, SEP = 1, L = 2, SL = 3, OUT = 4, I = 5, START = 6, CNT = 7, R = 8, B = 9;
      const bufRef: ValType = { kind: "ref", nullable: true, typeIndex: info.bufType };
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(SEP);
      c.arrayLen();
      c.localSet(SL);
      c.i32Const(0);
      c.i32Const(0);
      c.arrayNewDefault(info.bufType);
      c.structNew(info.struct);
      c.localSet(OUT);
      c.localGet(SL);
      c.i32Eqz();
      c.ifVoid();
      {
        // Per-unit pieces into a buffer sized up front (the count IS the
        // length), each the shared one-unit string (#299); the loop body
        // IS "".split("")'s [] for free.
        c.localGet(L);
        c.arrayNewDefault(info.bufType);
        c.localSet(B);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(L);
        c.i32GeS();
        c.brIf(1);
        c.localGet(B);
        c.localGet(I);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.strType);
        c.call(this.unit());
        c.arraySet(info.bufType);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(L);
        c.localGet(B);
        c.refAsNonNull();
        c.structNew(info.struct);
        c.return_();
      }
      c.end();
      c.i32Const(0);
      c.localSet(START);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.localGet(SL);
      c.i32Sub();
      c.i32GtS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(SEP);
      c.localGet(I);
      c.call(this.matchAt());
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(I);
      c.localGet(START);
      c.i32Sub();
      c.localSet(CNT);
      this.emitPiece(c, S, START, CNT, R);
      c.call(push1);
      c.localGet(I);
      c.localGet(SL);
      c.i32Add();
      c.localSet(START);
      c.localGet(START);
      c.localSet(I);
      c.br(1); // continue the scan loop (0 is this if)
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      c.localGet(L);
      c.localGet(START);
      c.i32Sub();
      c.localSet(CNT);
      this.emitPiece(c, S, START, CNT, R);
      c.call(push1);
      c.localGet(OUT);
      this.mb.setBody(idx, [I32, I32, vecRef, I32, I32, I32, this.strRef(), bufRef], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StrBuilder> & PartMethods;

declare module "../strings.js" {
  interface StrBuilder {
    emitSliceBoundary: (typeof strSlicePart)["emitSliceBoundary"];
    slice: (typeof strSlicePart)["slice"];
    emitAbsBoundary: (typeof strSlicePart)["emitAbsBoundary"];
    substring: (typeof strSlicePart)["substring"];
    split: (typeof strSlicePart)["split"];
  }
}
