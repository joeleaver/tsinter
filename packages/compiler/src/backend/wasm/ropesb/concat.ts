/* Ropes part: concatenation: %w.str.flatCat (two flat arrays, with the
 * length check) and %w.str.cat (the VALUE `a + b`: a flat copy, or a
 * node with short-tail merging).
 *
 * Installed on Ropes.prototype by installPart (ropes.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { CONS_MIN_LENGTH, TAIL_MERGE_MAX, MAX_STRING_LENGTH, EQ_REF, L, R } from "./layout.js";
import type { Ropes } from "../ropes.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const ropesConcatPart = {
  /** %w.str.flatCat ($chars, $chars) → $chars — a concatenation read
   * flat on the spot (one copy, no node), with cat's length limit: one
   * past MAX_STRING_LENGTH sets the pending RangeError and answers a
   * dummy (the caller checks). */
  flatCat(): number {
    return this.cached("flatCat", () => {
      const sr = this.strRef(true);
      const idx = this.mb.declareFunc(this.mb.funcType([sr, sr], [sr]), "%w.str.flatCat");
      const c = new Code();
      c.localGet(0);
      c.arrayLen();
      c.localGet(1);
      c.arrayLen();
      c.i32Add();
      c.i32Const(MAX_STRING_LENGTH);
      c.i32GtU();
      c.ifVoid();
      c.call(this.tooLong());
      c.localGet(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(this.flatConcat());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.str.cat (ref null eq, ref null eq) → (ref null eq) — the VALUE
   * concatenation `a + b`: an empty operand answers the other; a result
   * under CONS_MIN_LENGTH is a flat copy; one past MAX_STRING_LENGTH
   * sets the pending RangeError and answers a dummy (the caller checks);
   * otherwise a node, with short-tail merging. A null operand traps, as
   * the flat concat's array.len did. */
  cat(): number {
    return this.cached("cat", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([EQ_REF, EQ_REF], [EQ_REF]), "%w.str.cat");
      const A = 0;
      const B = 1;
      const LA = 2;
      const LB = 3;
      const N = 4;
      const AR = 5; // (ref null $rope)
      const T = 6; // eqref: the left node's right child
      const locals: ValType[] = [I32, I32, I32, { kind: "ref", nullable: true, typeIndex: this.ropeType }, EQ_REF];
      const c = new Code();
      // Fast path, two flat operands with a short result (most template
      // and message pieces): the flat copy, no calls but the copy's.
      c.localGet(A);
      c.refTest(this.strType);
      c.localGet(B);
      c.refTest(this.strType);
      c.i32And();
      c.ifVoid();
      c.localGet(A);
      c.castChars(this.strType, false);
      c.arrayLen();
      c.localGet(B);
      c.castChars(this.strType, false);
      c.arrayLen();
      c.i32Add();
      c.i32Const(CONS_MIN_LENGTH);
      c.i32LtU();
      c.ifVoid();
      c.localGet(A);
      c.castChars(this.strType, false);
      c.localGet(B);
      c.castChars(this.strType, false);
      c.call(this.flatConcat());
      c.return_();
      c.end();
      c.end();
      c.localGet(A);
      c.call(this.len());
      c.localSet(LA);
      c.localGet(B);
      c.call(this.len());
      c.localTee(LB);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(A);
      c.return_();
      c.end();
      c.localGet(LA);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(B);
      c.return_();
      c.end();
      c.localGet(LA);
      c.localGet(LB);
      c.i32Add();
      c.localTee(N);
      c.i32Const(MAX_STRING_LENGTH);
      c.i32GtU();
      c.ifVoid();
      c.call(this.tooLong());
      c.localGet(A);
      c.return_();
      c.end();
      c.localGet(N);
      c.i32Const(CONS_MIN_LENGTH);
      c.i32LtU();
      c.ifVoid();
      c.localGet(A);
      c.call(this.flat());
      c.localGet(B);
      c.call(this.flat());
      c.call(this.flatConcat());
      c.return_();
      c.end();
      // A flattened node stands for its cached array.
      const unwrap = (x: number): void => {
        c.localGet(x);
        c.refTest(this.ropeType);
        c.ifVoid();
        c.localGet(x);
        c.refCast(this.ropeType);
        c.structGet(this.ropeType, R);
        c.refIsNull();
        c.ifVoid();
        c.localGet(x);
        c.refCast(this.ropeType);
        c.structGet(this.ropeType, L);
        c.localSet(x);
        c.end();
        c.end();
      };
      unwrap(A);
      unwrap(B);
      // Short-tail merging: B flat and short, A a node whose right child
      // is flat and short together with B.
      c.localGet(B);
      c.refTest(this.strType);
      c.localGet(LB);
      c.i32Const(TAIL_MERGE_MAX);
      c.i32LeU();
      c.i32And();
      c.localGet(A);
      c.refTest(this.ropeType);
      c.i32And();
      c.ifVoid();
      {
        c.localGet(A);
        c.refCast(this.ropeType);
        c.localTee(AR);
        c.structGet(this.ropeType, R);
        c.localTee(T);
        c.refTest(this.strType);
        c.ifVoid();
        {
          c.localGet(T);
          c.castChars(this.strType, false);
          c.arrayLen();
          c.localGet(LB);
          c.i32Add();
          c.i32Const(TAIL_MERGE_MAX);
          c.i32LeU();
          c.ifVoid();
          c.localGet(N);
          c.localGet(AR);
          c.structGet(this.ropeType, L);
          c.localGet(T);
          c.castChars(this.strType, false);
          c.localGet(B);
          c.castChars(this.strType, false);
          c.call(this.flatConcat());
          c.structNew(this.ropeType);
          c.return_();
          c.end();
        }
        c.end();
      }
      c.end();
      // Short-head merging, the mirror image (prepends: `s = x + s`).
      c.localGet(A);
      c.refTest(this.strType);
      c.localGet(LA);
      c.i32Const(TAIL_MERGE_MAX);
      c.i32LeU();
      c.i32And();
      c.localGet(B);
      c.refTest(this.ropeType);
      c.i32And();
      c.ifVoid();
      {
        c.localGet(B);
        c.refCast(this.ropeType);
        c.localTee(AR);
        c.structGet(this.ropeType, L);
        c.localTee(T);
        c.refTest(this.strType);
        c.ifVoid();
        {
          c.localGet(T);
          c.castChars(this.strType, false);
          c.arrayLen();
          c.localGet(LA);
          c.i32Add();
          c.i32Const(TAIL_MERGE_MAX);
          c.i32LeU();
          c.ifVoid();
          c.localGet(N);
          c.localGet(A);
          c.castChars(this.strType, false);
          c.localGet(T);
          c.castChars(this.strType, false);
          c.call(this.flatConcat());
          c.localGet(AR);
          c.structGet(this.ropeType, R);
          c.structNew(this.ropeType);
          c.return_();
          c.end();
        }
        c.end();
      }
      c.end();
      c.localGet(N);
      c.localGet(A);
      c.localGet(B);
      c.structNew(this.ropeType);
      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },
} satisfies ThisType<Ropes> & PartMethods;

declare module "../ropes.js" {
  interface Ropes {
    flatCat: (typeof ropesConcatPart)["flatCat"];
    cat: (typeof ropesConcatPart)["cat"];
  }
}
