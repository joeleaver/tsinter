/* The generic vector's struct field indices (its length, its buffer and
 * the identity-hash slot): what arrays.ts's VecBuilder, its parts (vec/)
 * and the modules that read a vector directly share. */

// Vec struct field indices — exported so callers holding a bare
// (struct, bufType) pair from VecInfo (map/convert.ts's addAll/toArray, which
// read/write a caller-supplied seed/target vec directly rather than
// going through this builder's own methods) don't have to hardcode the
// layout as an undocumented assumption (review MINOR-2).
export const LEN = 0;
export const BUF = 1;
/** The identity-hash slot, in a module with identity-keyed containers. */
export const VEC_IDH = 2;
