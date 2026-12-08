/* Unit L1's module table (tools/split/l1-lower-exprs.mjs): each module of
 * frontend/lowering/exprs/ (no extension) → its header comment and the
 * top-level declarations of lower-exprs.ts it holds (a variable statement
 * is named by its declarators joined with commas). A module writes its
 * declarations in their original order. */
export const MODULES = {
  "dispatch": {
    header:
      "The expression dispatch's entry: lowerExpr (the recursion-depth guard,\n" +
      " * module TDZ checks and captured assignment values around\n" +
      " * lowerExprInner) and the small predicates and leaf lowerings only the\n" +
      " * dispatch (exprs/expr-inner.ts) calls.",
    decls: [
      "boundTargetParts", "LOWER_EXPR_MAX_DEPTH", "lowerExprDepth", "abstractPropertyDeclOf", "lowerExpr",
      "guardModuleTdz", "GLOBAL_REFLECT_STATICS", "parenIsWriteReceiver", "stdlibAnyArgument",
      "ERR_CTOR_CHAIN_KEYS", "lowerStreamObjectProperty", "primitiveCtorClosure",
    ],
  },
  "expr-inner": {
    header: "lowerExprInner: the expression dispatch, one arm per expression kind.",
    decls: ["lowerExprInner"],
  },
  "this-arguments": {
    header:
      "`this` and `arguments` inside functions: when `arguments.length` is\n" +
      " * static, sloppy-script and callback `this`, listener `this`, and the\n" +
      " * explicit `this` parameter.",
    decls: [
      "argumentsCountIsStatic", "sloppyTsScript", "libCallbackUndefinedThis", "LISTENER_REGISTRATIONS",
      "builtinListenerThis", "refuseListenerThis", "refuseSloppyThis", "explicitThisParam",
    ],
  },
  "builtin-tokens": {
    header:
      "Builtin token values (a builtin function or constructor used as a\n" +
      " * value): where a use is allowed, token-safe Set bindings, and the\n" +
      " * conversion functions' values.",
    decls: [
      "builtinTokenUseOk", "isNullishLiteral", "isBuiltinTokenExpr", "everyLocalRef", "tokenSetSeedDecl",
      "tokenSafeSetBinding", "builtinConvFnValue", "convTokenMeetsDyn", "requireBuiltinTokenUse",
    ],
  },
  "assign-capture": {
    header:
      "Assignments in value position: the captured assigned values, member\n" +
      " * assignment values, and the sequence-expression statements they use.",
    decls: ["capturedAssignValues", "captureAssignValue", "countVarDecls", "lowerMemberAssignValue", "seqExprSafeStmt"],
  },
  "module-reads": {
    header:
      "Reads of module identity and CommonJS exports: source paths,\n" +
      " * require.main.filename, a replaced module.exports, and accessor\n" +
      " * properties of an export table.",
    decls: [
      "isRequireMainFilename", "lowerReplacedExportsRead", "cjsExportAccessorRead", "cjsAccessorCall",
      "lowerCjsExportTableThisMember", "realSourcePath",
    ],
  },
  "conditional": {
    header:
      "Conditionals and truthiness: the ternary, conditions and ToBoolean\n" +
      " * (lowerCondition, ensureBool), and the union-comparison checks.",
    decls: ["lowerTernary", "pureCondExpr", "lowerCondition", "ensureBool", "requireTruthyUnion", "eqComparableUnion", "boolArmOnlyFalse"],
  },
  "narrowing": {
    header:
      "Narrowed reads (maybeNarrow) and the asserted-receiver guards a\n" +
      " * narrowing or a cast owes.",
    decls: ["maybeNarrow", "checkFresh", "assertedRecvGuard", "assertedRecvGuardFor", "unitArmFence"],
  },
  "comparisons": {
    header: "Unit comparisons and loose null comparisons, with their constant folds.",
    decls: ["lowerUnitComparison", "foldKeepingOperand", "volatileEnvRead", "lowerLooseNullCompare", "provablyPresentOperand"],
  },
  "operands": {
    header:
      "Operand purity and evaluation order: which IR re-emits or drops\n" +
      " * safely, binding an operand once, and evaluating arguments first.",
    decls: ["droppableStatic", "bindOnce", "evaluateArgsFirst", "afterArgs", "checkedNarrowings", "withCheckedNarrowings", "pureReemittable"],
  },
  "undef-values": {
    header:
      "Values that may hold undefined (Unit U): the slot test, undefined as\n" +
      " * text, number or absent, and the numeric canonicalizations.",
    decls: [
      "mayHoldSlotUndef", "definedReads", "undefElse", "slotUndefOf", "emptyArrayOf", "undefTextSubject",
      "undefinedAsText", "undefPlusGuard", "plusNaNMessage", "toNumberCanon", "boolToNumber", "boolCanon",
      "undefinedAsAbsent", "isGlobalUndefined", "isUndefExpr",
    ],
  },
  "holes": {
    header: "Array hole fences and field-presence tests.",
    decls: ["holeFenceMessage", "holeFenceCond", "holeFenceStmt", "holeFencedCall", "holeFencedArray", "plainFieldPresent", "spreadFieldPresent"],
  },
  "undef-guards": {
    header:
      "Node's TypeErrors for an undefined receiver, iterable, function,\n" +
      " * argument or index (Unit U's guards).",
    decls: [
      "undefRecvGuard", "undefToObjectGuard", "undefThrowGuard", "lowerMemberRecv", "mayHoldStrAt",
      "undefRecvGuardFor", "undefIterGuard", "undefFnParamGuard", "undefFenceGuard", "checkAfterArgs",
      "undefFnArgGuard", "undefCallSpreadGuard", "undefIndexRecv", "markUndefRecv",
    ],
  },
  "in-proto": {
    header:
      "`in` and reads that reach Object.prototype: its member names, the\n" +
      " * prototype-miss call, and the dynamic receiver's guard.",
    decls: ["OBJECT_PROTO_NAMES", "PROTO_IN_FENCE", "protoMissCall", "protoInFenceExpr", "dynInRecvGuard"],
  },
  "in-expr": {
    header: "The `in` operator: static keys, runtime keys and the undefined receiver.",
    decls: ["lowerInExpression", "lowerRuntimeKeyIn", "inUndefRecvThrower"],
  },
  "private-in": {
    header: "`#x in obj` (lowerPrivateIn).",
    decls: ["lowerPrivateIn"],
  },
  "nullish": {
    header: "Nullish coalescing (`a ?? b`) and its retagging helper.",
    decls: ["lowerNullishCoalesce", "nullishRetagHelper"],
  },
  "optional-chain": {
    header: "Optional chains (`a?.b`, `a?.[k]`, `a?.()`).",
    decls: ["chainTailDot", "chainTailClaimed", "chainGuardedByQuestionDot", "lowerOptionalChain", "finishOptionalChain"],
  },
  "intrinsic-property": {
    header: "Property reads the lowering answers itself (lowerIntrinsicProperty).",
    decls: ["lowerIntrinsicProperty"],
  },
  "array-literal": {
    header: "Array literals and the spelling of a non-iterable spread.",
    decls: ["lowerArrayLiteral", "arraySpreadSpelling"],
  },
  "object-literal-keys": {
    header: "Object literal keys: computed, folded and spelled property names.",
    decls: ["settledDropNames", "literalComputedKey", "foldedStringKeyOf", "literalKeySpellingOf", "pureKeyExpr", "propNameText"],
  },
  "dyn-object-literal": {
    header: "Object literals that build a dynamic value (lowerDynObjectLiteral).",
    decls: ["nameNestedLiteralFns", "jsLiteralBuildsDynamic", "lowerDynObjectLiteral", "fenceClosureProbe"],
  },
  "object-literal-members": {
    header:
      "Object literal members and spreads: spread fences, union arms,\n" +
      " * conditional spreads, shorthand values, `this` in methods, and the\n" +
      " * spelled key order (withLiteralOrder).",
    decls: [
      "refuseSpreadDrop", "fenceAccessorSpreadSource", "literalUnionArmOf", "CondSpreadProp", "conditionalSpreadOf",
      "lowerShorthandValue", "rejectThisInObjectMethod", "rejectThisInObjectAccessor", "withLiteralOrder",
    ],
  },
  "object-literal": {
    header: "Object literals with a static shape (lowerObjectLiteral).",
    decls: ["lowerObjectLiteral", "lowerObjectLiteralCore"],
  },
  "declared-spread-merge": {
    header: "Spreads merged into a declared record shape (lowerDeclaredSpreadMerge).",
    decls: ["lowerDeclaredSpreadMerge"],
  },
  "element-access": {
    header: "Element reads (`a[i]`, `o[k]`), island element reads and tuple indexes.",
    decls: ["forInArrayKey", "lowerElementAccess", "islandElementRead", "tupleLiteralIndex"],
  },
  "keyed-reads": {
    header:
      "Keyed reads of records and dynamic values: record keys, checked\n" +
      " * dynamic gets, and the inherited-key helper.",
    decls: [
      "lowerRecordKeyRead", "recordKeyLiteralText", "recordKeyTypeLiteralText", "recordKeyResultOk",
      "INHERITED_ALL", "INHERITED_BY_KIND", "checkedDynKeyGet", "INHERITED_NAMES", "inheritedKeyReadHelper",
    ],
  },
  "element-write": {
    header: "Element writes, ordered record writes and the undefined-receiver write guard.",
    decls: ["lowerElementWrite", "lowerElementWriteRaw", "keySetReceiver", "orderedRecordWrite", "undefWriteGuard"],
  },
  "to-string": {
    header: "ToString coercion and template literals.",
    decls: ["templateRawTextOf", "ensureConcatString", "ensureString", "ensureStringOf", "stringWrapperToString", "lowerTemplate"],
  },
  "as-expression": {
    header: "`as` casts: typed casts, casts out of a dynamic value, and JSON document copies.",
    decls: ["stripParensTs", "jsonDocCopyDrops", "lowerAsExpression", "lowerDynCastTo"],
  },
  "unary": {
    header: "Prefix unary operators and increment/decrement.",
    decls: ["asDynOperand", "lowerPrefixUnary", "lowerIncDec", "lowerAnyIncDec"],
  },
  "binary": {
    header: "Binary operators (lowerBinary).",
    decls: ["lowerBinary"],
  },
  "typeof": {
    header: "typeof tests: error codes, caught values, aliases, unions and dynamic values.",
    decls: [
      "errorRootedObjectOf", "lowerErrorCodeTypeofTest", "lowerCaughtTypeofTest", "typeofAnswer",
      "aliasTypeofNarrows", "aliasTypeofArmOf", "lowerUnionTypeofTest", "lowerDynTypeofTest",
    ],
  },
  "probes": {
    header:
      "Probe lowering: lowering an expression to see whether it would lower,\n" +
      " * and held probes a method chain reuses.",
    decls: ["heldProbes", "lastProbeFences", "probeLowerHeld", "holdProbe", "releaseHeldProbe", "takeHeldProbe", "probeLowerDyn", "probeLower"],
  },
  "caught": {
    header: "Reads of a caught exception value.",
    decls: ["caughtRead", "caughtToString", "caughtLocalOf"],
  },
  "instanceof": {
    header: "The instanceof operator.",
    decls: [
      "refuseDeclaredDynamicClassInstanceof", "declaresHasInstance", "primitiveInstanceofFalse",
      "NOT_DATAVIEW_CLASSES", "knownNotDataView", "lowerInstanceOf",
    ],
  },
  "regex-groups": {
    header: "Regex literals and named capture groups of match results.",
    decls: [
      "lowerRegexLiteral", "namedCaptureGroupsOfPattern", "staticRegexPatternOf", "constInitializerOf",
      "matchResultNamedGroupsOf", "matchProducerRegexOf", "matchAllRegexOf", "lowerMatchGroupsRead",
      "nullableStringType", "isMatchSliceType", "matchSliceUnionArms", "lowerGroupsProjection",
    ],
  },
  "field-read": {
    header: "Field reads, union-typed property reads and union keyed reads.",
    decls: ["isPackageAliasFieldInit", "lowerFieldRead", "lowerUnionProperty", "lowerUnionKeyedRead"],
  },
  "field-target": {
    header:
      "Assignable field targets (FieldTarget): resolving one, symbol-keyed\n" +
      " * fields, and reading, writing and compound-assigning through it.",
    decls: [
      "FieldTarget", "isWriteTarget", "fieldTarget", "uniqueSymbolKeyOf", "symbolFieldInfo", "symbolFieldTarget",
      "fieldGetExpr", "fieldSetStmt", "lowerFieldCompound",
    ],
  },
  "promise-calls": {
    header: "Promise.reject and Promise.all over a tuple.",
    decls: ["lowerPromiseRejectCall", "lowerPromiseAllTupleCall"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: each
 * becomes a SIZE_PENDING entry with this as its comment. */
export const OVERSIZE_REASONS = {
  "expr-inner": "one 2480-line function (lowerExprInner); cut in a later refactor unit, not a pure move",
  "object-literal": "one 1234-line function (lowerObjectLiteralCore); cut in a later refactor unit, not a pure move",
  "binary": "one 942-line function (lowerBinary); cut in a later refactor unit, not a pure move",
};
