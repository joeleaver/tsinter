/* The field indices of $big (v, mag), V8's BigInt size limit and its
 * RangeError message, and the least i64. */

export const V = 0;
export const MAG = 1;
/** V8's BigInt::kMaxLengthBits. */
export const MAX_BITS = 1n << 30n;
export const MIN_I64 = -(1n << 63n);

export const BIGINT_SIZE_MSG = "Maximum BigInt size exceeded";

/** V8's TypeError for ToBigInt(undefined). */
export const MISSING_TO_BIGINT_MSG = "Cannot convert undefined to a BigInt";
/** V8's TypeError for an operator over a bigint and a value of another type. */
export const MIXED_BIGINT_MSG = "Cannot mix BigInt and other types, use explicit conversions";
