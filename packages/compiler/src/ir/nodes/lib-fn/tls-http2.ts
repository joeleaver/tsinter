/* node:tls, node:https, node:http2 and the http client: the IrLibFn members
 * from "tls.createServer" to "http.clientOnClose". One family of the IrLibFn
 * union (../lib-fn.ts), which is the union of its families, each a contiguous
 * run of the members in their original order. Internal: the ir barrel does
 * not re-export this module, so the family's name is not part of the public
 * `ir` namespace. Member prefixes, in order of first appearance: tls, https,
 * tlsca, http2, http, net. */

export type IrLibFnTlsHttp2 =
  /** node:tls + node:https (scr_tls.c over scr_net.c/scr_http.c, with
   * the vendored mbedTLS archive — linked only when one of these appears
   * on the IR; moduleUsesTls is the switch, and every tls/https libCall
   * also counts as net AND http use so both units link and install).
   * tls.createServer takes (cert, key[, handler]) — cert/key are PEM
   * strings or Buffers (the emitter passes data+len for either); the
   * handler is Node's 'secureConnection' (fires post-handshake with a
   * socket that behaves exactly like a net socket, the same adapters as
   * net.createServer). https.createServer is (cert, key, handler) with
   * the http request-handler adapters. https.request/requestCb extend
   * the http client row with (…, rejectUnauthorized: bool, ca: PEM
   * string/Buffer — "" for none) and default port 443; everything else
   * (write/end/destroy/events, the response surface) IS the http client
   * surface — the handles are the same kinds. */
  | "tls.createServer"
  | "tls.createServerCb"
  /** RUNTIME options records (the divergence-66 stance): the *Dyn
   * creators take a checked-dynamic (dyn) options value whose members
   * read at runtime — cert/key extract like the literal path, members
   * whose literal forms fence THROW the catchable fence at runtime, and
   * undocumented keys drop like Node drops them. tls.pemDyn is the
   * literal walk's runtime-valued cert/key extraction: (value, whatLit)
   * → PEM bytes (strings/Buffers/one-element arrays of those) or the
   * thrown fence. All of them may throw. */
  | "tls.pemDyn"
  | "tls.createServerDyn"
  | "tls.createServerDynCb"
  | "https.createServerDyn"
  | "https.createServerDynCb"
  /** tls.connect — the TLS client socket: (port, host, opts[, cb]) where
   * port -1 reads options.port, host "" reads options.host, and opts is
   * the runtime (dyn) options record (rejectUnauthorized/ca/servername
   * implemented; other documented members throw the runtime fence). The
   * callback fires post-handshake — Node's secureConnect timing. */
  | "tls.connect"
  | "tls.connectCb"
  /** The TLSSocket member surface on the socket kind: authorized (bool —
   * Node's verify verdict), authorizationError (the verify-failure CODE
   * STRING or null), the 'secureConnect' registration (a TLS socket's
   * conn list fires at establishment; plain sockets never fire it), and
   * the 'session' registration (fires once with the serialized session —
   * a Buffer; the received-ticket event). */
  | "tls.sockAuthorized"
  | "tls.sockAuthError"
  | "tls.sockOnSecureConnect"
  | "tls.sockOnSession"
  /** tls.createSecureContext({ cert, key }) — parses the PEM pair into an
   * opaque SecureContext handle (secureCtx kind) for SNI callbacks to
   * answer with; cert/key are PEM strings or Buffers like createServer's. */
  | "tls.createSecureContext"
  /** createSecureContext over a RUNTIME options record (the checked-
   * dynamic lane): Node's typed option validations first (the ciphers/
   * passphrase/engine/version/timeout/ticketKeys ladders), then the pem
   * walk — a validated { cert, key } bag builds the real context.
   * May-throw. */
  | "tls.createSecureContextDyn"
  /** tls.getCACertificates(type): validateString + the documented name
   * set, then the trailing compiler-rendered fence — ALWAYS THROWS (the
   * error.nodeThrow polymorphic-result carve-out). May-throw seed. */
  | "tls.caCertsChk"
  /** The CA-store introspection surface (scr_tls_ca.c — its own unit and
   * link gate, "tlsca." NOT "tls.", so a getCACertificates-only binary
   * never pulls mbedTLS): tlsca.get is tls.getCACertificates(type) — the
   * cached per-type string[] of PEM blocks (identity-stable across calls,
   * Node's caching; an unknown type throws Node's ERR_INVALID_ARG_VALUE
   * TypeError); tlsca.root is the tls.rootCertificates value read;
   * tlsca.set is tls.setDefaultCACertificates(certs) — replaces the
   * default set (deduped) and the anchors the TLS client verifies
   * against, throwing Node's ERR_CRYPTO_OPERATION_FAILED when no entry
   * carries a certificate block. */
  | "tlsca.get"
  | "tlsca.root"
  | "tlsca.set"
  | "https.createServer"
  | "https.request"
  | "https.requestCb"
  /** The URL-string first argument, the http.requestUrl row over TLS:
   * no options means Node's defaults (verification on, default trust
   * anchors), and a non-https scheme is ERR_INVALID_PROTOCOL. */
  | "https.requestUrl"
  | "https.requestUrlCb"
  /** A call through a `const requestFn = tls ? https.request :
   * http.request` binding — the module-function-as-value ternary between
   * the two known clients: the https.request row with a leading `secure`
   * bool that picks the dial at RUNTIME (true = the TLS client, exactly
   * https.request; false = the plain client, exactly http.request —
   * rejectUnauthorized/ca ignored there like Node ignores TLS options on
   * http.request). The "https." prefix keeps the TLS unit linked. */
  | "https.requestFn"
  | "https.requestFnCb"
  /** node:http2, the compatibility slice (SEMANTICS.md divergence 57):
   * createSecureServer is the https server WITHOUT an eager handler —
   * the same scr_https_create_server with a NULL closure (ALPN
   * advertises http/1.1 only; every connection serves HTTP/1.1).
   * serverOnRequest installs 'request' listeners after creation (the
   * http adapters pick the (req, res)/(req)/() shape; a once flag rides
   * along; on a server with no HTTP parser the registration is dead
   * weight, like Node's never-fired 'request' on a net server).
   * serverOnSessionError evaluates and releases its callback — no h2
   * session ever exists, so the event NEVER fires. */
  | "http2.createSecureServer"
  /** createSecureServer(options, handler) — the eager COMPAT handler as
   * the first 'request' listener (Node's exact route), on both literal
   * flavors: Req is the allowHTTP1 server (scr_https_create_server with
   * the closure — HTTP/1.1 req/res handles), H2Req the ALPN=h2 server
   * (the compat handles over h2 streams — scr_http2.c's layer). Args are
   * (cert, key, cb). */
  | "http2.createSecureServerReq"
  | "http2.createSecureServerH2Req"
  /** createSecureServer with a RUNTIME options record (the divergence-66
   * stance): allowHTTP1/cert/key read at runtime — allowHTTP1 picks the
   * flavor, the TLS server walk fences its out-of-bounds members with
   * the catchable runtime fence, and h2 session-tuning keys drop exactly
   * like the literal walk ignores them. May throw. The Cb form carries
   * the eager compat handler. */
  | "http2.createSecureServerDyn"
  | "http2.createSecureServerDynCb"
  /** createSecureServer with an SNI callback: args are (cert, key, sniCb)
   * where sniCb is the JS SNICallback — a `(servername, cb) => void`
   * closure, or the `SNICallback | undefined` union from the conditional-
   * spread spelling (`...(x ? { SNICallback: x } : {})`; the emitter
   * unwraps the union — the undefined arm means "no callback", exactly
   * the no-SNI server). The runtime parses each connection's ClientHello
   * for the server_name extension BEFORE the TLS handshake begins, calls
   * the callback with (servername, answer-closure), and resumes the
   * handshake when the answer arrives — cb(err) tears the socket down
   * silently (Node's 'tlsClientError' default), cb(null, ctx) serves
   * ctx's cert/key, cb(null, undefined) serves the default pair. */
  | "http2.createSecureServerSni"
  /** The REAL h2-over-TLS server (createSecureServer WITHOUT allowHTTP1):
   * scr_http2_create_secure_server — the h2c session machinery behind an
   * mbedTLS handshake whose ALPN advertises h2 alone (an http/1.1-only
   * client fails the handshake with no_application_protocol, Node's
   * h2-only split). args are (cert, key) — PEM strings or Buffers. */
  | "http2.createSecureServerH2"
  | "http.serverOnRequest"
  | "http2.serverOnSessionError"
  /** The guarded h2-only stream call (`req.stream?.on(...)`): stream is
   * undefined on every connection the allowHTTP1 lowering accepts, so
   * the optional chain short-circuits — a VOID no-op the emitter drops
   * (statement position enforced by the frontend). */
  | "http2.streamNoop"
  /** The UNGUARDED h2-only stream call (`req.stream.on(...)`): stream is
   * undefined on every connection the allowHTTP1 lowering accepts — and
   * on every HTTP/1.1 connection of Node's own allowHTTP1 server — so the
   * call IS Node's member read on undefined: throws the exact catchable
   * TypeError ("Cannot read properties of undefined (reading 'on')").
   * One arg: the read member's name (a string literal). Never returns. */
  | "http2.streamUndefCall"
  /** node:http2, the REAL h2c surface (scr_http2.c — frame codec + HPACK
   * over the net loop; the design note atop that file has the story).
   * Sessions and streams are first-class handle kinds; 'stream'/'response'
   * payloads cross as flat [name, value, ...] pairs arrays and an EMITTED
   * adapter closure builds the program-side headers record (the response
   * :status rides separately as a number). */
  | "http2.createServer"
  | "http2.createServerReq"
  | "http2.serverOnStream"
  | "http2.serverOnSession"
  /** connect(authority[, listener]) — h2c prior knowledge; the listener
   * closure (if any) is the 'connect' once-listener. */
  | "http2.connect"
  | "http2.connectCb"
  /** session.request(pairs?, endStream) — endStream is a tri-state f64:
   * -1 the method's payload-meaningless default, 0/1 explicit. */
  | "http2.sessionRequest"
  | "http2.sessionClose"
  | "http2.sessionCloseCb"
  | "http2.sessionDestroy"
  | "http2.sessionOnClose"
  | "http2.sessionOnError"
  | "http2.sessionOnConnect"
  | "http2.sessionOnStream"
  | "http2.sessionOnGoaway"
  | "http2.sessionSettings0"
  | "http2.sessionSettings"
  | "http2.sessionSettingsDynCb"
  | "http2.sessionSettingsCb0"
  | "http2.sessionOnSettingsDyn"
  | "http2.sessionOnSettings0"
  | "http2.sessionSettingsGet"
  | "http2.sessionPendingSettingsAck"
  | "http2.getDefaultSettings"
  | "http2.sessionClosed"
  | "http2.sessionDestroyed"
  | "http2.sessionEncrypted"
  | "http2.sessionType"
  | "http2.sessionAlpn"
  | "http2.sessionSocket"
  /** stream.respond(pairs?, endStream) — the server answer. */
  | "http2.streamRespond"
  | "http2.streamWrite"
  | "http2.streamWriteBytes"
  | "http2.streamEnd"
  | "http2.streamEndStr"
  | "http2.streamEndBytes"
  | "http2.streamClose"
  | "http2.streamCloseCb"
  | "http2.streamDestroy"
  | "http2.streamSetEncoding"
  | "http2.streamSetEncodingRet"
  | "http2.streamResume"
  | "http2.streamPause"
  | "http2.streamOnData"
  | "http2.streamOnEnd"
  | "http2.streamOnClose"
  | "http2.streamOnAborted"
  | "http2.streamOnError"
  | "http2.streamOnResponse"
  | "http2.streamId"
  | "http2.streamRstCode"
  | "http2.streamDestroyed"
  | "http2.streamClosed"
  | "http2.streamAborted"
  | "http2.streamPending"
  | "http2.streamSession"
  /** socket.encrypted — `boolean | undefined`: the true arm iff the
   * socket carries a TLS transport (Node types `encrypted: true` on
   * TLSSocket; plain sockets answer undefined — the proxy.ts isEncrypted
   * idiom reads it through a cast). */
  | "net.sockEncrypted"
  | "http.clientWrite"
  | "http.clientWriteBytes"
  | "http.clientEnd"
  | "http.clientEndStr"
  | "http.clientEndBytes"
  /** The checked-dynamic chunk twins (the net.sockWriteDyn story). */
  | "http.clientWriteDyn"
  | "http.clientEndDyn"
  /** request/get with a URL-STRING first argument: the runtime parses it
   * (WHATWG) and dials — throws catchably on an unparsable input or a
   * non-http scheme. */
  | "http.requestUrl"
  | "http.requestUrlCb"
  | "http.clientDestroy"
  | "http.clientDestroyed"
  | "http.clientOnResponse"
  | "http.clientOnError"
  | "http.clientOnTimeout"
  | "http.clientOnClose";
