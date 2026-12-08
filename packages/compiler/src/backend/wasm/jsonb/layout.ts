/* JSON's constants: the depth cap (C's SCR_JSON_MAX_DEPTH), the eq heap
 * type circular detection compares by, a seen frame's field indices
 * and V8's snippet bounds. What json.ts's JsonBuilder and its parts
 * (jsonb/) share. */
import type { ValType } from "../module.js";

/** C's SCR_JSON_MAX_DEPTH. SEMANTICS.md S013. */
export const MAX_DEPTH = 1000;

/** The abstract `eq` heap type's s33 encoding. Every GC struct and array
 * is a subtype, and unlike `any` it admits `ref.eq` — which is exactly
 * what circular detection compares. */
export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/** `json:seen` field indices — one circular-detection frame. */
export const SEEN_PTR = 0;
export const SEEN_IS_ARRAY = 1;
export const SEEN_PROP = 2;
export const SEEN_INDEX = 3;

/** V8 prints the whole input when it is this short, and otherwise a
 * window of this radius around the offending position, with an ellipsis
 * on whichever side it truncated. Reverse-engineered against Node across
 * error-at-start / at-end / in-middle at lengths 14-95. */
export const SNIPPET_WHOLE_MAX = 20;
export const SNIPPET_RADIUS = 10;
