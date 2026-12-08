/* The map struct's field indices, the empty bucket, the identity-hash
 * slot, the lookup memo's A/B switch and the key hash's mix constant:
 * what maps.ts's MapBuilder and its parts (map/) share. */

// Struct field indices.
export const NENTRIES = 0;
export const NLIVE = 1;
export const NBUCKETS = 2;
export const ITERDEPTH = 3;
export const KEYS = 4;
export const VALS = 5;
export const LIVE = 6;
export const BUCKETS = 7;

export const EMPTY = -1;
/** Perf unit P1: SCRIPTC_WASM_NO_MAPMEMO=1 drops the string-key lookup
 * memo (A/B). */
export const NO_MAPMEMO = process.env["SCRIPTC_WASM_NO_MAPMEMO"] === "1";
/** The map struct's identity-hash slot (MapBuilder.idSlot). */
export const MAP_IDH = 8;

/** An odd 64-bit multiplicative-hash constant (splitmix64/Fibonacci-hashing
 * family) — mixes an f64's bit pattern into well-distributed high bits,
 * taken via a 32-bit right shift. The exact constant is unobservable (see
 * maps.ts's header): only bucket-consistency with equality matters. Written
 * in i64's SIGNED two's-complement form (0x9e3779b97f4a7c15's top bit is
 * set, so the unsigned hex literal is out of sleb128's signed i64 range —
 * `i64.const` only ever encodes a signed value; the BIT PATTERN is
 * identical either way, which is all i64Mul/i64ShrU care about). */
export const HASH_MIX = -7046029254386353131n;
