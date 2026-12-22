/* BigBuilder part: === by value, the order against a bigint and against
 * a double, and the conversions to and from a Number.
 *
 * Installed on BigBuilder.prototype by installPart (bigint.ts). */
import { F64, I32 } from "../module.js";
import { MAG } from "./layout.js";
import type { BigBuilder } from "../bigint.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bigComparePart = {
  /** a === b -> i32 (by value: the canonical form). Null, a slot's
   * undefined, equals only itself. */
  eq(): number {
    const B = this.bigRef();
    return this.def("eq", [B, B], [I32], [], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.localGet(1);
      c.refIsNull();
      c.i32Or();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.refEq();
      c.return_();
      c.end();
      this.isSmall(c, 0);
      c.ifVoid();
      this.isSmall(c, 1);
      c.ifResult(I32);
      c.localGet(0);
      this.v(c);
      c.localGet(1);
      this.v(c);
      c.i64Eq();
      c.else_();
      c.i32Const(0);
      c.end();
      c.return_();
      c.end();
      this.isSmall(c, 1);
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(this.bigType, MAG);
      c.localGet(1);
      c.structGet(this.bigType, MAG);
      c.call(this.c("bn_eq"));
    });
  },

  /** The order of a against b -> i32 -1/0/1, or 2 when either is null, a
   * slot's undefined (every relation is false). */
  cmp(): number {
    const B = this.bigRef();
    return this.def("cmp", [B, B], [I32], [], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.localGet(1);
      c.refIsNull();
      c.i32Or();
      c.ifVoid();
      c.i32Const(2);
      c.return_();
      c.end();
      this.bothSmall(c, 0, 1);
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.localGet(1);
      this.v(c);
      c.i64GtS();
      c.localGet(0);
      this.v(c);
      c.localGet(1);
      this.v(c);
      c.i64LtS();
      c.i32Sub();
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.toIa());
      c.localGet(1);
      c.call(this.toIa());
      c.call(this.c("bn_cmp"));
    });
  },

  /** The order of a against the double d -> i32 -1/0/1, or 2 when d is NaN
   * or a is null, a slot's undefined (every relation is false). */
  cmpF64(): number {
    const B = this.bigRef();
    return this.def("cmpF64", [B, F64], [I32], [F64], (c) => {
      const F = 2;
      c.localGet(1);
      c.localGet(1);
      c.f64Ne();
      c.localGet(0);
      c.refIsNull();
      c.i32Or();
      c.ifVoid();
      c.i32Const(2);
      c.return_();
      c.end();
      // |v| <= 2^53 converts exactly: compare as doubles
      this.isSmall(c, 0);
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.i64Const(1n << 53n);
      c.i64Add();
      c.i64Const(1n << 54n);
      c.i64LeU();
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.f64ConvertI64S();
      c.localTee(F);
      c.localGet(1);
      c.f64Gt();
      c.localGet(F);
      c.localGet(1);
      c.f64Lt();
      c.i32Sub();
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.call(this.toIa());
      c.localGet(1);
      c.call(this.c("bn_cmp_double"));
    });
  },

  /** Number(a): the nearest double, ties to even; NaN for null, a slot's
   * undefined. */
  toF64(): number {
    const B = this.bigRef();
    return this.def("toF64", [B], [F64], [], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(NaN);
      c.return_();
      c.end();
      this.isSmall(c, 0);
      c.ifResult(F64);
      c.localGet(0);
      this.v(c);
      c.f64ConvertI64S();
      c.else_();
      c.localGet(0);
      c.structGet(this.bigType, MAG);
      c.call(this.c("bn_to_double"));
      c.end();
    });
  },

  /** BigInt(number): RangeError for a non-integer (NaN and the infinities
   * included). */
  fromF64(): number {
    const B = this.bigRef();
    return this.def("fromF64", [F64], [B], [], (c) => {
      c.localGet(0);
      c.localGet(0);
      c.f64Trunc();
      c.f64Sub();
      c.f64Const(0);
      c.f64Ne();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (c2) => {
        this.deps.lit(c2, "The number ");
        c2.localGet(0);
        c2.call(this.deps.f64ToStr());
        c2.call(this.deps.concat());
        this.deps.lit(c2, " cannot be converted to a BigInt because it is not an integer");
        c2.call(this.deps.concat());
      });
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(0);
      c.f64Abs();
      c.f64Const(2 ** 63);
      c.f64Lt();
      c.ifResult(this.bigRef());
      c.localGet(0);
      c.i64TruncF64S();
      this.small(c);
      c.else_();
      c.localGet(0);
      c.call(this.c("bn_from_double"));
      c.call(this.fromIa());
      c.end();
    });
  },
} satisfies ThisType<BigBuilder> & PartMethods;

declare module "../bigint.js" {
  interface BigBuilder {
    eq: (typeof bigComparePart)["eq"];
    cmp: (typeof bigComparePart)["cmp"];
    cmpF64: (typeof bigComparePart)["cmpF64"];
    toF64: (typeof bigComparePart)["toF64"];
    fromF64: (typeof bigComparePart)["fromF64"];
  }
}
