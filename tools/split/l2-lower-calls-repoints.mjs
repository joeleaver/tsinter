/* Unit L2's comment repoints (tools/split/l2-lower-calls.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-calls.ts names the module now holding the code it
 * means: `calls/<module>.ts` from frontend/lowering, `lowering/calls/…`
 * from anywhere else. Where it cited a name, line or file that had already
 * gone stale (requireExactArityValue, dynboxClosure, lowerCall's line
 * numbers, the S116/S117 citations, ArrayBuffer slice, Object.freeze), the
 * replacement names what is there now. */
const BACKEND = "packages/compiler/src/backend";
const LOWERING = "packages/compiler/src/frontend/lowering";
const TEST = "packages/compiler/test";

export const REPOINTS = [
  [`${BACKEND}/wasm/nexttick.ts`, "adaptation, lower-calls.ts's", "adaptation, lowering/calls/timers.ts's"],
  [`${BACKEND}/wasm/assembler/expr/libcall/errors-regex.ts`,
    "(`mystery(arg())`), lower-calls.ts\n          // ambientUndefVarRootOf's check at the TOP of lowerCall\n          // (:2725) fires FIRST",
    "(`mystery(arg())`), lowering/calls/call-inner.ts\n          // ambientUndefVarRootOf's check at the TOP of lowerCallInner\n          // fires FIRST"],
  [`${BACKEND}/wasm/assembler/expr/libcall/errors-regex.ts`,
    "ambientUndefinedFnSymbolOf shortcut at lower-calls.ts\n          // :3698 changes nothing",
    "ambientUndefinedFnSymbolOf shortcut in lowering/calls/call-inner.ts\n          // changes nothing"],
  [`${BACKEND}/wasm/assembler/consts/microtask.ts`, "`adaptZeroArgTimerCallback` (lower-calls.ts)", "`adaptZeroArgTimerCallback` (lowering/calls/timers.ts)"],
  [`${BACKEND}/wasm/assembler/expr/jsop/call-method.ts`, "reaches jsOp at all: lower-calls.ts's own coercion", "reaches jsOp at all: lowering/calls/promise-methods.ts's own coercion"],
  [`${BACKEND}/wasm/assembler/expr/libcall/dyn.ts`, "(lower-calls.ts:4352) — the SHARED-prototype", "(lowering/calls/dyn-receiver.ts) — the SHARED-prototype"],
  [`${BACKEND}/wasm/assembler/expr/libcall/dyn.ts`, "compile-time literal (lower-calls.ts's own construction)", "compile-time literal (lowering/calls/dyn-receiver.ts's own construction)"],
  [`${BACKEND}/wasm/assembler/expr/libcall/dyn.ts`, "when the call has no argument (lower-calls.ts).", "when the call has no argument (lowering/calls/dyn-receiver.ts)."],
  [`${BACKEND}/wasm/assembler/expr/jsop/calls.ts`, "lane (lower-calls.ts's v8SpreadSpelling)", "lane (lowering/calls/v8-spelling.ts's v8SpreadSpelling)"],
  [`${BACKEND}/wasm/assembler/promise/dyn-adopt.ts`, " * (lower-calls.ts), which is what makes", " * (lowering/calls/call-inner.ts), which is what makes"],
  [`${BACKEND}/wasm/assembler/expr/libcall/math-string.ts`, "(lower-calls.ts's lowerObjectStaticCall,", "(lowering/calls/object-static.ts's lowerObjectStaticCall,"],
  ["packages/compiler/src/frontend/declared-dynamic.ts", "call lowering (lower-calls.ts) routes", "call lowering (lowering/calls/call-inner.ts) routes"],
  ["packages/compiler/src/frontend/types.ts", "/** lower-calls.ts's bodyReadsArguments,", "/** lowering/calls/lambdas.ts's bodyReadsArguments,"],
  ["packages/compiler/src/frontend/types.ts", " * lower-calls.ts, lowerObjLitGenericMethodCall)", " * lowering/calls/generic-fn-bindings.ts, lowerObjLitGenericMethodCall)"],
  ["packages/compiler/src/ir/nodes/types.ts", "direct static calls box\n   * first (lower-calls). */", "direct static calls box\n   * first (lowering/calls/call-inner.ts). */"],
  [`${LOWERING}/binding-types.ts`, "(lower-calls' own copy of this pattern", "(calls/signatures.ts's own copy of this pattern"],
  [`${LOWERING}/lower-modules.ts`, "(exprs/expr-inner.ts and lower-calls claim them)", "(exprs/expr-inner.ts and calls/call-inner.ts claim them)"],
  [`${LOWERING}/dyn-arm-method.ts`, "(its freeze of a fresh literal stays typed, lower-calls.ts)", "(its freeze of a fresh literal stays typed, lower-integrity.ts)"],
  [`${LOWERING}/dyn-arm-method.ts`, "(lower-calls.ts declaredReturnType)", "(calls/signatures.ts declaredReturnType)"],
  [`${LOWERING}/dyn-arm-method.ts`, "JavaScript object (lower-calls.ts\n * declaredReturnType's record twin", "JavaScript object (calls/signatures.ts\n * declaredReturnType's record twin"],
  [`${LOWERING}/surfaces.ts`, "parseInt and isNaN are STATIC (lower-calls.ts →", "parseInt and isNaN are STATIC (calls/call-inner.ts →"],
  [`${LOWERING}/lower-dgram.ts`, "one entry in lower-calls.ts's", "one entry in calls/call-inner.ts's"],
  [`${LOWERING}/lower-test.ts`, "one entry in lower-calls.ts's", "one entry in calls/call-inner.ts's"],
  [`${LOWERING}/lower-server.ts`, " * entry in lower-calls.ts's intrinsic chain", " * entry in calls/call-inner.ts's intrinsic chain"],
  [`${LOWERING}/lower-server.ts`, "the CALL forms lower in lower-calls.ts", "the CALL forms lower in calls/call-inner.ts"],
  [`${LOWERING}/lower-server.ts`, "(the lower-calls streamUndefCall precedent's", "(the calls/call-inner.ts streamUndefCall precedent's"],
  [`${LOWERING}/stmts/dispatch.ts`, "RETURN INFERENCE (lower-calls'\n", "RETURN INFERENCE (calls/generic-bodies.ts's\n"],
  [`${LOWERING}/exprs/intrinsic-property.ts`, "slice is a call (lower-calls.ts).", "slice is a call (lower-containers.ts)."],
  [`${LOWERING}/exprs/optional-chain.ts`, "checked-dynamic dispatch (lower-calls.ts)", "checked-dynamic dispatch (calls/dyn-receiver.ts)"],
  [`${LOWERING}/lowerer.ts`, "lower-calls' implicit-monomorphization section)", "calls/implicit-instances.ts)"],
  [`${LOWERING}/lowerer.ts`, "MAX_GENERIC_DEPTH (lower-calls.ts).", "MAX_GENERIC_DEPTH (calls/generic-instances.ts)."],
  [`${LOWERING}/lowerer.ts`, "dynboxClosure (lower-calls.ts) for callers", "dynboxClosure (width-instances.ts) for callers"],
  [`${LOWERING}/classes/shape-inner.ts`, "see lower-calls' implicit section)", "see calls/implicit-instances.ts)"],
  ["SEMANTICS.md", "`lowerUnionToStringCall` (lower-calls.ts)", "`lowerUnionToStringCall` (lowering/calls/proto-methods.ts)"],
  ["SEMANTICS.md", "(`lower-calls.ts:4450-4466`: `apply`", "(`lowering/calls/dyn-receiver.ts`: `apply`"],
  [`${TEST}/board89-identity.test.ts`, "Pins the lower-calls.ts\n", "Pins the calls/object-static.ts\n"],
  [`${TEST}/board85-arity-widen.test.ts`, "refuses at requireExactArityValue\n * (lower-calls.ts, SC1090,", "refuses at admitFunctionValue\n * (fn-value-arity.ts, SC1090,"],
  [`${TEST}/wasm-callee-spelling.test.ts`, "(v8CallSpelling in lower-calls.ts)", "(v8CallSpelling in lowering/calls/v8-spelling.ts)"],
  [`${TEST}/wasm-rest-arrow.test.ts`, "(lower-calls.ts bindingRestFnNodeOf)", "(lowering/calls/generic-fn-bindings.ts bindingRestFnNodeOf)"],
  [`${TEST}/wasm-format.test.ts`, "lower-calls.ts's own `digits ?? 0` handling", "lowering/calls/proto-methods.ts's own `digits ?? 0` handling"],
  ["tests/harness/wasm-differential.test.ts", "(lower-calls.ts's lowerObjectStaticCall);", "(lowering/calls/object-static.ts's lowerObjectStaticCall);"],
  ["tests/harness/wasm-differential.test.ts",
    "passing it. lower-calls.ts's OTHER, unrelated dangling citations\n// (S116/S117, upstream register numbers this board does not touch) are\n// deliberately out of scope: the anchors",
    "passing it. Other citations in these files are deliberately out of\n// scope: the anchors"],
  ["tests/harness/wasm-differential.test.ts",
    "file: \"packages/compiler/src/frontend/lowering/lower-calls.ts\",",
    "file: \"packages/compiler/src/frontend/lowering/calls/object-static-helpers.ts\","],
];
