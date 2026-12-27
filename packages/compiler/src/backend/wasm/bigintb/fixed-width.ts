/* BigBuilder part: fixed widths: BigInt.asIntN / asUintN, and the 64-bit
 * reads and writes of DataView and Buffer (with ERR_OUT_OF_RANGE's
 * `Received` text).
 *
 * Installed on BigBuilder.prototype by installPart (bigint.ts). */
import { F64, I32, I64 } from "../module.js";
import { MAG, MAX_BITS, BIGINT_SIZE_MSG, MISSING_TO_BIGINT_MSG } from "./layout.js";
import type { BigBuilder } from "../bigint.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bigFixedWidthPart = {
  /** BigInt.asIntN(bits, a) (sgn 1) / BigInt.asUintN(bits, a) (sgn 0), with
   * ToIndex(bits)'s RangeError, then ToBigInt's TypeError for a missing a. */
  asN(sgn: 0 | 1): number {
    const B = this.bigRef();
    return this.def(sgn ? "asIntN" : "asUintN", [F64, B], [B], [F64], (c) => {
      const D = 2;
      c.localGet(0);
      c.f64Trunc();
      c.localTee(D);
      c.localGet(D);
      c.f64Eq();
      c.ifResult(F64);
      c.localGet(D);
      c.else_();
      c.f64Const(0);
      c.end();
      c.localTee(D);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(D);
      c.f64Const(2 ** 53 - 1);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      this.throwRange(c, "Invalid value: not (convertible to) a safe integer");
      c.refNull(this.bigType);
      c.return_();
      c.end();
      this.missing(c, 1);
      c.ifVoid();
      this.throwType(c, MISSING_TO_BIGINT_MSG);
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(D);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.i64Const(0n);
      this.small(c);
      c.return_();
      c.end();
      // past the size limit: a itself, or (asUintN of a negative) too big
      c.localGet(D);
      c.f64Const(Number(MAX_BITS));
      c.f64Gt();
      c.ifVoid();
      if (sgn === 0) {
        this.isNeg(c, 1);
        c.ifVoid();
        this.throwRange(c, BIGINT_SIZE_MSG);
        c.refNull(this.bigType);
        c.return_();
        c.end();
      }
      c.localGet(1);
      c.return_();
      c.end();
      // asIntN(64, small) and asUintN(64, small >= 0) are the value itself
      this.isSmall(c, 1);
      c.localGet(D);
      c.f64Const(64);
      c.f64Eq();
      c.i32And();
      if (sgn === 0) {
        c.localGet(1);
        this.v(c);
        c.i64Const(0n);
        c.i64GeS();
        c.i32And();
      }
      c.ifVoid();
      c.localGet(1);
      c.return_();
      c.end();
      c.localGet(1);
      c.call(this.toIa());
      c.localGet(D);
      c.i32TruncF64U();
      c.i32Const(sgn);
      c.call(this.c("bn_asn"));
      c.call(this.fromIa());
    });
  },

  /** (i64 bits) -> the value: signed (readBigInt64) or unsigned. */
  fromBits(signed: boolean): number {
    return this.def(signed ? "fromBitsS" : "fromBitsU", [I64], [this.bigRef()], [], (c) => {
      if (!signed) {
        c.localGet(0);
        c.i64Const(0n);
        c.i64LtS();
        c.ifVoid();
        c.localGet(0);
        c.call(this.c("bn_from_ubits"));
        c.call(this.fromIa());
        c.return_();
        c.end();
      }
      c.localGet(0);
      this.small(c);
    });
  },

  /** (big) -> its low 64 bits: DataView's setBig(U)int64 (ToBigInt64 /
   * ToBigUint64 wrap, one bit pattern either way). */
  toBitsWrap(): number {
    return this.def("toBitsWrap", [this.bigRef()], [I64], [], (c) => {
      this.isSmall(c, 0);
      c.ifResult(I64);
      c.localGet(0);
      this.v(c);
      c.else_();
      c.localGet(0);
      c.structGet(this.bigType, MAG);
      c.call(this.c("bn_to_bits"));
      c.end();
    });
  },

  /** (big) -> its 64 bits, after Node's checkInt for writeBig(U)Int64:
   * ERR_OUT_OF_RANGE outside [0, 2^64) (unsigned) / [-2^63, 2^63). */
  toBitsChecked(signed: boolean): number {
    return this.def(signed ? "toBitsCheckedS" : "toBitsCheckedU", [this.bigRef()], [I64], [], (c) => {
      // in range?
      if (signed) {
        this.isSmall(c, 0);
      } else {
        // small and >= 0, or heap, positive, two limbs
        this.isSmall(c, 0);
        c.ifResult(I32);
        c.localGet(0);
        this.v(c);
        c.i64Const(0n);
        c.i64GeS();
        c.else_();
        c.localGet(0);
        c.structGet(this.bigType, MAG);
        c.arrayLen();
        c.i32Const(3);
        c.i32Eq();
        c.localGet(0);
        c.structGet(this.bigType, MAG);
        c.i32Const(0);
        c.arrayGet(this.cc.ia);
        c.i32Eqz();
        c.i32And();
        c.end();
      }
      c.ifVoid();
      c.localGet(0);
      c.call(this.toBitsWrap());
      c.return_();
      c.end();
      this.deps.throwError(c, "%RangeError", "RangeError", (c2) => {
        this.deps.lit(c2, `The value of "value" is out of range. It must be ${signed ? ">= -(2n ** 63n) and < 2n ** 63n" : ">= 0n and < 2n ** 64n"}. Received `);
        c2.localGet(0);
        c2.call(this.received());
        c2.call(this.deps.concat());
      }, "ERR_OUT_OF_RANGE");
      c.i64Const(0n);
    });
  },

  /** ERR_OUT_OF_RANGE's `Received` text for a bigint: its decimal digits,
   * grouped by "_" (addNumericalSeparator) past +-2^32, then "n". */
  received(): number {
    const S = this.deps.strRef();
    return this.def("received", [this.bigRef()], [S], [], (c) => {
      c.localGet(0);
      c.call(this.toIa());
      c.i32Const(10);
      // |v| > 2^32: grouped
      this.isSmall(c, 0);
      c.ifResult(I32);
      c.localGet(0);
      this.v(c);
      c.i64Const(1n << 32n);
      c.i64GtS();
      c.localGet(0);
      this.v(c);
      c.i64Const(-(1n << 32n));
      c.i64LtS();
      c.i32Or();
      c.else_();
      c.i32Const(1);
      c.end();
      c.ifResult(I32);
      c.i32Const(95);
      c.else_();
      c.i32Const(0);
      c.end();
      c.call(this.c("bn_digits"));
      c.call(this.iaToStr());
      this.deps.lit(c, "n");
      c.call(this.deps.concat());
    });
  },
} satisfies ThisType<BigBuilder> & PartMethods;

declare module "../bigint.js" {
  interface BigBuilder {
    asN: (typeof bigFixedWidthPart)["asN"];
    fromBits: (typeof bigFixedWidthPart)["fromBits"];
    toBitsWrap: (typeof bigFixedWidthPart)["toBitsWrap"];
    toBitsChecked: (typeof bigFixedWidthPart)["toBitsChecked"];
    received: (typeof bigFixedWidthPart)["received"];
  }
}
