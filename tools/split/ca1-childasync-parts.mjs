/* Unit CA1's modules of childasync.ts's top-level declarations
 * (childasyncb/deps.ts, childasyncb/abi.ts, childasyncb/layout.ts),
 * ChildAsyncBuilder's parts (childasyncb/) and its bookkeeping repoints;
 * tools/split/ca1-childasync.mjs runs them. */
export const DECLS = {
  deps: {
    header:
      "What childasync.ts's ChildAsyncBuilder needs from the module it builds\n" +
      " * into: ChildAsyncDeps (the host imports, the emitter's strings,\n" +
      " * closures, errors and event loop, and whether the module pipes a\n" +
      " * child's output).",
    names: ["ChildAsyncDeps"],
  },
  abi: {
    header:
      "child_process's asynchronous host ABI (abi.ts): cpCall's async op\n" +
      " * numbers, the spawn request's header, evPoll's header and first buffer\n" +
      " * size, the message of a host failure, and the errnos Node reports\n" +
      " * later as an 'error' event.",
    names: [
      "OP_SPAWN", "OP_KILL", "OP_UNREF", "OP_RELEASE", "OP_FLOW", "SPAWN_HEADER_BYTES", "EV_HEADER_BYTES",
      "EV_FIRST_CAPACITY", "HOST_FAILURE", "EMIT_LATER_ERRNOS",
    ],
  },
  layout: {
    header: "The field indices of the module's ChildProcess struct and of its piped\n * ChildStream struct.",
    names: [
      "CH_HANDLE", "CH_PID", "CH_HAS_PID", "CH_STATE", "CH_CODE", "CH_SIGNAL", "CH_KILLED", "CH_REFFED", "CH_CONSUMED",
      "CH_FILE", "CH_EXIT_LIST", "CH_EXIT_N", "CH_ERR_LIST", "CH_ERR_N", "CH_OUT", "CH_ERR", "CH_OPEN", "CH_HOSTH",
      "CH_FLUSHQ", "S_HANDLE", "S_WHICH", "S_FLOWING", "S_EOF", "S_RESUMED", "S_ENDED", "S_DATA", "S_DATA_N", "S_END",
      "S_END_N", "S_RESUME_PENDING", "S_HELD", "S_HELD_N",
    ],
  },
};

export const PARTS = {
  "type-accessors": {
    header:
      "ChildAsyncBuilder part: the lazily defined array and struct types read\n" +
      " * as getters: the exit and error listener lists, a stream's 'data' and\n" +
      " * 'end' entries and lists, the chunks held for a resume_, and the\n" +
      " * handle table.",
    exportName: "cpaTypeAccessorsPart",
    accessors: ["exitArrT", "errArrT", "dataEntT", "endEntT", "dataArrT", "heldArrT", "endArrT", "tableT"],
  },
  types: {
    header:
      "ChildAsyncBuilder part: the build-once memo, the ChildProcess and\n" +
      " * ChildStream struct types and their refs, the module's globals and the\n" +
      " * event loop's liveness global.",
    exportName: "cpaTypesPart",
    methods: ["cached", "childType", "streamType", "streamRef", "childRef", "g", "refLiveGlobal"],
  },
  table: {
    header:
      "ChildAsyncBuilder part: the record primitives (u32 loads and stores, a\n" +
      " * run's size, the buffer base, the host-failure trap) and the table of\n" +
      " * children by host handle.",
    exportName: "cpaTablePart",
    methods: ["emitLoadU32", "emitStoreU32", "emitRunSize", "emitBase", "trap", "tableSetHelper", "tableGetHelper"],
  },
  listeners: {
    header:
      "ChildAsyncBuilder part: a child's 'exit' and 'error' listeners: their\n" +
      " * append, and the 'error' event's dispatch (an unhandled 'error' is the\n" +
      " * program's death).",
    exportName: "cpaListenersPart",
    methods: ["addHelper", "addExitHelper", "addErrorHelper", "errorEventHelper"],
  },
  spawn: {
    header:
      "ChildAsyncBuilder part: spawn: the request to the host, the reply's\n" +
      " * split between a thrown error and a failed spawn's 'error' event, and\n" +
      " * that event's nextTick.",
    exportName: "cpaSpawnPart",
    methods: ["failEnvT", "failTickHelper", "spawnHelper"],
  },
  kill: {
    header: "ChildAsyncBuilder part: kill (by signal name or number) and unref.",
    exportName: "cpaKillPart",
    methods: ["emitUnknownSignal", "killSendHelper", "killHelper", "killNumHelper", "unrefHelper"],
  },
  "stream-listeners": {
    header:
      "ChildAsyncBuilder part (INC-28 U3): a piped output stream's creation,\n" +
      " * its 'data' and 'end' listeners, and the emit over a listener list.",
    exportName: "cpaStreamListenersPart",
    methods: ["streamNewHelper", "addEntryHelper", "onDataHelper", "onEndHelper", "emitListHelper"],
  },
  "stream-ticks": {
    header:
      "ChildAsyncBuilder part (INC-28 U3): the nextTick hops of a stream's\n" +
      " * 'end', resume_ and the exit's flushStdio, and the release of a child\n" +
      " * whose exit and streams are all delivered.",
    exportName: "cpaStreamTicksPart",
    methods: [
      "tickEnvT", "tickFn", "emitEnqueue", "endTickFn", "queueEndHelper", "resumeTickFn", "flushTickFn",
      "queueFlushHelper", "maybeReleaseHelper",
    ],
  },
  "stream-events": {
    header:
      "ChildAsyncBuilder part (INC-28 U3): the host's stream events as the\n" +
      " * poll phase delivers them: a stream's 'end', the chunks held for a\n" +
      " * resume_, and 'data'.",
    exportName: "cpaStreamEventsPart",
    methods: ["emitStreamOf", "streamEndEventHelper", "streamHeldEventHelper", "streamDataEventHelper"],
  },
  poll: {
    header:
      "ChildAsyncBuilder part: the poll phase: a child's exit, and the read of\n" +
      " * the host's event queue (with and without piped streams).",
    exportName: "cpaPollPart",
    methods: ["exitHelper", "pollHelper", "pollPipesHelper"],
  },
};

// The ChildStream types' section comment leads the field streamTField
// (which stays in the class) but heads the stream type getters; it goes
// with the first of them.
export const DETACHED_DOCS = [
  { in: "streamTField", startsWith: "/* ── INC-28 U3: the ChildStream types", to: "dataEntT" },
];

export const TEST_FILE = "packages/compiler/test/wasm-install-part-child.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the ChildAsyncBuilder import and its describe block). Named for
// child_process, so childproc.ts's builder can share it when it is split.
export const TEST_FILE_HEAD =
  "/* The parts of the split child_process builders, as their files install\n" +
  " * them, and a real instance, whose fields must not hide them:\n" +
  " * ChildAsyncBuilder (childasync.ts, parts under childasyncb/). installPart\n" +
  " * itself: wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // childasync.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/childasync.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * and the regex compiler), wasm-install-part-events.test.ts (the\n * node:events registry) and wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage). */",
    " * and the regex compiler), wasm-install-part-events.test.ts (the\n * node:events registry), wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage) and\n * wasm-install-part-child.test.ts (the child_process builders). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`EventsBuilder` (`backend/wasm/events.ts`, parts under `backend/wasm/eventsb/`) and\n`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`)\nare split the same way.\n",
    "`EventsBuilder` (`backend/wasm/events.ts`, parts under `backend/wasm/eventsb/`),\n`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`) and\n`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`)\nare split the same way.\n",
  ],
];
