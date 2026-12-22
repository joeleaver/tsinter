/* VecBuilder part: element equality (=== and SameValueZero), and
 * indexOf and includes.
 *
 * Installed on VecBuilder.prototype by installPart (arrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { UNDEF_F64_BITS } from "../undef.js";
import { emitVecRead } from "../dyn-array.js";
import { LEN, BUF } from "./layout.js";
import type { VecBuilder, VecInfo } from "../arrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const vecSearchPart = {
  /** Pushes elem-equality of (a: elemVal, b: elemVal) from locals — ===
   * for indexOf, SameValueZero for includes (NaN equals NaN). `fnIdent`:
   * the elements are functions, and this `(eqref) → eqref` answers the one
   * under an adapter. `same`: reference elements that this `(ref, ref) →
   * i32` compares. */
  emitElemEq(c: Code, v: VecInfo, A: number, B: number, sameValueZero: boolean, fnIdent?: number, same?: number): void {
    switch (v.elemKind) {
      case "f64":
        if (this.deps.undefSlots === true) {
          // Unit U: undefined (the signaling-NaN pattern) equals only
          // undefined — and, for SameValueZero, is not "a NaN".
          const isU = (L: number): void => {
            c.localGet(L);
            c.i64ReinterpretF64();
            c.i64Const(UNDEF_F64_BITS);
            c.i64Eq();
          };
          isU(A);
          isU(B);
          c.i32And();
          isU(A);
          isU(B);
          c.i32Or();
          c.i32Eqz();
          c.localGet(A);
          c.localGet(B);
          c.f64Eq();
          if (sameValueZero) {
            c.localGet(A);
            c.localGet(A);
            c.f64Ne();
            c.localGet(B);
            c.localGet(B);
            c.f64Ne();
            c.i32And();
            c.i32Or();
          }
          c.i32And();
          c.i32Or();
          return;
        }
        c.localGet(A);
        c.localGet(B);
        c.f64Eq();
        if (sameValueZero) {
          c.localGet(A);
          c.localGet(A);
          c.f64Ne();
          c.localGet(B);
          c.localGet(B);
          c.f64Ne();
          c.i32And();
          c.i32Or();
        }
        return;
      case "bool":
        c.localGet(A);
        c.localGet(B);
        c.i32Eq();
        return;
      case "string":
        // An absent (null) slot is unequal to every needle — and must not
        // reach strEq, whose arrayLen would trap on it.
        c.localGet(A);
        c.refIsNull();
        c.ifResult(I32);
        if (this.deps.undefSlots === true) {
          // Unit U: an undefined element equals an undefined needle.
          c.localGet(B);
          c.refIsNull();
        } else {
          c.i32Const(0);
        }
        c.else_();
        c.localGet(A);
        this.deps.flat(c);
        c.localGet(B);
        this.deps.flat(c);
        c.call(this.deps.strEq());
        c.end();
        return;
      case "ref":
        if (v.key === "vec(bigint)" && this.deps.bigEq !== undefined) {
          // by value; an absent (null) slot equals only another
          c.localGet(A);
          c.refIsNull();
          c.localGet(B);
          c.refIsNull();
          c.i32Or();
          c.ifResult(I32);
          c.localGet(A);
          c.localGet(B);
          c.refEq();
          c.else_();
          c.localGet(A);
          c.localGet(B);
          c.call(this.deps.bigEq());
          c.end();
          return;
        }
        c.localGet(A);
        if (fnIdent !== undefined) c.call(fnIdent);
        c.localGet(B);
        if (fnIdent !== undefined) c.call(fnIdent);
        if (same !== undefined) c.call(same);
        else c.refEq();
        return;
    }
  },

  /** %w.vec.indexOf / includes — (vec, needle, from f64) → f64/i32.
   * `from` is JS's relative fromIndex (negative = len + from, clamped).
   * `fnIdent` is emitElemEq's, for an array of functions, and `same`, for
   * one of Buffers (bytes-text.ts). */
  search(v: VecInfo, includes: boolean, fnIdent?: number, same?: number): number {
    const name = includes ? "includes" : "indexOf";
    return this.cached(`${v.key}:${name}${fnIdent === undefined ? "" : ":fn"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), v.elemVal, F64], [includes ? I32 : F64]),
        `%w.vec.${name}:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const NEEDLE = 1;
      const FROM = 2;
      const L = 3; // i32 len
      const I = 4; // i32 cursor
      const E = 5; // elem scratch
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      // start = the relative/clamped fromIndex (NaN reads as 0).
      this.emitRelIndex(c, FROM, L);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      // Raw element read: an absent slot must not trap a SEARCH — it is
      // simply unequal to any needle (the needle itself is never null).
      emitVecRead(c, v, this.deps.dynElems, includes ? "get" : "has");
      c.localSet(E);
      this.emitElemEq(c, v, E, NEEDLE, includes, fnIdent, same);
      c.ifVoid();
      if (includes) c.i32Const(1);
      else {
        c.localGet(I);
        c.f64ConvertI32S();
      }
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      if (includes) c.i32Const(0);
      else c.f64Const(-1);
      this.mb.setBody(idx, [I32, I32, v.elemVal], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<VecBuilder> & PartMethods;

declare module "../arrays.js" {
  interface VecBuilder {
    emitElemEq: (typeof vecSearchPart)["emitElemEq"];
    search: (typeof vecSearchPart)["search"];
  }
}
