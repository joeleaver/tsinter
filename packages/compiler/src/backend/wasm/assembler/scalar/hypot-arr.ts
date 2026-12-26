/* Assembler part: Math.hypot over a number[] (math.hypotArr).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { BUF, LEN } from "../../vec/layout.js";
import { UNDEF_F64_BITS } from "../../undef.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import type { VecInfo } from "../../arrays.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const hypotArrPart = {
  /** %w.hypotArr(xs: number[]) → f64 — V8 13.6 src/builtins/math.tq
   * MathHypot of the array's elements, for any length (emitHypot, math.ts,
   * is the same function at a fixed argument count).
   *
   * V8 has a fast path for up to three values. From two values on it answers
   * what the general path does, bit for bit: the Kahan sum starts at 0 with
   * no compensation, so its first two steps give p0 + p1 (p = (v / max)^2),
   * and its third p0 + p1 + (p2 - ((p0 + p1) - p0 - p1)), the fast path's
   * own expression; both answer Infinity before NaN before 0. So only one
   * value (its absolute value, a NaN's payload included) and none (0) stand
   * apart. An undefined element is ToNumber'd, to the ordinary NaN. */
  hypotArrHelper(vec: VecInfo): number {
    if (this.hypotArrFunc !== null) return this.hypotArrFunc;
    const vecRef = this.vecs.vecRef(vec);
    const idx = this.mb.declareFunc(this.mb.funcType([vecRef], [F64]), "%w.hypotArr");
    this.hypotArrFunc = idx;
    const c = new Code();
    const XS = 0, N = 1, I = 2, NAN = 3, V = 4, MAX = 5, SUM = 6, COMP = 7, NEXT = 8;
    /** V = |xs[I]| */
    const loadAbs = (): void => {
      c.localGet(XS);
      c.structGet(vec.struct, BUF);
      c.localGet(I);
      this.vecs.emitElemRead(c, vec);
      c.f64Abs();
      c.localSet(V);
    };
    /** for (I = 0; I < N; I++) body() */
    const forEach = (body: () => void): void => {
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      body();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
    };
    /** if (the i32 on the stack) return answer() */
    const returnIf = (answer: () => void): void => {
      c.ifVoid();
      answer();
      c.return_();
      c.end();
    };
    c.localGet(XS);
    c.structGet(vec.struct, LEN);
    c.localTee(N);
    c.i32Eqz();
    returnIf(() => c.f64Const(0));
    c.localGet(N);
    c.i32Const(1);
    c.i32Eq();
    returnIf(() => {
      c.localGet(XS);
      c.structGet(vec.struct, BUF);
      c.i32Const(0);
      this.vecs.emitElemRead(c, vec);
      c.localTee(V);
      c.i64ReinterpretF64();
      c.i64Const(UNDEF_F64_BITS);
      c.i64Eq();
      returnIf(() => c.f64Const(CANONICAL_NAN));
      c.localGet(V);
      c.f64Abs();
    });
    // the largest value, NaNs kept out of it
    forEach(() => {
      loadAbs();
      c.localGet(V);
      c.localGet(V);
      c.f64Ne();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(NAN);
      c.else_();
      c.localGet(V);
      c.localGet(MAX);
      c.f64Max();
      c.localSet(MAX);
      c.end();
    });
    c.localGet(MAX);
    c.f64Const(Infinity);
    c.f64Eq();
    returnIf(() => c.f64Const(Infinity));
    c.localGet(NAN);
    returnIf(() => c.f64Const(CANONICAL_NAN));
    c.localGet(MAX);
    c.f64Const(0);
    c.f64Eq();
    returnIf(() => c.f64Const(0));
    // the Kahan sum of (v / max)^2, in argument order
    forEach(() => {
      loadAbs();
      c.localGet(V);
      c.localGet(MAX);
      c.f64Div();
      c.localSet(V);
      // V = v * v - COMP
      c.localGet(V);
      c.localGet(V);
      c.f64Mul();
      c.localGet(COMP);
      c.f64Sub();
      c.localSet(V);
      c.localGet(SUM);
      c.localGet(V);
      c.f64Add();
      c.localSet(NEXT);
      // COMP = (NEXT - SUM) - V
      c.localGet(NEXT);
      c.localGet(SUM);
      c.f64Sub();
      c.localGet(V);
      c.f64Sub();
      c.localSet(COMP);
      c.localGet(NEXT);
      c.localSet(SUM);
    });
    c.localGet(SUM);
    c.f64Sqrt();
    c.localGet(MAX);
    c.f64Mul();
    this.mb.setBody(idx, [I32, I32, I32, F64, F64, F64, F64, F64], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    hypotArrHelper: (typeof hypotArrPart)["hypotArrHelper"];
  }
}
