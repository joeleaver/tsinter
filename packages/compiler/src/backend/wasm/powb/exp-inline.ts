/* %w.powCore's exp_inline (math/pow.c): exp(EHI + elo) with the result's sign
 * bias SIGNB, from EXP_TAB and EXP_POLY, and its specialcase; sites F11-F21,
 * N03, N04. Each path ends the body with the result on the stack or returned. */
import { F64 } from "../module.js";
import { SITE, f64Of } from "./consts.js";
import type { CoreFrame } from "./core-frame.js";
import { EXP_INVLN2N, EXP_NEGLN2HIN, EXP_NEGLN2LON, EXP_POLY, EXP_SHIFT } from "../pow-tables.js";

/** ── exp_inline(EHI, elo, SIGNB) ── then the specialcase, then the common
 * result: scale + scale*tmp (F20). */
export function emitExpInline(f: CoreFrame): void {
  const { c, i64k, get, k, emitFmaAt, neg, emitOflow, emitUflow, tabGet } = f;
  const { Y, KI, SBITS, SIGNB, IDX, ABSTOP, LY, LTAIL, EHI, XTAIL, ZK, KD2, RR, ER, R2, TAIL, C23, C45, T, R4, ETMP, SC, ONE } = f.L;
  const { gExp } = f.tables;
  c.localGet(Y);
  c.localGet(LY);
  c.f64Mul();
  c.localTee(EHI);
  c.i64ReinterpretF64();
  i64k(52n);
  c.i64ShrU();
  c.i32WrapI64();
  c.i32Const(0x7ff);
  c.i32And();
  c.localTee(ABSTOP);
  c.i32Const(0x3c9);
  c.i32Sub();
  c.i32Const(0x408 - 0x3c9);
  c.i32GeU();
  c.ifVoid();
  {
    // |ehi| < 2^-54: 1 + ehi, signed
    c.localGet(ABSTOP);
    c.i32Const(0x3c9);
    c.i32Sub();
    c.i32Const(0x80000000 | 0);
    c.i32GeU();
    c.ifVoid();
    c.f64Const(1);
    c.localGet(EHI);
    c.f64Add();
    c.localSet(ONE);
    c.localGet(SIGNB);
    c.ifResult(F64);
    c.localGet(ONE);
    c.f64Neg();
    c.else_();
    c.localGet(ONE);
    c.end();
    c.return_();
    c.end();
    // |ehi| >= 1024: overflow or underflow
    c.localGet(ABSTOP);
    c.i32Const(0x409);
    c.i32GeU();
    c.ifVoid();
    c.localGet(EHI);
    c.i64ReinterpretF64();
    i64k(63n);
    c.i64ShrU();
    c.i64Eqz();
    c.ifResult(F64);
    emitOflow(() => c.localGet(SIGNB));
    c.else_();
    emitUflow(() => c.localGet(SIGNB));
    c.end();
    c.return_();
    c.end();
    c.i32Const(0);
    c.localSet(ABSTOP);
  }
  c.end();
  // elo, formed once ehi is in range
  emitFmaAt(SITE.F12, get(Y), get(LTAIL), () => emitFmaAt(SITE.F11, get(Y), get(LY), neg(get(EHI))));
  c.localSet(XTAIL);
  emitFmaAt(SITE.F13, k(f64Of(EXP_INVLN2N)), get(EHI), k(f64Of(EXP_SHIFT)));
  c.localTee(ZK);
  c.i64ReinterpretF64();
  c.localSet(KI);
  c.localGet(ZK);
  c.f64Const(f64Of(EXP_SHIFT));
  c.f64Sub();
  c.localSet(KD2);
  emitFmaAt(SITE.F14, get(KD2), k(f64Of(EXP_NEGLN2HIN)), get(EHI));
  c.localSet(RR);
  emitFmaAt(SITE.F15, get(KD2), k(f64Of(EXP_NEGLN2LON)), get(RR));
  c.localGet(XTAIL);
  c.f64Add();
  c.localSet(ER);
  c.localGet(KI);
  i64k(127n);
  c.i64And();
  c.i32WrapI64();
  c.i32Const(2);
  c.i32Mul();
  c.localSet(IDX);
  tabGet(gExp, () => c.localGet(IDX));
  c.f64ReinterpretI64();
  c.localSet(TAIL);
  tabGet(gExp, () => {
    c.localGet(IDX);
    c.i32Const(1);
    c.i32Add();
  });
  c.localGet(KI);
  c.localGet(SIGNB);
  c.i64ExtendI32U();
  c.i64Add();
  i64k(45n);
  c.i64Shl();
  c.i64Add();
  c.localSet(SBITS);
  c.localGet(ER);
  c.localGet(ER);
  c.f64Mul();
  c.localSet(R2);
  const C2 = f64Of(EXP_POLY[0]!), C3 = f64Of(EXP_POLY[1]!), C4 = f64Of(EXP_POLY[2]!), C5 = f64Of(EXP_POLY[3]!);
  emitFmaAt(SITE.F16, get(ER), k(C3), k(C2));
  c.localSet(C23);
  emitFmaAt(SITE.F17, get(ER), k(C5), k(C4));
  c.localSet(C45);
  emitFmaAt(SITE.F18, get(R2), get(C23), () => {
    c.localGet(TAIL);
    c.localGet(ER);
    c.f64Add();
  });
  c.localSet(T);
  c.localGet(R2);
  c.localGet(R2);
  c.f64Mul();
  c.localSet(R4);
  emitFmaAt(SITE.F19, get(R4), get(C45), get(T));
  c.localSet(ETMP);
  emitExpSpecialcase(f);
  c.localGet(SBITS);
  c.f64ReinterpretI64();
  c.localSet(SC);
  emitFmaAt(SITE.F20, get(SC), get(ETMP), get(SC));
}

