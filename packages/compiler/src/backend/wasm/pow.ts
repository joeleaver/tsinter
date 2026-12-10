/* `**`'s general-exponent core, as Node computes it on Linux x86-64 with the GNU C
 * Library 2.43's FMA build of `pow` (SEMANTICS.md S079).
 *
 * A transcription of ARM optimized-routines
 * (https://github.com/ARM-software/optimized-routines, commit
 * 375f32ed2f7098090f41795ad363822752a25a65): math/pow.c, math/pow_common.h and
 * math/math_config.h, with the tables of math/pow_log_data.c and math/exp_data.c
 * (pow-tables.ts) -- the upstream of the GNU C Library's pow. It follows the fma
 * code path (HAVE_FAST_FMA), and the x86-64 rounding path of exp (TOINT_INTRINSICS
 * off: kd = z + Shift, ki = its bits, kd -= Shift). Every a*b+c that glibc 2.43's
 * x86-64 FMA build of pow fuses (21 sites: the source's three explicit fma calls and
 * eighteen its compiler contracted) is computed by an EXACT software fused
 * multiply-add, and the four a*b+c it leaves unfused are a product then a sum; the
 * site list (SITE, powb/consts.ts) names each one. WebAssembly has no fma instruction (relaxed-simd's
 * madd is not deterministic), so the exact fma is built from IEEE-754 double
 * operations: an exact two-product (Veltkamp split, Dekker), an exact TwoSum, a
 * round-to-odd sum of the two low parts, and one final round-to-nearest sum
 * (Boldo and Melquiond, "Emulation of FMA and correctly rounded sums: proved
 * algorithms using rounding to odd", IEEE Transactions on Computers 57(4), 2008).
 * Its preconditions -- |a|, |b| < 2^995, and a*b zero or at least 2^-969 in
 * magnitude -- hold at every site of this core by construction.
 *
 * The same specification is transcribed twice: once as WebAssembly
 * (buildPowCore, the run-time core behind %w.jsPow), once as TypeScript
 * (jsPowValue, the value tryFoldFloatConst folds a literal-literal `**` to). Both
 * read the one table module and the one SITE list; the TypeScript uses only
 * IEEE-754 binary64 + - * / and a correctly rounded Math.sqrt, so a folded value
 * equals the run-time value on every engine the compiler runs on and never
 * depends on the compiling host's own pow.
 *
 * Layout: this file holds the TypeScript transcription (makeCore, powCoreValue,
 * jsPowValue) and buildPowCore, which runs the WebAssembly emitters of powb/ in
 * order: tables.ts declares the two tables, fma-exact.ts builds %w.fmaExact, and
 * %w.powCore's body is emitted over one CoreFrame (core-frame.ts: its Code,
 * locals and shared helpers) by special-inputs.ts, log-inline.ts and
 * exp-inline.ts, in math/pow.c's order. consts.ts holds SITE and the constants
 * both transcriptions share.
 *
 * Upstream notice (math/pow.c):
 *   Copyright (c) 2018-2026, Arm Limited.
 *   SPDX-License-Identifier: MIT OR Apache-2.0 WITH LLVM-exception
 */

import { F64, type ModuleBuilder } from "./module.js";
import {
  EXP_INVLN2N,
  EXP_NEGLN2HIN,
  EXP_NEGLN2LON,
  EXP_POLY,
  EXP_SHIFT,
  EXP_TAB,
  POW_LOG_LN2HI,
  POW_LOG_LN2LO,
  POW_LOG_POLY,
  POW_LOG_TAB,
} from "./pow-tables.js";
import { INF_BITS2, M64, OFF, ONE_BITS, SIGN_BIAS, SITE, SPLIT } from "./powb/consts.js";
import { openCoreFrame } from "./powb/core-frame.js";
import { emitExpInline } from "./powb/exp-inline.js";
import { buildFmaExact } from "./powb/fma-exact.js";
import { emitLogInline } from "./powb/log-inline.js";
import { emitDecodeOperands, emitSpecialInputs } from "./powb/special-inputs.js";
import { declarePowTables, emitMaterializeTables } from "./powb/tables.js";

export { SITE };

/** The TypeScript core, built once on first use (its typed-array scratch lives in
 * the closure makeCore returns, not at module scope). */
