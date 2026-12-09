/* The node:events registry's struct layout: the eq heap type, the field
 * indices of the registry, the general and 'error' bucket and entry
 * families and the dynamic-mode listener env, and the emitter root
 * struct's injected prefix fields. */
import type { ValType } from "../module.js";

export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/** `$eeReg`'s field indices. */
export const REG_HEAD = 0;
export const REG_ERRBUCKET = 1;
export const REG_MAX = 2;
export const REG_SHAPE = 3;
/** STAGE C PASS 2: the eventNames()/'error' fix — a monotonic
 * insertion-sequence counter, read-then-incremented every time a NEW
 * name bucket (general OR the dedicated 'error' one) is created, never
 * on reuse. namesArr()'s own header has the full story (measured
 * against ten Node cases): the general bucket chain and the SEPARATE
 * error bucket carry no relative-order information between them today
 * — REG_SEQ plus each bucket's own stamp is what recovers it. */
export const REG_SEQ = 4;

/** `$eeBucketErr`'s field indices — the 'error' event's dedicated,
 * direct-reference family (no `name`/`next`: at most one per registry,
 * referenced straight off `$eeReg.errBucket` — see the file's ABI note). */
export const BUCKETERR_EHEAD = 0;
export const BUCKETERR_ETAIL = 1;
export const BUCKETERR_N = 2;
export const BUCKETERR_WARNED = 3;
/** This bucket's OWN stamp off REG_SEQ, taken once at CREATION
 * (errBucketEnsure's own "REG_ERRBUCKET was null" branch) — namesArr()'s
 * own header. */
export const BUCKETERR_SEQ = 4;
/** STAGE C PASS 2, shape-mode: TRUE for the err-bucket a stream's OWN
 * construction pre-creates ('error' is reserved rank 2 in every measured
 * canonical order, but rides the err-bucket, not the main chain — the
 * gate's own named hole in the first design). A reserved bucket LINGERS
 * empty (errUnlinkEntry/errRemoveAll skip the null-out) so its seq/
 * position survives a later re-add; an ordinary `.on('error', ...)`-
 * created bucket (this field FALSE, the default) keeps the plain
 * gone-on-empty/fresh-on-re-add semantic already shipped — namesArr()'s
 * own header, the composition measurement. */
export const BUCKETERR_RESERVED = 5;

/** `$eeEntryErr`'s field indices. */
export const ENTRYERR_CLOS = 0;
export const ENTRYERR_THUNK = 1;
export const ENTRYERR_ORIG = 2;
export const ENTRYERR_ONCE = 3;
export const ENTRYERR_FIRED = 4;
export const ENTRYERR_NEXT = 5;

/** `$eeBucket`'s field indices (the general, dyn-array-dispatched family). */
export const BUCKET_NAME = 0;
export const BUCKET_EHEAD = 1;
export const BUCKET_ETAIL = 2;
export const BUCKET_N = 3;
export const BUCKET_WARNED = 4;
export const BUCKET_NEXT = 5;
/** This bucket's OWN stamp off REG_SEQ, taken once at CREATION
 * (bucketEnsure's own "not found" branch) — namesArr()'s own header. */
export const BUCKET_SEQ = 6;
/** STAGE C PASS 2, shape-mode: TRUE for a stream's own construction-
 * created reserved-name bucket — unlinkEntry skips bucketDrop() on this
 * one when it empties (lingers, keeps its seq/position for a later
 * re-add); FALSE (the default) keeps the existing plain gone-on-empty
 * behavior. BUCKETERR_RESERVED's own header, the same mechanism split
 * onto the main chain's bucket family. */
export const BUCKET_RESERVED = 7;

/** `$eeEntry`'s field indices. */
export const ENTRY_CLOS = 0;
export const ENTRY_THUNK = 1;
export const ENTRY_ORIG = 2;
export const ENTRY_ONCE = 3;
export const ENTRY_FIRED = 4;
export const ENTRY_NEXT = 5;

/** `$eeLenv`'s field indices (the dynamic-mode listener env). */
export const LENV_FN = 0;
export const LENV_SELF = 1;

/** The emitter ROOT struct's own two injected fields, past `vt` — the
 * WasmGC nominal-supertype translation of C's ScrEmitter prefix (registry
 * pointer, display-name slot). classes.ts's gate lift places these at
 * indices 1/2 on every emitter-rooted class's struct (root AND every
 * descendant re-declare the identical prefix, exactly like `vt` itself —
 * wasm subtyping requires the repeat). */
export const EMITTER_REG = 1;
export const EMITTER_NAME = 2;
export const EMITTER_PREFIX_FIELDS = 2;
