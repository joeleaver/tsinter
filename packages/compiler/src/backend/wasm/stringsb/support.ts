/* StrBuilder part: the build-once memo of the `%w.str.*` helpers, the
 * module's string type, and the shared pieces several helpers build
 * with: ToIntegerOrInfinity of an f64 argument, a span copy into a
 * fresh array or a split piece, and the whitespace test.
 *
 * Installed on StrBuilder.prototype by installPart (strings.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { StrBuilder } from "../strings.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const strSupportPart = {
  strRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.strType };
  },

  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  },

  /** ECMA ToIntegerOrInfinity on the f64 in local X, in place: NaN → +0,
   * otherwise truncate toward zero, ±Infinity preserved. */
  emitToIntInf(c: Code, X: number): void {
    c.localGet(X);
    c.localGet(X);
    c.f64Ne(); // NaN is the only x != x
    c.ifVoid();
    c.f64Const(0);
    c.localSet(X);
    c.end();
    c.localGet(X);
    c.f64Trunc();
    c.localSet(X);
  },

  /** s[F, F+CNT) — a fresh copy, or the shared one-unit string when CNT
   * is 1 (callers only return or store the result, never write into it)
   * — onto the stack. S/F/CNT are
   * locals (CNT computed by the caller); R is a (ref null $str) scratch. */
  emitCopySpan(c: Code, S: number, F: number, CNT: number, R: number): void {
    // One unit: the shared single-character string (%w.str.unit, #299).
    c.localGet(CNT);
    c.i32Const(1);
    c.i32Eq();
    c.ifResult(this.strRef());
    c.localGet(S);
    c.localGet(F);
    c.arrayGetU(this.strType);
    c.call(this.unit());
    c.else_();
    c.localGet(CNT);
    c.arrayNewDefault(this.strType);
    c.localSet(R);
    c.localGet(R);
    c.i32Const(0);
    c.localGet(S);
    c.localGet(F);
    c.localGet(CNT);
    c.arrayCopy(this.strType, this.strType);
    c.localGet(R);
    c.end();
  },

  /** A split piece s[F, F+CNT) onto the stack: with slice views live
   * (strings unit S3, slices.ts) the cheapest VALUE — a view at 13 units
   * or more — else emitCopySpan's flat copy. */
  emitPiece(c: Code, S: number, F: number, CNT: number, R: number): void {
    const span = this.deps.span;
    if (span === undefined) {
      this.emitCopySpan(c, S, F, CNT, R);
      return;
    }
    c.localGet(S);
    c.localGet(F);
    c.localGet(CNT);
    c.call(span());
  },

  /** %w.str.isWs — (i32 unit) → i32: exact ECMA-262 WhiteSpace ∪
   * LineTerminator membership. The whole set is BMP, so unit-wise
   * membership IS code-point membership (surrogate halves are not in it). */
  isWs(): number {
    return this.cached("isWs", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.str.isWs");
      const c = new Code();
      const U = 0;
      const singles = [0x0009, 0x000a, 0x000b, 0x000c, 0x000d, 0x0020, 0x00a0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff];
      c.localGet(U);
      c.i32Const(singles[0]!);
      c.i32Eq();
      for (const k of singles.slice(1)) {
        c.localGet(U);
        c.i32Const(k);
        c.i32Eq();
        c.i32Or();
      }
      c.localGet(U);
      c.i32Const(0x2000);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0x200a);
      c.i32LeS();
      c.i32And();
      c.i32Or();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StrBuilder> & PartMethods;

declare module "../strings.js" {
  interface StrBuilder {
    strRef: (typeof strSupportPart)["strRef"];
    cached: (typeof strSupportPart)["cached"];
    emitToIntInf: (typeof strSupportPart)["emitToIntInf"];
    emitCopySpan: (typeof strSupportPart)["emitCopySpan"];
    emitPiece: (typeof strSupportPart)["emitPiece"];
    isWs: (typeof strSupportPart)["isWs"];
  }
}
