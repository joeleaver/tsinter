/* Unit SV1's module table (tools/split/sv1-lower-server.mjs): each module
 * of frontend/lowering/server/ (no extension) → its header comment and
 * the top-level declarations of lower-server.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. */
export const MODULES = {
  "shared": {
    header:
      "The server-surface lowering (node:net, node:http, node:https,\n" +
      " * node:http2, node:tls — the spoke-module pattern, like lower-island.ts):\n" +
      " * the helpers its modules share. Listener/callback arguments (pinned\n" +
      " * closure shapes, discarded return values, dyn callbacks), statement-\n" +
      " * position checks for void-result calls, and handle-kind receivers.\n" +
      " * Everything the lib declares beyond the lowered shapes fences\n" +
      " * member-qualified — never a generic rejection, never silence.",
    decls: [
      "NARROW_DATA_HINT", "requireStatementPosition", "ERROR_T", "voidizedCallback", "receiverReturningCall",
      "lowerCallbackArg", "boolLit", "isAddressInfoRecord", "handleReceiver",
    ],
  },
  "h2-headers": {
    header:
      "http2 header records: the canonical header-record shape, the adapter\n" +
      " * that hands a 'stream'/'response' listener its headers, the flat\n" +
      " * [name, value, ...] pairs of an OutgoingHttpHeaders argument, and the\n" +
      " * statically-known key of a header-object property.",
    decls: [
      "h2HeaderRecordStmts", "headerParamShapeId", "canonicalHeaderRecord", "h2HeadersCallbackAdapter",
      "lowerH2HeadersArg", "staticHeaderKeyOf",
    ],
  },
  "net-module": {
    header:
      "node:net module-function calls (createServer, connect,\n" +
      " * createConnection — named and namespace import forms) and the connect\n" +
      " * options bag with its validation ladders.",
    decls: ["NET_MODULE_FNS", "lowerNetModuleCall", "lookupFnShapeOk", "lowerNetConnectOptions"],
  },
  "net-server": {
    header:
      "Method calls on netServer receivers (listen, close, address, on, ...),\n" +
      " * the server.close override idiom, and the server-method dispatch over\n" +
      " * every server-surface receiver kind.",
    decls: [
      "lowerServerCloseBind", "lowerServerCloseOverrideAssignment", "lowerNetServerMethodCall",
      "lowerServerMethodCall",
    ],
  },
  "net-socket": {
    header: "lowerNetSocketMethodCall: method calls on netSocket receivers.",
    decls: ["lowerNetSocketMethodCall"],
  },
  "h2-session": {
    header:
      "http2 sessions and streams: their method calls, the end-stream option,\n" +
      " * and the `{ ...req.headers }` snapshot helper.",
    decls: ["headersSnapshotHelper", "h2EndStreamOption", "lowerH2SessionMethodCall", "lowerH2StreamMethodCall"],
  },
  "property": {
    header:
      "lowerServerProperty: the server-surface property reads\n" +
      " * (req.url/method/statusCode/socket/headers, res.headersSent,\n" +
      " * socket.remoteAddress, request.destroyed, the composed\n" +
      " * `server.address().port`, ...).",
    decls: ["lowerServerProperty"],
  },
  "http-server": {
    header:
      "http and https module-function calls (createServer and its options,\n" +
      " * the call-form Server, https request/get), the request-handler\n" +
      " * argument, and `new http.Server(...)` / `new http(s).Agent(...)`.",
    decls: [
      "lowerRequestHandlerArg", "lowerHttpServerOptions", "lowerHttpCreateServerForms", "lowerHttpAgentNew",
      "lowerHttpServerNew", "lowerHttpModuleCall", "lowerHttpsModuleCall",
    ],
  },
  "tls": {
    header:
      "node:tls: server options (static or walked at runtime), tls.connect,\n" +
      " * the tls module-function calls, and tls.rootCertificates.",
    decls: [
      "lowerTlsServerOptions", "TLS_VALIDATED_OPTIONS", "tlsLiteralNeedsRuntimeWalk", "lowerTlsServerOptionsOrDyn",
      "lowerTlsConnectCall", "lowerTlsModuleCall", "lowerTlsRootCertificates",
    ],
  },
  "client-fn": {
    header:
      "The requestFn binding registry: `const requestFn = tls ? https.request\n" +
      " * : http.request` client bindings, and calls through them.",
    decls: [
      "HttpClientFnBinding", "httpClientFnBindings", "httpClientFnBindingOf", "clientFnRefOf", "neverReassigned",
      "registerHttpClientFnBinding", "lowerHttpClientFnCall",
    ],
  },
  "http2-module": {
    header: "lowerHttp2ModuleCall: node:http2 module-function calls and their options.",
    decls: ["HTTP2_IGNORED_TUNING_OPTIONS", "SNI_HINT", "stripParensAndCasts", "lowerHttp2ModuleCall"],
  },
  "http-client": {
    header: "The http/https client request (request/get and their options), and its headers option.",
    decls: ["lowerHttpClientCall", "lowerClientHeadersOption"],
  },
  "http-req": {
    header:
      "Request-side receivers: method calls on client requests and incoming\n" +
      " * messages, `req.headers[...]` reads, the h2-only stream/session call\n" +
      " * shape, and `x instanceof net.Socket` over a socket union.",
    decls: [
      "lowerHttpClientMethodCall", "isStreamUndefCallExpr", "lowerSocketInstanceOf", "isHttpReqHeaders",
      "lowerHttpHeadersElement", "lowerHttpReqMethodCall",
    ],
  },
  "http-res": {
    header: "ServerResponse: its property assignments and method calls (writeHead, setHeader, write, end, ...).",
    decls: ["lowerHttpResPropertyAssignment", "resHeaderValueType", "lowerHttpResMethodCall"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, lowerHttpClientCall, is 460 lines). */
export const OVERSIZE_REASONS = {};
