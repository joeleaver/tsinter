/* Unit L2's module table (tools/split/l2-lower-calls.mjs): each module of
 * frontend/lowering/calls/ (no extension) → its header comment and the
 * top-level declarations of lower-calls.ts it holds (a variable statement
 * is named by its declarators joined with commas). A module writes its
 * declarations in their original order. */
export const MODULES = {
  "params": {
    header:
      "Parameter shapes and call-site completion: how each parameter takes part\n" +
      " * in a call (required, omittable, rest), and completing every call to the\n" +
      " * one full signature (explicit undefined ≡ omission).",
    decls: [
      "ParamMode", "ParamShape", "FnSig", "paramShape", "isThisParameter", "paramShapes",
      "checkDefaultParamBodyType", "completeArgs", "wrappedUndefined", "omittedArgFor", "undefinedArgFor",
    ],
  },
  "generic-instances": {
    header:
      "Generic function instances: the bounds on instantiation (MAX_GENERIC_DEPTH\n" +
      " * over the chain of instances lowering now, MAX_GENERIC_FN_INSTANCES), the\n" +
      " * generic function and instance records, and a generic call's instance.",
    decls: [
      "MAX_GENERIC_INSTANCES", "MAX_GENERIC_DEPTH", "MAX_GENERIC_FN_INSTANCES", "loweringInstance",
      "withInstanceDepth", "instanceParent", "instanceBoundExceeded", "GenericFnInfo", "GenericInstance",
      "genericFnOf", "lowerGenericCall", "genericCallInstance", "internGenericInstance",
    ],
  },
  "signatures": {
    header:
      "Function signatures and return types: collecting a declaration's\n" +
      " * signature (plain or generic), its declared and body return types, and\n" +
      " * the implicit `return undefined` at the end of a body.",
    decls: [
      "bodyReturnType", "appendImplicitUndefinedReturn", "declaredReturnType", "fenceGenericSignatureResult",
      "collectSignature", "collectSignatureInner", "collectGenericSignature",
    ],
  },
  "generic-bindings": {
    header: "Binding a generic call's type parameters: inference from the arguments,\n * keyof constraints and defaults.",
    decls: ["keyofConstrainedTypeParams", "inferTypeParamBindings", "bindDefaultTypeParams", "unifySignatureBindings"],
  },
  "generic-bodies": {
    header: "Lowering a generic instance's body (and its inferred return type), and a\n * generic function used as a value.",
    decls: ["lowerGenericInstance", "resolveInferredReturn", "lowerGenericFnValue", "genericValueInstance"],
  },
  "implicit-instances": {
    header:
      "Implicit-any monomorphization: which parameters a per-call-site instance\n" +
      " * binds to the caller's types, the instances of calls, tagged templates and\n" +
      " * defaults, and local function bindings compiled the same way.",
    decls: [
      "implicitMonoFile", "paramWrittenInBody", "implicitAnyParamSymbolsOf", "emptyObjectDefault", "dynLocalArg",
      "defaultedImplicit", "implicitDeclaredReturn", "bindableImplicitIr", "implicitCallInstance",
      "implicitTagInstance", "implicitDefaultInstance", "internImplicitInstance", "castsParam",
      "arrayParamUsesBindable", "implicitLocalFnNodeOf", "implicitLocalFnInfoOf",
    ],
  },
  "timers": {
    header: "Timer calls (setTimeout and friends, globals and node:timers members):\n * callback adaptation and extra-argument thunks.",
    decls: [
      "adaptZeroArgTimerCallback", "timerStyleCallback", "makeTimerArgsThunk", "timerWithArgs",
      "TIMER_MODULE_MEMBERS", "tolerantClearNoop", "lowerTimersMemberCall",
    ],
  },
  "ffi": {
    header: "FFI imports: validating declared imports and lowering their calls.",
    decls: ["ffiTypeForClass", "ffiDeclarationDiagnostic", "FfiValidationResult", "validateFfiImports", "lowerFfiCall"],
  },
  "call": {
    header:
      "The call entry (lowerCall, around calls/call-inner.ts's dispatch) and\n" +
      " * small call-site helpers several call forms share.",
    decls: ["lowerCall", "calleeSpelling", "reconcileOverloadReturn", "isTopLevelFnSymbol"],
  },
  "call-inner": {
    header: "lowerCallInner: the call dispatch, one arm per callee form.",
    decls: ["armCallScoped", "lowerCallInner"],
  },
  "spread-args": {
    header: "Calls with spread arguments, and island calls' primitive results.",
    decls: ["islandPrimitiveExit", "lowerSpreadArgsCall", "spreadNeedsRuntimeArity", "islandMethodSpreadCall"],
  },
  "dyn-receiver": {
    header: "Method calls on a dynamic receiver: which methods dispatch at run time,\n * and their arguments.",
    decls: [
      "dynCallArg", "freshDynLiteral", "lowerDynReceiverMethodCall", "dynLocaleCompareHelper",
      "DYN_PROTO_METHOD_NAMES", "STR_LEGACY_HTML_METHODS", "BUILTIN_CONTAINER_METHODS", "onlyIterated",
      "builtinContainerType", "DYN_DISPATCH_METHODS", "DYN_STRING_ONLY_METHODS",
    ],
  },
  "type-tests": {
    header: "Type-test calls: Array.isArray, ArrayBuffer.isView, and inlined\n * type-guard predicates over a caught value.",
    decls: [
      "lowerArrayIsArrayCall", "lowerArrayBufferIsViewCall", "staticKindTest", "inliningPredicates",
      "lowerCaughtPredicateCall",
    ],
  },
  "proto-methods": {
    header: "Object.prototype methods on typed receivers: toString, and the\n * primitive-prototype calls.",
    decls: [
      "lowerNumberToStringCall", "lowerUnionToStringCall", "lowerDefaultToStringCall",
      "pureObjectToStringReceiver", "pureReceiverNode", "lowerPrimitiveProtoCall",
    ],
  },
  "has-own": {
    header: "Own-key tests: hasOwnProperty and Object.hasOwn on records, arrays and\n * classes, and the record presence helpers behind them.",
    decls: [
      "lowerRecordHasOwnPropertyCall", "lowerArrayHasOwnProperty", "hasOwnPropertyShadowGuard",
      "lowerClassHasOwnPropertyCall", "recordHasOwnHelper", "recordForInLiveHelper", "recordFieldFastPresence",
      "recordFieldOwnTest", "recordKeyPresenceHelper", "lowerHasOwnCall",
    ],
  },
  "tagged-template": {
    header: "Tagged template calls.",
    decls: ["templateEscapesValid", "lowerTaggedTemplate"],
  },
  "fn-decls": {
    header:
      "Function declarations: scope-entry fences (Annex B function-in-block\n" +
      " * conflicts, duplicate declarations), nested declarations, and lowering a\n" +
      " * top-level function.",
    decls: [
      "assignedVarsCache", "assignedVarsOf", "isStrictCodeAt", "varScopeOf", "isVarScopeLevelFnDecl",
      "isUseIdentifier", "bindsNameIn", "annexBConflict", "lineOf", "annexBText", "scopeEntryFences",
      "duplicateFnSyntaxErrors", "checkFunctionDeclBinding", "lowerNestedFunctionDecl", "blockBodyOf",
      "lowerFunction",
    ],
  },
  "lambdas": {
    header: "Lambdas (arrows and function expressions): their signatures, `this` and\n * `arguments` captures, and lowering.",
    decls: [
      "lambdaSignature", "bodyReadsArguments", "tsArrowCapturesThis", "lowerLambda", "arrowReadsThis",
      "lowerLambdaInner",
    ],
  },
  "promise-methods": {
    header: "Promise instance methods (then, catch, finally), and the storage type\n * of an island promise receiver.",
    decls: ["islandPromiseStorageTypeOf", "lowerPromiseMethodCall"],
  },
  "promise-handlers": {
    header:
      "Promise handler slots (calls/promise-methods.ts): an inline handler's\n" +
      " * jsval parameters, and the refusal of a handler holding undefined.",
    decls: ["markJsvalHandlerParams", "PROMISE_HANDLER_UNDEF"],
  },
  "filter-narrow": {
    header: "Narrowing `filter` calls (a type-guard callback narrows the result), and\n * whether a value carries a record shape's fields.",
    decls: ["carriesFields", "classCarriesMethod", "lowerFilterNarrowCall", "filterNarrowHelper"],
  },
  "builtin-statics": {
    header: "Static calls on builtins: Symbol, Iterator, RegExp, Intl.NumberFormat,\n * Error.captureStackTrace and URL.",
    decls: [
      "lowerSymbolStaticCall", "lowerSymbolMethodCall", "lowerIteratorStaticFence", "lowerRegExpStaticCall",
      "lowerIntlNumberFormatCall", "lowerErrorCaptureStackTrace", "lowerUrlStaticCall",
    ],
  },
  "object-static-helpers": {
    header: "Helpers of the Object.* static calls (calls/object-static.ts): keys over\n * records, Object.assign, Object.is over disjoint kinds.",
    decls: [
      "guardPlainField", "recordKeysArrayCall", "recordAssignHelper", "objectIsDisjointFalse",
      "lowerObjectAssignHybrid", "assignSourceDyn",
    ],
  },
  "object-static": {
    header: "lowerObjectStaticCall: the Object.* static calls.",
    decls: ["lowerObjectStaticCall"],
  },
  "method-calls": {
    header: "Method calls on class instances (direct or virtual) and calls through a\n * record's function field.",
    decls: ["lowerRecordFieldCall", "lowerObjectMethodCall"],
  },
  "nullish-bindings": {
    header: "Bindings that never change or only ever hold null/undefined: reassignment\n * scans, nullish unit values, and dead unmappable bindings.",
    decls: [
      "bindingNeverReassigned", "stripValueWrappers", "nullishExprUnitOf", "nullishValueUnitOf",
      "usedInHeritageClause", "nullishGenericBindingUnitOf", "allWritesNullish", "sideEffectFreeValueExpr",
      "deadUnmappableBinding",
    ],
  },
  "generic-fn-bindings": {
    header:
      "Generic functions held by bindings and object-literal members: finding\n" +
      " * them, their GenericFnInfo, and calling an object literal's generic\n" +
      " * method.",
    decls: [
      "objLitGenericFnNodeOf", "objLitGenericFnInfoOf", "bindingGenericFnNodeOf", "bindingRestFnNodeOf",
      "bindingRestFnInfoOf", "bindingContextualGenericFnNodeOf", "bindingGenericFnInfoOf",
      "bindingGenericFnAliasInfoOf", "requireObjLitGenericReceiver", "SP_BRAND_METHODS",
      "lowerObjLitGenericMethodCall",
    ],
  },
  "v8-spelling": {
    header: "V8's spelling of a call or callee in its error messages (\"<x> is not a\n * function\", \"... is not iterable\").",
    decls: ["v8SpreadSpelling", "elementCallOf", "v8CallSpelling", "v8CalleeSpelling", "v8Render", "matchParenClose"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: each
 * becomes a SIZE_PENDING entry with this as its comment. */
export const OVERSIZE_REASONS = {
  "call-inner": "one 1708-line function (lowerCallInner); cut in a later refactor unit, not a pure move",
  "object-static": "one 732-line function (lowerObjectStaticCall); cut in a later refactor unit, not a pure move",
};
