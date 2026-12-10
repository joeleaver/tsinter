/* %w.powCore's operand decode and its special-input path: zero, infinite and
 * nan operands, negative x (through checkint), |y| outside [2^-65, 2^63), and
 * subnormal x, as math/pow.c handles them before log_inline. */
import { F64, I32 } from "../module.js";
import { INF_BITS2, M64, ONE_BITS, SIGN_BIAS, f64Of } from "./consts.js";
import type { CoreFrame } from "./core-frame.js";

/** checkint(IY) into YINT: 0 not an integer, 1 odd, 2 even. */
function emitCheckint(f: CoreFrame): void {
  const { c, i64k } = f;
  const { IY, YINT, E } = f.L;
  c.localGet(IY);
  i64k(52n);
  c.i64ShrU();
  c.i32WrapI64();
  c.i32Const(0x7ff);
  c.i32And();
  c.localSet(E);
  c.localGet(E);
  c.i32Const(0x3ff);
  c.i32LtU();
  c.ifResult(I32);
  c.i32Const(0);
  c.else_();
  c.localGet(E);
  c.i32Const(0x3ff + 52);
  c.i32GtU();
  c.ifResult(I32);
  c.i32Const(2);
  c.else_();
  // mask bits below the unit bit: (1 << (0x433 - e)) - 1
  c.localGet(IY);
  i64k(1n);
  c.i32Const(0x3ff + 52);
  c.localGet(E);
  c.i32Sub();
  c.i64ExtendI32U();
  c.i64Shl();
  i64k(1n);
  c.i64Sub();
  c.i64And();
  c.i64Eqz();
  c.ifResult(I32);
  {
    c.localGet(IY);
    i64k(1n);
    c.i32Const(0x3ff + 52);
    c.localGet(E);
    c.i32Sub();
    c.i64ExtendI32U();
    c.i64Shl();
    c.i64And();
    c.i64Eqz();
    c.ifResult(I32);
    c.i32Const(2);
    c.else_();
    c.i32Const(1);
    c.end();
  }
  c.else_();
  c.i32Const(0);
  c.end();
  c.end();
  c.end();
  c.localSet(YINT);
}

/** SIGNB = 0; IX, IY = the bits of x and y; TOPX, TOPY = their top 12 bits. */
export function emitDecodeOperands(f: CoreFrame): void {
  const { c, i64k } = f;
  const { X, Y, IX, IY, TOPX, TOPY, SIGNB } = f.L;
  c.i32Const(0);
  c.localSet(SIGNB);
  c.localGet(X);
  c.i64ReinterpretF64();
  c.localTee(IX);
  i64k(52n);
  c.i64ShrU();
  c.i32WrapI64();
  c.localSet(TOPX);
  c.localGet(Y);
  c.i64ReinterpretF64();
  c.localTee(IY);
  i64k(52n);
  c.i64ShrU();
  c.i32WrapI64();
  c.localSet(TOPY);
}

/** The special-input gate and its returns; on a general input, falls through
 * with IX holding |x| (normalised if x was subnormal) and SIGNB the result's
 * sign bias. */
