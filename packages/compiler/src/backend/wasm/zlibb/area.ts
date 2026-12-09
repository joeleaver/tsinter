/* The linear-memory work area: deflate's and inflate's region layouts,
 * inftrees.c's base and extra tables, the area's size, and the blobs
 * that initialize its static tables. */
import {
  W_SIZE,
  WINDOW_PADDING,
  HASH_SIZE,
  LIT_BUFSIZE,
  L_CODES,
  D_CODES,
  BL_CODES,
  HEAP_SIZE,
  MAX_BITS,
} from "./constants.js";
import { EXTRA_LBITS, EXTRA_DBITS, EXTRA_BLBITS, BL_ORDER, CONFIG, treeTables } from "./static-trees.js";

/* ── the work area ─────────────────────────────────────────────────────── */

/** A region allocator: offsets inside the work area, 4-aligned. */
export function layout(sizes: Record<string, number>): { off: Record<string, number>; total: number } {
  const off: Record<string, number> = {};
  let p = 0;
  for (const [k, n] of Object.entries(sizes)) {
    off[k] = p;
    p += (n + 3) & ~3;
  }
  return { off, total: p };
}

/** Deflate's regions. Static tables (blob-initialized) come last. */
export const DL = layout({
  WIN: (W_SIZE + WINDOW_PADDING) * 2,
  PREV: W_SIZE * 2,
  HEAD: HASH_SIZE * 2,
  PEND: LIT_BUFSIZE * 5,
  LTREE: HEAP_SIZE * 4,
  DTREE: (2 * D_CODES + 1) * 4,
  BLTREE: (2 * BL_CODES + 1) * 4,
  BLCOUNT: (MAX_BITS + 1) * 2,
  NEXTCODE: (MAX_BITS + 1) * 2,
  HEAP: HEAP_SIZE * 4,
  DEPTH: HEAP_SIZE,
  // the static blob, in this order
  SLTREE: (L_CODES + 2) * 4,
  SDTREE: D_CODES * 4,
  DISTCODE: 512,
  LENCODE: 256,
  BASELEN: 29 * 4,
  BASEDIST: 30 * 4,
  XLBITS: 29 * 4,
  XDBITS: 30 * 4,
  XBLBITS: 19 * 4,
  BLORDER: 19,
  CONFIG: 10 * 8,
});
export const D = DL.off as Record<
  | "WIN" | "PREV" | "HEAD" | "PEND" | "LTREE" | "DTREE" | "BLTREE" | "BLCOUNT" | "NEXTCODE" | "HEAP" | "DEPTH"
  | "SLTREE" | "SDTREE" | "DISTCODE" | "LENCODE" | "BASELEN" | "BASEDIST" | "XLBITS" | "XDBITS" | "XBLBITS" | "BLORDER" | "CONFIG",
  number
>;
export const D_BUF = D.PEND + (LIT_BUFSIZE << 1);
export const L_BUF = D.PEND + (LIT_BUFSIZE << 2);

/** Inflate's regions (the same area; one call runs at a time). */
export const IL = layout({
  LENS: 320 * 2,
  WORK: 288 * 2,
  CODES: 1924 * 4, // ENOUGH
  FIXED: 544 * 4,
  FLENS: 320 * 2,
  COUNT: 16 * 2,
  OFFS: 16 * 2,
  // the static blob
  ORDER: 19 * 2,
  LBASE: 31 * 2,
  LEXT: 31 * 2,
  DBASE: 32 * 2,
  DEXT: 32 * 2,
});
export const I = IL.off as Record<"LENS" | "WORK" | "CODES" | "FIXED" | "FLENS" | "COUNT" | "OFFS" | "ORDER" | "LBASE" | "LEXT" | "DBASE" | "DEXT", number>;
export const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258, 0, 0];
export const LEXT = [16, 16, 16, 16, 16, 16, 16, 16, 17, 17, 17, 17, 18, 18, 18, 18, 19, 19, 19, 19, 20, 20, 20, 20, 21, 21, 21, 21, 16, 203, 77];
export const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 0, 0];
export const DEXT = [16, 16, 16, 16, 17, 17, 18, 18, 19, 19, 20, 20, 21, 21, 22, 22, 23, 23, 24, 24, 25, 25, 26, 26, 27, 27, 28, 28, 29, 29, 64, 64];
export const ENOUGH_LENS = 1332;
export const ENOUGH_DISTS = 592;
export const CODES = 0;
export const LENS = 1;
export const DISTS = 2;

/** The work area's size: the larger of the two layouts. */
export const AREA = Math.max(DL.total, IL.total);

/** The deflate blob: SLTREE .. CONFIG as laid out above. */
export function deflateBlob(): Uint8Array {
  const t = treeTables();
  const base = D.SLTREE;
  const out = new Uint8Array(DL.total - base);
  const v = new DataView(out.buffer);
  for (let n = 0; n < L_CODES + 2; n++) {
    v.setUint16(D.SLTREE - base + n * 4, t.ltreeCode[n]!, true);
    v.setUint16(D.SLTREE - base + n * 4 + 2, t.ltreeLen[n]!, true);
  }
  for (let n = 0; n < D_CODES; n++) {
    v.setUint16(D.SDTREE - base + n * 4, t.dtreeCode[n]!, true);
    v.setUint16(D.SDTREE - base + n * 4 + 2, 5, true);
  }
  t.distCode.forEach((x, i) => v.setUint8(D.DISTCODE - base + i, x));
  t.lengthCode.forEach((x, i) => v.setUint8(D.LENCODE - base + i, x));
  t.baseLength.forEach((x, i) => v.setInt32(D.BASELEN - base + i * 4, x, true));
  t.baseDist.forEach((x, i) => v.setInt32(D.BASEDIST - base + i * 4, x, true));
  EXTRA_LBITS.forEach((x, i) => v.setInt32(D.XLBITS - base + i * 4, x, true));
  EXTRA_DBITS.forEach((x, i) => v.setInt32(D.XDBITS - base + i * 4, x, true));
  EXTRA_BLBITS.forEach((x, i) => v.setInt32(D.XBLBITS - base + i * 4, x, true));
  BL_ORDER.forEach((x, i) => v.setUint8(D.BLORDER - base + i, x));
  CONFIG.forEach((row, lv) => row.forEach((x, j) => v.setUint16(D.CONFIG - base + lv * 8 + j * 2, x, true)));
  return out;
}

export function inflateBlob(): Uint8Array {
  const base = I.ORDER;
  const out = new Uint8Array(IL.total - base);
  const v = new DataView(out.buffer);
  const put = (off: number, xs: number[]): void => xs.forEach((x, i) => v.setUint16(off - base + i * 2, x, true));
  put(I.ORDER, BL_ORDER);
  put(I.LBASE, LBASE);
  put(I.LEXT, LEXT);
  put(I.DBASE, DBASE);
  put(I.DEXT, DEXT);
  return out;
}
