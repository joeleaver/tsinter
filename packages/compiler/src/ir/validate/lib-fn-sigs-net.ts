/* LIB_FN_SIGS, part 2: child processes, net, dgram, dns, test, http, tls,
 * https and http2. */
import {
  type IrLibFn,
  type IrType,
  arrayOf,
  BOOL,
  BYTES_U8,
  CHILD_T,
  CHILDSTREAM_T,
  DGRAMSOCK_T,
  DYN,
  F64,
  HTTP2SESSION_T,
  HTTP2STREAM_T,
  HTTPCLIENTREQ_T,
  HTTPREQ_T,
  HTTPRES_T,
  NETSERVER_T,
  NETSOCKET_T,
  PROCSTREAM_T,
  SECURECTX_T,
  SPAWNRES_T,
  STRING,
  TESTCTX_T,
  VOID,
} from "../nodes.js";

/** LIB_FN_SIGS's entries "cp.spawnSync" … "spawnRes.stderr", in order (ir/validate/sigs.ts
 * spreads the parts in order). */
export const LIB_FN_SIGS_NET = {
  "cp.spawnSync": { argTypes: [STRING, arrayOf(STRING)], result: SPAWNRES_T },
  // spawnSync's options form: timeout, killSignal name ("" = SIGTERM),
  // and the three stdio modes.
  "cp.spawnSyncOpts": {
    argTypes: [STRING, arrayOf(STRING), F64, STRING, F64, F64, F64],
    result: SPAWNRES_T,
  },
  "cp.spawnSyncStdioStr": {
    argTypes: [STRING, arrayOf(STRING), F64, STRING, STRING],
    result: SPAWNRES_T,
  },
  // node:net (scr_net.c). Listener slots are program-dependent closures —
  // null slots, checked in the libCall case (the child.onExit precedent);
  // the zero-param callbacks pin the exact func type here. The trailing
  // BOOL on registrations is the once flag.
  "net.createServer": { argTypes: [], result: NETSERVER_T },
  "net.createServerCb": { argTypes: [null], result: NETSERVER_T },
  "net.listen": { argTypes: [NETSERVER_T, F64], result: VOID },
  "net.listenCb": { argTypes: [NETSERVER_T, F64, { kind: "func", params: [], ret: VOID }], result: VOID },
  "net.listenOpts": { argTypes: [NETSERVER_T, F64, STRING, BOOL], result: VOID },
  // The callback slot is a zero-param void closure OR its
  // `(() => void) | undefined` optional-binding union (checked specially).
  "net.listenOptsCb": { argTypes: [NETSERVER_T, F64, STRING, BOOL, null], result: VOID },
  "net.serverPort": { argTypes: [NETSERVER_T], result: F64 },
  // net.serverAddress's record result is shape-checked in the libCall case
  // (the dgram.address sentinel pattern).
  "net.serverAddress": { argTypes: [NETSERVER_T], result: VOID },
  "net.serverClose": { argTypes: [NETSERVER_T], result: VOID },
  "net.serverCloseCb": { argTypes: [NETSERVER_T, { kind: "func", params: [], ret: VOID }], result: VOID },
  "net.serverOnError": { argTypes: [NETSERVER_T, null, BOOL], result: VOID },
  "net.serverOnClose": { argTypes: [NETSERVER_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "net.serverOnConnection": { argTypes: [NETSERVER_T, null, BOOL], result: VOID },
  "net.serverOnSecureConnection": { argTypes: [NETSERVER_T, null, BOOL], result: VOID },
  "net.connect": { argTypes: [F64, STRING], result: NETSOCKET_T },
  "net.connectAttempt": { argTypes: [F64, STRING, DYN], result: NETSOCKET_T },
  "net.connectOptsChk": { argTypes: [DYN, STRING], result: VOID },
  "net.connectCb": { argTypes: [F64, STRING, { kind: "func", params: [], ret: VOID }], result: NETSOCKET_T },
  // The lookup's exact func shape is program data (its answer callback's
  // union/record types) — checked specially in the libCall case.
  "net.connectLookup": { argTypes: [F64, STRING, null], result: NETSOCKET_T },
  "net.sockWrite": { argTypes: [NETSOCKET_T, STRING], result: VOID },
  "net.sockWriteBytes": { argTypes: [NETSOCKET_T, BYTES_U8], result: VOID },
  "net.sockEnd": { argTypes: [NETSOCKET_T], result: VOID },
  "net.sockEndStr": { argTypes: [NETSOCKET_T, STRING], result: VOID },
  "net.sockEndBytes": { argTypes: [NETSOCKET_T, BYTES_U8], result: VOID },
  "net.sockWriteDyn": { argTypes: [NETSOCKET_T, DYN], result: VOID },
  "net.sockEndDyn": { argTypes: [NETSOCKET_T, DYN], result: VOID },
  "net.sockDestroy": { argTypes: [NETSOCKET_T], result: VOID },
  "net.sockPipe": { argTypes: [NETSOCKET_T, NETSOCKET_T], result: VOID },
  "net.sockPipeRes": { argTypes: [NETSOCKET_T, HTTPRES_T], result: VOID },
  "net.sockOnData": { argTypes: [NETSOCKET_T, null, BOOL], result: VOID },
  "net.sockOnEnd": { argTypes: [NETSOCKET_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "net.sockOnClose": { argTypes: [NETSOCKET_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "net.sockOnError": { argTypes: [NETSOCKET_T, null, BOOL], result: VOID },
  "net.sockOnConnect": { argTypes: [NETSOCKET_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  // node:dgram + node:dns (scr_dgram.c). The message/error listeners and
  // dns.lookup's callback are program-dependent closures (null slots,
  // checked in the libCall case); dgram.address's record result is
  // program-dependent too (VOID here is the envGet sentinel — the libCall
  // case checks the {address, family, port} shape).
  "dgram.createSocket": { argTypes: [BOOL], result: DGRAMSOCK_T },
  "dgram.bind": { argTypes: [DGRAMSOCK_T, F64, STRING], result: VOID },
  "dgram.bindCb": { argTypes: [DGRAMSOCK_T, F64, STRING, { kind: "func", params: [], ret: VOID }], result: VOID },
  "dgram.connect": { argTypes: [DGRAMSOCK_T, F64, STRING], result: VOID },
  "dgram.connectCb": { argTypes: [DGRAMSOCK_T, F64, STRING, { kind: "func", params: [], ret: VOID }], result: VOID },
  "dgram.sendStr": { argTypes: [DGRAMSOCK_T, STRING, F64, STRING], result: VOID },
  "dgram.sendBytes": { argTypes: [DGRAMSOCK_T, BYTES_U8, F64, STRING], result: VOID },
  "dgram.sendChk": { argTypes: [DGRAMSOCK_T, DYN, DYN, DYN, DYN, DYN, STRING], result: VOID },
  "dgram.address": { argTypes: [DGRAMSOCK_T], result: VOID },
  "dgram.close": { argTypes: [DGRAMSOCK_T], result: VOID },
  "dgram.closeCb": { argTypes: [DGRAMSOCK_T, { kind: "func", params: [], ret: VOID }], result: VOID },
  "dgram.unref": { argTypes: [DGRAMSOCK_T], result: VOID },
  "dgram.ref": { argTypes: [DGRAMSOCK_T], result: VOID },
  "dgram.onMessage": { argTypes: [DGRAMSOCK_T, null, BOOL], result: VOID },
  "dgram.onError": { argTypes: [DGRAMSOCK_T, null, BOOL], result: VOID },
  "dgram.onListening": { argTypes: [DGRAMSOCK_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "dgram.onClose": { argTypes: [DGRAMSOCK_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "dgram.onConnect": { argTypes: [DGRAMSOCK_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "dns.lookup": { argTypes: [STRING, F64, null], result: VOID },
  // node:test (scr_test.c). Bodies are program-dependent closures (0 or
  // 1 testCtx param, void or Promise<void> result — the spoke pinned the
  // shape): null slots. sub's result is the settled Promise<void> the
  // await consumes.
  "test.register": { argTypes: [STRING, F64, STRING, null, F64, STRING], result: VOID },
  "test.registerEmpty": { argTypes: [STRING, F64, STRING, F64, STRING], result: VOID },
  "test.suite": { argTypes: [STRING, F64, STRING, { kind: "func", params: [], ret: VOID }, STRING], result: VOID },
  "test.hook": { argTypes: [F64, null, F64], result: VOID },
  "test.sub": { argTypes: [TESTCTX_T, STRING, F64, STRING, null, F64, STRING], result: { kind: "promise", inner: VOID } },
  "test.subEmpty": { argTypes: [TESTCTX_T, STRING, F64, STRING, STRING], result: VOID },
  "test.ctxSkip": { argTypes: [TESTCTX_T, STRING], result: VOID },
  "test.ctxTodo": { argTypes: [TESTCTX_T, STRING], result: VOID },
  "test.ctxDiagnostic": { argTypes: [TESTCTX_T, STRING], result: VOID },
  "test.ctxName": { argTypes: [TESTCTX_T], result: STRING },
  // node:http (scr_http.c over scr_net.c). The handler and the data
  // listeners are program-dependent closures (null slots, checked in the
  // libCall case); reqHeader's result is the interned string|undefined
  // union, checked like process.envGet.
  "http.createServer": { argTypes: [null], result: NETSERVER_T },
  "http.createServerEmpty": { argTypes: [], result: NETSERVER_T },
  "http.serverJoinDupHeaders": { argTypes: [NETSERVER_T], result: VOID },
  "http.serverRequireHost": { argTypes: [NETSERVER_T, BOOL], result: VOID },
  "net.serverOnListening": { argTypes: [NETSERVER_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "http.resStatusGet": { argTypes: [HTTPRES_T], result: F64 },
  "http.resStatusSet": { argTypes: [HTTPRES_T, F64], result: VOID },
  "http.resStatusMsgGet": { argTypes: [HTTPRES_T], result: STRING },
  "http.resStatusMsgSet": { argTypes: [HTTPRES_T, STRING], result: VOID },
  "http.resWriteHeadReason": { argTypes: [HTTPRES_T, F64, STRING], result: VOID },
  // resGetHeader answers the interned `number | string | undefined`
  // union (VOID here, checked specially).
  "http.resGetHeader": { argTypes: [HTTPRES_T, STRING], result: VOID },
  "http.resHasHeader": { argTypes: [HTTPRES_T, STRING], result: BOOL },
  "http.resRemoveHeader": { argTypes: [HTTPRES_T, STRING], result: VOID },
  "http.resOnFinish": { argTypes: [HTTPRES_T, { kind: "func", params: [], ret: VOID }], result: VOID },
  "http.reqUrl": { argTypes: [HTTPREQ_T], result: STRING },
  "http.reqMethod": { argTypes: [HTTPREQ_T], result: STRING },
  "http.reqHeader": { argTypes: [HTTPREQ_T, STRING], result: VOID },
  "http.reqOnData": { argTypes: [HTTPREQ_T, null, BOOL], result: VOID },
  "http.reqOnEnd": { argTypes: [HTTPREQ_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "http.resSetHeader": { argTypes: [HTTPRES_T, STRING, STRING], result: VOID },
  "http.resSetHeaderNum": { argTypes: [HTTPRES_T, STRING, F64], result: VOID },
  "http.resWriteHead": { argTypes: [HTTPRES_T, F64], result: VOID },
  "http.resWriteHeadN": { argTypes: [HTTPRES_T, F64, arrayOf(STRING), arrayOf(STRING)], result: VOID },
  "http.resWrite": { argTypes: [HTTPRES_T, STRING], result: VOID },
  "http.resWriteBytes": { argTypes: [HTTPRES_T, BYTES_U8], result: VOID },
  "http.resEnd": { argTypes: [HTTPRES_T], result: VOID },
  "http.resEndStr": { argTypes: [HTTPRES_T, STRING], result: VOID },
  "http.resEndBytes": { argTypes: [HTTPRES_T, BYTES_U8], result: VOID },
  "http.resWriteDyn": { argTypes: [HTTPRES_T, DYN], result: VOID },
  "http.resEndDyn": { argTypes: [HTTPRES_T, DYN], result: VOID },
  "http.resHeadersSent": { argTypes: [HTTPRES_T], result: BOOL },
  // The member follow-ups: reqStatusCode's `number | undefined` and
  // sockRemoteAddress's `string | undefined` results are shape-checked in
  // the special cases below (like reqHeader/columns).
  "http.reqStatusCode": { argTypes: [HTTPREQ_T], result: VOID },
  // reqStatusMessage's `string | undefined` is program-interned like
  // reqHeader's (the VOID here is the envGet sentinel).
  "http.reqStatusMessage": { argTypes: [HTTPREQ_T], result: VOID },
  "http.reqRawHeaders": { argTypes: [HTTPREQ_T], result: arrayOf(STRING) },
  "http.reqHeaderPairs": { argTypes: [HTTPREQ_T], result: arrayOf(STRING) },
  "net.sockDestroyed": { argTypes: [NETSOCKET_T], result: BOOL },
  "net.sockWritable": { argTypes: [NETSOCKET_T], result: BOOL },
  // The 'upgrade' registrations: the callback shapes are program-typed
  // ((req, socket, head) and shorter prefixes — the libCall case checks).
  "http.serverOnUpgrade": { argTypes: [NETSERVER_T, null, BOOL], result: VOID },
  "http.serverOnConnect": { argTypes: [NETSERVER_T, null, BOOL], result: VOID },
  "http.clientOnUpgrade": { argTypes: [HTTPCLIENTREQ_T, null, BOOL], result: VOID },
  "http.reqSocket": { argTypes: [HTTPREQ_T], result: NETSOCKET_T },
  "http.reqPipeRes": { argTypes: [HTTPREQ_T, HTTPRES_T], result: VOID },
  "http.reqPipeClient": { argTypes: [HTTPREQ_T, HTTPCLIENTREQ_T], result: VOID },
  "http.reqPipeSock": { argTypes: [HTTPREQ_T, NETSOCKET_T], result: VOID },
  "http.reqResume": { argTypes: [HTTPREQ_T], result: VOID },
  "http.reqDestroy": { argTypes: [HTTPREQ_T], result: VOID },
  "http.reqOnError": { argTypes: [HTTPREQ_T, null, BOOL], result: VOID },
  "http.reqOnClose": { argTypes: [HTTPREQ_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "http.reqOnAborted": { argTypes: [HTTPREQ_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "http.reqHttpVersion": { argTypes: [HTTPREQ_T], result: STRING },
  "http.reqHttpVersionMajor": { argTypes: [HTTPREQ_T], result: F64 },
  "http.reqHttpVersionMinor": { argTypes: [HTTPREQ_T], result: F64 },
  "http.reqAborted": { argTypes: [HTTPREQ_T], result: BOOL },
  "http.reqComplete": { argTypes: [HTTPREQ_T], result: BOOL },
  "http.resDestroy": { argTypes: [HTTPRES_T], result: VOID },
  "http.resOnClose": { argTypes: [HTTPRES_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "http.resWriteHeadPairs": { argTypes: [HTTPRES_T, F64, arrayOf(STRING)], result: VOID },
  "http.resWriteHeadDyn": { argTypes: [HTTPRES_T, F64, DYN], result: VOID },
  "net.sockSetTimeout": { argTypes: [NETSOCKET_T, F64], result: VOID },
  "net.sockSetEncoding": { argTypes: [NETSOCKET_T, STRING], result: VOID },
  "http.reqSetEncoding": { argTypes: [HTTPREQ_T, STRING], result: VOID },
  "net.sockOnTimeout": { argTypes: [NETSOCKET_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "net.sockRemoteAddress": { argTypes: [NETSOCKET_T], result: VOID },
  "net.sockEncrypted": { argTypes: [NETSOCKET_T], result: VOID },
  // node:http, the client slice. The response callback shapes are
  // program-dependent (checked below); header pairs arrive flat.
  "http.request": { argTypes: [STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL], result: HTTPCLIENTREQ_T },
  "http.requestCb": { argTypes: [STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, null], result: HTTPCLIENTREQ_T },
  "http.agentNew": { argTypes: [BOOL, BOOL, F64, F64, F64, F64, F64, BOOL, STRING], result: DYN },
  "http.requestAgent": { argTypes: [STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, DYN], result: HTTPCLIENTREQ_T },
  "http.requestAgentCb": { argTypes: [STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, DYN, null], result: HTTPCLIENTREQ_T },
  "http.requestUrl": { argTypes: [STRING, STRING, BOOL], result: HTTPCLIENTREQ_T },
  "http.requestUrlCb": { argTypes: [STRING, STRING, BOOL, null], result: HTTPCLIENTREQ_T },
  "net.sockOnReadable": { argTypes: [NETSOCKET_T, null, BOOL], result: VOID },
  // sockRead's result is the interned `Buffer | null` union — checked
  // specially below (the reqHeader/envGet pattern; VOID here is a
  // placeholder the special case overrides).
  "net.sockRead": { argTypes: [NETSOCKET_T, F64], result: VOID },
  "net.sockUnshift": { argTypes: [NETSOCKET_T, BYTES_U8], result: VOID },
  "net.sockPause": { argTypes: [NETSOCKET_T], result: NETSOCKET_T },
  "net.sockResume": { argTypes: [NETSOCKET_T], result: NETSOCKET_T },
  "net.sockSetNoDelay": { argTypes: [NETSOCKET_T, BOOL], result: NETSOCKET_T },
  "net.sockDestroySoon": { argTypes: [NETSOCKET_T], result: VOID },
  "net.sockBytesWritten": { argTypes: [NETSOCKET_T], result: F64 },
  "net.sockReadable": { argTypes: [NETSOCKET_T], result: BOOL },
  "net.sockOnFinish": { argTypes: [NETSOCKET_T, { kind: "func", params: [], ret: VOID }], result: VOID },
  "net.serverEmitConnection": { argTypes: [NETSERVER_T, NETSOCKET_T], result: VOID },
  // tls/https: cert/key/ca PEM arguments are strings OR Buffers (null =
  // both accepted; the emitter passes data+len either way).
  "tls.createServer": { argTypes: [null, null], result: NETSERVER_T },
  "tls.createServerCb": { argTypes: [null, null, null], result: NETSERVER_T },
  // The runtime options records (divergence 66's stance): a dyn options
  // value whose members read at runtime; pemDyn extracts a runtime-valued
  // cert/key member (arg 1 is the precomposed fence label).
  "tls.pemDyn": { argTypes: [DYN, STRING], result: BYTES_U8 },
  "tls.createServerDyn": { argTypes: [DYN], result: NETSERVER_T },
  "tls.createServerDynCb": { argTypes: [DYN, null], result: NETSERVER_T },
  "https.createServerDyn": { argTypes: [DYN], result: NETSERVER_T },
  "https.createServerDynCb": { argTypes: [DYN, null], result: NETSERVER_T },
  "http2.createSecureServerReq": { argTypes: [null, null, null], result: NETSERVER_T },
  "http2.createSecureServerH2Req": { argTypes: [null, null, null], result: NETSERVER_T },
  "http2.createSecureServerDyn": { argTypes: [DYN], result: NETSERVER_T },
  "http2.createSecureServerDynCb": { argTypes: [DYN, null], result: NETSERVER_T },
  // tls.connect(port, host, opts[, cb]) — port -1 / host "" read the
  // options record; the callback fires post-handshake (secureConnect).
  "tls.connect": { argTypes: [F64, STRING, DYN], result: NETSOCKET_T },
  "tls.connectCb": { argTypes: [F64, STRING, DYN, null], result: NETSOCKET_T },
  // The TLSSocket member surface (authError's `string | null` union is
  // shape-checked in the special cases below — the reqHeader pattern).
  "tls.sockAuthorized": { argTypes: [NETSOCKET_T], result: BOOL },
  "tls.sockAuthError": { argTypes: [NETSOCKET_T], result: VOID },
  "tls.sockOnSecureConnect": { argTypes: [NETSOCKET_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "tls.sockOnSession": { argTypes: [NETSOCKET_T, null, BOOL], result: VOID },
  // createSecureContext({ cert, key }) mints the opaque SNI-answer handle.
  "tls.createSecureContext": { argTypes: [null, null], result: SECURECTX_T },
  "tls.createSecureContextDyn": { argTypes: [DYN], result: SECURECTX_T },
  "tls.caCertsChk": { argTypes: [DYN, STRING], result: VOID },
  // The CA-store introspection unit (scr_tls_ca.c): per-type cached PEM
  // string arrays and the default-set replacement.
  "tlsca.get": { argTypes: [STRING], result: arrayOf(STRING) },
  "tlsca.root": { argTypes: [], result: arrayOf(STRING) },
  "tlsca.set": { argTypes: [arrayOf(STRING)], result: VOID },
  "https.createServer": { argTypes: [null, null, null], result: NETSERVER_T },
  // http2's allowHTTP1 compatibility server (divergence 57): cert/key
  // like tls.createServer; the 'request' handler arrives separately via
  // http.serverOnRequest (shape checked in the libCall case, like
  // http.createServer's). serverOnSessionError's callback is any void
  // closure — it is released unread (no h2 session ever fires it).
  "http2.createSecureServer": { argTypes: [null, null], result: NETSERVER_T },
  // The SNI-callback form: arg 2 is the JS SNICallback closure — a
  // `(servername, cb) => void` func, or its `| undefined` union from the
  // conditional-spread spelling (the libCall case checks the shape).
  "http2.createSecureServerSni": { argTypes: [null, null, null], result: NETSERVER_T },
  // The ALPN=h2 server (createSecureServer without allowHTTP1): the real
  // h2 session machinery behind the TLS handshake.
  "http2.createSecureServerH2": { argTypes: [null, null], result: NETSERVER_T },
  "http.serverOnRequest": { argTypes: [NETSERVER_T, null, BOOL], result: VOID },
  "http2.serverOnSessionError": { argTypes: [NETSERVER_T, null], result: VOID },
  "http2.streamNoop": { argTypes: [], result: VOID },
  "http2.streamUndefCall": { argTypes: [STRING], result: VOID },
  // The REAL h2c surface (scr_http2.c). Callback slots are null (the
  // emitter picks the thunk); pairs slots are string arrays; the
  // endStream tri-state and event flags ride as f64.
  "http2.createServer": { argTypes: [], result: NETSERVER_T },
  "http2.createServerReq": { argTypes: [null], result: NETSERVER_T },
  "http2.serverOnStream": { argTypes: [NETSERVER_T, null, BOOL], result: VOID },
  "http2.serverOnSession": { argTypes: [NETSERVER_T, null, BOOL], result: VOID },
  // connect(authority, reject, ca[, cb]): the TLS client knobs an https
  // authority reads (inert on http ones, exactly Node); ca is a PEM
  // string/Buffer ("" = the system anchors).
  "http2.connect": { argTypes: [STRING, BOOL, null], result: HTTP2SESSION_T },
  "http2.connectCb": { argTypes: [STRING, BOOL, null, null], result: HTTP2SESSION_T },
  "http2.sessionRequest": { argTypes: [HTTP2SESSION_T, arrayOf(STRING), F64], result: HTTP2STREAM_T },
  "http2.sessionClose": { argTypes: [HTTP2SESSION_T], result: VOID },
  "http2.sessionCloseCb": { argTypes: [HTTP2SESSION_T, null], result: VOID },
  "http2.sessionDestroy": { argTypes: [HTTP2SESSION_T], result: VOID },
  "http2.sessionOnClose": { argTypes: [HTTP2SESSION_T, null, BOOL], result: VOID },
  "http2.sessionOnError": { argTypes: [HTTP2SESSION_T, null, BOOL], result: VOID },
  "http2.sessionOnConnect": { argTypes: [HTTP2SESSION_T, null, BOOL], result: VOID },
  "http2.sessionOnStream": { argTypes: [HTTP2SESSION_T, null, BOOL], result: VOID },
  "http2.sessionOnGoaway": { argTypes: [HTTP2SESSION_T, null, BOOL], result: VOID },
  "http2.sessionClosed": { argTypes: [HTTP2SESSION_T], result: BOOL },
  "http2.sessionDestroyed": { argTypes: [HTTP2SESSION_T], result: BOOL },
  "http2.sessionEncrypted": { argTypes: [HTTP2SESSION_T], result: BOOL },
  "http2.sessionType": { argTypes: [HTTP2SESSION_T], result: F64 },
  "http2.sessionAlpn": { argTypes: [HTTP2SESSION_T], result: STRING },
  "http2.sessionSocket": { argTypes: [HTTP2SESSION_T], result: NETSOCKET_T },
  "http2.streamRespond": { argTypes: [HTTP2STREAM_T, arrayOf(STRING), BOOL], result: VOID },
  "http2.streamWrite": { argTypes: [HTTP2STREAM_T, STRING], result: VOID },
  "http2.streamWriteBytes": { argTypes: [HTTP2STREAM_T, BYTES_U8], result: VOID },
  "http2.streamEnd": { argTypes: [HTTP2STREAM_T], result: VOID },
  "http2.streamEndStr": { argTypes: [HTTP2STREAM_T, STRING], result: VOID },
  "http2.streamEndBytes": { argTypes: [HTTP2STREAM_T, BYTES_U8], result: VOID },
  "http2.streamClose": { argTypes: [HTTP2STREAM_T, F64], result: VOID },
  "http2.streamCloseCb": { argTypes: [HTTP2STREAM_T, F64, null], result: VOID },
  "http2.streamDestroy": { argTypes: [HTTP2STREAM_T], result: VOID },
  "http2.sessionSettings0": { argTypes: [HTTP2SESSION_T], result: VOID },
  "http2.sessionSettings": { argTypes: [HTTP2SESSION_T, DYN], result: VOID },
  "http2.sessionSettingsDynCb": { argTypes: [HTTP2SESSION_T, DYN, DYN], result: VOID },
  "http2.sessionSettingsCb0": { argTypes: [HTTP2SESSION_T, DYN, { kind: "func", params: [], ret: VOID }], result: VOID },
  "http2.sessionOnSettingsDyn": { argTypes: [HTTP2SESSION_T, DYN, BOOL, BOOL], result: VOID },
  "http2.sessionOnSettings0": { argTypes: [HTTP2SESSION_T, { kind: "func", params: [], ret: VOID }, BOOL, BOOL], result: VOID },
  "http2.sessionSettingsGet": { argTypes: [HTTP2SESSION_T, BOOL], result: DYN },
  "http2.sessionPendingSettingsAck": { argTypes: [HTTP2SESSION_T], result: BOOL },
  "http2.getDefaultSettings": { argTypes: [], result: DYN },
  "http2.streamSetEncoding": { argTypes: [HTTP2STREAM_T, STRING], result: VOID },
  "http2.streamSetEncodingRet": { argTypes: [HTTP2STREAM_T, STRING], result: HTTP2STREAM_T },
  "http2.streamResume": { argTypes: [HTTP2STREAM_T], result: VOID },
  "http2.streamPause": { argTypes: [HTTP2STREAM_T], result: VOID },
  "http2.streamOnData": { argTypes: [HTTP2STREAM_T, null, BOOL], result: VOID },
  "http2.streamOnEnd": { argTypes: [HTTP2STREAM_T, null, BOOL], result: VOID },
  "http2.streamOnClose": { argTypes: [HTTP2STREAM_T, null, BOOL], result: VOID },
  "http2.streamOnAborted": { argTypes: [HTTP2STREAM_T, null, BOOL], result: VOID },
  "http2.streamOnError": { argTypes: [HTTP2STREAM_T, null, BOOL], result: VOID },
  "http2.streamOnResponse": { argTypes: [HTTP2STREAM_T, null, BOOL], result: VOID },
  "http2.streamId": { argTypes: [HTTP2STREAM_T], result: F64 },
  "http2.streamRstCode": { argTypes: [HTTP2STREAM_T], result: F64 },
  "http2.streamDestroyed": { argTypes: [HTTP2STREAM_T], result: BOOL },
  "http2.streamClosed": { argTypes: [HTTP2STREAM_T], result: BOOL },
  "http2.streamAborted": { argTypes: [HTTP2STREAM_T], result: BOOL },
  "http2.streamPending": { argTypes: [HTTP2STREAM_T], result: BOOL },
  "http2.streamSession": { argTypes: [HTTP2STREAM_T], result: HTTP2SESSION_T },
  // The createConnection forms: arg 0 is the dialer closure (() =>
  // Socket — the libCall case checks), then path/method/timeout/headers/
  // autoEnd like http.request.
  "http.requestConn": { argTypes: [null, STRING, STRING, DYN, arrayOf(STRING), BOOL], result: HTTPCLIENTREQ_T },
  "http.requestConnCb": { argTypes: [null, STRING, STRING, DYN, arrayOf(STRING), BOOL, null], result: HTTPCLIENTREQ_T },
  "https.request": { argTypes: [STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, BOOL, null], result: HTTPCLIENTREQ_T },
  "https.requestCb": { argTypes: [STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, BOOL, null, null], result: HTTPCLIENTREQ_T },
  "https.requestUrl": { argTypes: [STRING, STRING, BOOL], result: HTTPCLIENTREQ_T },
  "https.requestUrlCb": { argTypes: [STRING, STRING, BOOL, null], result: HTTPCLIENTREQ_T },
  "https.requestAgent": { argTypes: [STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, BOOL, null, DYN], result: HTTPCLIENTREQ_T },
  "https.requestAgentCb": { argTypes: [STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, BOOL, null, DYN, null], result: HTTPCLIENTREQ_T },
  // The requestFn binding's runtime-secure rows: https.request's shape
  // with the leading `secure` bool.
  "https.requestFn": { argTypes: [BOOL, STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, BOOL, null], result: HTTPCLIENTREQ_T },
  "https.requestFnCb": { argTypes: [BOOL, STRING, F64, STRING, STRING, DYN, arrayOf(STRING), BOOL, BOOL, null, null], result: HTTPCLIENTREQ_T },
  "http.clientWrite": { argTypes: [HTTPCLIENTREQ_T, STRING], result: VOID },
  "http.clientWriteBytes": { argTypes: [HTTPCLIENTREQ_T, BYTES_U8], result: VOID },
  "http.clientEnd": { argTypes: [HTTPCLIENTREQ_T], result: VOID },
  "http.clientEndStr": { argTypes: [HTTPCLIENTREQ_T, STRING], result: VOID },
  "http.clientEndBytes": { argTypes: [HTTPCLIENTREQ_T, BYTES_U8], result: VOID },
  "http.clientWriteDyn": { argTypes: [HTTPCLIENTREQ_T, DYN], result: VOID },
  "http.clientEndDyn": { argTypes: [HTTPCLIENTREQ_T, DYN], result: VOID },
  "http.clientDestroy": { argTypes: [HTTPCLIENTREQ_T], result: VOID },
  "http.clientDestroyed": { argTypes: [HTTPCLIENTREQ_T], result: BOOL },
  "http.clientOnResponse": { argTypes: [HTTPCLIENTREQ_T, null, BOOL], result: VOID },
  "http.clientOnError": { argTypes: [HTTPCLIENTREQ_T, null, BOOL], result: VOID },
  "http.clientOnTimeout": { argTypes: [HTTPCLIENTREQ_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "http.clientOnClose": { argTypes: [HTTPCLIENTREQ_T, { kind: "func", params: [], ret: VOID }, BOOL], result: VOID },
  "cp.execSync": {
    argTypes: [STRING, arrayOf(STRING), BOOL, STRING, BOOL, STRING, BOOL, arrayOf(STRING), F64, F64, F64],
    result: STRING,
  },
  "cp.execCapture": {
    argTypes: [STRING, arrayOf(STRING), STRING, BOOL, arrayOf(STRING), F64],
    result: SPAWNRES_T,
  },
  "cp.execFileRun": {
    argTypes: [STRING, arrayOf(STRING), STRING, BOOL, arrayOf(STRING), F64, STRING, F64, BOOL],
    result: SPAWNRES_T,
  },
  "spawnRes.errName": { argTypes: [SPAWNRES_T], result: STRING },
  "spawnRes.errno": { argTypes: [SPAWNRES_T], result: F64 },
  "cp.spawn": { argTypes: [STRING, arrayOf(STRING)], result: CHILD_T },
  // spawn's options form: per-slot stdio modes (0 ignore / 1 inherit /
  // 2 fd) with the out/err fds for mode 2, detached, env replacement
  // pairs, cwd ("" = inherit).
  "cp.spawnOpts": {
    argTypes: [STRING, arrayOf(STRING), F64, F64, F64, F64, F64, BOOL, BOOL, arrayOf(STRING), STRING],
    result: CHILD_T,
  },
  // cp.spawnOpts with RUN-TIME modes (0/1/2 only — the option-value
  // reader fences "pipe").
  "cp.spawnOptsRt": {
    argTypes: [STRING, arrayOf(STRING), F64, F64, F64, F64, F64, BOOL, BOOL, arrayOf(STRING), STRING],
    result: CHILD_T,
  },
  // The callback's func type is program-dependent (zero params, or the
  // `number | null` union / the %Error class) — the libCall case checks
  // the shape; the slot here only pins arity and the child receiver.
  "child.onExit": { argTypes: [CHILD_T, null], result: VOID },
  "child.onError": { argTypes: [CHILD_T, null], result: VOID },
  // Like process.envGet, spawnRes.status's result type is program-dependent
  // (the interned `number | null` union) — the libCall case checks the arms.
  "spawnRes.status": { argTypes: [SPAWNRES_T], result: VOID },
  // spawnRes.error's result is the interned `Error | undefined` union —
  // the libCall case checks the arms, the spawnRes.status pattern.
  "spawnRes.error": { argTypes: [SPAWNRES_T], result: VOID },
  // spawnRes.signal's result is the interned `string | null` union —
  // same pattern.
  "spawnRes.signal": { argTypes: [SPAWNRES_T], result: VOID },
  // The ChildProcess lifecycle members: pid/exitCode are program-dependent
  // unions (`number | undefined` / `number | null` — the libCall case
  // checks the arms, the spawnRes.status pattern).
  "child.pid": { argTypes: [CHILD_T], result: VOID },
  "child.exitCode": { argTypes: [CHILD_T], result: VOID },
  "child.signalCode": { argTypes: [CHILD_T], result: VOID },
  // The close-override pair: the bound close's result func type and the
  // override's func argument are program-dependent (the callback union's
  // tags) — the slots pin the server receiver; the libCall case checks
  // the bound value's shape.
  "net.serverCloseBind": { argTypes: [NETSERVER_T], result: VOID },
  "net.serverSetCloseOverride": { argTypes: [NETSERVER_T, null], result: VOID },
  // The piped-output stream reads: `Readable | null` unions (the libCall
  // case checks the arms — the child.pid pattern with a ref arm).
  "child.stdout": { argTypes: [CHILD_T], result: VOID },
  "child.stderr": { argTypes: [CHILD_T], result: VOID },
  // Listener registrations: callback func shapes are program-dependent
  // (zero-param / Buffer / Buffer-armed union) — the slots pin arity,
  // the stream receiver, and the once-flag.
  "stream.onData": { argTypes: [CHILDSTREAM_T, null, BOOL], result: VOID },
  "stream.onEnd": { argTypes: [CHILDSTREAM_T, null, BOOL], result: VOID },
  "procStream.write": { argTypes: [PROCSTREAM_T, STRING], result: BOOL },
  "child.killed": { argTypes: [CHILD_T], result: BOOL },
  "child.kill": { argTypes: [CHILD_T, STRING], result: BOOL },
  "child.killNum": { argTypes: [CHILD_T, F64], result: BOOL },
  "child.unref": { argTypes: [CHILD_T], result: VOID },
  "spawnRes.stdout": { argTypes: [SPAWNRES_T], result: STRING },
  "spawnRes.stderr": { argTypes: [SPAWNRES_T], result: STRING },
} satisfies Partial<Record<IrLibFn, { argTypes: (IrType | null)[]; result: IrType }>>;
