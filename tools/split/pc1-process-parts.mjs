/* Unit PC1's modules of process.ts's top-level declarations
 * (processb/deps.ts, processb/eq.ts), ProcessBuilder's parts (processb/)
 * and its bookkeeping repoints; tools/split/pc1-process.mjs runs them. */
export const DECLS = {
  deps: {
    header: "What process.ts's ProcessBuilder needs from the module it builds\n * into: ProcessDeps.",
    names: ["ProcessDeps"],
  },
  eq: {
    header: "The abstract `eq` heap type and its nullable ref, the exit listener\n * struct's callback storage type.",
    names: ["EQ_HEAP", "REF_EQ"],
  },
};

export const PARTS = {
  "argv-env": {
    header:
      "ProcessBuilder part: the argv and env snapshot (D2, abi.ts §2.4): their\n" +
      " * lazily allocated globals, readHostStr (the one hostStr retry-contract\n" +
      " * reader), process.argv, and process.env's lookup, set, unset and pairs.",
    exportName: "processArgvEnvPart",
    methods: [
      "initNullVecGlobal", "argvGlobalIdx", "envKeysGlobalIdx", "envValuesGlobalIdx", "readHostStr", "ensureArgv",
      "argvGlobalForRead", "ensureEnv", "envGetLookup", "envSet", "envUnset", "envPairs",
    ],
  },
  exit: {
    header:
      "ProcessBuilder part: the 'exit' listener list (D3, design §4): its struct\n" +
      " * and globals, the draining flag process._exiting reads, onExit, offExit\n" +
      " * and the drain every reported exit path shares.",
    exportName: "processExitPart",
    methods: [
      "exitDrainingG", "exitingFlagGlobal", "hasExitListenerSurface", "exitListenerT", "exitListenerRef", "exitListHeadG",
      "exitListTailG", "onExitAppend", "offExitRemove", "exitDrainHelper",
    ],
  },
  "unhandled-rejection": {
    header:
      "ProcessBuilder part: the unhandledRejection listener list (its node\n" +
      " * struct, which the rejectionHandled and warning lists reuse), its\n" +
      " * registration, removal and dispatch, and the closure pair its\n" +
      " * callbacks unwrap into.",
    exportName: "processUnhandledRejectionPart",
    methods: [
      "rejListenerT", "rejListenerRef", "rejListHeadG", "rejListTailG", "onUnhandledRejectionAppend",
      "offUnhandledRejectionRemove", "emitHasUnhandledRejectionListeners", "dispatchUnhandledRejection", "rejClosPair",
      "rejClosT", "rejClosFnT", "rejClosRefForLocal",
    ],
  },
  "rejection-handled": {
    header:
      "ProcessBuilder part: process.onRejectionHandled's list (ruling P1-R3):\n" +
      " * its globals, registration, dispatch and removal, and the closure pair\n" +
      " * its callbacks unwrap into.",
    exportName: "processRejectionHandledPart",
    methods: [
      "rejHandledListHeadG", "rejHandledListTailG", "onRejectionHandledAppend", "rejHandledClosPair", "rejHandledClosT",
      "rejHandledClosFnT", "rejHandledClosRefForLocal", "dispatchRejectionHandled", "offRejectionHandledRemove",
    ],
  },
  warning: {
    header:
      "ProcessBuilder part: process.onWarning / offWarning and emitWarning's\n" +
      " * dispatch list, and emitWarning's deferral (L5): the pending-warning\n" +
      " * list and the raw nextTick marker that drains it.",
    exportName: "processWarningPart",
    methods: [
      "warnListHeadG", "warnListTailG", "onWarningAppend", "offWarningRemove", "dispatchWarning", "pendingWarnNodeT",
      "pendingWarnNodeRef", "pendingWarnHeadG", "pendingWarnTailG", "enqueueWarning", "dispatchWarnings",
    ],
  },
  kill: {
    header: "ProcessBuilder part: process.kill's signal-name lookup (INC-26 P3).",
    exportName: "processKillPart",
    methods: ["killSignalByNameHelper"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-process.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the ProcessBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split process builder, as its file installs them,\n" +
  " * and a real instance, whose fields must not hide them: ProcessBuilder\n" +
  " * (process.ts, parts under processb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // process.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/process.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-csubset.test.ts (the C-subset function compiler) and\n * wasm-install-part-strings.test.ts (the string-method builder). */",
    " * wasm-install-part-csubset.test.ts (the C-subset function compiler),\n * wasm-install-part-strings.test.ts (the string-method builder) and\n * wasm-install-part-process.test.ts (the process builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`FnGen` (`backend/wasm/csubset.ts`, parts under `backend/wasm/csubsetb/`) and\n`StrBuilder` (`backend/wasm/strings.ts`, parts under `backend/wasm/stringsb/`)\nare split the same way.\n",
    "`FnGen` (`backend/wasm/csubset.ts`, parts under `backend/wasm/csubsetb/`),\n`StrBuilder` (`backend/wasm/strings.ts`, parts under `backend/wasm/stringsb/`) and\n`ProcessBuilder` (`backend/wasm/process.ts`, parts under `backend/wasm/processb/`)\nare split the same way.\n",
  ],
];
