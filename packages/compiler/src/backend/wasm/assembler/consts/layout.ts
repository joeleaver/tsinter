/* The wasm value layout the Assembler shares with its builders: the
 * exception cell's kind tags, the error struct's field indices, the
 * process stream handle tags, the promise and dynThen tags, and the
 * abstract heap types' encodings. */
import type { ValType } from "../../module.js";

/** The dynamic HANDLE tags of the process output streams: fd + 10, past
 * the net (1, 2), http (3..6) and fetch (7..10) families. */
export const PS_TAG_STDOUT = 11;

export const PS_TAG_STDERR = 12;

/* Exception-cell kind tags (the wasm tier's ScrExcKind): 0 = nothing
 * pending; the rest tag what the payload globals hold. */
export const EXC_F64 = 1;

export const EXC_BOOL = 2;

export const EXC_STR = 3;

export const EXC_REF = 4;

export const EXC_OBJ = 5;

/** Increment 19's own tag: a `.return(v)` injected into a suspended
 * generator unwinds through this SAME cell (statemachine.ts's design doc,
 * "GENRET is a new exception-cell KIND"), but carries no payload of its
 * own — `$gen.retPark` holds the value, not `f64G`/`refG`. Written by
 * `%gen.injectCheck`'s GENRET arm, read by `%gen.excIsGenret` (both in
 * this file) and by `rethrow`'s ordinary snapshot-and-refill, which
 * needs no GENRET-specific case: it moves whatever kind is already
 * sitting in the cell, unchanged. */
export const EXC_GENRET = 6;

/* `errT`'s field indices (see `exc()`): the vt, then %Error's three IR
 * fields. Named because the dyn surface reads them from outside this
 * file — the `%error` encoding is built out of these three slots. */
export const ERR_NAME = 1;

export const ERR_MESSAGE = 2;

export const ERR_CODE = 3;

/* GH #146: the error's own `%error` encoding once it has crossed into a
 * dynamic value (eqref, null until then) — dyn.fromError's O(1) identity.
 * Not an IR field: a user `extends Error` class's own fields start past it
 * (classes.ts plan), and every `struct.new` of errT seeds it null. */
export const ERR_BOX = 4;

/** Object keys (docs/design/object-keys.md): the lazily assigned identity
 * hash, 0 until the error is first used as a Map/Set key. Every struct.new
 * of errT (or a subtype) seeds it 0 right after ERR_BOX. */
export const ERR_IDH = 5;

/** errT's subtypes' own fields, past errT's six: class:domex's hasCause
 * and cause, class:fetchCause's cause — each one further on in a module
 * whose errT carries ERR_IDH (Assembler.errIdhN). */
export const DOMEX_HAS_CAUSE = 5;

export const DOMEX_CAUSE = 6;

export const FETCH_CAUSE = 5;

export const SYSERR_SYSCALL = 5;

/** The canonical IEEE754 quiet NaN (0x7ff8000000000000), constructed
 * byte-exact from the literal hex rather than trusted from any
 * expression's OWN NaN bits — SEMANTICS.md S036: a NaN produced by real
 * arithmetic, even inside THIS COMPILER's own host process (folding runs
 * under our own V8/Node, which is itself a "runtime" from the target
 * program's perspective), is not guaranteed to carry this exact pattern
 * (measured: V8 gives the hardware-dependent pattern for genuinely
 * computed NaNs, the canonical one only for parser-folded literal
 * constants). Used by emitBin's literal-operand folding to emit the
 * SAME answer Node gives for a literal expression, explicitly, rather
 * than passing through whatever bits our own fold computation produced. */
export const CANONICAL_NAN: number = new Float64Array(new BigUint64Array([0x7ff8000000000000n]).buffer)[0]!;

/** The trio's reaction modes, carried in its entry node. */
export const DYNTHEN_THEN = 0;

export const DYNTHEN_CATCH = 1;

export const DYNTHEN_FINALLY = 2;

/** A PENDING promise's PROM_KIND while it is already resolved to a promise
 * it is adopting (ECMA-262 [[AlreadyResolved]], boards #176 #177 #182
 * #184): settle's adoption prologue ignores every later resolve/reject of
 * it. No payload tag uses it, and nothing reads a pending promise's kind. */
export const PROM_KIND_ADOPTING = -2;

/** The abstract `any` heap type's s33 encoding — every struct/array ref
 * in the module is a subtype, so (ref null ANY_HEAP) is the one payload
 * slot every thrown ref shares. */
export const ANY_HEAP = -0x12;

export const ANY_REF: ValType = { kind: "ref", nullable: true, typeIndex: ANY_HEAP };

/** The string value type (strings unit S1): `(ref null eq)`. See strVal. */
export const STR_VAL: ValType = { kind: "ref", nullable: true, typeIndex: -0x13 };

/** The abstract `eq` heap type's s33 encoding (events.ts/dyn.ts/jsonb/layout.ts's
 * own EQ_HEAP) — the entry registry's `clos`/`thunk`/`orig` fields are
 * `eq`-typed, so a plain (non-dyn-adapted) registration's `orig` push is
 * `ref.null EQ_HEAP`. */
export const EQ_HEAP = -0x13;

/** events.ts's own local, reused here for board #75's adapter/unwrap
 * machinery (the marker struct's captured-original field, the shared
 * unwrap function signature). */
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/** Record shapes the resumable lowering owns (statemachine.ts names them
 * `%frame.<fn>`): the ONLY shapes that declare a supertype. */
export const FRAME_SHAPE_PREFIX = "%frame.";