/** specialcase: the result may overflow (k > 0) or land in the subnormal range (k < 0) */
function emitExpSpecialcase(f: CoreFrame): void {
  const { c, i64k, get, emitFmaAt, emitMulAdd } = f;
  const { KI, SBITS, ABSTOP, ETMP, SC, YK, ONE, LOK, HIK } = f.L;
  c.localGet(ABSTOP);
  c.i32Eqz();
  c.ifVoid();
  {
    c.localGet(KI);
    i64k(0x80000000n);
    c.i64And();
    c.i64Eqz();
    c.ifVoid();
    c.localGet(SBITS);
    i64k(1009n << 52n);
    c.i64Sub();
    c.f64ReinterpretI64();
    c.localSet(SC);
    emitFmaAt(SITE.F21, get(SC), get(ETMP), get(SC));
    c.f64Const(f64Of(BigInt(1009 + 1023) << 52n));
    c.f64Mul();
    c.return_();
    c.end();
    c.localGet(SBITS);
    i64k(1022n << 52n);
    c.i64Add();
    c.localTee(SBITS);
    c.f64ReinterpretI64();
    c.localSet(SC);
    emitMulAdd(SITE.N03, get(SC), get(ETMP), get(SC));
    c.localTee(YK);
    c.f64Abs();
    c.f64Const(1);
    c.f64Lt();
    c.ifVoid();
    {
      c.localGet(YK);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(F64);
      c.f64Const(-1);
      c.else_();
      c.f64Const(1);
      c.end();
      c.localSet(ONE);
      emitMulAdd(SITE.N04, get(SC), get(ETMP), () => {
        c.localGet(SC);
        c.localGet(YK);
        c.f64Sub();
      });
      c.localSet(LOK);
      c.localGet(ONE);
      c.localGet(YK);
      c.f64Add();
      c.localSet(HIK);
      c.localGet(ONE);
      c.localGet(HIK);
      c.f64Sub();
      c.localGet(YK);
      c.f64Add();
      c.localGet(LOK);
      c.f64Add();
      c.localSet(LOK);
      c.localGet(HIK);
      c.localGet(LOK);
      c.f64Add();
      c.localGet(ONE);
      c.f64Sub();
      c.localTee(YK);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.localGet(SBITS);
      i64k(0x8000000000000000n);
      c.i64And();
      c.f64ReinterpretI64();
      c.localSet(YK);
      c.end();
    }
    c.end();
    c.f64Const(f64Of(BigInt(-1022 + 1023) << 52n));
    c.localGet(YK);
    c.f64Mul();
    c.return_();
  }
  c.end();
}
