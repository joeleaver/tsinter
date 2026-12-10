/* %w.fmaExact: the exact fused multiply-add behind every fused site of the
 * `**` core. WebAssembly has no fma instruction (relaxed-simd's madd is not
 * deterministic), so it is built from IEEE-754 double operations: an exact
 * two-product (Veltkamp split, Dekker), an exact TwoSum, a round-to-odd sum of
 * the two low parts, and one final round-to-nearest sum (Boldo and Melquiond,
 * "Emulation of FMA and correctly rounded sums: proved algorithms using rounding
 * to odd", IEEE Transactions on Computers 57(4), 2008). Its preconditions --
 * |a|, |b| < 2^995, and a*b zero or at least 2^-969 in magnitude -- hold at every
 * site of the core by construction (pow.ts's header). */
import { Code } from "../code.js";
import { F64, I64, type ModuleBuilder } from "../module.js";
import { SPLIT } from "./consts.js";

/** ── %w.fmaExact(a, b, c) → f64: the exact fused multiply-add ─────────────
 * Declares the function in `mb`, sets its body, and returns its index. */
export function buildFmaExact(mb: ModuleBuilder): number {
  const fmaFn = mb.declareFunc(mb.funcType([F64, F64, F64], [F64]), "%w.fmaExact");
  const c = new Code();
  const A = 0, B = 1, CC = 2;
  const P = 3, TA = 4, AH = 5, AL = 6, TB = 7, BH = 8, BL = 9, PL = 10, TH = 11, BB = 12, TL = 13, S = 14, SB = 15, E = 16;
  const U = 17; // i64
  // p = a*b; a zero product returns p + c
  c.localGet(A);
  c.localGet(B);
  c.f64Mul();
  c.localTee(P);
  c.f64Const(0);
  c.f64Eq();
  c.ifVoid();
  c.localGet(P);
  c.localGet(CC);
  c.f64Add();
  c.return_();
  c.end();
  // Veltkamp split of a and b
  c.f64Const(SPLIT);
  c.localGet(A);
  c.f64Mul();
  c.localSet(TA);
  c.localGet(TA);
  c.localGet(TA);
  c.localGet(A);
  c.f64Sub();
  c.f64Sub();
  c.localSet(AH);
  c.localGet(A);
  c.localGet(AH);
  c.f64Sub();
  c.localSet(AL);
  c.f64Const(SPLIT);
  c.localGet(B);
  c.f64Mul();
  c.localSet(TB);
  c.localGet(TB);
  c.localGet(TB);
  c.localGet(B);
  c.f64Sub();
  c.f64Sub();
  c.localSet(BH);
  c.localGet(B);
  c.localGet(BH);
  c.f64Sub();
  c.localSet(BL);
  // pl = al*bl - (((p - ah*bh) - al*bh) - ah*bl)
  c.localGet(AL);
  c.localGet(BL);
  c.f64Mul();
  c.localGet(P);
  c.localGet(AH);
  c.localGet(BH);
  c.f64Mul();
  c.f64Sub();
  c.localGet(AL);
  c.localGet(BH);
  c.f64Mul();
  c.f64Sub();
  c.localGet(AH);
  c.localGet(BL);
  c.f64Mul();
  c.f64Sub();
  c.f64Sub();
  c.localSet(PL);
  // TwoSum(c, p): th + tl
  c.localGet(CC);
  c.localGet(P);
  c.f64Add();
  c.localTee(TH);
  c.localGet(CC);
  c.f64Sub();
  c.localSet(BB);
  c.localGet(CC);
  c.localGet(TH);
  c.localGet(BB);
  c.f64Sub();
  c.f64Sub();
  c.localGet(P);
  c.localGet(BB);
  c.f64Sub();
  c.f64Add();
  c.localSet(TL);
  // s = RO(tl + pl): TwoSum, then step to the odd neighbour when inexact and even
  c.localGet(TL);
  c.localGet(PL);
  c.f64Add();
  c.localTee(S);
  c.localGet(TL);
  c.f64Sub();
  c.localSet(SB);
  c.localGet(TL);
  c.localGet(S);
  c.localGet(SB);
  c.f64Sub();
  c.f64Sub();
  c.localGet(PL);
  c.localGet(SB);
  c.f64Sub();
  c.f64Add();
  c.localTee(E);
  c.f64Const(0);
  c.f64Ne();
  c.ifVoid();
  {
    c.localGet(S);
    c.i64ReinterpretF64();
    c.localTee(U);
    c.i64Const(1n);
    c.i64And();
    c.i64Eqz();
    c.ifVoid();
    {
      // one step away from zero when e and s share a sign, else toward it
      c.localGet(U);
      c.localGet(E);
      c.f64Const(0);
      c.f64Gt();
      c.localGet(S);
      c.f64Const(0);
      c.f64Gt();
      c.i32Eq();
      c.ifResult(I64);
      c.i64Const(1n);
      c.else_();
      c.i64Const(-1n);
      c.end();
      c.i64Add();
      c.f64ReinterpretI64();
      c.localSet(S);
    }
    c.end();
  }
  c.end();
  // th + s
  c.localGet(TH);
  c.localGet(S);
  c.f64Add();
  mb.setBody(fmaFn, [F64, F64, F64, F64, F64, F64, F64, F64, F64, F64, F64, F64, F64, F64, I64], c.bytes());
  return fmaFn;
}
