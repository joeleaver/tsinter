/* The constants both transcriptions of `**`'s general-exponent core share --
 * pow.ts's TypeScript core (makeCore) and the WebAssembly emitters in powb/ --
 * with the site list that names every a*b+c of the core (SEMANTICS.md S079). */

/** The a*b+c sites of the core, numbered in source order. F01-F21 are fused in
 * glibc 2.43's x86-64 FMA build of pow (each an exact software fma here); N01-N04
 * are left unfused there (a rounded product, then a sum). Both transcriptions
 * (pow.ts's makeCore; powb/log-inline.ts and powb/exp-inline.ts) name every site
 * by this list, exactly once each. */
export const SITE = {
  F01: 1, // log: r = fma(z, invc, -1)
  F02: 2, // log: t1 = kd*Ln2hi + logc
  F03: 3, // log: lo1 = kd*Ln2lo + logctail
  F04: 4, // log: lo3 = fma(ar, r, -ar2)
  F05: 5, // log: A[1] + r*A[2]
  F06: 6, // log: A[3] + r*A[4]
  F07: 7, // log: A[5] + r*A[6]
  F08: 8, // log: (A[3] + r*A[4]) + ar2*(A[5] + r*A[6])
  F09: 9, // log: (A[1] + r*A[2]) + ar2*(F08)
  F10: 10, // log: lo = lo1 + lo2 + lo3 + lo4 + ar3*(F09), fused into the last addition
  F11: 11, // pow: fma(y, hi, -ehi)
  F12: 12, // pow: elo = y*lo + F11
  F13: 13, // exp: kd = InvLn2N*x + Shift
  F14: 14, // exp: x + kd*NegLn2hiN
  F15: 15, // exp: r = F14 + kd*NegLn2loN
  F16: 16, // exp: C2 + r*C3
  F17: 17, // exp: C4 + r*C5
  F18: 18, // exp: (tail + r) + r2*F16
  F19: 19, // exp: tmp = F18 + (r2*r2)*F17
  F20: 20, // exp: scale + scale*tmp
  F21: 21, // specialcase, k > 0: scale + scale*tmp
  N01: 101, // log: hi = t2 + ar2 (ar2 = r*ar)
  N02: 102, // log: lo4 = t2 - hi + ar2
  N03: 103, // specialcase, k < 0: y = scale + scale*tmp
  N04: 104, // specialcase, k < 0: lo = scale - y + scale*tmp
} as const;

export const SPLIT = 134217729; // 2^27 + 1, the Veltkamp split constant
export const OFF = 0x3fe6955500000000n;
export const M64 = 0xffffffffffffffffn;
export const ONE_BITS = 0x3ff0000000000000n;
export const INF_BITS2 = 0xffe0000000000000n; // 2 * the bits of +Infinity (mod 2^64)
export const SIGN_BIAS = 0x40000; // 0x800 << EXP_TABLE_BITS

/** A double from its bits, for an f64.const immediate. */
export function f64Of(bits: bigint): number {
  const f = new Float64Array(1);
  new BigUint64Array(f.buffer)[0] = bits;
  return f[0]!;
}
