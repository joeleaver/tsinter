/* Unit CP1's modules of childproc.ts's top-level declarations
 * (childprocb/deps.ts, childprocb/abi.ts, childprocb/layout.ts),
 * ChildProcBuilder's parts (childprocb/) and its bookkeeping repoints;
 * tools/split/cp1-childproc.mjs runs them. */
export const DECLS = {
  deps: {
    header:
      "What childproc.ts's ChildProcBuilder needs from the module it builds\n" +
      " * into: ChildProcDeps (the host imports, the emitter's strings, string\n" +
      " * vecs, bytes, errors and number formatting, and the module's own\n" +
      " * environment).",
    names: ["ChildProcDeps"],
  },
  abi: {
    header:
      "child_process's synchronous host ABI (abi.ts): the module's errno table\n" +
      " * for the result record's errCode, cpCall's op numbers, the request\n" +
      " * header's and the result record's sizes, and the message of a host\n" +
      " * failure.",
    names: ["CP_CODES", "OP_RUN", "OP_META", "OP_READ", "OP_FREE", "HEADER_BYTES", "RESULT_BYTES", "HOST_FAILURE"],
  },
  layout: {
    header: "The field indices of the module's spawnRes struct (a child's result).",
    names: ["SR_HAS_STATUS", "SR_STATUS", "SR_SIGNAL", "SR_ERR_CODE", "SR_FILE", "SR_STDOUT", "SR_STDERR"],
  },
};

export const PARTS = {
  types: {
    header:
      "ChildProcBuilder part: the string type, the build-once memo and the\n" +
      " * spawnRes struct type and its ref.",
    exportName: "cpTypesPart",
    methods: ["strRef", "cached", "spawnResType", "spawnResRef"],
  },
  records: {
    header:
      "ChildProcBuilder part: the record primitives (u32 and f64 loads and\n" +
      " * stores, a run's size) and the staging of one string run into the\n" +
      " * request.",
    exportName: "cpRecordsPart",
    methods: ["emitLoadU32", "emitStoreU32", "emitStoreF64", "emitRunSize", "stageRunHelper"],
  },
  run: {
    header:
      "ChildProcBuilder part: one child, start to finish (the request, RUN,\n" +
      " * META, each stream's READ and FREE), and the copy of a stream out of\n" +
      " * the host's result.",
    exportName: "cpRunPart",
    methods: ["readStreamHelper", "runHelper"],
  },
  messages: {
    header:
      "ChildProcBuilder part: the strings Node's messages are built from (a\n" +
      " * slice, the U+0000 test, util.inspect's 128-cut, numeric separators,\n" +
      " * an errno's and a signal's names) and spawnSync's `error` value.",
    exportName: "cpMessagesPart",
    methods: [
      "sliceHelper", "hasNulHelper", "inspectedHelper", "numSepHelper", "codeNameHelper", "signalNameHelper",
      "errorHelper", "errNameHelper",
    ],
  },
  validate: {
    header:
      "ChildProcBuilder part: the validation of a call's arguments, in Node's\n" +
      " * own text (the file, args, timeout, cwd and env); each check writes the\n" +
      " * pending cell and answers 0 on failure, 1 when the value passes.",
    exportName: "cpValidatePart",
    methods: ["checkNulHelper", "checkFileHelper", "checkArgsHelper", "checkTimeoutHelper", "checkCwdEnvHelper"],
  },
  "spawn-sync": {
    header: "ChildProcBuilder part: spawnSync, with its stdio as modes or as one\n * runtime string.",
    exportName: "cpSpawnSyncPart",
    methods: ["spawnSyncHelper", "spawnSyncStdioStrHelper"],
  },
  "exec-sync": {
    header:
      "ChildProcBuilder part: execSync and execFileSync (the command line's\n" +
      " * join, the thrown %Error and Node's checkExecSyncError).",
    exportName: "cpExecSyncPart",
    methods: ["joinHelper", "emitThrowError", "execSyncHelper"],
  },
  "exec-file": {
    header:
      "ChildProcBuilder part: promisified execFile's child, with its options\n" +
      " * as the IR's fields (execCapture) or as values (execFileRun).",
    exportName: "cpExecFilePart",
    methods: ["execCaptureHelper", "execFileRunHelper"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-child.test.ts";

export const REPOINTS = [
  // childproc.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/childproc.ts",\n', ""],
  // The test file's header names the classes it checks.
  [
    TEST_FILE,
    " * them, and a real instance, whose fields must not hide them:\n * ChildAsyncBuilder (childasync.ts, parts under childasyncb/). installPart\n * itself: wasm-install-part.test.ts. */",
    " * them, and a real instance, whose fields must not hide them:\n * ChildAsyncBuilder (childasync.ts, parts under childasyncb/) and\n * ChildProcBuilder (childproc.ts, parts under childprocb/). installPart\n * itself: wasm-install-part.test.ts. */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`),\n",
    "`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`),\n`ChildProcBuilder` (`backend/wasm/childproc.ts`, parts under `backend/wasm/childprocb/`),\n",
  ],
];
