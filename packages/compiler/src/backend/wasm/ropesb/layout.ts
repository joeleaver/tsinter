/* The constants Ropes and its parts read: V8's concatenation and length
 * limits, the short-tail merge bound and the flatten stack's size, the
 * eq/any reference types, and the `$rope` and `$slice` field indices. */
import type { ValType } from "../module.js";

/** V8's ConsString::kMinLength: a concatenation shorter than this is a
 * flat copy. */
export const CONS_MIN_LENGTH = 13;
/** Short-tail merging: a node's right child is rebuilt as one flat array
 * while the merged tail stays at or under this many code units. */
export const TAIL_MERGE_MAX = 32;
/** V8's String::kMaxLength (0x1fffffe8 on 64-bit): a concatenation
 * longer than this throws Node's catchable RangeError "Invalid string
 * length" (the `tooLong` dependency fills the exception cell; the caller's
 * pending check unwinds). Two lengths at most this sum within an i32. */
export const MAX_STRING_LENGTH = 0x1fff_ffe8;
/** The flatten stack: walking into the shorter child bounds the depth by
 * log2(2^30) + 1 entries; this is twice that. */
export const STACK_SLOTS = 64;

export const EQ_HEAP = -0x13;
export const ANY_HEAP = -0x12;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };
export const ANY_REF: ValType = { kind: "ref", nullable: true, typeIndex: ANY_HEAP };

/** Rope field indices. */
export const LEN = 0;
export const L = 1;
export const R = 2;
/** Slice view field indices (strings unit S3). */
export const SL_LEN = 0;
export const SL_BASE = 1;
export const SL_OFF = 2;
