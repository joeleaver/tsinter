/* Unit H1's parts of HttpBuilder (httpb/), its detached section headers
 * and its comment repoints; tools/split/h1-http.mjs runs them. */

const W = "packages/compiler/src/backend/wasm";

export const PARTS = {
  plumbing: {
    header:
      "HttpBuilder part: the plumbing every builder uses: declare-then-build\n" +
      " * (fn), the ref type, string literals and concatenation, the module's\n" +
      " * globals and the late-bodied drain, and the errors\n" +
      " * (lib/internal/errors.js).",
    exportName: "httpbPlumbingPart",
    methods: ["fn", "ref", "lit", "cat", "streq", "num2str", "g", "drainFn", "err", "throwErr", "connReset", "throwHeadersSent"],
  },
  "type-accessors": {
    header:
      "HttpBuilder part: what is read as a property: the net and llhttp\n" +
      " * builders, the emitter's refs, and the lazily defined types (the\n" +
      " * entry, chunk, string, eq, outputData, header-value, header-entry and\n" +
      " * agent-map arrays, and each struct's type index).",
    exportName: "httpbTypeAccessorsPart",
    accessors: [
      "net", "strRef", "errRef", "bytesRef", "eclosRef", "vclosRef", "sockRef", "srvRef", "sockT", "srvT", "entT",
      "entArrT", "chunkArrT", "strArrT", "eqArrT", "odT", "odArrT", "hvT", "hvArrT", "hentT", "hentArrT", "amapT",
      "amapArrT", "strT", "ll", "PT", "IT", "OT", "RT", "HT", "CT", "hcliT", "AT", "eqArrTPublic",
    ],
  },
  types: {
    header:
      "HttpBuilder part: the struct types: $inc (IncomingMessage), $out and\n" +
      " * the $res / $creq that extend it, $hsrv, $conn, $parser, $agent and\n" +
      " * the internal closures' environment.",
    exportName: "httpbTypesPart",
    methods: [
      "type", "incT", "incRef", "outFields", "outT", "outRef", "resT", "resRef", "creqT", "creqRef", "hsrvT", "hsrvRef",
      "connT", "parserT", "parserRef", "agentT", "agentRef", "envT",
    ],
  },
  listeners: {
    header:
      "HttpBuilder part: the listener lists (lib/events.js's on / once /\n" +
      " * emit / remove over an http object's lists, and the socket's through\n" +
      " * net), the internal closures, process.nextTick and the callbacks.",
    exportName: "httpbListenersPart",
    methods: [
      "ownerT", "pairOf", "argTypes", "listName", "addFn", "removeFn", "removeAllFn", "countFn", "emitFn", "emit", "on",
      "son", "soff", "semit", "closFn", "clos", "nextTick", "tick", "as", "excReturn", "callEcb", "callVcb",
    ],
  },
  strings: {
    header:
      "HttpBuilder part: the string helpers: latin1, lowercase, indexOf and\n" +
      " * substring, the HTTP token and header-character checks, the\n" +
      " * encodings' byte lengths, hex and the status texts.",
    exportName: "httpbStringsPart",
    methods: [
      "latin1Fn", "asciiLowerFn", "indexOfFn", "substrFn", "checkIsHttpTokenFn", "checkInvalidHeaderCharFn", "encodeFn",
      "utf8LenFn", "byteLengthFn", "hexFn", "statusTextFn",
    ],
  },
  "parser-callbacks": {
    header:
      "HttpBuilder part: the HTTP parser's llhttp callbacks\n" +
      " * (src/node_http_parser.cc): the url / header spans, the header\n" +
      " * accumulation and its 32-field flush, the connections list, and\n" +
      " * on_message_begin / on_headers_complete / on_body /\n" +
      " * on_message_complete.",
    exportName: "httpbParserCallbacksPart",
    methods: [
      "spanCb", "plainCb", "setReason", "trackHeader", "onUrlFn", "onHeaderFieldFn", "onHeaderValueFn",
      "onChunkExtensionFn", "createHeadersFn", "flushFn", "makeCallbackDrain", "jsHeadersPushFn", "connsPushFn",
      "connsAddFn", "connsPop", "connsRemoveFn", "onMessageBeginFn", "onHeadersCompleteFn", "onBodyFn",
      "onMessageCompleteFn",
    ],
  },
  parser: {
    header:
      "HttpBuilder part: the HTTP parser's own calls\n" +
      " * (src/node_http_parser.cc): new and initialize, Execute and Finish\n" +
      " * with their error objects, the consumed-stream reader, and pause.",
    exportName: "httpbParserPart",
    methods: ["parserNewFn", "parserInitFn", "parseErrGlobal", "parseError", "executeFn", "finishFn", "consumedReadFn", "parserPause"],
  },
  common: {
    header:
      "HttpBuilder part: lib/_http_common.js: the parser's JS callbacks\n" +
      " * (parserOnHeadersComplete, parserOnBody, parserOnMessageComplete),\n" +
      " * the method names, freeParser and unconsume.",
    exportName: "httpbCommonPart",
    methods: [
      "parserOnHeadersCompleteFn", "methodNameFn", "parserOnBodyFn", "parserOnMessageCompleteFn", "freeParserFn",
      "unconsumeHandleFn",
    ],
  },
  "incoming-read": {
    header:
      "HttpBuilder part: IncomingMessage (lib/_http_incoming.js over\n" +
      " * Readable): the state bits, the constructor and its header lines,\n" +
      " * push and the buffer, maybeReadMore, emitReadable, flow, read, and\n" +
      " * the socket's read start / stop.",
    exportName: "httpbIncomingReadPart",
    methods: [
      "rbit", "rset", "rclr", "rbitsEq", "incNewFn", "addHeaderLinesFn", "canPushMore", "incPushFn", "incPushNullFn",
      "incAddChunkFn", "incBufPushFn", "incMaybeReadMoreFn", "incMaybeReadMoreTick", "incEmitReadableFn",
      "incEmitReadableNowFn", "incFlowFn", "incHowMuchFn", "sliceBytes", "incFromListFn", "incReadFn", "incReadImplFn",
      "readStartFn", "readStopFn",
    ],
  },
  "incoming-end": {
    header:
      "HttpBuilder part: IncomingMessage's end and teardown: endReadable,\n" +
      " * resume and pause, the 'data' listener's start and stop, _dump,\n" +
      " * the readable / destroyed / ended getters, destroy and its\n" +
      " * 'error' / 'close' ticks, and eos.",
    exportName: "httpbIncomingEndPart",
    methods: [
      "incEndReadableFn", "incEndReadableTick", "incResumeFn", "incResumeTick", "incPauseFn", "incDataAddedFn",
      "incDataRemovedFn", "incDumpFn", "incReadableFn", "incDestroyedFn", "incEndedFn", "incErrorOrDestroyFn",
      "incDestroyFn", "incDestroyImplFn", "incEosFn", "incEosErrFn", "incOnErrorTick", "incOnDestroyFn",
      "incEmitErrorCloseTick", "incEmitCloseTick",
    ],
  },
  pipe: {
    header:
      "HttpBuilder part: Readable.prototype.pipe(dest) from an\n" +
      " * IncomingMessage into an OutgoingMessage: the pipe's listeners,\n" +
      " * cleanup and unpipe.",
    exportName: "httpbPipePart",
    methods: [
      "incPipeFn", "pipeOnEndFn", "pipeOnDataFn", "pipePauseFn", "pipeOnDrainFn", "pipeOnUnpipeFn", "pipeCleanupFn",
      "pipeOnErrorFn", "pipeOnCloseFn", "pipeOnFinishFn", "pipeUnpipeFn",
    ],
  },
  "outgoing-headers": {
    header:
      "HttpBuilder part: OutgoingMessage (lib/_http_outgoing.js): the\n" +
      " * shared fields' initialization, the module's nop, header values, the\n" +
      " * header name / value validation and kOutHeaders (setHeader,\n" +
      " * appendHeader, getHeader, hasHeader, removeHeader).",
    exportName: "httpbOutgoingHeadersPart",
    methods: [
      "pushOutInit", "nopClos", "hvStrNew", "hvNumNew", "hvToStrFn", "validateHeaderNameFn", "validateHeaderValueFn",
      "hdrFindFn", "hdrPutFn", "setHeaderFn", "appendHeaderFn", "getHeaderFn", "hasHeaderFn", "removeHeaderFn",
    ],
  },
  "outgoing-write": {
    header:
      "HttpBuilder part: OutgoingMessage's write path: cork / uncork and the\n" +
      " * multi-callback, destroy, _send and outputData, the socket write,\n" +
      " * _writeRaw, _flushOutput and flush, and the Writable getters.",
    exportName: "httpbOutgoingWritePart",
    methods: [
      "outCorkFn", "outUncorkFn", "multiCbFn", "crlf", "outDestroyFn", "send", "outSendFn", "onPendingDataFn",
      "odPushFn", "odUnshiftFn", "sockWrite", "sockWriteDataFn", "outWriteRawFn", "outFlushOutputFn", "outFlushFn",
      "outWritableLengthFn", "outWritableFinishedFn", "outNeedDrainGetterFn",
    ],
  },
  "outgoing-store-header": {
    header:
      "HttpBuilder part: OutgoingMessage's head: the Date line (utcDate and\n" +
      " * its UTC string), the Connection / Transfer-Encoding word match, and\n" +
      " * _storeHeader.",
    exportName: "httpbOutgoingStoreHeaderPart",
    methods: ["utcDateFn", "utcStringFn", "wordMatchFn", "storeHeaderFn"],
  },
  "outgoing-end": {
    header:
      "HttpBuilder part: OutgoingMessage's write and end: _implicitHeader,\n" +
      " * the error path, write_, write, end and its 'finish', and\n" +
      " * flushHeaders.",
    exportName: "httpbOutgoingEndPart",
    methods: [
      "outImplicitHeaderFn", "outOnError", "outOnErrorFn", "writeImplFn", "outWriteFn", "onFinishClosFn", "outEndFn",
      "outEndXFn", "vcbAsEcbFn", "outFinishFn", "outFlushHeadersFn",
    ],
  },
  "incoming-headers": {
    header:
      "HttpBuilder part: the headers object (IncomingMessage's `headers`\n" +
      " * getter): the field flags and _addHeaderLine's matching.",
    exportName: "httpbIncomingHeadersPart",
    methods: ["fieldFlagFn", "incHeaderFn", "incHeaderPairsFn", "incHeaderWordFn"],
  },
  "server-response": {
    header:
      "HttpBuilder part: ServerResponse (lib/_http_server.js): the\n" +
      " * constructor, assignSocket / detachSocket, its 'close', writeContinue\n" +
      " * and writeHead.",
    exportName: "httpbServerResponsePart",
    methods: [
      "resNewFn", "outSetSocket", "outSetSocketFn", "assignSocketFn", "detachSocketFn", "resEmitCloseFn",
      "resEmitCloseTick", "writeContinueFn", "writeHeadBadStatusFn", "writeHeadFn", "toInt32Fn",
    ],
  },
  server: {
    header:
      "HttpBuilder part: http.Server (lib/_http_server.js): the constructor,\n" +
      " * the 'request' listener, the connections tracking and its checks,\n" +
      " * and close / closeIdleConnections / closeAllConnections.",
    exportName: "httpbServerPart",
    methods: [
      "serverNewFn", "serverNewSecureFn", "serverNewImpl", "hsrvOf", "serverOnRequest", "setupConnectionsTrackingFn",
      "checkConnectionsFn", "connsSortedFn", "preCloseFn", "closeIdleConnectionsFn", "closeAllConnectionsFn",
    ],
  },
  "server-connection": {
    header:
      "HttpBuilder part: an http.Server's connection\n" +
      " * (connectionListenerInternal): the socket's listeners (data, error,\n" +
      " * end, close, drain, timeout, resume, pause), the parser's onExecute\n" +
      " * and onIncoming, and resOnFinish.",
    exportName: "httpbServerConnectionPart",
    methods: [
      "connectionListenerFn", "socketOnDataFn", "onParserExecuteFn", "onParserExecuteCommonFn", "unconsumeFn",
      "srvNoop", "socketOnErrorClosFn", "socketOnErrorFn", "socketOnEndFn", "socketOnCloseFn", "connPushFn",
      "connShiftFn", "updateOutgoingDataFn", "socketOnDrainFn", "socketOnDrainImplFn", "socketOnTimeoutFn",
      "onServerResponseCloseFn", "onSocketResumeFn", "onSocketPauseFn", "resetSocketTimeout", "parserOnIncomingFn",
      "resOnFinishFn", "clearIncomingFn",
    ],
  },
  "client-request": {
    header:
      "HttpBuilder part: ClientRequest (lib/_http_client.js): the socket's\n" +
      " * client listeners, the url and the constructor, onSocket and\n" +
      " * tickOnSocket, and the request's timeouts and 'drain'.",
    exportName: "httpbClientRequestPart",
    methods: [
      "hcliFn", "hcli", "clientRequestUrlFn", "clientRequestNewFn", "asciiUpperFn", "onSocketFn", "onSocketNTFn",
      "reqDestroyedNoSocketFn", "tickOnSocketFn", "listenSocketTimeoutFn", "emitRequestTimeoutFn",
      "responseOnTimeoutFn", "cliOnDrainFn",
    ],
  },
  "client-socket": {
    header:
      "HttpBuilder part: a ClientRequest's socket and response: the socket's\n" +
      " * data / end / close / error listeners, parserOnIncomingClient,\n" +
      " * responseOnEnd, requestOnFinish, the keep-alive hand-back, and\n" +
      " * destroy.",
    exportName: "httpbClientSocketPart",
    methods: [
      "sockReq", "cliSocketOnDataFn", "statusIsInformationalFn", "cliSocketOnEndFn", "socketCloseListenerFn",
      "socketErrorListenerFn", "parserOnIncomingClientFn", "responseOnEndFn", "requestOnFinishFn",
      "responseKeepAliveFn", "clientDestroyFn",
    ],
  },
  agent: {
    header:
      "HttpBuilder part: http.Agent (lib/_http_agent.js): the constructor,\n" +
      " * the global agents, getName, and the requests / sockets /\n" +
      " * freeSockets tables ($amap).",
    exportName: "httpbAgentPart",
    methods: [
      "agentNewFn", "timerDurationFn", "globalAgentFn", "agentNameFn", "serverNameFn", "httpsGlobalAgentFn",
      "amapGetFn", "amapEnsureFn", "amapDeleteFn", "amapPushFn", "amapRemoveAtFn", "amapIndexOfFn", "amapLen",
    ],
  },
  "agent-sockets": {
    header:
      "HttpBuilder part: an http.Agent's sockets: addRequest and\n" +
      " * createSocket, the 'free' / 'close' / 'timeout' / 'agentRemove'\n" +
      " * listeners, keepSocketAlive, removeSocket and destroy.",
    exportName: "httpbAgentSocketsPart",
    methods: [
      "agentAddRequestFn", "agentCreateSocketFn", "setRequestSocketFn", "agentOnFreeFn", "keepSocketAliveFn",
      "startsWithFn", "agentOnCloseFn", "agentOnTimeoutFn", "agentOnRemoveFn", "freeSocketErrorListenerFn",
      "agentRemoveSocketFn", "agentDestroyFn",
    ],
  },
  surface: {
    header:
      "HttpBuilder part: the statically typed surface's readers and writers\n" +
      " * (the named fence, the server options, IncomingMessage's and\n" +
      " * ServerResponse's properties, writeHead's argument forms), and the\n" +
      " * field access of the emitter's checked-dynamic surface.",
    exportName: "httpbSurfacePart",
    methods: [
      "fenceErr", "serverRequireHostFn", "serverJoinDupFn", "serverOnRequestFn", "incUrlFn", "incMethodFn",
      "incHttpVersionFn", "incVersionPartFn", "incFlagFn", "incHeaderStaticFn", "incStatusCheckFn", "incStatusFn",
      "incStatusMessageFn", "incRawHeadersFn", "incHeaderPairsStaticFn", "incSocketFn", "incPipeCheckedFn",
      "resStatusGetFn", "resStatusSetFn", "resStatusMsgGetFn", "resStatusMsgSetFn", "resSetHeaderStrFn",
      "resSetHeaderNumFn", "resGetHeaderKindFn", "resHeaderStrFn", "resHeaderNumFn", "headersSentFn", "outDestroyedFn",
      "outFinishedFn", "outCorkedFn", "resPendingEndCbFn", "resTakeEndCbFn", "resWriteHeadReasonFn", "resTakeReasonFn",
      "resWriteHeadStatusFn", "resWriteHeadNVFn", "resWriteHeadPairsFn", "writeHeadOddFn", "invalidHeadersArgFn",
      "agentField", "incReadableEndedFn", "outHeadersListFn", "outHeadersCountFn",
    ],
  },
};

