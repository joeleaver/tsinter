/* Unit L3's module table (tools/split/l3-lower-containers.mjs): each module
 * of frontend/lowering/containers/ (no extension) → its header comment and
 * the top-level declarations of lower-containers.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. */
export const MODULES = {
  "default-args": {
    header:
      "Omitted and undefined arguments of container methods: an argument that is\n" +
      " * statically undefined, and an optional argument lowered with its default.",
    decls: ["lowerStaticallyUndefinedArg", "defaultAfterUndefined", "lowerOptionalDefaultArg"],
  },
  "tuple-receivers": {
    header:
      "Tuples as array-method receivers: when a fresh array copy of the tuple is\n" +
      " * unobservable, and the read-only tuple methods (GH #122's map callback that\n" +
      " * reads `arr`).",
    decls: [
      "TUPLE_PLAIN_METHODS", "TUPLE_CALLBACK_METHODS", "tupleArrayElem", "pureTupleArg", "tupleCopyUnobservable",
      "tupleAsArray", "lowerTupleReadMethodCall", "tupleArrayParamReadOnly",
    ],
  },
  "array-method": {
    header:
      "lowerArrayMethodCall: the array method dispatch, and the indexOf and concat\n" +
      " * helper functions it interns.",
    decls: ["lowerArrayMethodCall", "arrayConcatHelper", "indexOfHelper"],
  },
  "hof": {
    header:
      "Array higher-order calls: adapting the callback (arity, variadic and\n" +
      " * composite uses), and the map/filter/forEach helper functions.",
    decls: [
      "adaptVariadicCallback", "variadicCompositeUse", "refuseVariadicCallback", "hofCallbackArg",
      "lowerArrayHofCall", "arrayHofHelper", "buildArrayHofFn",
    ],
  },
  "indexed-reads": {
    header: "Indexed element reads: --npm-static's out-of-bounds-safe `xs[i]`, and\n * `Array.prototype.at`.",
    decls: ["lowerNpmStaticSafeIndexRead", "lowerArrayAtCall"],
  },
  "find": {
    header: "find, findLast, findIndex, findLastIndex, some and every, and their helper\n * functions.",
    decls: ["lowerArrayFindLikeCall", "predToBool", "findHelper", "findIndexHelper", "someEveryHelper"],
  },
  "flat-map-reduce": {
    header: "flatMap and reduce/reduceRight, and their helper functions.",
    decls: ["lowerArrayFlatMapCall", "flatMapHelper", "lowerArrayReduceCall", "reduceHelper"],
  },
  "sort": {
    header:
      "Array sort and toSorted: the comparator forms, the default (string) order,\n" +
      " * and the sort helper functions.",
    decls: [
      "lowerArraySortCall", "lowerWasmArraySortCall", "defaultSortOrder", "isPrimitiveSortElem",
      "defaultToStringCmpHelper", "wasmSortHelperCall", "sortReturn", "defaultStringCmpHelper", "buildArraySortFn",
    ],
  },
  "sort-args": {
    header:
      "The comparator argument shared by array and byte-array sorts: undefined\n" +
      " * comparators, their effects, and a comparator that is not a function.",
    decls: ["undefinedArgEffects", "isUndefinedTyped", "peelSortArg", "SORT_ANSWERS", "lowerBadSortComparator"],
  },
  "bytes-sort": {
    header: "Typed-array sort and toSorted, and their helper functions.",
    decls: ["lowerWasmBytesSortCall", "buildWasmBytesSortFn", "lowerBytesToSortedCall", "buildBytesSortFn"],
  },
  "loop-builders": {
    header:
      "IR building blocks for the synthesized helper functions: the length read,\n" +
      " * element reads, hole tests and counted loops.",
    decls: ["readLenStmt", "getElemExpr", "presentAt", "countedForLoop", "reverseCountedForLoop"],
  },
  "array-from": {
    header: "Array.from and the typed arrays' from: iterables, strings (by code point)\n * and `{ length }` objects.",
    decls: [
      "lowerTypedArrayFromCall", "lowerArrayFromCall", "strCharsCall", "buildStrCharsFn", "lowerLengthProp",
      "buildArrayFromLenFn",
    ],
  },
  "map": {
    header:
      "Map methods: set/add answering the receiver (GH #121), the iterator\n" +
      " * drains, and forEach.",
    decls: [
      "receiverResult", "callValueUsed", "lowerMapMethodCall", "MAP_ITER_METHODS", "lowerMapIterDrainCall",
      "buildMapIterDrainFn", "lowerMapForEachCall", "buildMapForEachFn",
    ],
  },
  "set": {
    header: "Set methods: forEach, and the set-combining methods (union and friends).",
    decls: ["lowerSetMethodCall", "lowerSetForEachCall", "buildSetForEachFn", "lowerSetCombineCall", "buildSetCombineFn"],
  },
  "group-by": {
    header: "Object.groupBy and Map.groupBy.",
    decls: ["lowerGroupByStaticCall", "buildGroupByFn"],
  },
  "iterator-helpers": {
    header: "Iterator helpers: a chain of stages and its terminal, built as one function.",
    decls: ["lowerIteratorHelperCall", "ITER_STAGES", "ITER_TERMINALS", "findStageAccess", "internBudgetChecker", "buildIterChainFn"],
  },
  "for-of-iters": {
    header:
      "for-of over iterator projections: URLSearchParams and an array's keys,\n" +
      " * values and entries.",
    decls: ["ForOfIterProjection", "lowerForOfSearchParams", "lowerForOfArrayIter"],
  },
  "for-of-map-set": {
    header: "for-of over a Map or a Set and their iterator projections.",
    decls: ["lowerForOfMap", "lowerForOfSet", "lowerForOfMapOrSet", "exitBeforeReturns"],
  },
  "map-seed": {
    header: "`new Map(entries)`: seeding a Map from an array of pairs or a dyn value.",
    decls: ["lowerMapSeedArrayNew", "lowerMapSeedDyn", "buildMapSeedFn"],
  },
  "string-regex": {
    header: "Regex and string methods, and localeCompare.",
    decls: ["lowerRegexMethodCall", "lowerStringMethodCall", "lowerLocaleCompareCall", "LOCALE_COMPARE_ROOT_LOCALES"],
  },
  "bytes-new": {
    header: "Constructing typed arrays and DataViews, including views over an\n * ArrayBuffer.",
    decls: ["bytesCtorElem", "lowerBytesNew", "arrayBufferView", "viewIndexArgs", "dataViewNewOf", "lowerDataViewNew"],
  },
  "bytes-methods": {
    header:
      "Typed-array, Buffer and DataView methods: lowerBytesMethodCall and the\n" +
      " * Buffer number and DataView accessor tables.",
    decls: ["lowerBytesMethodCall", "BUF_NUM_METHODS", "BUF_BIG_METHODS", "BUF_NUM_VAR_METHODS", "DV_GETTERS", "DV_SETTERS"],
  },
  "buffer-instance": {
    header: "Buffer encodings, and the Buffer-only instance methods.",
    decls: ["BUF_ENCODINGS", "knownBufEncoding", "bufEncoding", "lowerBufferInstanceMethod"],
  },
  "buffer-static": {
    header: "Buffer's static methods (alloc, from, concat and friends).",
    decls: ["lowerBufferStaticCall", "BufferAllocFill", "bufferAllocHelper"],
  },
  "node-validators": {
    header:
      "Node's argument validators that throw ERR_OUT_OF_RANGE: a Buffer size, a\n" +
      " * file mode and an exit code, with errors.js's \"Received\" rendering.",
    decls: ["checkedBufferSize", "fileModeMessage", "checkedFileMode", "fspCheckedFileMode", "exitCodeMessage", "bufferReceivedHelper"],
  },
  "object-iter": {
    header: "Object.keys, values and entries over an index-signature record.",
    decls: ["lowerObjectIterOverIndexShape", "objectIterOverIndexShape"],
  },
  "from-entries": {
    header: "Object.fromEntries: static pairs, string rows and the dynamic form.",
    decls: ["lowerFromEntriesDynamic", "fromEntriesArg", "lowerObjectFromEntriesCall", "lowerObjectFromEntriesStatic", "lowerFromEntriesStringRows"],
  },
  "index-capture": {
    header:
      "Index-signature records: the capture reshape into one (width coercion) and\n" +
      " * Object.assign into one.",
    decls: ["lowerRecordOvfCaptureHelper", "lowerObjectAssignIndexShape"],
  },
  "index-merge": {
    header:
      "Index-signature records: the merge literal (`{ ...a, ...b, K: v }`) and an\n" +
      " * env-shaped record flattened into execSync's string pairs.",
    decls: ["IndexMergeContributor", "lowerIndexMergeHelper", "lowerEnvToPairsHelper"],
  },
  "dyn-receivers": {
    header: "Dyn method receivers: a validated string receiver, and filter and flatMap\n * on a dyn array.",
    decls: ["dynRecvStringHelper", "dynStringReceiver", "lowerDynArrayFilterCall", "lowerDynArrayFlatMapCall"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none. */
export const OVERSIZE_REASONS = {};
