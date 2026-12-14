/* BigBuilder part: the shifts (<< and >>), & | ^ and ~.
 *
 * Installed on BigBuilder.prototype by installPart (bigint.ts). */
import { I32, I64 } from "../module.js";
import { MAX_BITS, BIGINT_SIZE_MSG } from "./layout.js";
import type { BigBuilder } from "../bigint.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bigBitwisePart = {
  /** a << b (left 1) and a >> b (left 0): a negative count shifts the
   * other way. */
  shift(left: boolean): number {
    const B = this.bigRef();
    return this.def(left ? "shl" : "sar", [B, B], [B], [I64, I32, I64], (c) => {
      const M = 2; // |b|
      const L = 3; // 1: shift left
      const R = 4;
      // the count's direction
      this.isNeg(c, 1);
      if (left) c.i32Eqz();
      c.localSet(L);
      // a huge count (heap, or past the size limit): 0 / -1 / 0 / RangeError
      this.isSmall(c, 1);
      c.ifResult(I32);
      c.localGet(1);
      this.v(c);
      c.localTee(M);
      c.i64Const(0n);
      c.i64LtS();
      c.ifVoid();
      c.i64Const(0n);
      c.localGet(M);
      c.i64Sub();
      c.localSet(M); // MIN stays negative: huge below
      c.end();
      c.localGet(M);
      c.i64Const(MAX_BITS);
      c.i64GtU();
      c.else_();
      c.i32Const(1);
      c.end();
      c.ifVoid();
      // huge: zero stays zero either way
      this.isSmall(c, 0);
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.i64Eqz();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      c.end();
      c.localGet(L);
      c.ifVoid();
      this.throwRange(c, BIGINT_SIZE_MSG);
      c.refNull(this.bigType);
      c.return_();
      c.end();
      this.isNeg(c, 0);
      c.ifResult(this.bigRef());
      c.i64Const(-1n);
      this.small(c);
      c.else_();
      c.i64Const(0n);
      this.small(c);
      c.end();
      c.return_();
      c.end();
      // |b| <= 2^30
      c.localGet(L);
      c.ifVoid();
      // fast: the shifted value round-trips
      this.isSmall(c, 0);
      c.localGet(M);
      c.i64Const(63n);
      c.i64LtU();
      c.i32And();
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.localGet(M);
      c.i64Shl();
      c.localTee(R);
      c.localGet(M);
      c.i64ShrS();
      c.localGet(0);
      this.v(c);
      c.i64Eq();
      c.ifVoid();
      c.localGet(R);
      this.small(c);
      c.return_();
      c.end();
      c.end();
      this.bitlen(c, 0);
      c.localGet(M);
      c.i64Add();
      c.i64Const(MAX_BITS);
      c.i64GtU();
      c.ifVoid();
      this.throwRange(c, BIGINT_SIZE_MSG);
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.toIa());
      c.localGet(M);
      c.i32WrapI64();
      c.call(this.c("bn_shl"));
      c.call(this.fromIa());
      c.return_();
      c.end();
      // right
      this.isSmall(c, 0);
      c.ifVoid();
      c.localGet(M);
      c.i64Const(63n);
      c.i64GtU();
      c.ifResult(I64);
      c.localGet(0);
      this.v(c);
      c.i64Const(63n);
      c.i64ShrS();
      c.else_();
      c.localGet(0);
      this.v(c);
      c.localGet(M);
      c.i64ShrS();
      c.end();
      this.small(c);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.toIa());
      c.localGet(M);
      c.i32WrapI64();
      c.call(this.c("bn_sar"));
      c.call(this.fromIa());
    });
  },

  /** a & b (0), a | b (1), a ^ b (2). */
  bitop(op: 0 | 1 | 2): number {
    const B = this.bigRef();
    return this.def(`bitop${op}`, [B, B], [B], [], (c) => {
      this.bothSmall(c, 0, 1);
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.localGet(1);
      this.v(c);
      if (op === 0) c.i64And();
      else if (op === 1) c.i64Or();
      else c.i64Xor();
      this.small(c);
      c.return_();
      c.end();
      this.slow2(c, "bn_bitop", (c2) => c2.i32Const(op));
    });
  },

  /** ~a. */
  not(): number {
    const B = this.bigRef();
    return this.def("not", [B], [B], [], (c) => {
      this.isSmall(c, 0);
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.i64Const(-1n);
      c.i64Xor();
      this.small(c);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.toIa());
      c.call(this.c("bn_not"));
      c.call(this.fromIa());
    });
  },
} satisfies ThisType<BigBuilder> & PartMethods;

declare module "../bigint.js" {
  interface BigBuilder {
    shift: (typeof bigBitwisePart)["shift"];
    bitop: (typeof bigBitwisePart)["bitop"];
    not: (typeof bigBitwisePart)["not"];
  }
}