const cache: { core: ((x: number, y: number) => number) | null } = { core: null };

function makeCore(): (x: number, y: number) => number {
  const F = new Float64Array(1);
  const U = new BigUint64Array(F.buffer);
  const asd = (u: bigint): number => {
    U[0] = u;
    return F[0]!;
  };
  const asu = (d: number): bigint => {
    F[0] = d;
    return U[0]!;
  };
  /** 2^e for a normal-range e, from its bits. */
  const p2 = (e: number): number => asd(BigInt(e + 1023) << 52n);
  const TWO769 = p2(769);
  const TWOM767 = p2(-767);
  const TWO1009 = p2(1009);
  const TWOM1022 = p2(-1022);
  const TWO52 = p2(52);
  const LN2HI = asd(POW_LOG_LN2HI);
  const LN2LO = asd(POW_LOG_LN2LO);
  const A = POW_LOG_POLY.map(asd);
  const TAB = POW_LOG_TAB.map(asd);
  const INVLN2N = asd(EXP_INVLN2N);
  const NEGLN2HIN = asd(EXP_NEGLN2HIN);
  const NEGLN2LON = asd(EXP_NEGLN2LON);
  const SHIFT = asd(EXP_SHIFT);
  const C = EXP_POLY.map(asd);

  /** The exact fused multiply-add (see the file header). */
  const fma = (a: number, b: number, c: number): number => {
    const p = a * b;
    if (p === 0) return p + c; // a or b is zero: the sum is exact, signed zeros included
    const ta = SPLIT * a;
    const ah = ta - (ta - a);
    const al = a - ah;
    const tb = SPLIT * b;
    const bh = tb - (tb - b);
    const bl = b - bh;
    const pl = al * bl - (((p - ah * bh) - al * bh) - ah * bl);
    const th = c + p;
    const bb = th - c;
    const tl = (c - (th - bb)) + (p - bb);
    let s = tl + pl;
    const sb = s - tl;
    const e = (tl - (s - sb)) + (pl - sb);
    if (e !== 0) {
      let u = asu(s);
      if ((u & 1n) === 0n) {
        u = (e > 0) === (s > 0) ? u + 1n : u - 1n;
        s = asd(u);
      }
    }
    return th + s;
  };
  /** A site glibc's FMA build fuses. */
  const fmaAt = (_site: number, a: number, b: number, c: number): number => fma(a, b, c);
  /** A site glibc's FMA build leaves unfused: the rounded product, then the sum. */
  const mulAdd = (_site: number, a: number, b: number, c: number): number => a * b + c;

  const oflow = (neg: boolean): number => (neg ? -TWO769 : TWO769) * TWO769;
  const uflow = (neg: boolean): number => (neg ? -TWOM767 : TWOM767) * TWOM767;
  /** 0: not an integer, 1: odd, 2: even; iy is a nonzero finite double's bits. */
  const checkint = (iy: bigint): number => {
    const e = Number((iy >> 52n) & 0x7ffn);
    if (e < 0x3ff) return 0;
    if (e > 0x3ff + 52) return 2;
    const sh = BigInt(0x3ff + 52 - e);
    if ((iy & ((1n << sh) - 1n)) !== 0n) return 0;
    if ((iy & (1n << sh)) !== 0n) return 1;
    return 2;
  };
  const zeroinfnan = (i: bigint): boolean => ((2n * i - 1n) & M64) >= ((INF_BITS2 - 1n) & M64);
  const top12 = (d: number): number => Number(asu(d) >> 52n);

  return (x: number, y: number): number => {
    let signBias = 0;
    let ix = asu(x);
    const iy = asu(y);
    let topx = top12(x);
    const topy = top12(y);
    if (((topx - 0x001) >>> 0) >= 0x7ff - 0x001 || (((topy & 0x7ff) - 0x3be) >>> 0) >= 0x43e - 0x3be) {
      if (zeroinfnan(iy)) {
        if (((2n * iy) & M64) === 0n) return 1.0;
        if (ix === ONE_BITS) return 1.0;
        if (((2n * ix) & M64) > INF_BITS2 || ((2n * iy) & M64) > INF_BITS2) return x + y;
        if (((2n * ix) & M64) === 2n * ONE_BITS) return 1.0;
        if ((((2n * ix) & M64) < 2n * ONE_BITS) === (iy >> 63n === 0n)) return 0.0;
        return y * y;
      }
      if (zeroinfnan(ix)) {
        let x2 = x * x;
        if (ix >> 63n !== 0n && checkint(iy) === 1) x2 = -x2;
        return iy >> 63n !== 0n ? 1 / x2 : x2;
      }
      if (ix >> 63n !== 0n) {
        const yint = checkint(iy);
        if (yint === 0) return (x - x) / (x - x);
        if (yint === 1) signBias = SIGN_BIAS;
        ix &= 0x7fffffffffffffffn;
        topx &= 0x7ff;
      }
      if ((((topy & 0x7ff) - 0x3be) >>> 0) >= 0x43e - 0x3be) {
        if (ix === ONE_BITS) return 1.0;
        if ((topy & 0x7ff) < 0x3be) return ix > ONE_BITS ? 1.0 + y : 1.0 - y;
        return (ix > ONE_BITS) === (topy < 0x800) ? oflow(false) : uflow(false);
      }
      if (topx === 0) {
        ix = asu(x * TWO52) & 0x7fffffffffffffffn;
        ix = (ix - (52n << 52n)) & M64;
      }
    }
    // log_inline: ly + ltail = log(|x|)
    const tmp = (ix - OFF) & M64;
    const i = Number((tmp >> 45n) & 127n);
    const kd = Number(BigInt.asIntN(64, tmp) >> 52n);
    const iz = (ix - (tmp & (0xfffn << 52n))) & M64;
    const z = asd(iz);
    const invc = TAB[3 * i]!;
    const logc = TAB[3 * i + 1]!;
    const logctail = TAB[3 * i + 2]!;
    const r = fmaAt(SITE.F01, z, invc, -1.0);
    const t1 = fmaAt(SITE.F02, kd, LN2HI, logc);
    const t2 = t1 + r;
    const lo1 = fmaAt(SITE.F03, kd, LN2LO, logctail);
    const lo2 = t1 - t2 + r;
    const ar = A[0]! * r;
    const ar2 = r * ar;
    const ar3 = r * ar2;
    const hi = mulAdd(SITE.N01, r, ar, t2);
    const lo3 = fmaAt(SITE.F04, ar, r, -ar2);
    const lo4 = mulAdd(SITE.N02, r, ar, t2 - hi);
    const q12 = fmaAt(SITE.F05, r, A[2]!, A[1]!);
    const q34 = fmaAt(SITE.F06, r, A[4]!, A[3]!);
    const q56 = fmaAt(SITE.F07, r, A[6]!, A[5]!);
    const q36 = fmaAt(SITE.F08, ar2, q56, q34);
    const q = fmaAt(SITE.F09, ar2, q36, q12);
    let sum = lo1 + lo2;
    sum = sum + lo3;
    sum = sum + lo4;
    const lo = fmaAt(SITE.F10, ar3, q, sum);
    const ly = hi + lo;
    const ltail = hi - ly + lo;
    // exp_inline(ehi, elo, signBias)
    const ehi = y * ly;
    let abstop = top12(ehi) & 0x7ff;
    if (((abstop - 0x3c9) >>> 0) >= 0x408 - 0x3c9) {
      if (((abstop - 0x3c9) >>> 0) >= 0x80000000) {
        const one = 1.0 + ehi;
        return signBias !== 0 ? -one : one;
      }
      if (abstop >= 0x409) return asu(ehi) >> 63n !== 0n ? uflow(signBias !== 0) : oflow(signBias !== 0);
      abstop = 0;
    }
    const xtail = fmaAt(SITE.F12, y, ltail, fmaAt(SITE.F11, y, ly, -ehi));
    const zk = fmaAt(SITE.F13, INVLN2N, ehi, SHIFT);
    const ki = asu(zk);
    const kd2 = zk - SHIFT;
    const rr = fmaAt(SITE.F14, kd2, NEGLN2HIN, ehi);
    let er = fmaAt(SITE.F15, kd2, NEGLN2LON, rr);
    er = er + xtail;
    const idx = Number(2n * (ki & 127n));
    const top = ((ki + BigInt(signBias)) << 45n) & M64;
    const tail = asd(EXP_TAB[idx]!);
    let sbits = (EXP_TAB[idx + 1]! + top) & M64;
    const r2 = er * er;
    const c23 = fmaAt(SITE.F16, er, C[1]!, C[0]!);
    const c45 = fmaAt(SITE.F17, er, C[3]!, C[2]!);
    const t = fmaAt(SITE.F18, r2, c23, tail + er);
    const r4 = r2 * r2;
    const etmp = fmaAt(SITE.F19, r4, c45, t);
    if (abstop === 0) {
      // specialcase(etmp, sbits, ki)
      if ((ki & 0x80000000n) === 0n) {
        const sc = asd((sbits - (1009n << 52n)) & M64);
        const yk = fmaAt(SITE.F21, sc, etmp, sc);
        return yk * TWO1009;
      }
      sbits = (sbits + (1022n << 52n)) & M64;
      const sc = asd(sbits);
      let yk = mulAdd(SITE.N03, sc, etmp, sc);
      if (Math.abs(yk) < 1.0) {
        const one = yk < 0.0 ? -1.0 : 1.0;
        let lok = mulAdd(SITE.N04, sc, etmp, sc - yk);
        const hik = one + yk;
        lok = one - hik + yk + lok;
        yk = hik + lok - one;
        if (yk === 0) yk = asd(sbits & 0x8000000000000000n);
      }
      return TWOM1022 * yk;
    }
    const scale = asd(sbits);
    return fmaAt(SITE.F20, scale, etmp, scale);
  };
}

