/* Assembler part: the scalar runtime, `**` (SEMANTICS.md S079). glibc's
 * pow core (pow.ts) and ECMA-262 Number::exponentiate over it.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { buildPowCore } from "../../pow.js";
import { F64, I32 } from "../../module.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const powPart = {
  /** %w.powCore(x, y: f64) → f64 — glibc's pow (pow.ts), declared once per
   * module on first use; only %w.jsPow calls it. */
  powCoreHelper(): number {
    if (this.powCoreFunc === null) this.powCoreFunc = buildPowCore(this.mb);
    return this.powCoreFunc;
  },

  /** %w.jsPow(x, y: f64) → f64 — `**` (ECMA-262 Number::exponentiate) as
   * Node computes it (SEMANTICS.md S079). V8's entry point
   * (`v8::internal::math::pow`) answers a few cases itself and hands every
   * other operand pair to the C library's `pow`; the arms below follow it in
   * this order: the ECMA-262 special-value ladder (NaN, ±0, ±Infinity, a
   * negative base with a non-integer exponent — including the |x| = 1,
   * infinite-y NaN that V8 answers itself), then V8's two exponent pre-cases,
   * y === 2 → x*x and y === 0.5 → sqrt(x + 0), both exact by construction,
   * then everything else — base ±1, the exponents ±1 and every integer
   * exponent included — through %w.powCore (pow.ts): a transcription of the
   * glibc pow that Node calls on Linux x86-64 with an FMA CPU, bit-exact to
   * it. The literal fold computes the same arms in TypeScript (pow.ts,
   * jsPowValue). */
  jsPowHelper(): number {
    if (this.jsPowFunc !== null) return this.jsPowFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([F64, F64], [F64]), "%w.jsPow");
    this.jsPowFunc = idx;
    const c = new Code();
    const X = 0, Y = 1;
    const T = 2, HALF = 3, AX = 4, NEGZERO = 5;
    // isOddInteger(v: local) → i32, leaving the answer on the stack.
    // TOTAL: a non-finite v (±Infinity — NaN cannot reach here, arm 1
    // already excludes it) answers 0 (not odd) via a `v - v != 0` guard in
    // front of the unchanged parity body below. The y = ±Infinity arms run
    // FIRST, right after arm 5, and return before any of this function's
    // four call sites sees an infinite Y (R01-R04, R09 pin the ordering;
    // R07/R08/R19/R20 pin the guard's two directions).
    const pushIsOddInteger = (v: number): void => {
      c.localGet(v);
      c.localGet(v);
      c.f64Sub();
      c.f64Const(0);
      c.f64Ne();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(v);
      c.f64Trunc();
      c.localTee(T);
      c.localGet(v);
      c.f64Ne();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(T);
      c.f64Const(2);
      c.f64Div();
      c.f64Trunc();
      c.localSet(HALF);
      c.localGet(T);
      c.localGet(HALF);
      c.f64Const(2);
      c.f64Mul();
      c.f64Sub();
      c.f64Const(0);
      c.f64Ne();
      c.end();
      c.end();
    };
    // 1. y is NaN.
    c.localGet(Y);
    c.localGet(Y);
    c.f64Ne();
    c.ifVoid();
    c.f64Const(CANONICAL_NAN);
    c.return_();
    c.end();
    // 2/3. y is ±0.
    c.localGet(Y);
    c.f64Const(0);
    c.f64Eq();
    c.ifVoid();
    c.f64Const(1);
    c.return_();
    c.end();
    // 4. x is NaN.
    c.localGet(X);
    c.localGet(X);
    c.f64Ne();
    c.ifVoid();
    c.f64Const(CANONICAL_NAN);
    c.return_();
    c.end();
    // 5. x is +Infinity.
    c.localGet(X);
    c.f64Const(Infinity);
    c.f64Eq();
    c.ifVoid();
    c.localGet(Y);
    c.f64Const(0);
    c.f64Gt();
    c.ifResult(F64);
    c.f64Const(Infinity);
    c.else_();
    c.f64Const(0);
    c.end();
    c.return_();
    c.end();
    // x is not NaN and not +Infinity from here (x may still be -Infinity
    // or ±0 — the |x| ladder below already answers both). y === +Infinity.
    c.localGet(Y);
    c.f64Const(Infinity);
    c.f64Eq();
    c.ifVoid();
    {
      c.localGet(X);
      c.i64ReinterpretF64();
      c.i64Const(0x7fffffffffffffffn);
      c.i64And();
      c.f64ReinterpretI64();
      c.localSet(AX);
      c.localGet(AX);
      c.f64Const(1);
      c.f64Gt();
      c.ifResult(F64);
      c.f64Const(Infinity);
      c.else_();
      c.localGet(AX);
      c.f64Const(1);
      c.f64Lt();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.f64Const(CANONICAL_NAN);
      c.end();
      c.end();
      c.return_();
    }
    c.end();
    // y === -Infinity.
    c.localGet(Y);
    c.f64Const(-Infinity);
    c.f64Eq();
    c.ifVoid();
    {
      c.localGet(X);
      c.i64ReinterpretF64();
      c.i64Const(0x7fffffffffffffffn);
      c.i64And();
      c.f64ReinterpretI64();
      c.localSet(AX);
      c.localGet(AX);
      c.f64Const(1);
      c.f64Gt();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(AX);
      c.f64Const(1);
      c.f64Lt();
      c.ifResult(F64);
      c.f64Const(Infinity);
      c.else_();
      c.f64Const(CANONICAL_NAN);
      c.end();
      c.end();
      c.return_();
    }
    c.end();
    // 6. x is -Infinity.
    c.localGet(X);
    c.f64Const(-Infinity);
    c.f64Eq();
    c.ifVoid();
    {
      c.localGet(Y);
      c.f64Const(0);
      c.f64Gt();
      c.ifResult(F64);
      pushIsOddInteger(Y);
      c.ifResult(F64);
      c.f64Const(-Infinity);
      c.else_();
      c.f64Const(Infinity);
      c.end();
      c.else_();
      pushIsOddInteger(Y);
      c.ifResult(F64);
      c.f64Const(-0);
      c.else_();
      c.f64Const(0);
      c.end();
      c.end();
      c.return_();
    }
    c.end();
    // 7. x is ±0 (1/x distinguishes the sign: 1/+0=+∞, 1/-0=-∞).
    c.localGet(X);
    c.f64Const(0);
    c.f64Eq();
    c.ifVoid();
    {
      c.f64Const(1);
      c.localGet(X);
      c.f64Div();
      c.f64Const(-Infinity);
      c.f64Eq();
      c.localSet(NEGZERO);
      c.localGet(NEGZERO);
      c.ifResult(F64);
      {
        c.localGet(Y);
        c.f64Const(0);
        c.f64Gt();
        c.ifResult(F64);
        pushIsOddInteger(Y);
        c.ifResult(F64);
        c.f64Const(-0);
        c.else_();
        c.f64Const(0);
        c.end();
        c.else_();
        pushIsOddInteger(Y);
        c.ifResult(F64);
        c.f64Const(-Infinity);
        c.else_();
        c.f64Const(Infinity);
        c.end();
        c.end();
      }
      c.else_();
      {
        c.localGet(Y);
        c.f64Const(0);
        c.f64Gt();
        c.ifResult(F64);
        c.f64Const(0);
        c.else_();
        c.f64Const(Infinity);
        c.end();
      }
      c.end();
      c.return_();
    }
    c.end();
    // y finite and nonzero from here too. Negative base + non-integer
    // exponent is NaN (no complex results in this world) -- the NaN Node's
    // own path makes: V8's sqrt(x + 0) for y = 0.5, glibc's
    // __math_invalid (x - x) / (x - x) otherwise, both the machine's
    // invalid-operation NaN (0xfff8000000000000 on x86-64; board #158). So
    // it is computed here the same way, at run time, never a constant.
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    {
      c.localGet(Y);
      c.f64Trunc();
      c.localGet(Y);
      c.f64Ne();
      c.ifVoid();
      c.localGet(X);
      c.localGet(X);
      c.f64Sub();
      c.localGet(X);
      c.localGet(X);
      c.f64Sub();
      c.f64Div();
      c.return_();
      c.end();
    }
    c.end();
    // V8's own pre-case: y === 2 → x*x (Node never reaches libm here).
    c.localGet(Y);
    c.f64Const(2);
    c.f64Eq();
    c.ifVoid();
    c.localGet(X);
    c.localGet(X);
    c.f64Mul();
    c.return_();
    c.end();
    // V8's other pre-case: y === 0.5 → sqrt(x + 0). x is finite and
    // nonzero here (the +Infinity, -Infinity and ±0 arms returned, and a
    // negative x with this non-integer exponent took the NaN arm), so the
    // `+ 0` — V8's own text, which maps -0 to +0 — is kept only to stay
    // V8's expression; f64.sqrt is correctly rounded, like C's sqrt.
    c.localGet(Y);
    c.f64Const(0.5);
    c.f64Eq();
    c.ifVoid();
    c.localGet(X);
    c.f64Const(0);
    c.f64Add();
    c.f64Sqrt();
    c.return_();
    c.end();
    // Everything else: the C library's pow, as glibc's FMA build computes it
    // (pow.ts). Nothing in this helper can throw.
    c.localGet(X);
    c.localGet(Y);
    c.call(this.powCoreHelper());
    this.mb.setBody(idx, [F64, F64, F64, I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    powCoreHelper: (typeof powPart)["powCoreHelper"];
    jsPowHelper: (typeof powPart)["jsPowHelper"];
  }
}
