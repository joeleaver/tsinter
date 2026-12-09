/* Unit HE1's modules of hostev.ts's top-level declarations (hostevb/deps.ts,
 * hostevb/abi.ts, hostevb/layout.ts, hostevb/fn.ts), HostEvBuilder's parts
 * (hostevb/) and its bookkeeping repoints; tools/split/he1-hostev.mjs runs
 * them. */
export const DECLS = {
  deps: {
    header:
      "What hostev.ts's HostEvBuilder needs from the module it builds into:\n" +
      " * HostEvDeps (the host imports, the emitter's strings, closures,\n" +
      " * promises and errors, and which surfaces the module reaches).",
    names: ["HostEvDeps"],
  },
  abi: {
    header:
      "The host-event surfaces' host ABI (abi.ts): evPoll's header and first\n" +
      " * buffer size, its sources 3-5, the sigCall, watchCall and stdinCall\n" +
      " * ops and event kinds, libuv's uv_fs_event bits, the signal table's\n" +
      " * length and the messages of a host failure.",
    names: [
      "EV_HEADER_BYTES", "EV_FIRST_CAPACITY", "HOST_FAILURE", "SRC_SIGNAL", "SRC_WATCH", "WATCH_STOP",
      "WATCH_EV_CHANGE", "WATCH_EV_ERROR", "UV_RENAME", "UV_CHANGE", "SIG_START", "SIG_STOP", "SIG_TABLE_LEN",
      "SRC_STDIN", "STDIN_READ_START", "STDIN_READ_STOP", "STDIN_EV_DATA", "STDIN_EV_EOF", "STDIN_EV_ERROR",
      "STDIN_READ_ERROR", "STDIN_START_FAILED",
    ],
  },
  layout: {
    header:
      "The field indices of the host-event structs: a signal listener entry\n" +
      " * and a signal's state, an FSWatcher, stdin's flowing tri-state, a\n" +
      " * 'data' / 'end' list entry and a readline Interface, and the eq\n" +
      " * heap type.",
    names: [
      "E_CB", "E_ONCE", "E_FIRED", "SG_HANDLE", "SG_N", "SG_LIST", "W_HANDLE", "W_CB", "W_SHAPE", "FLOW_NULL",
      "FLOW_ON", "FLOW_OFF", "D_CB", "D_RL", "D_ONCE", "D_FIRED", "R_CLOSED", "R_PAUSED", "R_PROMPT", "R_OLD", "R_QCB",
      "R_QSHAPE", "R_LINE", "R_SAWCR", "R_DEC", "R_CLOSEL", "R_CLOSEN", "R_HASOUT", "R_DELAY", "R_SAWAT", "EQ_HEAP",
      "REF_EQ",
    ],
  },
  fn: {
    header:
      "One wasm function under construction for HostEvBuilder\n" +
      " * (hostevb/plumbing.ts's fn): its Code and its extra locals.",
    names: ["Fn"],
  },
};

