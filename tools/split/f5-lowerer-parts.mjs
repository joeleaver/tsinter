export const PARTS = {
  "symbols": {
    header:
      "Lowerer part: declaration and symbol lookups: a function's declaration by its IR name,\n" +
      " * narrowing aliases, a dynamic JSON value's root and a dynamic-arm-bound\n" +
      " * parameter, qualified names, namespace member implementations, and\n" +
      " * value-symbol, writable-binding, signature and global resolution.",
    exportName: "lwSymbolsPart",
    methods: [
      "declByFnName", "narrowingAliases", "dynJsonRooted", "dynArmBoundParam", "qualify",
      "namespaceMemberImplementation", "resolveValueSymbol", "resolveWritable", "fnSigOf", "globalOf",
    ],
  },
  "cjs-interop": {
    header:
      "Lowerer part: CommonJS interop: the symbols behind a CJS module's exports, members\n" +
      " * and default import, the local module binding, and computed exports\n" +
      " * (their expando forms and the fence on a whole-namespace use).",
    exportName: "lwCjsInteropPart",
    methods: [
      "cjsMemberSnapshotSymbolOf", "cjsModuleExportSymbol", "cjsExportValueSymbol", "cjsMemberExportClassSymbol",
      "cjsDefaultDepOfAlias", "fenceCjsInteropDefault", "cjsDefaultImportDepOf", "cjsDefaultDepOfSpecifier",
      "cjsLocalModuleBindingOf", "computedExportOf", "computedExportExpando", "fenceComputedExportWholeUse",
    ],
  },
  "program": {
    header:
      "Lowerer part: collecting the program: the per-file statistics, the file split,\n" +
      " * the module inits and their require statements, npm and JSON imports,\n" +
      " * run(), and reachability (discovery, the edges it records, the module\n" +
      " * artifacts).",
    exportName: "lwProgramPart",
    methods: [
      "bumpFileStat", "splitFiles", "collectProgram", "prepareModuleInits", "requireInitStmt", "wantBody",
      "collectNpmImports", "collectJsonImports", "run", "discover", "noteEdge", "recordsMissedEdges",
      "noteVirtualEdge", "moduleArtifacts",
    ],
  },
  "lower-program": {
    header:
      "Lowerer part: lowerProgram, the whole-program pass that builds the IR module, the\n" +
      " * sanitizing of types naming an unregistered class, and whether run()\n" +
      " * counts skipped declarations.",
    exportName: "lwLowerProgramPart",
    methods: [
      "lowerProgram", "sanitizeUnregisteredClassTypes", "typeNamesUnregisteredClass", "countsSkips",
    ],
  },
  "diagnostics": {
    header:
      "Lowerer part: diagnostics plumbing: pushing and fencing diagnostics, the one-world\n" +
      " * and dynamic-exit refusals, badType's refusal reasons, and the scans for\n" +
      " * files that mention Error.prototype or their own symbols.",
    exportName: "lwDiagnosticsPart",
    methods: [
      "oneWorldDiag", "pushDiag", "pushDiagRaw", "dynExitGate", "refuse115", "unsupported", "anyOpFence", "anyOrigin",
      "badType", "noLowering", "stdlibMemberFence", "fileMentionsErrProto", "fileMentionsOwnSymbols",
    ],
  },
  "type-queries": {
    header:
      "Lowerer part: type queries: typeOf and mapTypeAt (a node's IR type), the program's\n" +
      " * built class names, mixed JS unions, boundary safety, logical-left and\n" +
      " * chain positions, island expressions, and dynamic assignment targets.",
    exportName: "lwTypeQueriesPart",
    methods: [
      "typeOf", "programBuiltClassNames", "isJsMixedUnionType", "mapTypeOf", "mapTypeAt", "inLogicalLeftPosition",
      "chainBlocked", "fmt", "jsonSafe", "bareUndefinedArmedUnion", "boundarySafe", "boundaryExitSafe",
      "isIslandExpr", "checkerAnyArray", "dynAssignTargetOf", "computeDynAssignTarget",
    ],
  },
  "presence": {
    header:
      "Lowerer part: presence and clone bookkeeping: optional and required field flags,\n" +
      " * checked shapes made optional, sloppy writes, the clone functions'\n" +
      " * sources, the runtime fences' locations and the presence tests.",
    exportName: "lwPresencePart",
    methods: [
      "markPresence", "requiredFieldFlag", "markCheckedShapesOptional", "markSloppyWrites",
      "stampCloneFunctionSources", "locateRuntimeFences", "resolvePresenceTests",
    ],
  },
  "boundary": {
    header:
      "Lowerer part: the island boundary: unmapped and jsval-nesting types, exact shapes,\n" +
      " * hybrid call unwraps, arm tags, the one-world dynamic box and entry, and\n" +
      " * the host-function copy checks (copies on crossing, fresh returns,\n" +
      " * island array callbacks, provable Buffers).",
    exportName: "lwBoundaryPart",
    methods: [
      "jsUnmapped", "mentionsUnknownOrObject", "nestsJsval", "irTypeOf", "requireExactShape", "hybridCallUnwrap",
      "armTag", "oneWorldDynBox", "canEnterIsland", "oneWorldDynFrom", "copiesOnCrossing", "checkHostFunctionCopies",
      "returnsFreshFor", "markIslandArrayCallbackParams", "provablyBuffer",
    ],
  },
  "coerce": {
    header:
      "Lowerer part: coerceToExpected: a lowered value converted to the type its position\n" +
      " * expects.",
    exportName: "lwCoercePart",
    methods: [
      "coerceToExpected",
    ],
  },
  "width": {
    header:
      "Lowerer part: width coercion: the lift plans between record, array and union widths,\n" +
      " * their application, and the reasons a record width copy is blocked.",
    exportName: "lwWidthPart",
    methods: [
      "widthCoerce", "widthLiftPlan", "unitOnlyElem", "applyWidthLift", "recordWidthPlan",
      "describeRecordWidthBlocker",
    ],
  },
  "width-helpers": {
    header:
      "Lowerer part: the width-copy helpers: record, tuple-to-array, empty-array and array\n" +
      " * width helpers, object-to-record and record-to-class plans with their\n" +
      " * helpers, and class statics projections.",
    exportName: "lwWidthHelpersPart",
    methods: [
      "recordWidthHelper", "tupleArrayWidthHelper", "emptyArrayLiftHelper", "arrayWidthHelper", "objToRecordPlan",
      "objRecordWidthHelper", "recordToClassPlan", "recordClassWidthHelper", "classStaticsProjection",
    ],
  },
  "fn-adapters": {
    header:
      "Lowerer part: function adapters: return-width and coercion adapters for function\n" +
      " * values, rest-parameter adapters, and the spawn result callback adapters.",
    exportName: "lwFnAdaptersPart",
    methods: [
      "funcReturnWidthAdapter", "coercibleValue", "cleanFuncAdaptable", "funcCoerceAdapter", "restFuncAdapter",
      "spawnResFnAdapterPlan", "spawnResFnAdapter",
    ],
  },
  "union-retag": {
    header:
      "Lowerer part: union retagging: mapping one union's arms onto another's, narrowed\n" +
      " * retags and arms, the traps for stranded units and coercions, and\n" +
      " * deferred reads.",
    exportName: "lwUnionRetagPart",
    methods: [
      "unionRetagMappable", "narrowedRetagHelper", "strandedUnitTrap", "strandedCoercionTrap", "unionRetagHelper",
      "narrowedArmHelper", "deferredReadHelper",
    ],
  },
  "jsval": {
    header:
      "Lowerer part: lifting into jsval: which values can be lifted, the lift expressions\n" +
      " * and helpers for unions, records and arrays, dyn boxes, constant lambda\n" +
      " * closures and jsvalIn.",
    exportName: "lwJsvalPart",
    methods: [
      "viewLeavesLiftable", "jsvalLiftable", "regexSharesIntoDynamic", "jsvalLiftExpr", "unionToJsvalHelper",
      "recordToJsvalHelper", "arrayToJsvalHelper", "arrayToJsvalArrayHelper", "dynbox", "constLambdaClosure",
      "jsvalIn",
    ],
  },
  "expecting": {
    header:
      "Lowerer part: lowering against an expected type: coerceInto, proven unit arms,\n" +
      " * lowerExprExpecting, index value slots, undefined arms, return values\n" +
      " * and statements, adopted promises, unit comparisons, nullish coalescing\n" +
      " * and optional chains.",
    exportName: "lwExpectingPart",
    methods: [
      "coerceInto", "provenUnitAnyOf", "lowerExprExpecting", "intoIndexValueSlot", "withUndefinedArmOf",
      "dynConvertible", "lowerReturnValue", "adoptPromise", "lowerReturnStmt", "maybeNarrow", "lowerUnitComparison",
      "lowerNullishCoalesce", "lowerOptionalChain", "finishOptionalChain",
    ],
  },
  "functions": {
    header:
      "Lowerer part: functions: parameter shapes, completed and undefined arguments,\n" +
      " * unassigned slots, return types, deferred lowering, signatures, and the\n" +
      " * generic functions' monomorphization.",
    exportName: "lwFunctionsPart",
    methods: [
      "stripUndefinedArm", "withUndefinedArm", "paramShape", "checkDefaultParamBodyType", "paramShapes",
      "completeArgs", "wrappedUndefined", "unassignedSlotInit", "undefinedArgFor", "admitFunctionValue",
      "bodyReturnType", "genBodyReturnType", "declaredReturnType", "collectDeferring", "flushDeferred",
      "flushDeferredClass", "collectSignature", "collectSignatureInner", "collectGenericSignature", "genericFnOf",
      "lowerGenericCall", "lowerGenericFnValue", "inferTypeParamBindings", "lowerGenericInstance",
    ],
  },
  "classes": {
    header:
      "Lowerer part: classes: the built-in Error, EventEmitter and stream classes, class\n" +
      " * shapes and class expressions, the class graph (single inheritance),\n" +
      " * members, constructors and static initializers, and the declaration-level\n" +
      " * lowerers (functions, globals, file inits, default exports, main).",
    exportName: "lwClassesPart",
    methods: [
      "registerBuiltinErrorClasses", "builtinErrorInfoOf", "builtinEmitterInfoOf", "builtinStreamInfoOf",
      "collectClassShape", "collectClassShapeInner", "lowerClassExpressionInfo", "lowerClassExpression",
      "findMethodOn", "isSubclassOf", "inHierarchy", "overrideBelow", "upcastTo", "errorHierarchyClassOf",
      "classValueRef", "mixinCallClassInfoOf", "genericClassInstanceType", "findStaticOn", "staticShadowBelow",
      "ctorAbiEquals", "exactClassOfReceiver", "lowerClassMembers", "lowerStaticFieldInits", "classMethodMembers",
      "lowerClassCtor", "lowerClassMethodMember", "throwingSetterFn", "fieldInitStmts", "lowerDerivedCtorBody",
      "superCallStmt", "declareThis", "lowerFunction", "collectGlobals", "lowerFileInit", "lowerDefaultExport",
      "buildMain",
    ],
  },
  "scoping": {
    header:
      "Lowerer part: scoping and captures: declaring locals, hidden locals and parameters,\n" +
      " * resolving locals, `this` and keys, and self references.",
    exportName: "lwScopingPart",
    methods: [
      "declareLocal", "declareHiddenLocal", "declareHiddenMutableLocal", "declareParams", "bindingIn", "resolveLocal",
      "resolveThis", "peekLocal", "resolveKey", "isSelfReference",
    ],
  },
  "statements": {
    header:
      "Lowerer part: statements: statement lists and blocks, unresolved and blocked\n" +
      " * bindings, labels and jumps, variable declarations and destructuring\n" +
      " * patterns, switch, try, loops and conditions.",
    exportName: "lwStatementsPart",
    methods: [
      "lowerStmts", "noteBlockedBindings", "isBlockedBinding", "rejectUnresolved", "rejectUnresolvedSymbol",
      "lowerScopedBlock", "inCtl", "takeLabels", "rejectJumpCrossingFinally", "lowerStmt", "lowerVarStatement",
      "lowerDestructuringDecl", "lowerDestructuringAssignParts", "lowerBindingPattern", "checkBindingElement",
      "bindPatternTarget", "lowerVarDeclList", "lowerVarDecl", "lowerSwitch", "lowerTry", "lowerExprStatement",
      "lowerForOf", "lowerForStatement", "lowerCondition", "ensureBool", "requireTruthyUnion", "eqComparableUnion",
    ],
  },
  "expressions": {
    header:
      "Lowerer part: expressions: lowerExpr and its entry points, stdlib and npm symbol\n" +
      " * tests, literals, element access, templates, casts, unary and binary\n" +
      " * operators, caught values, instanceof, and calls (nested functions,\n" +
      " * lambdas, and the array, map, set, regex, string and bytes method calls).",
    exportName: "lwExpressionsPart",
    methods: [
      "lowerExpr", "lowerExprUntagged", "lowerIntrinsicProperty", "nodeTypesOnlySymbol", "npmPackageOf",
      "npmMemberFence", "npmPackageOfSymbol", "isStdlibMember", "isStdlibSymbol", "isStdlibGlobal",
      "stdlibGlobalMember", "lowerArrayLiteral", "lowerObjectLiteral", "lowerShorthandValue",
      "rejectThisInObjectMethod", "lowerElementAccess", "lowerRecordKeyRead", "lowerElementWrite", "ensureString",
      "lowerTemplate", "lowerAsExpression", "lowerPrefixUnary", "lowerBinary", "lowerCaughtTypeofTest", "caughtRead",
      "caughtLocalOf", "caughtToString", "lowerInstanceOf", "lowerCall", "isTopLevelFnSymbol",
      "lowerNestedFunctionDecl", "lambdaSignature", "lowerLambda", "lowerArrayMethodCall", "lowerMapMethodCall",
      "lowerMapForEachCall", "buildMapForEachFn", "lowerSetMethodCall", "lowerSetForEachCall", "buildSetForEachFn",
      "lowerRegexLiteral", "lowerRegexMethodCall", "execCompanionFor", "companionRejectionReason", "isMatchSliceType",
      "lowerStringMethodCall", "lowerBytesNew", "lowerBytesMethodCall", "lowerBufferStaticCall",
    ],
  },
  "members": {
    header:
      "Lowerer part: members: field targets and keys, accessor calls, class iterators,\n" +
      " * field reads, writes and compound assignments, error and emitter\n" +
      " * constructors, `new`, typed constructor values, union properties,\n" +
      " * record, object and super method calls, and super accessors.",
    exportName: "lwMembersPart",
    methods: [
      "fieldTarget", "uniqueSymbolKeyOf", "foldedStringKeyOf", "accessorCall", "classIteratorOf",
      "classIteratorOpenCall", "classIteratorNextCall", "classIteratorDrainCall", "classIteratorRestDrainCall",
      "fieldGetExpr", "fieldSetStmt", "lowerFieldCompound", "errorMessageArg", "inheritsBuiltinErrorCtor",
      "inheritsBuiltinEmitterCtor", "lowerNew", "isTypedCtorValueName", "typedCtorValue", "lowerFieldRead",
      "lowerUnionProperty", "lowerRecordFieldCall", "lowerObjectMethodCall", "lowerSuperMethodCall", "superThisRef",
      "lowerSuperAccessorRead", "lowerSuperAccessorWrite",
    ],
  },
  "builtin-namespaces": {
    header:
      "Lowerer part: comptime (compile-time evaluation) and console calls, and the built-in\n" +
      " * modules' namespaces: their imports, members, calls and properties.",
    exportName: "lwBuiltinNamespacesPart",
    methods: [
      "lowerComptime", "comptimeBakeable", "rejectComptimeCaptures", "comptimeValueToIr", "isConsoleLog",
      "consoleCallMember", "builtinImportOf", "builtinNamespaceModuleOf", "builtinMemberOf",
      "lowerNamespaceBuiltinCall", "lowerNamespaceBuiltinProperty",
    ],
  },
  "stdlib": {
    header:
      "Lowerer part: the standard library: the built-in modules' calls and properties\n" +
      " * (fs, child_process, json, crypto, url, net, assert, util, dgram, dns,\n" +
      " * node:test, diagnostics_channel, process, timers, Date, Number, String,\n" +
      " * Promise and the text codecs), and the island-backed ambient surface\n" +
      " * (ISLAND_SURFACE).",
    exportName: "lwStdlibPart",
    methods: [
      "lowerBuiltinModuleCall", "lowerFsToUnixTimestampCall", "lowerFsLadderCall", "lowerChildArgsArg",
      "lowerSpawnSyncCall", "lowerSpawnCall", "lowerExecSyncCall", "recordToEnvPairs", "envToPairsHelper",
      "lowerJsonMethodCall", "fencedBuiltinImportOf", "lowerCryptoComposedCall", "lowerUrlMethodCall",
      "lowerSearchParamsMethodCall", "lowerStatsMethodCall", "lowerChildMethodCall", "lowerAtomicsCall",
      "lowerNetModuleCall", "lowerServerMethodCall", "lowerServerProperty", "lowerAssertModuleCall",
      "lowerAssertDirectCall", "lowerUtilModuleCall", "lowerDgramDnsModuleCall", "lowerDgramMethodCall",
      "lowerNodeTestModuleCall", "lowerTestDirectCall", "lowerTestMethodCall", "lowerTestCtxProperty",
      "lowerHttpHeadersElement", "lowerJsonProperty", "lowerErrorCodeProperty", "lowerStringDecoderMethodCall",
      "lowerReadlineMethodCall", "lowerDcChannelMethodCall", "lowerAlsMethodCall", "lowerDcChannelProperty",
      "lowerDcTracingChannelMethodCall", "lowerDcTracingChannelProperty", "strdecHelper", "lowerProcessProperty",
      "lowerFsConstantsProperty", "lowerBuiltinConstantsProperty", "builtinConstantBindingOf",
      "builtinConstantsDestructureDecl", "lowerCryptoModuleCall", "lowerProcessStreamProperty", "isProcessEnv",
      "envValueType", "lowerProcessEnvGet", "lowerProcessMethodCall", "lowerProcessOptionalMethodCall",
      "lowerTimeoutMethodCall", "promisifiedExecFileDecl", "lowerExecFileAsyncCall", "execFileAsyncHelper",
      "envSnapshotHelper", "lowerNumberStaticCall", "lowerDateCall", "checkTextCodecCtor", "lowerTextCodecCall",
      "lowerStringStaticCall", "lowerStringLastIndexOfCall", "lowerFilterNarrowCall", "lowerPromiseMethodCall",
      "lowerPromiseStaticCall", "lowerNumberStaticProperty", "requireDynamicApi", "lowerMathProperty",
      "islandGlobalFnOf", "lowerIslandMethodCall",
    ],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-lowerer.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the Lowerer import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split frontend lowerer, as its file installs them,\n" +
  " * and a real instance, whose fields (its own and its state bases') must\n" +
  " * not hide them: Lowerer (frontend/lowering/lowerer.ts, parts under\n" +
  " * lowererb/). installPart itself: wasm-install-part.test.ts. */\n" +
  'import { mkdtempSync, writeFileSync } from "node:fs";\n' +
  'import { tmpdir } from "node:os";\n' +
  'import { join } from "node:path";\n' +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/partial-class/install-part.js";\n' +
  'import * as ad from "../src/frontend/ts7/adapter.js";\n' +
  'import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";\n' +
  'import { options7 } from "./ts7/harness.js";\n';

export const REPOINTS = [
  // lowerer.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "frontend/lowering/lowerer.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-code.test.ts (the instruction emitter) and\n * wasm-install-part-ropes.test.ts (the string-concatenation-node builder). */",
    " * wasm-install-part-code.test.ts (the instruction emitter),\n * wasm-install-part-ropes.test.ts (the string-concatenation-node builder) and\n * wasm-install-part-lowerer.test.ts (the frontend lowerer). */",
  ],
  // The PR tier runs the part-registry tests when a PR touches a split
  // class's files: the Lowerer's are now among them.
  [
    ".github/workflows/ci-pr.yml",
    "  # Plus the part registries: a PR that touches the wasm backend's source or\n  # installPart's (packages/compiler/src/partial-class/) also runs every\n  # wasm-install-part*.test.ts. Those check that each builder's\n",
    "  # Plus the part registries: a PR that touches the wasm backend's source,\n  # the frontend lowerer's (packages/compiler/src/frontend/lowering/lowerer.ts\n  # and lowererb/) or installPart's (packages/compiler/src/partial-class/)\n  # also runs every wasm-install-part*.test.ts. Those check that each builder's\n",
  ],
  [
    ".github/workflows/ci-pr.yml",
    "grep -E '^packages/compiler/src/(backend/wasm|partial-class)/' > /dev/null; then",
    "grep -E '^packages/compiler/src/(backend/wasm/|partial-class/|frontend/lowering/(lowerer\\.ts$|lowererb/))' > /dev/null; then",
  ],
  [
    ".github/workflows/ci-pr.yml",
    'echo "Part-registry tests (the PR touches packages/compiler/src/backend/wasm/ or partial-class/):"',
    'echo "Part-registry tests (the PR touches packages/compiler/src/backend/wasm/, the lowerer or partial-class/):"',
  ],
  [
    ".github/workflows/ci-pr.yml",
    'echo "No part-registry tests: the PR touches neither packages/compiler/src/backend/wasm/ nor partial-class/."',
    'echo "No part-registry tests: the PR touches none of packages/compiler/src/backend/wasm/, the lowerer, partial-class/."',
  ],
  [
    "AGENTS.md",
    "when the PR touches `packages/compiler/src/backend/wasm/` or `packages/compiler/src/partial-class/` |",
    "when the PR touches `packages/compiler/src/backend/wasm/`, `packages/compiler/src/frontend/lowering/lowerer.ts` or `lowererb/`, or `packages/compiler/src/partial-class/` |",
  ],
  [
    "AGENTS.md",
    "census, plus the part-registry tests for any change to the wasm backend's\nsource.",
    "census, plus the part-registry tests for any change to the wasm backend's\nsource, the frontend lowerer's or installPart's.",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`Code` (`backend/wasm/code.ts`, the instruction emitter, parts under `backend/wasm/codeb/`) and\n`Ropes` (`backend/wasm/ropes.ts`, the string concatenation nodes, parts under `backend/wasm/ropesb/`)\nare split the same way.\n",
    "`Code` (`backend/wasm/code.ts`, the instruction emitter, parts under `backend/wasm/codeb/`),\n`Ropes` (`backend/wasm/ropes.ts`, the string concatenation nodes, parts under `backend/wasm/ropesb/`) and\nthe frontend's `Lowerer` (`frontend/lowering/lowerer.ts`, parts under `frontend/lowering/lowererb/`;\nits field initializers that need no `this` live in state base classes there, see\n`tools/split/f5-lowerer.mjs`)\nare split the same way.\n",
  ],
];

// Edits to lowerer.ts before the move, each declared (the move itself is
// verbatim). A part method's untyped parameter would take its type from
// PartMethods's `never[]`, not from its default, so the one parameter
// whose default is not a plain literal gets the type tsc inferred for it
// in the class body (erased at emit).
export const PRE_EDITS = [["  nestsJsval(t: IrType, seen = new Set<string>()): boolean {", "  nestsJsval(t: IrType, seen: Set<string> = new Set<string>()): boolean {"]];

/* Step 2 (lib/state-bases.mjs): the fields whose initializers are inert
 * move into state bases, chained in this order (Lowerer extends the
 * last). Each field keeps its source order within its base. */
export const BASES = [
  {
    module: "module-state",
    className: "LowererModuleState",
    header:
      "Lowerer state base: the program and its modules (lowerer.ts's Lowerer\n" +
      " * extends the chain module-state → class-fn-state → type-state): the\n" +
      " * diagnostics and their deferral, statistics and provenance, the\n" +
      " * reachability edges, globals, module inits and guards, npm, JSON and\n" +
      " * dynamic imports, the ambient declaration files, stdlib aliases, CJS\n" +
      " * interop and the stub index. Every initializer is inert\n" +
      " * (tools/split/lib/state-bases.mjs), so it runs here, before the\n" +
      " * Lowerer's own fields, with nothing to observe the difference.",
    fields: [
      "diags", "suppressStats", "promisifiedExecFile", "stdlibGlobalAliases", "cjsAccessorFns", "globalsBySymbol",
      "globalsByDeclNode", "syntaxErrorChecked", "globalsList", "moduleTdz", "npmInitActions", "jsonInitActions",
      "jsonLoaderOf", "jsonLoadedFlagOf", "npmEmbedded", "npmBuiltins", "npmLazyTraps", "dynImports",
      "createRequireImports", "dynNsBuilders", "dynJsonImportSyms", "dynJsonTargets", "dynJsonDocs", "fileTag",
      "nsBlocks", "initNameOf", "moduleGuardOf", "asyncInitFiles", "modulePromiseOf", "asyncCycleRepresentativeOf",
      "asyncCyclePromiseOf", "ambient", "overridesAmbient", "fallbackAmbient", "fetchInitAmbient", "stats", "onEdge",
      "missedEdges", "varGlobalEntryInits", "deferredDiags", "deferredClassByName", "flushedSymbols", "blockedBindings",
      "stubIndex", "stubFenceKeys", "stubBlocked", "collecting", "diagSink", "provenanceElided", "statsByFile",
      "cjsInteropDefaultAliases", "errProtoFiles", "ownSymbolsFiles",
    ],
  },
  {
    module: "class-fn-state",
    className: "LowererClassFnState",
    header:
      "Lowerer state base: classes and functions (lowerer.ts's Lowerer\n" +
      " * extends the chain module-state → class-fn-state → type-state):\n" +
      " * signatures, generic functions and their instantiation, emit-time\n" +
      " * specialization, the dynamic-arm sites and specializations, the\n" +
      " * function stack and lifted functions, labels, and classes (rests,\n" +
      " * class expressions, mixins, generic instances). Every initializer is\n" +
      " * inert (tools/split/lib/state-bases.mjs).",
    fields: [
      "fnSigsBySymbol", "genericFnsBySymbol", "objLitGenericFns", "bindingGenericFns", "implicitLocalFns",
      "instantiationQueue", "typeParamBindings", "typeParamTsBindings", "implicitParamTypes", "implicitFns",
      "declByFnNameIndex", "dynboxDecls", "instantiationContext", "emitSpecDone", "emitSpecQueue", "emitSpecCtx",
      "lambdaRetOverrides", "classes", "classBySymbol", "currentClass", "expandoMembers", "jsvalParamOverrides",
      "scopedArmParams", "dynArmRetry", "dynArmSoft", "classRests", "classRestNoted", "recordRests", "dynArmExitNodes",
      "dynArmSyms", "dynArmFnParams", "dynArmFnNodes", "specBindings", "armTransient", "specBudget", "specFixed",
      "specDepth", "specKeys", "specRetry", "dynParamOverrides", "fnStack", "liftedFns", "lambdaCounter",
      "activeStmtLists", "tdzPredeclared", "thisAs", "programBuiltClassSet", "lambdaClosures", "exprClasses",
      "exprClassInfoByNode", "collectingExprClasses", "pendingClassExprInits", "onExprClassCollected", "mixinFnShapes",
      "mixinInstanceByCall", "mixinCollectingCalls", "mixinOrdinals", "mixinTypeContext", "mixinInstancesByClassNode",
      "genericClassByDecl", "genericClassInstances", "onLateClassCollected", "pendingLabels",
    ],
  },
  {
    module: "type-state",
    className: "LowererTypeState",
    header:
      "Lowerer state base: types and the helpers generated for them\n" +
      " * (lowerer.ts's Lowerer extends the chain module-state →\n" +
      " * class-fn-state → type-state): the shape and union registries,\n" +
      " * binding facts (never reassigned, trapped, nullish, dead), narrowed\n" +
      " * and evolved types, the width plans, the named helpers each kind of\n" +
      " * coercion or library call generates, optional chains, matchAll and\n" +
      " * exec companions, numeric iterators, big-number widening, observed\n" +
      " * types, presence tests and host marshals. Every initializer is inert\n" +
      " * (tools/split/lib/state-bases.mjs).",
    fields: [
      "neverReassignedCache", "trapBindings", "nullishBindings", "deadBindings", "widthSpecInfos", "widthBoundParams",
      "evolvedArrayTypes", "aliasNarrowTypes", "arrHofHelpers", "widthHelpers", "tupleArrayRecv", "widthPlanning",
      "assertHelpers", "inspectHelpers", "retagHelpers", "narrowHelpers", "iterDrainHelpers", "jsinHelpers",
      "mapHofHelpers", "setHofHelpers", "spHofHelpers", "primitiveCtorFns", "chainRecvByNode", "chainNarrowedType",
      "chainHandled", "matchAllIndexBindings", "matchAllDrainIndexes", "execCompanions", "numericIterators",
      "chainCounter", "jsWidenedLets", "deferredLets", "bigWidenGate", "bigWidenTop", "bigWidenBound",
      "bigWidenFnMemo", "shapes", "unions", "keyObservedTypes", "classObservedTypes", "jsMixedUnionTypes",
      "ruleDynRecv", "dynAssignTargets", "presenceTests", "checkedHostMarshals", "shallowHostMarshals",
      "lastHostShallow",
    ],
  },
];

/* The initializers lib/state-bases.mjs counts as inert beyond literals and
 * `new Map/Set/WeakMap/WeakSet()`, each read for this unit:
 *   - ShapeRegistry and UnionRegistry (frontend/types/registries.ts) have
 *     no constructor; their own field initializers are `new Map()`,
 *     `new Set()` and `[]`;
 *   - ambientDtsPath, overridesDtsPath, fallbackDtsPath and
 *     fetchInitDtsPath (frontend/shared.ts) each return
 *     tsgoPath(require.resolve(<a fixed package path>)): apart from Node's
 *     resolution cache they touch no state, and they read nothing a
 *     Lowerer field sets. */
export const INERT = {
  constructors: ["ShapeRegistry", "UnionRegistry"],
  calls: ["ambientDtsPath", "overridesDtsPath", "fallbackDtsPath", "fetchInitDtsPath"],
};
