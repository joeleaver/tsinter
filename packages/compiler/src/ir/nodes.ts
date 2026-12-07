/* scriptc IR — the only interface between frontend and backends.
 *
 * Design rules (see docs/ir.md for node-by-node semantics):
 * - Plain JSON-safe discriminated unions: no classes, no parent pointers,
 *   no cycles. Cross-references are by string id.
 * - Every node carries `loc` (source span) and every expression carries its
 *   computed `type` — backends never re-derive types.
 * - Structured control flow (statement tree), not basic blocks: the only
 * current backend is C and there are no optimization passes yet. When a mid-end
 *   arrives, a structured→CFG lowering pass slots in after validation.
 * - The type union is deliberately written for extension (`dyn` shipped
 *   with JSON, `promise` with async). All switches over IrType/IrExpr/
 *   IrStmt must have exhaustive `never` default arms so adding a member
 *   turns into compile errors, not silent misbehavior.
 */

/* The IR's public surface, re-exported from its parts under nodes/.
 * This barrel is the IR's import point, and a permanent one: the frontend,
 * the backends and the package's `ir` namespace (src/index.ts) import from
 * here, never from a part, so a declaration can move between parts without
 * touching them. A comment elsewhere that cites "nodes.ts" for a
 * declaration means the part listed below that declares it. `export type *`
 * marks a part that declares only types. */

// SrcLoc, IrType, the type constants and constructors
export * from "./nodes/types.js";
// isSupportedMapKey…, typeKey, typeEquals, pureArityDrop, isRefCounted
export * from "./nodes/type-rules.js";
// IrModule, IrWasmLib, IrLib*, IrUnionDef, IrFunction, IrParam, IrGlobal, IrLocal
export * from "./nodes/module.js";
// IrClassDef, RUNTIME_*_CLASSES, IrRecordShape and its field helpers
export * from "./nodes/classes.js";
// IrStmt
export type * from "./nodes/stmts.js";
// Ir*IntrinsicMethod, MAY_THROW_ARR_METHODS, MAY_THROW_BYTES_METHODS
export * from "./nodes/intrinsics.js";
// IrLibFn
export type * from "./nodes/lib-fn.js";
// IrExpr, IrNumBinOp, IrStrCmpOp, NarrowingAssertMark, the ERR* encoding keys
export * from "./nodes/expr.js";
// IrJsOp, jsOpResultKind, canCrossIslandBoundary, canMarshal*IntoIsland, canExitIslandToType
export * from "./nodes/island.js";
// isUndefinedArmedUnion, isJsonSafeType, DYN_HANDLE_KINDS, canConvertToDyn, canDynCheckTo, canBoxFuncIntoDyn, canAdaptDynFuncTo
export * from "./nodes/dyn.js";
// moduleUsesRegex … moduleUsesInspect, NPM_COMPRESS_MIN, IR_IEEE754_FNS
export * from "./nodes/link-switches.js";
// moduleUsesNet … moduleUsesTlsCa, firstBigintSite, moduleHasDynValues, moduleHasJsvalValues
export * from "./nodes/link-switches-node.js";
// moduleLibAsyncSurface, LIB_NONDETERMINISTIC_PREFIXES, moduleLibNondeterministicSurface
export * from "./nodes/lib-surfaces.js";
// MAY_THROW_LIB_FNS
export * from "./nodes/lib-may-throw.js";

export type { CheckedNarrowing } from "./checked-narrowing.js";
