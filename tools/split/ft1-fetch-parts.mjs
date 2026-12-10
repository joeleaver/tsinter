/* Unit FT1's modules of fetch.ts's top-level declarations (fetchb/deps.ts,
 * fetchb/abi.ts, fetchb/layout.ts) and of FetchBuilder's statics
 * (fetchb/members.ts), FetchBuilder's parts (fetchb/) and its bookkeeping
 * repoints; tools/split/ft1-fetch.mjs runs them. */
export const DECLS = {
  deps: {
    header: "What fetch.ts's FetchBuilder needs from the module it builds into:\n * FetchDeps.",
    names: ["FetchDeps"],
  },
  abi: {
    header:
      "The fetch import's ops (abi.ts), evPoll source 6 and its event\n" +
      " * kinds and sizes, the room a START leaves for a synchronous failure's\n" +
      " * reply, and the text of a host failure.",
    names: [
      "OP_START", "OP_ABORT", "SRC_FETCH", "EV_HEAD", "EV_BODY", "EV_FAIL", "EV_HEADER_BYTES", "EV_FIRST_CAPACITY",
      "REPLY_ROOM", "HOST_FAILURE",
    ],
  },
  layout: {
    header:
      "The dyn HANDLE tags of fetch's values and their class names, the eq\n" +
      " * heap type, the field layouts of $req, $resp, $hdrs and $sig, the body\n" +
      " * readers' kinds, and the RequestInit members the module does not model.",
    names: [
      "TAG_RESPONSE", "TAG_HEADERS", "TAG_SIGNAL", "TAG_ARRAYBUFFER", "FETCH_CLASS_NAMES", "EQ_HEAP", "R_H", "R_P",
      "R_RESP", "R_STATE", "S_STATUS", "S_STATUSTEXT", "S_URL", "S_REDIRECTED", "S_NULLBODY", "S_HDRS", "S_BODYST",
      "S_BODY", "S_ERR", "S_USED", "S_WAITP", "S_WAITK", "S_TYPE", "H_NAMES", "H_VALUES", "H_N", "G_ABORTED",
      "G_REASON", "G_LIS", "G_LISN", "K_TEXT", "K_JSON", "K_ARRAYBUFFER", "K_BYTES", "UNMODELLED_INIT",
    ],
  },
};

export const STATICS = {
  modules: {
    members: {
      header:
        "The members invokeFn dispatches on a fetch value: the Response body\n" +
        " * readers and their kinds, the Headers methods, and the Response\n" +
        " * members fenced as not supported.",
      names: ["RESPONSE_METHODS", "HEADERS_METHODS", "FENCED_METHODS"],
    },
  },
  // Only `FetchBuilder.X` inside fetch.ts reads them; no other file spells
  // them, so there is nothing to rewrite outside.
  external: true,
};

export const PARTS = {
  types: {
    header:
      "FetchBuilder part: the struct and array types of fetch's values\n" +
      " * (strings arrays, Headers, a request, a Response, the request table,\n" +
      " * AbortSignal, ArrayBuffer, a signal's closure) and the request table's\n" +
      " * globals.",
    exportName: "fetchTypesPart",
    methods: ["strArrT", "hdrsT", "reqT", "respT", "reqArrT", "sigT", "abT", "sigClosT", "g", "liveGlobal"],
  },
  host: {
    header:
      "FetchBuilder part: the host's half: linear memory (the stage, runs\n" +
      " * and byte copies), the fetch import and its trap, settling promises,\n" +
      " * and the error a host answers.",
    exportName: "fetchHostPart",
    methods: [
      "loadU32", "storeU32", "base", "runSize", "writeRunFn", "readRunFn", "runEndFn", "bytesAtFn", "bytesCopyFn",
      "importFn", "trap", "resolveDyn", "rejectErr", "rejectFn", "rejectCell", "newErr", "errByNameFn", "readErrorFn",
    ],
  },
  request: {
    header: "FetchBuilder part: fetch(input, init) itself (its START) and the\n * request table.",
    exportName: "fetchRequestPart",
    methods: ["isUndef", "member", "startFn", "dynArrVecType", "tableSetFn", "tableGetFn", "finishFn"],
  },
  poll: {
    header:
      "FetchBuilder part: the poll phase (evPoll source 6's HEAD, BODY and\n" +
      " * FAIL events) and the body readers.",
    exportName: "fetchPollPart",
    methods: ["pollHelper", "eventFn", "failFn", "readHeadFn", "promT", "deliverFn", "settleReaderFn", "consumeFn"],
  },
  signal: {
    header: "FetchBuilder part: AbortSignal: its listeners, abort, AbortSignal.timeout's\n * timer, and AbortSignal.abort().",
    exportName: "fetchSignalPart",
    methods: ["sigListenFn", "sigAbortFn", "sigTimerFn", "newSig", "timeoutFn", "abortNowFn"],
  },
  surface: {
    header:
      "FetchBuilder part: the handle surface: dyn keyGet and invoke on a\n" +
      " * Response, Headers, AbortSignal or ArrayBuffer, and the Headers\n" +
      " * values a request's init builds.",
    exportName: "fetchSurfacePart",
    methods: ["keyGetFn", "invokeFn", "argFn", "byteStringFn", "headerNameFn", "headerValueFn", "headersFn"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-fetch.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the FetchBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split fetch() builder, as its file installs them,\n" +
  " * and a real instance, whose fields must not hide them: FetchBuilder\n" +
  " * (fetch.ts, parts under fetchb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // fetch.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/fetch.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-casing.test.ts (the case-conversion builder) and\n * wasm-install-part-timers.test.ts (the timer runtime builder). */",
    " * wasm-install-part-casing.test.ts (the case-conversion builder),\n * wasm-install-part-timers.test.ts (the timer runtime builder) and\n * wasm-install-part-fetch.test.ts (the fetch() builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`CasingBuilder` (`backend/wasm/casing.ts`, parts under `backend/wasm/casingb/`) and\n`TimerBuilder` (`backend/wasm/timers.ts`, parts under `backend/wasm/timersb/`)\nare split the same way.\n",
    "`CasingBuilder` (`backend/wasm/casing.ts`, parts under `backend/wasm/casingb/`),\n`TimerBuilder` (`backend/wasm/timers.ts`, parts under `backend/wasm/timersb/`) and\n`FetchBuilder` (`backend/wasm/fetch.ts`, parts under `backend/wasm/fetchb/`)\nare split the same way.\n",
  ],
];