export function emitSpecialInputs(f: CoreFrame): void {
  const { c, i64k, emitOflow, emitUflow } = f;
  const { X, Y, IX, IY, TOPX, TOPY, SIGNB, YINT, X2 } = f.L;
  // the special-input gate: x subnormal/zero/inf/nan/negative, or |y| outside [2^-65, 2^63)
  c.localGet(TOPX);
  c.i32Const(1);
  c.i32Sub();
  c.i32Const(0x7ff - 1);
  c.i32GeU();
  c.localGet(TOPY);
  c.i32Const(0x7ff);
  c.i32And();
  c.i32Const(0x3be);
  c.i32Sub();
  c.i32Const(0x43e - 0x3be);
  c.i32GeU();
  c.i32Or();
  c.ifVoid();
  {
    // y is zero, infinity or nan
    c.localGet(IY);
    i64k(1n);
    c.i64Shl();
    i64k(1n);
    c.i64Sub();
    i64k((INF_BITS2 - 1n) & M64);
    c.i64GeU();
    c.ifVoid();
    {
      c.localGet(IY);
      i64k(1n);
      c.i64Shl();
      c.i64Eqz();
      c.ifVoid();
      c.f64Const(1);
      c.return_();
      c.end();
      c.localGet(IX);
      i64k(ONE_BITS);
      c.i64Eq();
      c.ifVoid();
      c.f64Const(1);
      c.return_();
      c.end();
      c.localGet(IX);
      i64k(1n);
      c.i64Shl();
      i64k(INF_BITS2);
      c.i64GtU();
      c.localGet(IY);
      i64k(1n);
      c.i64Shl();
      i64k(INF_BITS2);
      c.i64GtU();
      c.i32Or();
      c.ifVoid();
      c.localGet(X);
      c.localGet(Y);
      c.f64Add();
      c.return_();
      c.end();
      c.localGet(IX);
      i64k(1n);
      c.i64Shl();
      i64k((2n * ONE_BITS) & M64);
      c.i64Eq();
      c.ifVoid();
      c.f64Const(1);
      c.return_();
      c.end();
      // (|x| < 1) == (y positive) -> +0
      c.localGet(IX);
      i64k(1n);
      c.i64Shl();
      i64k((2n * ONE_BITS) & M64);
      c.i64LtU();
      c.localGet(IY);
      i64k(63n);
      c.i64ShrU();
      c.i64Eqz();
      c.i32Eq();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      c.localGet(Y);
      c.localGet(Y);
      c.f64Mul();
      c.return_();
    }
    c.end();
    // x is zero, infinity or nan
    c.localGet(IX);
    i64k(1n);
    c.i64Shl();
    i64k(1n);
    c.i64Sub();
    i64k((INF_BITS2 - 1n) & M64);
    c.i64GeU();
    c.ifVoid();
    {
      c.localGet(X);
      c.localGet(X);
      c.f64Mul();
      c.localSet(X2);
      c.localGet(IX);
      i64k(63n);
      c.i64ShrU();
      c.i64Eqz();
      c.i32Eqz();
      c.ifVoid();
      emitCheckint(f);
      c.localGet(YINT);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(X2);
      c.f64Neg();
      c.localSet(X2);
      c.end();
      c.end();
      c.localGet(IY);
      i64k(63n);
      c.i64ShrU();
      c.i64Eqz();
      c.ifResult(F64);
      c.localGet(X2);
      c.else_();
      c.f64Const(1);
      c.localGet(X2);
      c.f64Div();
      c.end();
      c.return_();
    }
    c.end();
    // finite negative x
    c.localGet(IX);
    i64k(63n);
    c.i64ShrU();
    c.i64Eqz();
    c.i32Eqz();
    c.ifVoid();
    {
      emitCheckint(f);
      c.localGet(YINT);
      c.i32Eqz();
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
      c.localGet(YINT);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(SIGN_BIAS);
      c.localSet(SIGNB);
      c.end();
      c.localGet(IX);
      i64k(0x7fffffffffffffffn);
      c.i64And();
      c.localSet(IX);
      c.localGet(TOPX);
      c.i32Const(0x7ff);
      c.i32And();
      c.localSet(TOPX);
    }
    c.end();
    // |y| < 2^-65 or |y| >= 2^63
    c.localGet(TOPY);
    c.i32Const(0x7ff);
    c.i32And();
    c.i32Const(0x3be);
    c.i32Sub();
    c.i32Const(0x43e - 0x3be);
    c.i32GeU();
    c.ifVoid();
    {
      c.localGet(IX);
      i64k(ONE_BITS);
      c.i64Eq();
      c.ifVoid();
      c.f64Const(1);
      c.return_();
      c.end();
      c.localGet(TOPY);
      c.i32Const(0x7ff);
      c.i32And();
      c.i32Const(0x3be);
      c.i32LtU();
      c.ifVoid();
      c.localGet(IX);
      i64k(ONE_BITS);
      c.i64GtU();
      c.ifResult(F64);
      c.f64Const(1);
      c.localGet(Y);
      c.f64Add();
      c.else_();
      c.f64Const(1);
      c.localGet(Y);
      c.f64Sub();
      c.end();
      c.return_();
      c.end();
      c.localGet(IX);
      i64k(ONE_BITS);
      c.i64GtU();
      c.localGet(TOPY);
      c.i32Const(0x800);
      c.i32LtU();
      c.i32Eq();
      c.ifResult(F64);
      emitOflow(() => c.i32Const(0));
      c.else_();
      emitUflow(() => c.i32Const(0));
      c.end();
      c.return_();
    }
    c.end();
    // subnormal x: normalise so the exponent becomes negative
    c.localGet(TOPX);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(X);
    c.f64Const(f64Of(BigInt(52 + 1023) << 52n));
    c.f64Mul();
    c.i64ReinterpretF64();
    i64k(0x7fffffffffffffffn);
    c.i64And();
    i64k(52n << 52n);
    c.i64Sub();
    c.localSet(IX);
    c.end();
  }
  c.end();
}
