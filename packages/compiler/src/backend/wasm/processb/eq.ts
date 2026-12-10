/* The abstract `eq` heap type and its nullable ref, the exit listener
 * struct's callback storage type. */
import type { ValType } from "../module.js";

/** The abstract `eq` heap type (WasmGC's common ancestor for every GC
 * struct/array) — the sleb-encoded negative heap-type code, the same
 * numbering convention `EQ_HEAP_STUB`/`EQ_REF_STUB` already use in the
 * bytes-validate/bytes-flag test fixtures (-0x13). Used ONLY as the exit
 * listener struct's `cb` field storage type, so a closure of EITHER arity
 * can occupy the SAME field via wasm's ordinary struct-field upcast (no
 * cast instruction needed to store a subtype into a supertype-typed
 * field) — `exitDrain` casts back down using the shape tag recorded
 * alongside it. */
export const EQ_HEAP = -0x13;
export const REF_EQ: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };
