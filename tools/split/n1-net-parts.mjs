/* Unit N1's parts of NetBuilder (netb/) and its comment repoints;
 * tools/split/n1-net.mjs runs them. */

const W = "packages/compiler/src/backend/wasm";

export const PARTS = {
  plumbing: {
    header:
      "NetBuilder part: the plumbing every builder uses: declare-then-build\n" +
      " * (fn), the ref types, structured if / while, the named trap, string\n" +
      " * literals and concatenation.",
    exportName: "netbPlumbingPart",
    methods: ["fn", "ref", "eclosRef", "if_", "while_", "trap", "lit", "concat"],
  },
  "type-accessors": {
    header:
      "NetBuilder part: the lazily defined types read as properties: the\n" +
      " * string, error and bytes refs, the entry, chunk, write-request,\n" +
      " * error-closure, string, i32 and attempt arrays, the tick and\n" +
      " * multi-callback environments, and the handle table's type.",
    exportName: "netbTypeAccessorsPart",
    accessors: [
      "strRef", "errRef", "bytesRef", "entT", "entArrT", "chunkArrT", "wreqT", "wreqArrT", "ecArrT", "strArrT", "i32ArrT",
      "atiT", "tickEnvT", "multiCbEnvT", "tableT",
    ],
  },
  types: {
    header:
      "NetBuilder part: the $srv and $sock struct types (Node's Server and\n" +
      " * Socket state, the http and TLS modules' extra fields included) and\n" +
      " * the TLS module's field indices on them.",
    exportName: "netbTypesPart",
    methods: ["srvType", "srvRef", "sockType", "sockRef", "tlsFields"],
  },
  fields: {
    header:
      "NetBuilder part: the field shorthands (the module's globals, $sock\n" +
      " * and $srv field reads and writes, the Readable / Writable state\n" +
      " * bits) and the small pieces shared over them: the exception return,\n" +
      " * the writable / readable / destroyed getters and the destroyed error.",
    exportName: "netbFieldsPart",
    methods: [
      "g", "autoselGlobal", "emitArgGlobal", "sget", "sset", "vget", "vset", "sbits", "sbitsEq", "sbitSet", "sbitClr",
      "sbitSetBoth", "destroyedEither", "excReturn", "writableHelper", "readableHelper", "destroyedHelper",
      "writableGetterHelper", "destroyedErr",
    ],
  },
  records: {
    header:
      "NetBuilder part: record I/O in linear memory (the u32 loads and\n" +
      " * stores, a run's bytes, netCall) and the handle table that maps a\n" +
      " * host handle to its socket or server.",
    exportName: "netbRecordsPart",
    methods: [
      "loadU32", "storeU32", "base", "runSize", "readRunHelper", "bytesAtHelper", "netCall", "tableSetHelper",
      "tableGetHelper",
    ],
  },
  listeners: {
    header:
      "NetBuilder part: the listener lists (lib/events.js's on / once /\n" +
      " * emit over a socket's or server's lists), the ticks (process.nextTick\n" +
      " * on the program's queue) and the internal listeners' closures.",
    exportName: "netbListenersPart",
    methods: [
      "ownerType", "ownerRef", "listName", "addHelper", "removeHelper", "emitHelper", "countHelper", "countOf", "tickFn",
      "closure", "nextTick", "callCb",
    ],
  },
  errors: {
    header:
      "NetBuilder part: the errors (lib/internal/errors.js): the errno,\n" +
      " * host:port, uv and dns exceptions, the errno numbers and Node's\n" +
      " * coded errors.",
    exportName: "netbErrorsPart",
    methods: [
      "codeOf", "errnoExHelper", "hostPortDetail", "hostPortExHelper", "uvHostPortExHelper", "dnsExHelper",
      "defaultHwmFn", "emitErrnoNum", "nodeErr",
    ],
  },
  ip: {
    header:
      "NetBuilder part: the IP literal tests (lib/internal/net.js's isIPv4\n" +
      " * and isIPv6 regexes, as matchers over the string).",
    exportName: "netbIpPart",
    methods: ["isIPv4Helper", "hexGroupHelper", "isIPHelper"],
  },
  "readable-push": {
    header:
      "NetBuilder part: the Readable side's intake: isPaused, push and\n" +
      " * addChunk into the buffer, maybeReadMore, emitReadable and flow.",
    exportName: "netbReadablePushPart",
    methods: [
      "isPausedHelper", "canPushMore", "bufPushHelper", "pushHelper", "pushNullHelper", "addChunkHelper",
      "maybeReadMoreHelper", "maybeReadMoreTick", "emitReadableHelper", "emitReadableTick", "emitReadableNowHelper",
      "flowHelper",
    ],
  },
  "readable-read": {
    header:
      "NetBuilder part: Readable.read: howMuchToRead, the buffer's slicing\n" +
      " * (fromList) and read itself.",
    exportName: "netbReadableReadPart",
    methods: ["howMuchHelper", "slice", "fromListHelper", "readHelper"],
  },
  "readable-flow": {
    header:
      "NetBuilder part: the Readable side's end and flow control:\n" +
      " * endReadable, resume and pause, a 'data' listener's start, and the\n" +
      " * handle's read start (Socket._read, tryReadStart).",
    exportName: "netbReadableFlowPart",
    methods: [
      "endReadableHelper", "endReadableTick", "endWritableTick", "resumeHelper", "resumeTick", "pauseHelper",
      "dataAddedHelper", "socketReadHelper", "readOnConnectTick", "tryReadStartHelper",
    ],
  },
  "writable-write": {
    header:
      "NetBuilder part: the Writable side's write path: the write buffer,\n" +
      " * write, writeOrBuffer, doWrite and Socket._writeGeneric, and the\n" +
      " * writes held until the socket connects.",
    exportName: "netbWritableWritePart",
    methods: [
      "wbufPushHelper", "resetBuffer", "writeHelper", "cbTick", "writeOrBufferHelper", "doWriteHelper",
      "writeGenericHelper", "issueHeldHelper", "writeOnConnectTick", "onCloseBeforeConnectTick",
    ],
  },
  "writable-onwrite": {
    header:
      "NetBuilder part: a write's completion: onwrite, afterWrite and the\n" +
      " * error path, errorBuffer, and clearBuffer (the buffered writes'\n" +
      " * _writev, with its multi-callback environment).",
    exportName: "netbWritableOnwritePart",
    methods: [
      "onwriteHelper", "afterWrite1Tick", "afterWriteTickTick", "afterWriteHelper", "onwriteErrorTick",
      "onwriteErrorHelper", "errorBufferHelper", "clearBufferHelper", "multiCbFn",
    ],
  },
  "http-socket": {
    header:
      "NetBuilder part: what an http module adds to a Socket (INC-29 U2):\n" +
      " * cork / uncork and the Writable's length getters, the socket\n" +
      " * timeout, the handle's read start / stop, ref, setKeepAlive and the\n" +
      " * connect exception.",
    exportName: "netbHttpSocketPart",
    methods: [
      "corkHelper", "uncorkHelper", "corkedOneHelper", "wlenHelper", "writableCorkedHelper", "rlenHelper",
      "needDrainHelper", "unrefTimerHelper", "setTimeoutHelper", "onTimeoutTick", "readStartHandleHelper",
      "readStopHandleHelper", "refHelper", "setKeepAliveHelper", "connectExHelper", "connectExCbHelper",
    ],
  },
  finish: {
    header:
      "NetBuilder part: the Writable side's end and finish: end, the\n" +
      " * finished callbacks, prefinish, Socket._final, finishMaybe and\n" +
      " * finish.",
    exportName: "netbFinishPart",
    methods: [
      "endHelper", "onfinPushHelper", "needFinish", "prefinishHelper", "socketFinalHelper", "finalOnConnectTick",
      "onFinishHelper", "finishTick", "finishMaybeHelper", "finishMaybeTick", "finishHelper", "callFinishedHelper",
    ],
  },
  destroy: {
    header:
      "NetBuilder part: destroy (lib/internal/streams/destroy.js and\n" +
      " * Socket._destroy): errorOrDestroy, the 'error' / 'close' ticks, the\n" +
      " * closing and pending lists, and the handle's close.",
    exportName: "netbDestroyPart",
    methods: [
      "errorOrDestroyHelper", "destroyHelper", "checkError", "socketDestroyHelper", "onDestroyHelper",
      "emitErrorCloseTick", "emitCloseTick", "netCloseTick", "closingPushHelper", "pendingPushHelper", "listPushHelper",
      "hostClose", "closeSocketHandleHelper", "closeCbTick", "noopCloseTick",
    ],
  },
  socket: {
    header:
      "NetBuilder part: net.Socket: the constructor, write and end,\n" +
      " * destroySoon, setNoDelay, bytesWritten, the peer's address, and\n" +
      " * port validation.",
    exportName: "netbSocketPart",
    methods: [
      "sockNewHelper", "onReadableStreamEndTick", "sockWriteHelper", "sockEndHelper", "destroySoonHelper",
      "destroyOnFinishTick", "setNoDelayHelper", "bytesWrittenHelper", "remoteAddressHelper", "setPeer",
      "validatePortHelper", "throwNew",
    ],
  },
  "host-requests": {
    header:
      "NetBuilder part: the host requests: LISTEN, CONNECT and RESOLVE\n" +
      " * through netCall.",
    exportName: "netbHostRequestsPart",
    methods: ["listenOpHelper", "connectOpHelper", "resolveOpHelper"],
  },
  server: {
    header:
      "NetBuilder part: net.Server: the constructor, listen (and its\n" +
      " * lookup), setupListenHandle, close, address and listening, and the\n" +
      " * accepted connection.",
    exportName: "netbServerPart",
    methods: [
      "srvNewHelper", "listenHelper", "listenLookupIpTick", "listenLookupDoneHelper", "setupListenHelper",
      "emitListeningTick", "srvEmitErrorTick", "srvCloseHelper", "emitCloseIfDrainedHelper", "srvEmitCloseTick",
      "srvPortHelper", "srvListeningHelper", "srvOverrideField", "acceptHelper",
    ],
  },
  connect: {
    header:
      "NetBuilder part: net.connect: connect, internalConnect and\n" +
      " * internalConnectMultiple (autoSelectFamily's attempts), and\n" +
      " * afterConnect.",
    exportName: "netbConnectPart",
    methods: [
      "connectHelper", "connectBody", "ipConnectTick", "internalConnectHelper", "pushAttemptErr",
      "internalConnectMultipleHelper", "afterConnectHelper", "connectErrorTick",
    ],
  },
  lookup: {
    header:
      "NetBuilder part: a name lookup's answer: lookupAndConnect's (the\n" +
      " * address order and link-local filtering) and lookupAndListen's.",
    exportName: "netbLookupPart",
    methods: ["connectLookupDoneHelper", "strEqHelper", "linkLocalHelper", "listenLookupAnswerHelper"],
  },
  events: {
    header:
      "NetBuilder part: the poll phase's net events: one host event's\n" +
      " * dispatch to its socket or server.",
    exportName: "netbEventsPart",
    methods: ["isSock", "isSrv", "eventHelper"],
  },
  loop: {
    header:
      "NetBuilder part: the event loop's net hooks: the poll phase, the\n" +
      " * closing-handles phase, the pending queue's passes and the\n" +
      " * liveness scan.",
    exportName: "netbLoopPart",
    methods: ["pollHelper", "closingHelper", "pendingHelper", "pendingQueuedHelper", "closingPendingHelper", "aliveHelper"],
  },
};