/* The section headers that lead a getter (which moves to type-accessors)
 * go with the first method of their section instead. */
export const DETACHED_DOCS = [
  { in: "net", startsWith: "/* ── plumbing ─", to: "fn" },
  { in: "strT", startsWith: "/* ── strings ─", to: "latin1Fn" },
  { in: "ll", startsWith: "/* ── the HTTP parser:", to: "spanCb" },
  { in: "IT", startsWith: "/* ── IncomingMessage (", to: "rbit" },
  { in: "OT", startsWith: "/* ── OutgoingMessage (", to: "pushOutInit" },
  { in: "RT", startsWith: "/* ── ServerResponse (", to: "resNewFn" },
  { in: "HT", startsWith: "/* ── http.Server (", to: "serverNewFn" },
  { in: "CT", startsWith: "/* ── ClientRequest (", to: "hcliFn" },
  { in: "AT", startsWith: "/* ── http.Agent (", to: "agentNewFn" },
];

export const REPOINTS = [
  // http.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/http.ts",\n', ""],
  // Comments naming http.ts for a method that moved.
  [
    `${W}/assembler/module/run.ts`,
    "    // INC-29 U2: bodies built last (http.ts's drain: its checkpoint must\n",
    "    // INC-29 U2: bodies built last (httpb/plumbing.ts's drain: its checkpoint must\n",
  ],
  // The list of split classes.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * InspectBuilder (inspect.ts, parts under inspb/) and NetBuilder\n * (net.ts, parts under netb/). */",
    " * InspectBuilder (inspect.ts, parts under inspb/), NetBuilder\n * (net.ts, parts under netb/) and HttpBuilder (http.ts, parts under\n * httpb/). */",
  ],
  [
    "AGENTS.md",
    "`InspectBuilder` (`backend/wasm/inspect.ts`, parts under `backend/wasm/inspb/`) and\n`NetBuilder` (`backend/wasm/net.ts`, parts under `backend/wasm/netb/`)\nare split the same way.\n",
    "`InspectBuilder` (`backend/wasm/inspect.ts`, parts under `backend/wasm/inspb/`),\n`NetBuilder` (`backend/wasm/net.ts`, parts under `backend/wasm/netb/`) and\n`HttpBuilder` (`backend/wasm/http.ts`, parts under `backend/wasm/httpb/`)\nare split the same way.\n",
  ],
];
