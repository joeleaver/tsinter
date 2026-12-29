/* BigBuilder part: the arithmetic: the slow path of a binary operator,
 * + - *, / and % with their zero check, the sign and bit length, **,
 * and unary -.
 *
 * Installed on BigBuilder.prototype by installPart (bigint.ts). */
import { Code } from "../code.js";
import { I32, I64 } from "../module.js";
import { MAG, MAX_BITS, MIN_I64, BIGINT_SIZE_MSG } from "./layout.js";
import type { BigBuilder } from "../bigint.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bigArithPart = {
  /** The slow path of a binary operator: both operands as arrays, the C
   * function, canonicalized. */
  slow2(c: Code, cfn: string, extra?: (c: Code) => void): void {
    c.localGet(0);
    c.call(this.toIa());
    c.localGet(1);
    c.call(this.toIa());
    extra?.(c);
    c.call(this.c(cfn));
    c.call(this.fromIa());
  },

  /** a + b, a - b, a * b. */
  arith(op: "add" | "sub" | "mul"): number {
    const B = this.bigRef();
    return this.def(op, [B, B], [B], [I64, I64, I64, B], (c) => {
      const X = 2;
      const Y = 3;
      const R = 4;
      this.bothSmall(c, 0, 1);
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.localSet(X);
      c.localGet(1);
      this.v(c);
      c.localSet(Y);
      if (op === "mul") {
        // both in [-2^31, 2^31): the product fits
        c.localGet(X);
        c.i64Const(1n << 31n);
        c.i64Add();
        c.i64Const(1n << 32n);
        c.i64LtU();
        c.localGet(Y);
        c.i64Const(1n << 31n);
        c.i64Add();
        c.i64Const(1n << 32n);
        c.i64LtU();
        c.i32And();
        c.ifVoid();
        c.localGet(X);
        c.localGet(Y);
        c.i64Mul();
        this.small(c);
        c.return_();
        c.end();
      } else {
        c.localGet(X);
        c.localGet(Y);
        if (op === "add") c.i64Add();
        else c.i64Sub();
        c.localSet(R);
        // signed overflow: add ((x^r)&(y^r)) < 0, sub ((x^y)&(x^r)) < 0
        c.localGet(X);
        if (op === "add") c.localGet(R);
        else c.localGet(Y);
        c.i64Xor();
        if (op === "add") c.localGet(Y);
        else c.localGet(X);
        c.localGet(R);
        c.i64Xor();
        c.i64And();
        c.i64Const(0n);
        c.i64GeS();
        c.ifVoid();
        c.localGet(R);
        this.small(c);
        c.return_();
        c.end();
      }
      c.end();
      if (op !== "mul") {
        this.slow2(c, op === "add" ? "bn_add" : "bn_sub");
        return;
      }
      // V8's size limit, exactly: the product has bitlen(a) + bitlen(b) or
      // one bit fewer, so past the limit by two or more it throws before
      // allocating, and otherwise the result's own length decides
      this.bitlen(c, 0);
      this.bitlen(c, 1);
      c.i64Add();
      c.i64Const(MAX_BITS + 1n);
      c.i64GtU();
      c.ifVoid();
      this.throwRange(c, BIGINT_SIZE_MSG);
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.toIa());
      c.localGet(1);
      c.call(this.toIa());
      c.call(this.c("bn_mul"));
      c.call(this.fromIa());
      c.localSet(5);
      this.bitlen(c, 5);
      c.i64Const(MAX_BITS);
      c.i64GtU();
      c.ifVoid();
      this.throwRange(c, BIGINT_SIZE_MSG);
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(5);
    });
  },

  zeroCheck(c: Code, local: number): void {
    this.isSmall(c, local);
    c.ifVoid();
    c.localGet(local);
    this.v(c);
    c.i64Eqz();
    c.ifVoid();
    this.throwRange(c, "Division by zero");
    c.refNull(this.bigType);
    c.return_();
    c.end();
    c.end();
  },

  /** a / b (truncating), a % b (sign of a): RangeError on a zero divisor. */
  divRem(op: "div" | "rem"): number {
    const B = this.bigRef();
    return this.def(op, [B, B], [B], [I64, I64], (c) => {
      const X = 2;
      const Y = 3;
      this.zeroCheck(c, 1);
      this.bothSmall(c, 0, 1);
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.localSet(X);
      c.localGet(1);
      this.v(c);
      c.localSet(Y);
      if (op === "div") {
        // MIN / -1 is 2^63: the slow path
        c.localGet(X);
        c.i64Const(MIN_I64);
        c.i64Ne();
        c.localGet(Y);
        c.i64Const(-1n);
        c.i64Ne();
        c.i32Or();
        c.ifVoid();
        c.localGet(X);
        c.localGet(Y);
        c.i64DivS();
        this.small(c);
        c.return_();
        c.end();
      } else {
        c.localGet(X);
        c.localGet(Y);
        c.i64RemS();
        this.small(c);
        c.return_();
      }
      c.end();
      this.slow2(c, op === "div" ? "bn_div" : "bn_rem");
    });
  },

  /** 1 when the value is zero (always the small form). */
  isZero(c: Code, local: number): void {
    this.isSmall(c, local);
    c.ifResult(I32);
    c.localGet(local);
    this.v(c);
    c.i64Eqz();
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** 1 when the value is negative. */
  isNeg(c: Code, local: number): void {
    this.isSmall(c, local);
    c.ifResult(I32);
    c.localGet(local);
    this.v(c);
    c.i64Const(0n);
    c.i64LtS();
    c.else_();
    c.localGet(local);
    c.structGet(this.bigType, MAG);
    c.i32Const(0);
    c.arrayGet(this.cc.ia);
    c.end();
  },

  /** The magnitude's bit length, as an i64. */
  bitlen(c: Code, local: number): void {
    c.localGet(local);
    c.call(this.toIa());
    c.call(this.c("bn_bitlen"));
    c.i64ExtendI32U();
  },

  /** a ** b. */
  pow(): number {
    const B = this.bigRef();
    return this.def("pow", [B, B], [B], [I64, this.iaRef()], (c) => {
      const E = 2;
      this.isNeg(c, 1);
      c.ifVoid();
      // V8's message, measured: its template's operand is missing
      this.throwRange(c, "undefined must be positive");
      c.refNull(this.bigType);
      c.return_();
      c.end();
      // b == 0: 1n
      this.isSmall(c, 1);
      c.ifVoid();
      c.localGet(1);
      this.v(c);
      c.i64Eqz();
      c.ifVoid();
      c.i64Const(1n);
      this.small(c);
      c.return_();
      c.end();
      c.end();
      // a in {0, 1}: a; a == -1: by parity
      this.isSmall(c, 0);
      c.ifVoid();
      c.localGet(0);
      this.v(c);
      c.i64Const(1n);
      c.i64LeU(); // 0 or 1 (as unsigned)
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      c.localGet(0);
      this.v(c);
      c.i64Const(-1n);
      c.i64Eq();
      c.ifVoid();
      // parity of b: its lowest bit (fast form v, else limb 0)
      this.isSmall(c, 1);
      c.ifResult(I32);
      c.localGet(1);
      this.v(c);
      c.i32WrapI64();
      c.else_();
      c.localGet(1);
      c.structGet(this.bigType, MAG);
      c.i32Const(1);
      c.arrayGet(this.cc.ia);
      c.end();
      c.i32Const(1);
      c.i32And();
      c.ifResult(this.bigRef());
      c.localGet(0);
      c.else_();
      c.i64Const(1n);
      this.small(c);
      c.end();
      c.return_();
      c.end();
      c.end();
      // |a| >= 2: the exponent must keep the result under the size limit
      this.isSmall(c, 1);
      c.i32Eqz();
      c.ifVoid();
      this.throwRange(c, BIGINT_SIZE_MSG);
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(1);
      this.v(c);
      c.localTee(E);
      c.i64Const(MAX_BITS);
      c.i64GtU();
      c.ifVoid();
      this.throwRange(c, BIGINT_SIZE_MSG);
      c.refNull(this.bigType);
      c.return_();
      c.end();
      // V8's size limit (bigint-src.ts bn_pow_limited: exact for a
      // power-of-two base, an estimate within two bits otherwise —
      // SEMANTICS.md S137)
      c.localGet(0);
      c.call(this.toIa());
      c.localGet(E);
      c.i32WrapI64();
      c.call(this.c("bn_pow_limited"));
      c.localTee(3);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      this.throwRange(c, BIGINT_SIZE_MSG);
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(3);
      c.call(this.fromIa());
    });
  },

  /** -a. */
  neg(): number {
    const B = this.bigRef();
    return this.def("neg", [B], [B], [], (c) => {
      this.isSmall(c, 0);
      c.localGet(0);
      this.v(c);
      c.i64Const(MIN_I64);
      c.i64Ne();
      c.i32And();
      c.ifVoid();
      c.i64Const(0n);
      c.localGet(0);
      this.v(c);
      c.i64Sub();
      this.small(c);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.toIa());
      c.call(this.c("bn_neg"));
      c.call(this.fromIa());
    });
  },
} satisfies ThisType<BigBuilder> & PartMethods;

declare module "../bigint.js" {
  interface BigBuilder {
    slow2: (typeof bigArithPart)["slow2"];
    arith: (typeof bigArithPart)["arith"];
    zeroCheck: (typeof bigArithPart)["zeroCheck"];
    divRem: (typeof bigArithPart)["divRem"];
    isZero: (typeof bigArithPart)["isZero"];
    isNeg: (typeof bigArithPart)["isNeg"];
    bitlen: (typeof bigArithPart)["bitlen"];
    pow: (typeof bigArithPart)["pow"];
    neg: (typeof bigArithPart)["neg"];
  }
}