export const REPOINTS = [
  // net.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/net.ts",\n', ""],
  // Comments naming net.ts for a method or declaration that moved.
  [`${W}/timers.ts`, "   * nonzero while an active handle or request holds the loop (net.ts's\n", "   * nonzero while an active handle or request holds the loop (netb/loop.ts's\n"],
  [`${W}/timers.ts`, "   * the check phase (net.ts's closing). */", "   * the check phase (netb/loop.ts's closing). */"],
  [`${W}/timers.ts`, "   * (net.ts's pending; leaves an i32 on the stack, dropped here). */", "   * (netb/loop.ts's pending; leaves an i32 on the stack, dropped here). */"],
  [`${W}/dgram.ts`, "  /** net.ts's alive hook: the handle is open, receiving and ref'd. */", "  /** netb/deps.ts's alive hook: the handle is open, receiving and ref'd. */"],
  [`${W}/dgram.ts`, "  /** net.ts's event hook: `(udp, kind, a, ptr, len)`. */", "  /** netb/deps.ts's event hook: `(udp, kind, a, ptr, len)`. */"],
  [`${W}/tls.ts`, "  /** A TLS event on a socket (net.ts's hook): `(sock, kind, a, ptr, len)`. */", "  /** A TLS event on a socket (netb/deps.ts's hook): `(sock, kind, a, ptr, len)`. */"],
  [`${W}/tls.ts`, "  /** net.ts's hold hook: `(sock, bytes) -> i32`. */", "  /** netb/deps.ts's hold hook: `(sock, bytes) -> i32`. */"],
  [`${W}/http.ts`, "  /** Declare-then-build, as net.ts does (the machine is mutually\n", "  /** Declare-then-build, as netb/plumbing.ts does (the machine is mutually\n"],
  // The list of split classes.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * under streamb/), JsonBuilder (json.ts, parts under jsonb/) and\n * InspectBuilder (inspect.ts, parts under inspb/). */",
    " * under streamb/), JsonBuilder (json.ts, parts under jsonb/),\n * InspectBuilder (inspect.ts, parts under inspb/) and NetBuilder\n * (net.ts, parts under netb/). */",
  ],
  [
    "AGENTS.md",
    "`JsonBuilder` (`backend/wasm/json.ts`, parts under `backend/wasm/jsonb/`) and\n`InspectBuilder` (`backend/wasm/inspect.ts`, parts under `backend/wasm/inspb/`)\nare split the same way.\n",
    "`JsonBuilder` (`backend/wasm/json.ts`, parts under `backend/wasm/jsonb/`),\n`InspectBuilder` (`backend/wasm/inspect.ts`, parts under `backend/wasm/inspb/`) and\n`NetBuilder` (`backend/wasm/net.ts`, parts under `backend/wasm/netb/`)\nare split the same way.\n",
  ],
];
