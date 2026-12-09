/* Unit TY1's module table (tools/split/ty1-types.mjs): each module of
 * frontend/types/ (no extension) → its header comment and the top-level
 * declarations of frontend/types.ts it holds (a variable statement is named
 * by its declarators joined with commas). A module writes its declarations
 * in their original order. */
export const MODULES = {
  "registries": {
    header:
      "The shape and union registries: the interned record shapes and union\n" +
      " * definitions the type mapper builds and the backend emits.",
    decls: ["ShapeRegistry", "UnionRegistry"],
  },
  "format": {
    header:
      "formatIrType: an IR type written as TypeScript-like text for diagnostics,\n" +
      " * with its expansion and length caps.",
    decls: [
      "FORMAT_EXPANSION_CAP", "FORMAT_LENGTH_CAP", "formatDepth", "formatExpansions", "formatIrType",
      "formatIrTypeInner",
    ],
  },
  "type-queries": {
    header:
      "Small questions about IR and checker types shared by the mapper, the\n" +
      " * blocker descriptions and the lowerer: own-key order, record/union\n" +
      " * containment, the unit-only union, the undefined arm, and whether a\n" +
      " * function body reads its own `arguments`.",
    decls: [
      "esOwnKeyOrder", "containsRecord", "containsUnion", "bodyReadsArgumentsLocal", "unitOnlyUnion",
      "isUnitOnlyTsType", "withUndefinedArm",
    ],
  },
  "mapper-ctx": {
    header:
      "TypeMapperCtx: what mapType needs from its caller (checker, registries,\n" +
      " * class namer, type-parameter resolvers), and the resolver types.",
    decls: ["ClassNamer", "TypeParamResolver", "TypeParamTsResolver", "TypeMapperCtx"],
  },
  "provenance": {
    header:
      "Declaration provenance: whether a type's declarations are ambient (in an\n" +
      " * ambient module or namespace, an ambient class), program source, a CJS\n" +
      " * export literal, or a declared-dynamic symbol; and the island-backed\n" +
      " * ambient type names of the fetch slice.",
    decls: [
      "ISLAND_AMBIENT_TYPES", "isDeclaredInAmbientModule", "isDeclaredInAmbientNamespace", "programSourceDecl",
      "ambientClassDecl", "declaredDynamicSymbol", "classExprNeverRegisters", "isCjsExportLiteral",
    ],
  },
  "node-options": {
    header:
      "Node's option-bag records (and the child-process / FileHandle result\n" +
      " * literals): recognized by declaration, with the slot type each member\n" +
      " * maps to.",
    decls: [
      "NODE_OPTION_RECORDS", "isNodeOptionRecordDecl", "isNodeOptionRecordType", "isChildResultLiteral",
      "isFhWriteResultLiteral", "isNodeOptionMember", "nodeOptionMemberSlot", "slotOfMember",
    ],
  },
  "generators": {
    header:
      "Generator types: the normalized yield/return/next channels, and the\n" +
      " * shared IteratorResult record (its arms, interned the same way by the\n" +
      " * frontend and the backend).",
    decls: ["genChannels", "GenResultArms", "computeGenResultArms", "genResultRecord"],
  },
  "map-type": {
    header:
      "mapType: a checker type → its IR type. The entry, its depth and step\n" +
      " * budgets and memo state, the main dispatch (mapTypeInner), and the\n" +
      " * record-mapping driver with its recursive-group walk: every function\n" +
      " * that assigns the module-level counters and flags declared here.",
    decls: [
      "MAP_TYPE_MAX_DEPTH", "mapTypeDepth", "contextResolutions", "MAP_TYPE_STEP_BUDGET", "mapTypeSteps",
      "mapRecordBackRefs", "mapTypeDepthCuts", "mapRecordMemo", "mapTypeBudgetTripped", "mapRecordStack",
      "mapTypeExhausted", "mapRecordExhausted", "MapTypeBudgetError", "describeRecordStack", "mapType", "mapTypeStep",
      "mapTypeInner", "mapRecordType", "recursiveGroupsOn", "mapRecursiveGroup", "discoverState", "discoverRecordGraph",
    ],
  },
  "generic-forms": {
    header:
      "Generic type forms mapType resolves before its main dispatch: narrowed\n" +
      " * type parameters, bound and generic indexed accesses, the Awaited and\n" +
      " * utility aliases, uninhabited record arms, and hybrid callable\n" +
      " * intersections.",
    decls: [
      "isUninhabitedRecordArm", "mapNarrowedTypeParam", "mapBoundIndexedAccess", "mapGenericAwaitedAlias",
      "mapGenericIndexedAccess", "mapGenericUtilityAlias", "mapHybridCallableIntersection",
    ],
  },
  "const-assertion": {
    header: "`as const` assertions: the type node, whether a node sits under one, and\n" +
      " * const-asserted empty-array properties.",
    decls: ["isConstAssertionTypeNode", "underConstAssertion", "constAssertedEmptyArrayProp"],
  },
  "record-groups": {
    header:
      "The parts of mapRecursiveGroup (types/map-type.ts) that assign none of\n" +
      " * mapType's counters or flags: the mapper-hook depth, group eligibility\n" +
      " * and order, the strongly connected component of a record graph, the\n" +
      " * discovery caps, and the signals the walk throws.",
    decls: [
      "GroupSignal", "groupFallback", "hookDepth", "frameHookDepth", "withMapperHook", "groupPending",
      "groupEligible", "isInterfaceRecord", "declOrderKey", "strongComponentOf", "DISCOVER_NODE_CAP",
      "DISCOVER_STEP_CAP", "DiscoverAbort",
    ],
  },
  "record-type": {
    header:
      "mapRecordTypeInner: an object type → its record shape (members, slots,\n" +
      " * provenance checks), the walk that runs it in a hook frame, and the\n" +
      " * mapped-shape and generic-callable-member tests it shares with the\n" +
      " * blocker descriptions.",
    decls: [
      "isMappedShape", "recordProvenanceOk", "isGenericCallableMemberType", "RecordShapeParts", "mapRecordTypeWalk",
      "mapRecordTypeInner",
    ],
  },
  "blockers": {
    header:
      "Why a type does not map: the component and record-member blocker\n" +
      " * descriptions diagnostics name, and the dyn-subsumable union arms they\n" +
      " * share with mapType.",
    decls: [
      "STDLIB_CONTAINERS", "dynSubsumableUnionArm", "isStdlibBufferPart", "armHasUnionHome",
      "describeComponentBlocker", "describeRecordMemberBlocker",
    ],
  },
};

export const OVERSIZE_REASONS = {
  "map-type":
    "one 2100-line function (mapTypeInner) and the five functions that assign its module-level counters with it " +
    "(an ES module binding is assigned only in its own module); cut in a later refactor unit, not a pure move",
};
