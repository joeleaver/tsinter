/* Unit B1's module table (tools/split/b1-lower-builtins.mjs): each module
 * of frontend/lowering/builtins/ (no extension) → its header comment and
 * the top-level declarations of lower-builtins.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. */
export const MODULES = {
  "imports": {
    header:
      "Builtin-module bindings: which identifiers are import, require or\n" +
      " * destructured bindings of a supported node builtin module (and which name\n" +
      " * an unsupported one, so their uses fence with the module's diagnostic).",
    decls: [
      "builtinImportOf", "builtinMemberRequireDecl", "builtinNamespaceDestructureModuleOf", "stripTypeCasts",
      "fencedBuiltinImportOf",
    ],
  },
  "create-require": {
    header:
      "`createRequire(base)`: the require functions it makes, the base file they\n" +
      " * resolve from, and their `require(spec)` calls.",
    decls: [
      "createRequireBaseCallOf", "createRequireBindingDecl", "createRequireCalleeFileOf", "createRequireSpecOf",
      "createRequireNamespaceDecl", "lowerCreateRequireCall",
    ],
  },
  "constants": {
    header:
      "Builtin `constants` objects baked as literals at every access site:\n" +
      " * http2.constants and crypto.constants (and their destructured bindings),\n" +
      " * and fs.constants.",
    decls: [
      "BUILTIN_CONSTANTS_TABLES", "builtinConstantsModuleOf", "lowerBuiltinConstantsProperty",
      "builtinConstantsDestructureDecl", "builtinConstantBindingOf", "lowerFsConstantsProperty",
    ],
  },
  "fn-values": {
    header:
      "perf_hooks' `performance` calls, and builtin functions read as values\n" +
      " * (`Date.now`, the console methods, `performance.now.bind(performance)`):\n" +
      " * one memoized lifted function per form.",
    decls: ["isPerfHooksPerformanceExpr", "lowerPerfHooksCall", "lowerBuiltinFnValue", "perfNowFnValueOf"],
  },
  "args": {
    header:
      "Builtin arguments: option object literals read member by member, Node's\n" +
      " * ERR_INVALID_ARG_TYPE checks on the tabled builtins' string parameters,\n" +
      " * and the existsSync probe.",
    decls: [
      "literalBoolOptions", "optionMember", "FS_PATH_TEXT", "FS_DATA_TEXT", "PATH_PARAMS", "FS_PARAMS",
      "FS_FD_MEMBERS", "isPathModule", "lowerArgLoose", "checkedStrParam", "deferArgChecks", "lowerExistsProbe",
    ],
  },
  "fs-ladder": {
    header:
      "The fs validation-ladder spoke (JavaScript sources: fs calls that check\n" +
      " * their arguments as Node does), and `fs._toUnixTimestamp`.",
    decls: ["lowerFsToUnixTimestampCall", "lowerFsLadderCall"],
  },
  "module-call": {
    header: "lowerBuiltinModuleCall: calls of a supported builtin module's functions (fs, path, os, url, ...).",
    decls: ["lowerBuiltinModuleCall"],
  },
  "reflect-apply": {
    header: "`Reflect.apply` over a builtin rest-parameter function (path.join / path.resolve).",
    decls: ["lowerReflectApplyCall"],
  },
  "spawn": {
    header:
      "child_process `spawnSync` and `spawn`: their argument lists, options and\n" +
      " * kill signals.",
    decls: ["lowerChildArgsArg", "NODE_SIGNAL_NAMES", "lowerSpawnSyncCall", "lowerSpawnCall"],
  },
  "exec-sync": {
    header:
      "child_process `execSync`/`execFileSync`: their options, read at compile\n" +
      " * time or at runtime, and the stdio modes.",
    decls: ["isPureReadShape", "lowerExecSyncCall", "lowerExecSyncRuntimeOptions", "execStdioModeHelper"],
  },
  "exec-file": {
    header:
      "child_process `execFile` (promisified) and the runtime readers of the\n" +
      " * spawn/exec option objects, including an `env` record's pairs.",
    decls: [
      "isPromisifyCall", "promisifiedExecFileDecl", "lowerExecFileAsyncCall", "execSyncOptionsAtRuntime",
      "spawnOptionsAtRuntime", "execFileOptionsAtRuntime", "execFileAsyncHelper", "recordToEnvPairs",
    ],
  },
  "diagnostics-channel": {
    header:
      "diagnostics_channel channels and tracing channels (their methods and\n" +
      " * properties), and async_hooks' AsyncLocalStorage.",
    decls: [
      "dcChannelNameArg", "dcSubscriberArg", "dcMessageArg", "isDcChannelTyped", "lowerDcChannelMethodCall",
      "isAlsTyped", "lowerAlsMethodCall", "lowerDcChannelProperty", "isDcTracingChannelTyped", "DC_TRACE_EVENTS",
      "dcHandlersArg", "dcTraceArgsArr", "lowerDcTracingChannelMethodCall", "lowerDcTracingChannelProperty",
    ],
  },
  "readline-decoder": {
    header: "readline Interface methods and string_decoder's StringDecoder.",
    decls: ["isReadlineTyped", "lowerReadlineMethodCall", "isStringDecoderTyped", "lowerStringDecoderMethodCall", "strdecHelper"],
  },
  "json": {
    header: "`JSON.parse`/`JSON.stringify` calls and `JSON` property reads.",
    decls: ["lowerJsonMethodCall", "stringifyCondSpace", "stringifySpaceIndent", "lowerJsonProperty"],
  },
  "crypto": {
    header: "node:crypto calls: composed hash chains, the module's functions and `randomInt`.",
    decls: ["lowerCryptoComposedCall", "lowerHashDigestChain", "lowerCryptoModuleCall", "lowerRandomIntCall"],
  },
  "url": {
    header: "URL methods and base arguments, and URLSearchParams construction and methods.",
    decls: [
      "lowerUrlMethodCall", "lowerUrlBaseArgs", "lowerSearchParamsNew", "lowerSearchParamsMethodCall",
      "lowerSpForEachCall", "buildSpForEachFn",
    ],
  },
  "stats-atomics": {
    header: "fs Stats methods, and `Atomics` calls over a shared Int32Array.",
    decls: ["lowerStatsMethodCall", "visiblySharedInt32Array", "lowerAtomicsCall"],
  },
  "extra-properties": {
    header:
      "Property reads on builtin results: Stats.mtimeMs, SpawnSyncReturns.signal\n" +
      " * and an errno error's `code`.",
    decls: ["lowerBuiltinExtraProperty", "lowerErrorCodeProperty"],
  },
  "child-methods": {
    header: "Methods of a spawned child, of its stdio streams, and of the process's own stdio streams.",
    decls: ["lowerChildMethodCall", "lowerChildStreamMethodCall", "lowerProcStreamMethodCall"],
  },
  "fs-watch-dirent": {
    header: "`fs.watch` and its watcher's methods, and `readdir` with file types (Dirent methods).",
    decls: ["lowerFsWatchCall", "lowerWatcherMethodCall", "lowerFsReaddirTypesCall", "lowerDirentMethodCall"],
  },
  "process-properties": {
    header:
      "`process` property reads (its stdio streams, ids, versions), `exitCode`\n" +
      " * writes, `process.getuid?.()`, and the write callbacks of the stdio\n" +
      " * streams.",
    decls: [
      "lowerProcessStreamProperty", "processIdFn", "lowerProcessVersionsProbe", "lowerProcessProperty",
      "lowerProcessExitCodeWrite", "writeCallbackThunk", "lowerProcessOptionalMethodCall",
    ],
  },
  "process-env": {
    header: "`process.env`: its reads, value types and snapshots.",
    decls: ["isProcessEnv", "envValueType", "lowerProcessEnvGet", "envSnapshotHelper"],
  },
  "process-methods": {
    header: "lowerProcessMethodCall: calls of `process`'s methods.",
    decls: ["lowerProcessMethodCall"],
  },
  "os-querystring": {
    header: "os.userInfo / os.networkInterfaces, and querystring parse/stringify.",
    decls: [
      "lowerOsUserInfoCall", "qsSepEqArg", "lowerQuerystringParseCall", "lowerQuerystringStringifyCall",
      "lowerOsNetworkInterfacesCall",
    ],
  },
  "number-date": {
    header: "`Number` statics (calls and constants), and `Date.now()` / `new Date(ms?).toISOString()`.",
    decls: ["NUMBER_STATIC_PREDICATES", "NUMBER_CONSTANTS", "lowerNumberStaticCall", "lowerDateCall", "lowerNumberStaticProperty"],
  },
  "text-codec": {
    header: "TextEncoder/TextDecoder: their constructors and calls.",
    decls: ["checkTextCodecCtor", "strictUtf8Decode", "textCodecClassOf", "lowerTextCodecCall"],
  },
  "string-statics": {
    header: "`String.fromCharCode` / `String.raw`, and a string's one-argument `lastIndexOf`.",
    decls: ["lowerStringStaticCall", "lowerStringLastIndexOfCall"],
  },
  "promise-statics": {
    header: "lowerPromiseStaticCall: calls of the `Promise` statics.",
    decls: ["lowerPromiseStaticCall"],
  },
  "timers-console": {
    header: "Timer handle methods (Timeout), and console.log detection.",
    decls: ["isTimerHandleTyped", "isTimeoutTyped", "lowerTimeoutMethodCall", "isConsoleLog", "consoleCallMember"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why. */
export const OVERSIZE_REASONS = {
  "module-call": "one 818-line function (lowerBuiltinModuleCall); cut in a later refactor unit, not a pure move",
};
