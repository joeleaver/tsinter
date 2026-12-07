/* node:net, node:dgram, node:dns, node:test and node:http: the IrLibFn
 * members from "net.createServer" to "http.requestConnCb". One family of the
 * IrLibFn union (../lib-fn.ts), which is the union of its families, each a
 * contiguous run of the members in their original order. Internal: the ir
 * barrel does not re-export this module, so the family's name is not part of
 * the public `ir` namespace. Member prefixes, in order of first appearance:
 * net, dgram, dns, test, http, https. */

export type IrLibFnNetHttp =
  /** node:net (scr_net.c — linked, and scr_net_install() emitted, only
   * when one of these appears on the IR; moduleUsesNet is the switch).
   * Receivers are borrowed; CALLBACKS MOVE into the handle's listener
   * registry and are released at settlement (the child.onExit story).
   * All listener registrations carry a trailing BOOL once-flag (`on` vs
   * `once`) and are void — chaining is fenced. None of these throw:
   * listen/connect failures are the async 'error' event, like Node.
   *
   * net.createServer's optional connection handler and the
   * serverOnConnection listeners take the runtime-provided adapters
   * (zero-param, or the one-param socket shape); sockOnData's adapters
   * are the stdin pair's shapes (zero-param / bytes chunk); the error
   * events reuse the child %Error adapters. net.listen/net.listenCb bind
   * NOW and defer 'listening' to the next loop turn (Node's next-tick
   * emit); net.serverPort is the composed `server.address().port` read.
   * net.connect's host argument is a string ("localhost" pins to
   * 127.0.0.1 — SEMANTICS.md); the connect callback is once('connect'). */
  | "net.createServer"
  | "net.createServerCb"
  | "net.listen"
  | "net.listenCb"
  /** listen({ port, host, ipv6Only }[, cb]) — the explicit-interface bind
   * (portless's listenOnProxyInterface): args [server, port, host,
   * ipv6Only]. host is an IP literal string ("" = the host-less
   * dual-stack any default); ipv6Only sets IPV6_V6ONLY before the bind.
   * Failures are the async 'error', message in Node's listen shape with
   * the requested host. Never throws. */
  | "net.listenOpts"
  | "net.listenOptsCb"
  | "net.serverPort"
  /** server.address() as the full AddressInfo record (the dgram.address
   * materialization pattern: the emitter builds the record from the three
   * runtime reads; the frontend pinned the shape). Never throws — before
   * listen it answers the any-form defaults with port 0 where Node
   * answers null (the serverPort stance). */
  | "net.serverAddress"
  | "net.serverClose"
  | "net.serverCloseCb"
  /** The close-override pair (the portless close-proxy idiom).
   * serverCloseBind is `wrapper.close.bind(wrapper)` as a VALUE: a
   * compiler-emitted closure over the server whose invocation runs the
   * REAL close (scr_net_server_close_direct — never the override), so
   * the override body's `origClose(cb)` cannot recurse; its callback
   * argument (the `((err?: Error) => void) | undefined` union) registers
   * as a once-'close' listener, a one-param callback wrapped by an
   * emitted zero-arg trampoline firing the undefined arm (a clean close
   * carries no error). serverSetCloseOverride is `wrapper.close = fn`:
   * the override MOVES in behind an emitted zero-arg wrapper (it invokes
   * the user function with the undefined-arm callback — tags are program
   * data), and server.close() consults it before closing. */
  | "net.serverCloseBind"
  | "net.serverSetCloseOverride"
  | "net.serverOnError"
  | "net.serverOnClose"
  | "net.serverOnConnection"
  /** 'secureConnection' — the TLS server's deferred 'connection' list
   * (handshake-completion timing); on a server without deferred
   * connections (a plain net server) the registration never fires,
   * exactly Node's split. */
  | "net.serverOnSecureConnection"
  | "net.connect"
  /** connect with a validated autoSelectFamilyAttemptTimeout option (the
   * budget runs Node's validateInt32-from-1 ladder and is then inert —
   * the single dial has nothing to time). May-throw. */
  | "net.connectAttempt"
  /** net.connect/createConnection over a RUNTIME option bag (computed
   * keys — the invalid-input probes): Node-order validation (the
   * objectMode trio's ERR_INVALID_ARG_VALUE, validatePort, host string,
   * autoSelectFamily boolean, the attempt budget), then the trailing
   * compiler-rendered fence — ALWAYS THROWS (the error.nodeThrow
   * polymorphic-result carve-out). May-throw seed. */
  | "net.connectOptsChk"
  | "net.connectCb"
  /** connect({ port, host, autoSelectFamily: true, lookup }) — the
   * caller-resolver dial (portless's createLoopbackConnection): args
   * [port, host, lookup]. The runtime creates the (connecting) socket
   * handle, invokes the lookup as Node does — lookup(hostname, options,
   * callback), options crossing as the dyn undefined — and the answer
   * closure (an emitter-synthesized per-shape thunk over a boxed socket,
   * the SNI-answer pattern) dials the answered addresses IN ORDER: each
   * connect failure tries the next, the LAST failure's message is the
   * socket's 'error' (Node's autoSelectFamily aggregate is a documented
   * divergence), and a lookup error surfaces as the deferred socket
   * 'error'. A synchronous throw INSIDE the lookup propagates out of the
   * connect call (may-throw seed). */
  | "net.connectLookup"
  | "net.sockWrite"
  | "net.sockWriteBytes"
  | "net.sockEnd"
  | "net.sockEndStr"
  | "net.sockEndBytes"
  /** write/end with a CHECKED-DYNAMIC chunk (an untyped JS payload into a
   * typed socket): the runtime dispatches STR/BYTES and throws Node's
   * ERR_INVALID_ARG_TYPE chunk TypeError on any other kind. */
  | "net.sockWriteDyn"
  | "net.sockEndDyn"
  | "net.sockDestroy"
  | "net.sockPipe"
  /** socket.pipe(res) — raw socket chunks into a ServerResponse body
   * (the extended-CONNECT bridge leg): each chunk is a body write (the
   * response's own framing applies); source EOF end()s the response,
   * pipe's default. Borrows both. Never throws. */
  | "net.sockPipeRes"
  | "net.sockOnData"
  | "net.sockOnEnd"
  | "net.sockOnClose"
  | "net.sockOnError"
  | "net.sockOnConnect"
  /** node:dgram + node:dns (scr_dgram.c — linked, and
   * scr_dgram_install() emitted, only when one of these appears on the
   * IR; moduleUsesDgram is the switch — dns.lookup rides the same unit).
   * The net listener discipline verbatim: receivers borrowed, CALLBACKS
   * MOVE into the handle's registry and release at settlement, `on` vs
   * `once` is the trailing bool, registrations are void. bind/connect
   * bind NOW and defer 'listening'/'connect' to the next loop turn (the
   * net.listen story); their optional-host completions are ""
   * (bind → 0.0.0.0) and "127.0.0.1" (connect — udp4's Node default).
   * bind/connect/send/close/address THROW Node's state errors ("Socket
   * is already bound", "Already connected", "Not running") — may-throw
   * seeded. dgram.address returns the AddressInfo RECORD (the frontend
   * pins the {address, family, port} shape; the emitter builds it from
   * runtime parts). onMessage adapters are emitted per rinfo record
   * shape (the child.onExit precedent); onError reuses the child %Error
   * adapters. dns.lookup resolves via getaddrinfo AT CALL TIME and
   * defers the callback to the next turn (SEMANTICS.md documents the
   * blocking divergence); its per-union adapter builds the
   * `Error | null` first argument. */
  | "dgram.createSocket"
  | "dgram.bind"
  | "dgram.bindCb"
  | "dgram.connect"
  | "dgram.connectCb"
  | "dgram.sendStr"
  | "dgram.sendBytes"
  /** The send argument-validation ladder over dyn arguments (Node's
   * signature shuffle: slice bounds, list/type contracts, port/address
   * validation, connected-state errors) — a fully-validated unconnected
   * single-payload send RUNS; callback/list/connected forms meet the
   * trailing fence. May-throw. */
  | "dgram.sendChk"
  | "dgram.address"
  | "dgram.close"
  | "dgram.closeCb"
  | "dgram.unref"
  | "dgram.ref"
  | "dgram.onMessage"
  | "dgram.onError"
  | "dgram.onListening"
  | "dgram.onClose"
  | "dgram.onConnect"
  | "dns.lookup"
  /** node:test (scr_test.c — linked only when one of these appears on
   * the IR; moduleUsesNodeTest is the switch, and the main epilogue asks
   * scr_test_exit_code() for the process's exit status). Strings are
   * BORROWED, callbacks MOVE. register/suite/hook attach to the runner
   * tree (register: name, mode 0|1|2 run/skip/todo, directive message ""
   * = none, cb or absent via registerEmpty, flags 1 async | 2 takes-ctx
   * | 4 only, "file:line:col"); suite runs its body AT registration
   * (Node's collection phase). sub is t.test — runs the subtest INLINE
   * on the runner fiber and returns the settled promise the await
   * consumes. ctxSkip/ctxTodo mark the running test; ctxDiagnostic
   * queues an ℹ line; ctxName reads t.name. Every registration keeps
   * the loop-run emitted (usesTimers) so the runner fiber drains. */
  | "test.register"
  | "test.registerEmpty"
  | "test.suite"
  | "test.hook"
  | "test.sub"
  | "test.subEmpty"
  | "test.ctxSkip"
  | "test.ctxTodo"
  | "test.ctxDiagnostic"
  | "test.ctxName"
  /** node:http, the server slice (scr_http.c over scr_net.c — linked
   * only when these appear on the IR; moduleUsesHttpServer is the
   * switch, and any http.* libCall also counts as net use so scr_net.c
   * links and installs). http.createServer's handler MOVES in and takes
   * the runtime adapters for its (req, res) / (req) / () shapes; req
   * body listeners follow the net.sockOnData story (bytes chunks, once
   * flags); reqHeader answers the interned `string | undefined` union
   * exactly like process.envGet; the res writers are borrowed-argument
   * voids with Node's framing decided in the runtime (Content-Length
   * for end-before-head, chunked after an explicit writeHead/write). */
  | "http.createServer"
  /** http.createServer() / http.Server() with no handler — the
   * on("request") route. The two lowered options set flags on the fresh
   * server: joinDuplicateHeaders joins repeated request-header reads
   * ", "; serverRequireHost(server, b) is requireHostHeader (Node's
   * default true answers a Host-less HTTP/1.1 request 400). */
  | "http.createServerEmpty"
  | "http.serverJoinDupHeaders"
  | "http.serverRequireHost"
  /** server.on("listening", cb) — the deferred listen-callback list. */
  | "net.serverOnListening"
  /** The ServerResponse member surface: statusCode/statusMessage reads
   * and assignments (Node's writable properties), the header CRUD trio
   * (getHeader answers `string | undefined` like reqHeader), and
   * end(cb)'s finish slot (resOnFinish registers, the end call follows —
   * the callback fires deferred, Node's 'finish' emit). writeHead's
   * statusMessage forms compose in interned helpers: resStatusMsgSet
   * then the ordinary writeHead entry. */
  | "http.resStatusGet"
  | "http.resStatusSet"
  | "http.resStatusMsgGet"
  | "http.resStatusMsgSet"
  /** writeHead(status, reason, ...)'s prefix: Node's headers-sent and
   * status-code checks (both throw), then statusMessage = reason. */
  | "http.resWriteHeadReason"
  | "http.resGetHeader"
  | "http.resHasHeader"
  | "http.resRemoveHeader"
  | "http.resOnFinish"
  | "http.reqUrl"
  | "http.reqMethod"
  | "http.reqHeader"
  | "http.reqOnData"
  | "http.reqOnEnd"
  | "http.resSetHeader"
  /** setHeader(name, number): the number is stored as itself (getHeader
   * answers it; the head writes String(n)). */
  | "http.resSetHeaderNum"
  | "http.resWriteHead"
  | "http.resWriteHeadN"
  | "http.resWrite"
  | "http.resWriteBytes"
  | "http.resEnd"
  | "http.resEndStr"
  | "http.resEndBytes"
  /** The checked-dynamic chunk twins (the net.sockWriteDyn story). */
  | "http.resWriteDyn"
  | "http.resEndDyn"
  | "http.resHeadersSent"
  /** The server-surface member follow-ups: reqStatusCode answers the
   * interned `number | undefined` union (negative = the undefined arm —
   * a SERVER request, where Node's statusCode is undefined; every client
   * response carries a real status); reqSocket is the underlying
   * connection (+1, the same handle net.connect would give);
   * sockRemoteAddress answers `string | undefined` (NULL after the fd
   * closed, Node's destroyed-socket undefined; a dual-stack accept of an
   * IPv4 peer reads "::ffff:a.b.c.d" like Node). reqResume/reqDestroy and
   * the req error/close listener slots complete the IncomingMessage
   * surface portless's client responses use; resDestroy/resOnClose and
   * resWriteHeadPairs ([k0,v0,k1,v1,...] — the env.pairs helper's flat
   * shape) complete ServerResponse. sockSetTimeout arms the idle
   * EVFILT_TIMER ('timeout' fires after ms of inactivity, once per idle
   * period, never destroying the socket — Node's semantics). */
  | "http.reqStatusCode"
  | "http.reqSocket"
  | "http.reqResume"
  /** req.rawHeaders — [name, value, name, value, ...] in arrival order,
   * names in their ORIGINAL case (Node's shape); a fresh string[] per
   * read. reqStatusMessage answers the interned `string | undefined`
   * union — the reason phrase on client responses ("" when the status
   * line carried none), the undefined arm on server requests (the
   * statusCode split). sockDestroyed is socket.destroyed — true once the
   * fd is gone (destroy() or full close). */
  | "http.reqRawHeaders"
  | "http.reqStatusMessage"
  /** The `{ ...req.headers }` snapshot feed: [lowercased name, value,
   * ...] pairs in arrival order — the interned %headers.snapshot helper
   * builds the record over it, exactly the process.envPairs pattern. */
  | "http.reqHeaderPairs"
  | "net.sockDestroyed"
  /** socket.writable — the write half is open: no end() yet, no FIN sent,
   * fd alive (connecting sockets answer true; writes queue). Node's
   * stream flag. Borrows; never throws. */
  | "net.sockWritable"
  /** The 'upgrade' events, both sides (SEMANTICS.md — the WebSocket
   * proxying surface): serverOnUpgrade registers (req, socket, head)
   * listeners fired INSTEAD of 'request' for Connection: upgrade
   * requests (the parser steps aside; the socket is raw; `head` carries
   * bytes past the request head; no listener = the socket destroys,
   * Node's default). clientOnUpgrade is the client twin: a 101 response
   * fires (res, socket, head) INSTEAD of 'response'. */
  | "http.serverOnUpgrade"
  | "http.clientOnUpgrade"
  /** server.on("connect", ...) — HTTP CONNECT tunneling, the 'upgrade'
   * machinery's twin: (req, socket, head) fired INSTEAD of 'request' for
   * CONNECT-method requests (no listener = the socket destroys, Node's
   * default). The h2 compat server's 'connect' (portless's RFC 8441
   * handler) only ever sees the HTTP/1.1 arm under the allowHTTP1
   * lowering, so a listener whose second parameter is a UNION with a
   * netSocket arm takes the socket wrapped at that arm (an emitted
   * per-shape adapter — the tags are program data). */
  | "http.serverOnConnect"
  /** req.pipe(dest) — the IncomingMessage body streaming into a
   * ServerResponse (the proxy's response leg), a ClientRequest (the
   * request-body forward), or a raw socket (the upgrade-rejection leg);
   * chunk-for-chunk, natural end ends the destination (Node's pipe
   * default; no backpressure — divergence 54's stream model). */
  | "http.reqPipeRes"
  | "http.reqPipeClient"
  | "http.reqPipeSock"
  | "http.reqDestroy"
  | "http.reqOnError"
  | "http.reqOnClose"
  | "http.reqOnAborted"
  | "http.reqHttpVersion"
  | "http.reqHttpVersionMajor"
  | "http.reqHttpVersionMinor"
  | "http.reqAborted"
  | "http.reqComplete"
  | "http.resDestroy"
  | "http.resOnClose"
  | "http.resWriteHeadPairs"
  /** writeHead(status, headers) with a checked-dynamic headers value —
   * the runtime OBJ walk (string/number values; loud fences otherwise;
   * may throw). */
  | "http.resWriteHeadDyn"
  | "net.sockSetTimeout"
  /** setEncoding('utf8') — 'data' delivers strings inside the chunk-encoding window; other real encodings fence loudly, unknown names throw ERR_UNKNOWN_ENCODING (may throw). */
  | "net.sockSetEncoding"
  | "http.reqSetEncoding"
  | "net.sockOnTimeout"
  | "net.sockRemoteAddress"
  /** The paused-mode demux surface (portless's first-byte TLS peek:
   * once('readable') + read(1) + unshift + emit('connection')).
   * sockOnReadable registers a zero-param listener (a consumer: arrived
   * bytes buffer instead of flowing, and EOF announces too); sockRead
   * answers `Buffer | null` (exactly n buffered bytes, or null — Node's
   * less-than-n answer; n <= 0 drains everything); sockUnshift returns
   * bytes to the front of the stream; serverEmitConnection routes a
   * socket into another server's protocol layer (a TLS target's
   * 'connection' waits for its handshake). */
  | "net.sockOnReadable"
  | "net.sockRead"
  | "net.sockUnshift"
  /** Socket flow control and the compat surface: pause/resume (reads
   * gate off/on — kernel backpressure holds paused bytes; resume flows
   * and discards sans listeners) and setNoDelay answer the SOCKET (+1,
   * Node's chaining); destroySoon ends now and destroys once the FIN
   * flushed; bytesWritten counts accepted bytes; readable is true until
   * the read half ends. */
  | "net.sockPause"
  | "net.sockResume"
  | "net.sockSetNoDelay"
  | "net.sockDestroySoon"
  | "net.sockBytesWritten"
  | "net.sockReadable"
  /** socket.on('finish', cb) / end(cb): fires once when the FIN goes out
   * (sweep-deferred, never the registering stack). */
  | "net.sockOnFinish"
  | "net.serverEmitConnection"
  /** node:http, the CLIENT slice (http.request/http.get over the net
   * client machinery): request/requestCb take (host, port, path, method,
   * timeoutMs, headerPairs, autoEnd[, responseCb]) — headerPairs is the
   * flat [k0,v0,...] array (empty for none), autoEnd true is http.get's
   * eager end(). The handle owns one dialed connection (NO pooling — the
   * wire still carries Node's exact head: user headers, then Host,
   * Connection: keep-alive, and the framing header; the socket closes
   * when the response completes). The response delivered to responseCb /
   * 'response' listeners IS an httpReq (IncomingMessage), status and
   * headers parsed from the wire, body via reqOnData/reqOnEnd. Errors are
   * Node-shaped ('connect ECONNREFUSED ip:port', 'socket hang up') and
   * fire 'error' then 'close'; an unhandled 'error' exits 1 like every
   * net handle. clientWrite before end commits to chunked framing unless
   * the caller set content-length; clientEnd(data) before any write sends
   * Content-Length exactly like Node. */
  | "http.request"
  | "http.requestCb"
  /** new http.Agent(opts) / new https.Agent(opts): (secure, keepAlive,
   * keepAliveMsecs, maxSockets, maxFreeSockets, timeoutMs, port) — the
   * numeric options arrive < 0 for "unset" (Infinity/256/none; port
   * seeds the settable defaultPort, Node's option merge). Returns the
   * Agent as a checked-dynamic HANDLE (getName/destroy and the
   * sockets/requests/freeSockets counters dispatch through the dyn
   * handle ops). keepAlive: true THROWS the named construction fence —
   * socket POOLING is not modeled (one dial per request); maxSockets
   * accounting is real: over-limit requests defer their dial and queue.
   * MAY THROW. */
  | "http.agentNew"
  /** The agent-threaded request rows: the http.request/https.request
   * shape with a trailing `agent` dyn argument (an Agent handle, false —
   * the one-shot Connection: close dial — or null/undefined for the
   * default path). port < 0 means "no port option": the agent's settable
   * defaultPort, then the scheme's. MAY THROW (a non-Agent value is
   * Node's ERR_INVALID_ARG_TYPE). */
  | "http.requestAgent"
  | "http.requestAgentCb"
  | "https.requestAgent"
  | "https.requestAgentCb"
  /** The createConnection form (the proxy's own dialer): args are
   * (connCb, path, method, timeout, headers, autoEnd[, cb]) — connCb is
   * a `() => net.Socket` closure the runtime invokes ONCE, synchronously
   * (Node's onSocket timing); everything else matches http.request. The
   * Host header defaults to "localhost" — a headers.host entry wins
   * verbatim, the proxy shape. */
  | "http.requestConn"
  | "http.requestConnCb";