/** glibc's pow on every operand pair (the core the helper's last arm reaches). */
export function powCoreValue(x: number, y: number): number {
  if (cache.core === null) cache.core = makeCore();
  return cache.core(x, y);
}

/** Is v an odd integer? The helper's pushIsOddInteger: 0 for a non-finite v. */
function isOddInteger(v: number): boolean {
  if (v - v !== 0) return false;
  const t = Math.trunc(v);
  if (t !== v) return false;
  return t - Math.trunc(t / 2) * 2 !== 0;
}

/** `x ** y` exactly as %w.jsPow computes it, arm for arm (emitter.ts,
 * jsPowHelper): the ECMA-262 ladder, V8's y === 2 and y === 0.5 pre-cases, then
 * the core. A NaN result's payload is not modelled (the fold substitutes the
 * canonical NaN, S036). */
export function jsPowValue(x: number, y: number): number {
  if (y !== y) return NaN;
  if (y === 0) return 1;
  if (x !== x) return NaN;
  if (x === Infinity) return y > 0 ? Infinity : 0;
  if (y === Infinity) {
    const ax = Math.abs(x);
    return ax > 1 ? Infinity : ax < 1 ? 0 : NaN;
  }
  if (y === -Infinity) {
    const ax = Math.abs(x);
    return ax > 1 ? 0 : ax < 1 ? Infinity : NaN;
  }
  if (x === -Infinity) {
    if (y > 0) return isOddInteger(y) ? -Infinity : Infinity;
    return isOddInteger(y) ? -0 : 0;
  }
  if (x === 0) {
    if (1 / x === -Infinity) {
      if (y > 0) return isOddInteger(y) ? -0 : 0;
      return isOddInteger(y) ? -Infinity : Infinity;
    }
    return y > 0 ? 0 : Infinity;
  }
  if (x < 0 && Math.trunc(y) !== y) return NaN;
  if (y === 2) return x * x;
  if (y === 0.5) return Math.sqrt(x + 0);
  return powCoreValue(x, y);
}

/** Declares %w.fmaExact and %w.powCore in `mb` and returns %w.powCore's index:
 * (x: f64, y: f64) -> f64, glibc's pow on every operand pair. Call at most once
 * per module (the emitter caches the index). */
export function buildPowCore(mb: ModuleBuilder): number {
  const tables = declarePowTables(mb);
  const fmaFn = buildFmaExact(mb);

  // ── %w.powCore(x, y) → f64 ───────────────────────────────────────────────
  const coreFn = mb.declareFunc(mb.funcType([F64, F64], [F64]), "%w.powCore");
  const f = openCoreFrame(tables, fmaFn);
  emitMaterializeTables(f.c, tables);
  emitDecodeOperands(f);
  emitSpecialInputs(f);
  emitLogInline(f);
  emitExpInline(f);
  mb.setBody(coreFn, [...f.locals], f.c.bytes());
  return coreFn;
}
