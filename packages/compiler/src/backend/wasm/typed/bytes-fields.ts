/* $bytes's field indices, and the quieting of the f64 slot's undefined
 * pattern on a double read: what typedarrays.ts's BytesBuilder and its
 * parts (typed/) share. */
import { UNDEF_F64_BITS } from "../undef.js";
import { Code } from "../code.js";

// $bytes struct field indices (private to BytesBuilder and its parts —
// callers never need the raw layout; every access goes through a named helper).
export const STORAGE = 0;
export const OFF = 1;
export const BLEN = 2;
export const BYTES_LEVEL = 3;

/** Unit U (SEMANTICS.md S119): a double read from bytes whose bits are the
 * f64 slot's undefined pattern reads as that NaN QUIETED (the quiet bit
 * set) — a NaN, never the undefined. Rewrites the i64 bits in `bits`. */
export function emitNotUndefBits(c: Code, bits: number): void {
  c.localGet(bits);
  c.i64Const(UNDEF_F64_BITS);
  c.i64Eq();
  c.ifVoid();
  c.localGet(bits);
  c.i64Const(1n << 51n);
  c.i64Or();
  c.localSet(bits);
  c.end();
}
