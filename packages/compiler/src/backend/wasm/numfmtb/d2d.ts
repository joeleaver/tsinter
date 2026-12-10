/* numfmt part: %w.d2d, the Ryū shortest-digits core. */
import { Code } from "../code.js";
import { I32, I64, type ValType } from "../module.js";
import { DOUBLE_POW5_BITCOUNT, DOUBLE_POW5_INV_BITCOUNT } from "../ryu-tables.js";
import type { NumfmtCtx } from "./ctx.js";

/** ── %w.d2d(ieeeMantissa, ieeeExponent) → [mantissa, exponent] ───────
 * The shortest/closest/ties-even digit string, d2s.c's d2d verbatim.
 *
 * Reads the pow5 tables (gInv/gPow) directly, assuming %w.ensureRyuTables
 * already ran. Emits the body of the already-declared `fns.d2d`, calling
 * `fns.mulShift64` and `fns.pow5Factor`. */
export function emitD2d(
  cx: NumfmtCtx,
  fns: { readonly d2d: number; readonly mulShift64: number; readonly pow5Factor: number },
): void {
  const { mb, i64Arr, gInv, gPow } = cx;
  const { d2d, mulShift64, pow5Factor } = fns;
  const c = new Code();
  const MANT = 0; // i64 param
  const EXP = 1; // i32 param
  const E2 = 2; // i32
  const M2 = 3; // i64
  const ACCEPT = 4; // i32
  const MV = 5; // i64
  const MMSHIFT = 6; // i32
  const VR = 7; // i64
  const VP = 8; // i64
  const VM = 9; // i64
  const E10 = 10; // i32
  const VMTZ = 11; // i32
  const VRTZ = 12; // i32
  const Q = 13; // i32
  const II = 14; // i32 (the table index / shift accumulator)
  const REMOVED = 15; // i32
  const LASTD = 16; // i32
  const OUTPUT = 17; // i64
  const TLO = 18; // i64 (table lo)
  const THI = 19; // i64 (table hi)
  const locals: ValType[] = [I32, I64, I32, I64, I32, I64, I64, I64, I32, I32, I32, I32, I32, I32, I32, I64, I64, I64];

  // e2 / m2 split (the -2 gives the bounds computation two extra bits).
  c.localGet(EXP);
  c.i32Eqz();
  c.ifVoid();
  c.i32Const(1 - 1023 - 52 - 2);
  c.localSet(E2);
  c.localGet(MANT);
  c.localSet(M2);
  c.else_();
  c.localGet(EXP);
  c.i32Const(1023 + 52 + 2);
  c.i32Sub();
  c.localSet(E2);
  c.localGet(MANT);
  c.i64Const(1n << 52n);
  c.i64Or();
  c.localSet(M2);
  c.end();
  // acceptBounds = even = (m2 & 1) == 0
  c.localGet(M2);
  c.i64Const(1n);
  c.i64And();
  c.i64Eqz();
  c.localSet(ACCEPT);
  // mv = 4 * m2
  c.localGet(M2);
  c.i64Const(2n);
  c.i64Shl();
  c.localSet(MV);
  // mmShift = mantissa != 0 || exponent <= 1
  c.localGet(MANT);
  c.i64Eqz();
  c.i32Eqz();
  c.localGet(EXP);
  c.i32Const(1);
  c.i32LeS();
  c.i32Or();
  c.localSet(MMSHIFT);
  c.i32Const(0);
  c.localSet(VMTZ);
  c.i32Const(0);
  c.localSet(VRTZ);

  /** vp/vm/vr = mulShift64(4m+{2,-1-mmShift,0}, (TLO,THI), shift). */
  const mulShiftAll = (shiftLocal: number): void => {
    c.localGet(M2);
    c.i64Const(2n);
    c.i64Shl();
    c.i64Const(2n);
    c.i64Add();
    c.localGet(TLO);
    c.localGet(THI);
    c.localGet(shiftLocal);
    c.call(mulShift64);
    c.localSet(VP);
    c.localGet(M2);
    c.i64Const(2n);
    c.i64Shl();
    c.i64Const(1n);
    c.i64Sub();
    c.localGet(MMSHIFT);
    c.i64ExtendI32U();
    c.i64Sub();
    c.localGet(TLO);
    c.localGet(THI);
    c.localGet(shiftLocal);
    c.call(mulShift64);
    c.localSet(VM);
    c.localGet(M2);
    c.i64Const(2n);
    c.i64Shl();
    c.localGet(TLO);
    c.localGet(THI);
    c.localGet(shiftLocal);
    c.call(mulShift64);
    c.localSet(VR);
  };
  /** table[2q] / table[2q+1] → TLO/THI from the given table global. */
  const loadTable = (global: number, indexLocal: number): void => {
    c.globalGet(global);
    c.localGet(indexLocal);
    c.i32Const(1);
    c.i32Shl();
    c.arrayGet(i64Arr);
    c.localSet(TLO);
    c.globalGet(global);
    c.localGet(indexLocal);
    c.i32Const(1);
    c.i32Shl();
    c.i32Const(1);
    c.i32Add();
    c.arrayGet(i64Arr);
    c.localSet(THI);
  };

  c.localGet(E2);
  c.i32Const(0);
  c.i32GeS();
  c.ifVoid();
  {
    // q = log10Pow2(e2) - (e2 > 3)
    c.localGet(E2);
    c.i32Const(78913);
    c.i32Mul();
    c.i32Const(18);
    c.i32ShrU();
    c.localGet(E2);
    c.i32Const(3);
    c.i32GtS();
    c.i32Sub();
    c.localSet(Q);
    c.localGet(Q);
    c.localSet(E10);
    // i = -e2 + q + (INV_BITCOUNT + pow5bits(q) - 1)
    c.i32Const(0);
    c.localGet(E2);
    c.i32Sub();
    c.localGet(Q);
    c.i32Add();
    c.localGet(Q);
    c.i32Const(1217359);
    c.i32Mul();
    c.i32Const(19);
    c.i32ShrU();
    c.i32Const(1);
    c.i32Add(); // pow5bits(q)
    c.i32Const(DOUBLE_POW5_INV_BITCOUNT - 1);
    c.i32Add();
    c.i32Add();
    c.localSet(II);
    loadTable(gInv, Q);
    mulShiftAll(II);
    // if (q <= 21) trailing-zero corrections
    c.localGet(Q);
    c.i32Const(21);
    c.i32LeS();
    c.ifVoid();
    {
      c.localGet(MV);
      c.i64Const(5n);
      c.i64RemU();
      c.i64Eqz();
      c.ifVoid();
      c.localGet(MV);
      c.call(pow5Factor);
      c.localGet(Q);
      c.i32GeS();
      c.localSet(VRTZ);
      c.else_();
      c.localGet(ACCEPT);
      c.ifVoid();
      c.localGet(MV);
      c.i64Const(1n);
      c.i64Sub();
      c.localGet(MMSHIFT);
      c.i64ExtendI32U();
      c.i64Sub();
      c.call(pow5Factor);
      c.localGet(Q);
      c.i32GeS();
      c.localSet(VMTZ);
      c.else_();
      c.localGet(VP);
      c.localGet(MV);
      c.i64Const(2n);
      c.i64Add();
      c.call(pow5Factor);
      c.localGet(Q);
      c.i32GeS();
      c.i64ExtendI32U();
      c.i64Sub();
      c.localSet(VP);
      c.end();
      c.end();
    }
    c.end();
  }
  c.else_();
  {
    // q = log10Pow5(-e2) - (-e2 > 1)
    c.i32Const(0);
    c.localGet(E2);
    c.i32Sub();
    c.i32Const(732923);
    c.i32Mul();
    c.i32Const(20);
    c.i32ShrU();
    c.i32Const(0);
    c.localGet(E2);
    c.i32Sub();
    c.i32Const(1);
    c.i32GtS();
    c.i32Sub();
    c.localSet(Q);
    // e10 = q + e2
    c.localGet(Q);
    c.localGet(E2);
    c.i32Add();
    c.localSet(E10);
    // i = -e2 - q (the POW5 table index)
    c.i32Const(0);
    c.localGet(E2);
    c.i32Sub();
    c.localGet(Q);
    c.i32Sub();
    c.localSet(II);
    loadTable(gPow, II);
    // j = q - (pow5bits(i) - POW5_BITCOUNT)  → reuse II? j goes into the
    // shift argument; II must stay the table index until loadTable ran
    // (it did), so II can now hold j.
    c.localGet(Q);
    c.localGet(II);
    c.i32Const(1217359);
    c.i32Mul();
    c.i32Const(19);
    c.i32ShrU();
    c.i32Const(1);
    c.i32Add(); // pow5bits(i)
    c.i32Const(DOUBLE_POW5_BITCOUNT);
    c.i32Sub();
    c.i32Sub();
    c.localSet(II); // j
    mulShiftAll(II);
    // trailing zeros
    c.localGet(Q);
    c.i32Const(1);
    c.i32LeS();
    c.ifVoid();
    {
      c.i32Const(1);
      c.localSet(VRTZ);
      c.localGet(ACCEPT);
      c.ifVoid();
      c.localGet(MMSHIFT);
      c.i32Const(1);
      c.i32Eq();
      c.localSet(VMTZ);
      c.else_();
      c.localGet(VP);
      c.i64Const(1n);
      c.i64Sub();
      c.localSet(VP);
      c.end();
    }
    c.else_();
    {
      c.localGet(Q);
      c.i32Const(63);
      c.i32LtS();
      c.ifVoid();
      // vrTZ = (mv & ((1 << q) - 1)) == 0
      c.localGet(MV);
      c.i64Const(1n);
      c.localGet(Q);
      c.i64ExtendI32U();
      c.i64Shl();
      c.i64Const(1n);
      c.i64Sub();
      c.i64And();
      c.i64Eqz();
      c.localSet(VRTZ);
      c.end();
    }
    c.end();
  }
  c.end();

  c.i32Const(0);
  c.localSet(REMOVED);
  c.i32Const(0);
  c.localSet(LASTD);

  // Step 4: shortest representation in the interval.
  c.localGet(VMTZ);
  c.localGet(VRTZ);
  c.i32Or();
  c.ifVoid();
  {
    // General (rare) path.
    c.block();
    c.loop();
    c.localGet(VP);
    c.i64Const(10n);
    c.i64DivU();
    c.localGet(VM);
    c.i64Const(10n);
    c.i64DivU();
    c.i64LeU();
    c.brIf(1);
    c.localGet(VMTZ);
    c.localGet(VM);
    c.i64Const(10n);
    c.i64RemU();
    c.i64Eqz();
    c.i32And();
    c.localSet(VMTZ);
    c.localGet(VRTZ);
    c.localGet(LASTD);
    c.i32Eqz();
    c.i32And();
    c.localSet(VRTZ);
    c.localGet(VR);
    c.i64Const(10n);
    c.i64RemU();
    c.i32WrapI64();
    c.localSet(LASTD);
    c.localGet(VR);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(VR);
    c.localGet(VP);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(VP);
    c.localGet(VM);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(VM);
    c.localGet(REMOVED);
    c.i32Const(1);
    c.i32Add();
    c.localSet(REMOVED);
    c.br(0);
    c.end();
    c.end();
    c.localGet(VMTZ);
    c.ifVoid();
    {
      c.block();
      c.loop();
      c.localGet(VM);
      c.i64Const(10n);
      c.i64RemU();
      c.i64Eqz();
      c.i32Eqz();
      c.brIf(1);
      c.localGet(VRTZ);
      c.localGet(LASTD);
      c.i32Eqz();
      c.i32And();
      c.localSet(VRTZ);
      c.localGet(VR);
      c.i64Const(10n);
      c.i64RemU();
      c.i32WrapI64();
      c.localSet(LASTD);
      c.localGet(VR);
      c.i64Const(10n);
      c.i64DivU();
      c.localSet(VR);
      c.localGet(VP);
      c.i64Const(10n);
      c.i64DivU();
      c.localSet(VP);
      c.localGet(VM);
      c.i64Const(10n);
      c.i64DivU();
      c.localSet(VM);
      c.localGet(REMOVED);
      c.i32Const(1);
      c.i32Add();
      c.localSet(REMOVED);
      c.br(0);
      c.end();
      c.end();
    }
    c.end();
    // Round even on an exact .....50..0 tail.
    c.localGet(VRTZ);
    c.localGet(LASTD);
    c.i32Const(5);
    c.i32Eq();
    c.i32And();
    c.localGet(VR);
    c.i64Const(1n);
    c.i64And();
    c.i64Eqz();
    c.i32And();
    c.ifVoid();
    c.i32Const(4);
    c.localSet(LASTD);
    c.end();
    // output = vr + ((vr == vm && (!accept || !vmTZ)) || lastRemoved >= 5)
    c.localGet(VR);
    c.localGet(VR);
    c.localGet(VM);
    c.i64Eq();
    c.localGet(ACCEPT);
    c.i32Eqz();
    c.localGet(VMTZ);
    c.i32Eqz();
    c.i32Or();
    c.i32And();
    c.localGet(LASTD);
    c.i32Const(5);
    c.i32GeS();
    c.i32Or();
    c.i64ExtendI32U();
    c.i64Add();
    c.localSet(OUTPUT);
  }
  c.else_();
  {
    // Common path: no trailing-zero bookkeeping, roundUp only. LASTD
    // doubles as roundUp here.
    // Two digits at a time first.
    c.localGet(VP);
    c.i64Const(100n);
    c.i64DivU();
    c.localGet(VM);
    c.i64Const(100n);
    c.i64DivU();
    c.i64GtU();
    c.ifVoid();
    c.localGet(VR);
    c.i64Const(100n);
    c.i64RemU();
    c.i64Const(50n);
    c.i64GeU();
    c.localSet(LASTD);
    c.localGet(VR);
    c.i64Const(100n);
    c.i64DivU();
    c.localSet(VR);
    c.localGet(VP);
    c.i64Const(100n);
    c.i64DivU();
    c.localSet(VP);
    c.localGet(VM);
    c.i64Const(100n);
    c.i64DivU();
    c.localSet(VM);
    c.localGet(REMOVED);
    c.i32Const(2);
    c.i32Add();
    c.localSet(REMOVED);
    c.end();
    c.block();
    c.loop();
    c.localGet(VP);
    c.i64Const(10n);
    c.i64DivU();
    c.localGet(VM);
    c.i64Const(10n);
    c.i64DivU();
    c.i64LeU();
    c.brIf(1);
    c.localGet(VR);
    c.i64Const(10n);
    c.i64RemU();
    c.i64Const(5n);
    c.i64GeU();
    c.localSet(LASTD);
    c.localGet(VR);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(VR);
    c.localGet(VP);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(VP);
    c.localGet(VM);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(VM);
    c.localGet(REMOVED);
    c.i32Const(1);
    c.i32Add();
    c.localSet(REMOVED);
    c.br(0);
    c.end();
    c.end();
    // output = vr + (vr == vm || roundUp)
    c.localGet(VR);
    c.localGet(VR);
    c.localGet(VM);
    c.i64Eq();
    c.localGet(LASTD);
    c.i32Or();
    c.i64ExtendI32U();
    c.i64Add();
    c.localSet(OUTPUT);
  }
  c.end();

  c.localGet(OUTPUT);
  c.localGet(E10);
  c.localGet(REMOVED);
  c.i32Add();
  mb.setBody(d2d, locals, c.bytes());
}