export const PARTS = {
  plumbing: {
    header:
      "HostEvBuilder part: the plumbing every builder uses: declare-then-build\n" +
      " * (fn), the ref types, structured if / while, the named trap, evPoll\n" +
      " * record reads, the death check and a `() => void` listener call.",
    exportName: "hevPlumbingPart",
    methods: ["fn", "ref", "if_", "while_", "trap", "loadU32", "base", "deathCheck", "callVoid"],
  },
  "type-accessors": {
    header:
      "HostEvBuilder part: the lazily defined types read as properties: the\n" +
      " * signal entry and table types, the watcher table, the listener refs,\n" +
      " * the stdin 'data' / 'end' entries and arrays, and the readline\n" +
      " * Interface and its table.",
    exportName: "hevTypeAccessorsPart",
    accessors: [
      "voidRef", "entT", "entArrT", "sigT", "sigTabT", "watchTabT", "dataRef", "bytesRef", "strRef", "voidArrT", "rlT",
      "rlRef", "dEntT", "eEntT", "dArrT", "eArrT", "rlTabT", "strArrT",
    ],
  },
  signals: {
    header:
      "HostEvBuilder part: process signal listeners (G1): the globals, a\n" +
      " * signal's state, start and stop of the host subscription, on / once,\n" +
      " * off and a delivery (process.emit over a copy of the listeners).",
    exportName: "hevSignalsPart",
    methods: ["g", "sigStateHelper", "sigStopHelper", "sigRemoveAtHelper", "sigOnHelper", "sigOffHelper", "sigDeliverHelper"],
  },
  watch: {
    header:
      "HostEvBuilder part: fs.watch's FSWatcher (G3): its struct, the watch\n" +
      " * globals, start, close and one host event's emission.",
    exportName: "hevWatchPart",
    methods: ["watcherType", "watcherRef", "wg", "watchHelper", "watchCloseHelper", "watchEventHelper"],
  },
  "stdin-lists": {
    header:
      "HostEvBuilder part: stdin's globals (G2) and its 'data' / 'end'\n" +
      " * listener lists: append, remove at an index and remove an entry.",
    exportName: "hevStdinListsPart",
    methods: ["ig", "emitAppendG", "removeAtG", "dRemoveAt", "eRemoveAt", "emitRemoveEntry"],
  },
  "stdin-flow": {
    header:
      "HostEvBuilder part: stdin's flowing state and its listeners (G2): the\n" +
      " * read's start and stop, 'data' and 'end' registration, and the chunk\n" +
      " * promise a for-await parks.",
    exportName: "hevStdinFlowPart",
    methods: ["stdinSyncHelper", "stdinOnDataHelper", "stdinOnEndHelper", "emitEmptyBytes", "emitFulfil", "stdinNextChunkHelper"],
  },
  readline: {
    header:
      "HostEvBuilder part: the readline Interface (G2): lookup, createInterface,\n" +
      " * question, 'close' listeners and close().",
    exportName: "hevReadlinePart",
    methods: ["rlGetHelper", "rlCreateHelper", "rlQuestionHelper", "rlOnCloseHelper", "rlCloseRlHelper", "rlCloseHelper"],
  },
  "readline-lines": {
    header:
      "HostEvBuilder part: readline's line splitter (G2): a substring, one\n" +
      " * line's dispatch and kNormalWrite over a chunk.",
    exportName: "hevReadlineLinesPart",
    methods: ["subHelper", "rlLineHelper", "rlWriteHelper"],
  },
  "stdin-events": {
    header:
      "HostEvBuilder part: stdin's host events (G2): a DATA record's emission,\n" +
      " * EOF's 'end' and the interfaces it closes, and one record's dispatch.",
    exportName: "hevStdinEventsPart",
    methods: ["stdinDataHelper", "promTypeIndex", "stdinEofHelper", "stdinEventHelper"],
  },
  loop: {
    header:
      "HostEvBuilder part: the event loop's hooks: the foreign-source\n" +
      " * dispatcher, the poll phase and the liveness term.",
    exportName: "hevLoopPart",
    methods: ["dispatchHelper", "pollHelper", "emitAlive"],
  },
};

// The section comment that leads dataRef (an accessor, moved to the
// type-accessors part) heads stdin's methods; it goes with the first of them.
export const DETACHED_DOCS = [{ in: "dataRef", startsWith: "/* ── stdin and readline (G2)", to: "ig" }];

export const REPOINTS = [
  // hostev.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/hostev.ts",\n', ""],
  // The list of split classes.
  [
    "packages/compiler/test/wasm-install-part-node-lib.test.ts",
    " * PathBuilder (path.ts, parts under pathb/), HttpBuilder (http.ts, parts\n * under httpb/) and FsBuilder (fs.ts, parts under fsb/). installPart\n * itself: wasm-install-part.test.ts. */",
    " * PathBuilder (path.ts, parts under pathb/), HttpBuilder (http.ts, parts\n * under httpb/), FsBuilder (fs.ts, parts under fsb/) and HostEvBuilder\n * (hostev.ts, parts under hostevb/). installPart itself:\n * wasm-install-part.test.ts. */",
  ],
  [
    "AGENTS.md",
    "`FunctionLowering` (`backend/wasm/smb/function-lowering.ts`, parts under `backend/wasm/smb/`) and\n`FsBuilder` (`backend/wasm/fs.ts`, parts under `backend/wasm/fsb/`)\nare split the same way.\n",
    "`FunctionLowering` (`backend/wasm/smb/function-lowering.ts`, parts under `backend/wasm/smb/`),\n`FsBuilder` (`backend/wasm/fs.ts`, parts under `backend/wasm/fsb/`) and\n`HostEvBuilder` (`backend/wasm/hostev.ts`, parts under `backend/wasm/hostevb/`)\nare split the same way.\n",
  ],
];
