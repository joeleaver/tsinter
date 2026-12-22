/* Node's open flag strings (stringToFlags, lib/internal/fs/utils.js) as
 * the host contract's small enum (abi.ts op 21): never raw O_* bits, which
 * differ per OS. The hosts map each code back (wn_fs.c open_flags, the
 * harness's OPEN_FLAGS_BY_CODE). The emitter encodes an `fsp.open` flags
 * strLit by it; the frontend asks it which spellings share a disposition
 * ('wx' and 'xw'), so a held flag of the same code runs (SEMANTICS.md S162
 * item 8). */
export const OPEN_FLAG_CODES: Readonly<Record<string, number>> = {
  r: 0, "r+": 1, w: 2, wx: 3, "w+": 4, "wx+": 5, a: 6, ax: 7, "a+": 8, "ax+": 9,
  rs: 10, sr: 10, "rs+": 11, "sr+": 11, xw: 3, "xw+": 5, xa: 7, as: 12, sa: 12, "xa+": 9, "as+": 13, "sa+": 13,
};
