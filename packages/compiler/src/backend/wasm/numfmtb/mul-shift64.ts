/* numfmt part: %w.mulShift64, Ryū's 64×128-bit multiply-and-shift. */
import { Code } from "../code.js";
import { I64 } from "../module.js";
import type { NumfmtCtx } from "./ctx.js";

/** ── %w.mulShift64(m, mulLo, mulHi, j) → i64 ─────────────────────────
 * (m × the 128-bit table entry) >> j, exactly d2s_intrinsics.h's plain-C
 * lane: two umul128s by 32-bit halves, carry, shiftright128 (j-64 is in
 * [49, 58], so both shift counts stay in range).
 *
 * Emits the body of the already-declared `mulShift64`. */
export function emitMulShift64(cx: NumfmtCtx, mulShift64: number): void {
  const { mb } = cx;
  const c = new Code();
  const M = 0;
  const LO = 1;
  const HI = 2;
  const J = 3;
  const SUM = 4; // i64
  const HIGH1 = 5; // i64
  const HIGH0 = 6; // i64
  const T = 7; // i64 scratch for umul128 internals
  // umul128(a, b): writes pHi into `hiDst` and, unless `loDst` is null
  // (high half only), pLo into `loDst`.
  const umul128 = (aLocal: number, bLocal: number, loDst: number | null, hiDst: number): void => {
    // b00 = aLo*bLo; b01 = aLo*bHi; b10 = aHi*bLo; b11 = aHi*bHi.
    // mid1 = b10 + (b00>>32); mid2 = b01 + (mid1 & M32);
    // pHi = b11 + (mid1>>32) + (mid2>>32); pLo = (mid2 << 32) | (b00 & M32).
    const aLo = (): void => {
      c.localGet(aLocal);
      c.i64Const(0xffff_ffffn);
      c.i64And();
    };
    const aHi = (): void => {
      c.localGet(aLocal);
      c.i64Const(32n);
      c.i64ShrU();
    };
    const bLo = (): void => {
      c.localGet(bLocal);
      c.i64Const(0xffff_ffffn);
      c.i64And();
    };
    const bHi = (): void => {
      c.localGet(bLocal);
      c.i64Const(32n);
      c.i64ShrU();
    };
    // T = b00
    aLo();
    bLo();
    c.i64Mul();
    c.localSet(T);
    // HIGH0 (reused as mid1 accumulator) = b10 + (b00 >> 32)
    aHi();
    bLo();
    c.i64Mul();
    c.localGet(T);
    c.i64Const(32n);
    c.i64ShrU();
    c.i64Add();
    c.localSet(hiDst); // mid1, provisionally in the hi destination
    // SUM (reused as mid2) = b01 + (mid1 & M32) — via stack juggling into
    // the destination temporaries to keep the local count flat.
    aLo();
    bHi();
    c.i64Mul();
    c.localGet(hiDst);
    c.i64Const(0xffff_ffffn);
    c.i64And();
    c.i64Add();
    // stack: mid2. pLo first (needs mid2 & M32, plus b00's low half).
    if (loDst !== null) {
      c.localSet(loDst); // park mid2
      c.localGet(loDst);
      c.i64Const(32n);
      c.i64Shl();
      c.localGet(T);
      c.i64Const(0xffff_ffffn);
      c.i64And();
      c.i64Or();
      // stack: [pLo]. pHi = b11 + (mid1 >> 32) + (mid2 >> 32).
      c.localGet(hiDst); // mid1
      c.i64Const(32n);
      c.i64ShrU();
      aHi();
      bHi();
      c.i64Mul();
      c.i64Add();
      c.localGet(loDst); // mid2 (still parked)
      c.i64Const(32n);
      c.i64ShrU();
      c.i64Add();
      c.localSet(hiDst);
      c.localSet(loDst); // the pLo computed above
    } else {
      // hi only: pHi = b11 + (mid1 >> 32) + (mid2 >> 32)
      c.i64Const(32n);
      c.i64ShrU();
      c.localGet(hiDst);
      c.i64Const(32n);
      c.i64ShrU();
      c.i64Add();
      aHi();
      bHi();
      c.i64Mul();
      c.i64Add();
      c.localSet(hiDst);
    }
  };
  // low1/high1 = umul128(m, mulHi)
  umul128(M, HI, SUM, HIGH1); // SUM = low1
  // high0 = umul128(m, mulLo).hi
  umul128(M, LO, null, HIGH0);
  // sum = high0 + low1; carry into high1
  c.localGet(HIGH0);
  c.localGet(SUM);
  c.i64Add();
  c.localSet(SUM);
  c.localGet(SUM);
  c.localGet(HIGH0);
  c.i64LtU();
  c.ifVoid();
  c.localGet(HIGH1);
  c.i64Const(1n);
  c.i64Add();
  c.localSet(HIGH1);
  c.end();
  // shiftright128(sum, high1, j - 64)
  c.localGet(HIGH1);
  c.i32Const(64);
  c.localGet(J);
  c.i32Sub(); // 64 - (j - 64) = 128 - j
  c.i32Const(64);
  c.i32Add(); // 128 - j ... wait: dist = j - 64; left count = 64 - dist = 128 - j
  c.i64ExtendI32S();
  c.i64Shl();
  c.localGet(SUM);
  c.localGet(J);
  c.i32Const(64);
  c.i32Sub();
  c.i64ExtendI32S();
  c.i64ShrU();
  c.i64Or();
  mb.setBody(mulShift64, [I64, I64, I64, I64], c.bytes());
}
