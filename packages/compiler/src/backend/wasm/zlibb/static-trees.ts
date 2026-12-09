/* trees.c's static tables (the extra-bits tables, the bit-length code
 * order, deflate's configuration table) and the static trees as
 * tr_static_init computes them. */
import { L_CODES, D_CODES, MAX_BITS } from "./constants.js";

/* ── trees.c's static tables, as tr_static_init computes them ─────────── */
export const EXTRA_LBITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
export const EXTRA_DBITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
export const EXTRA_BLBITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 7];
export const BL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
/** deflate.c's configuration_table: good, lazy, nice, chain per level. */
export const CONFIG = [
  [0, 0, 0, 0], [4, 4, 8, 4], [4, 5, 16, 8], [4, 6, 32, 32], [4, 4, 16, 16],
  [8, 16, 32, 32], [8, 16, 128, 128], [8, 32, 128, 256], [32, 128, 258, 1024], [32, 258, 258, 4096],
];

export function biReverse(code: number, len: number): number {
  let res = 0;
  do {
    res |= code & 1;
    code >>>= 1;
    res <<= 1;
  } while (--len > 0);
  return res >>> 1;
}

export interface TreeTables {
  ltreeCode: number[];
  ltreeLen: number[];
  dtreeCode: number[];
  distCode: number[];
  lengthCode: number[];
  baseLength: number[];
  baseDist: number[];
}

/** tr_static_init (with GEN_TREES_H's computation, which trees.h prints). */
export function treeTables(): TreeTables {
  const lengthCode: number[] = new Array<number>(256).fill(0);
  const baseLength: number[] = new Array<number>(29).fill(0);
  const distCode: number[] = new Array<number>(512).fill(0);
  const baseDist: number[] = new Array<number>(30).fill(0);
  let length = 0;
  let code: number;
  for (code = 0; code < 28; code++) {
    baseLength[code] = length;
    for (let n = 0; n < 1 << EXTRA_LBITS[code]!; n++) lengthCode[length++] = code;
  }
  lengthCode[length - 1] = code;
  let dist = 0;
  for (code = 0; code < 16; code++) {
    baseDist[code] = dist;
    for (let n = 0; n < 1 << EXTRA_DBITS[code]!; n++) distCode[dist++] = code;
  }
  dist >>= 7;
  for (; code < D_CODES; code++) {
    baseDist[code] = dist << 7;
    for (let n = 0; n < 1 << (EXTRA_DBITS[code]! - 7); n++) distCode[256 + dist++] = code;
  }
  const blCount = new Array<number>(MAX_BITS + 1).fill(0);
  const ltreeLen = new Array<number>(L_CODES + 2).fill(0);
  let n = 0;
  for (; n <= 143; n++) {
    ltreeLen[n] = 8;
    blCount[8] = blCount[8]! + 1;
  }
  for (; n <= 255; n++) {
    ltreeLen[n] = 9;
    blCount[9] = blCount[9]! + 1;
  }
  for (; n <= 279; n++) {
    ltreeLen[n] = 7;
    blCount[7] = blCount[7]! + 1;
  }
  for (; n <= 287; n++) {
    ltreeLen[n] = 8;
    blCount[8] = blCount[8]! + 1;
  }
  // gen_codes(static_ltree, L_CODES + 1, bl_count)
  const nextCode = new Array<number>(MAX_BITS + 1).fill(0);
  let c = 0;
  for (let bits = 1; bits <= MAX_BITS; bits++) {
    c = (c + blCount[bits - 1]!) << 1;
    nextCode[bits] = c & 0xffff;
  }
  const ltreeCode = new Array<number>(L_CODES + 2).fill(0);
  for (n = 0; n <= L_CODES + 1; n++) {
    const len = ltreeLen[n]!;
    if (len === 0) continue;
    ltreeCode[n] = biReverse(nextCode[len]!, len);
    nextCode[len] = (nextCode[len]! + 1) & 0xffff;
  }
  const dtreeCode: number[] = [];
  for (n = 0; n < D_CODES; n++) dtreeCode.push(biReverse(n, 5));
  return { ltreeCode, ltreeLen, dtreeCode, distCode, lengthCode, baseLength, baseDist };
}
