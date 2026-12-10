/* The field indices of $big (v, mag), V8's BigInt size limit and its
 * RangeError message, and the least i64. */

export const V = 0;
export const MAG = 1;
/** V8's BigInt::kMaxLengthBits. */
export const MAX_BITS = 1n << 30n;
export const MIN_I64 = -(1n << 63n);

export const BIGINT_SIZE_MSG = "Maximum BigInt size exceeded";
