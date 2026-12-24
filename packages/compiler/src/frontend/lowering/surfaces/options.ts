/* The options-record stance of the builtin-module lowerings: the
 * drop-safety test of an option value (sideEffectFreeOptionValue), the
 * fence-or-drop rule for an option key (fenceOrDropOptionKey), and each
 * API's documented option names (the *_DOCUMENTED_OPTIONS sets). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { notEvaluated } from "../exprs/not-evaluated.js";

/* ── the options-record stance ───────────────────────────────────────────
 * Node's object-options rule: an options record's unknown keys are simply
 * IGNORED — the runtime reads the keys it documents and never validates
 * the rest, so `http.request({ port, wibble: 1 })` runs identically to the
 * wibble-free call. Rejecting a real Node program's option keys with a
 * generic excess-property error is therefore itself a divergence, so the
 * RECORD-shaped options parameters of the fallback surface carry an
 * `[option: string]: unknown` index signature (every key typechecks) and
 * each option WALK splits per key instead:
 *   - lowered keys take their lowering (bad VALUE shapes keep their
 *     per-key fences);
 *   - keys Node DOCUMENTS for the API but this compiler cannot honor
 *     fence BY NAME at the use site — an option that changes
 *     Node-observable behavior must work or fence, never silently drop;
 *   - undocumented keys DROP exactly as Node drops them, provided the
 *     value expression is side-effect-free (an effectful initializer
 *     fences: Node would have evaluated it, so skipping it would be
 *     observable).
 * fenceOrDropOptionKey is that split's tail — option walks call it for
 * every key outside their lowered set. */

/** True iff evaluating the option value can have no observable effect —
 * the drop-safety test of the options-record stance. Literals, identifier
 * reads (shorthand included), closures (created, never called — the key
 * is unknown, so nothing can reach it), prefix +/-/! over these, and
 * object/array literals of these all qualify; anything with a call,
 * a property read (getters), or an assignment does not. */
export function sideEffectFreeOptionValue(node: ts.Expression): boolean {
  let e = node;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertion(e)) e = e.expression;
  if (ts.isIdentifier(e)) return true; // includes `undefined`
  if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e) || ts.isBigIntLiteral(e)) return true;
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword ||
      e.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true;
  if (ts.isPrefixUnaryExpression(e) &&
      (e.operator === ts.SyntaxKind.MinusToken || e.operator === ts.SyntaxKind.PlusToken ||
       e.operator === ts.SyntaxKind.ExclamationToken)) {
    return sideEffectFreeOptionValue(e.operand);
  }
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.every((p) =>
      ts.isShorthandPropertyAssignment(p) ||
      (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) &&
        sideEffectFreeOptionValue(p.initializer)));
  }
  if (ts.isArrayLiteralExpression(e)) {
    return e.elements.every((el) => !ts.isSpreadElement(el) && sideEffectFreeOptionValue(el));
  }
  return false;
}

/** The stance's tail: `key` is outside the walk's lowered set. Documented
 * keys of the API fence by name (pointed per-key hints first, the walk's
 * supported-options hint otherwise); undocumented keys drop like Node
 * drops them when the value is side-effect-free, and fence when it is
 * not. `prop` is the property entry (assignment or shorthand) for spans. */
export function fenceOrDropOptionKey(
  L: Lowerer,
  prop: ts.ObjectLiteralElementLike,
  key: string,
  api: string,
  documented: ReadonlySet<string>,
  supportedHint: string,
  pointedHints?: Record<string, string | undefined>,
): void {
  if (documented.has(key)) {
    L.noLowering(`${api} option '${key}'`, prop, pointedHints?.[key] ?? supportedHint);
  }
  const value = ts.isPropertyAssignment(prop) ? prop.initializer : null;
  if (value !== null && !sideEffectFreeOptionValue(value)) {
    L.noLowering(
      `the undocumented ${api} option '${key}' with an effectful value`,
      prop,
      "Node ignores undocumented option keys and so does this compiler, but Node still evaluates the value — hoist it (const v = ...) or drop the entry",
    );
  }
  // Dropped: Node's own ignore, byte-exact.
  notEvaluated(L, prop);
}

/** http.request/http.get's documented option keys (Node v24 — the
 * `http.request(options)` and `net.socket.connect` tables); everything
 * else on a client options literal is undocumented and drops. */
export const HTTP_CLIENT_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "agent", "auth", "createConnection", "defaultPort", "family", "headers",
  "hints", "host", "hostname", "insecureHTTPParser", "joinDuplicateHeaders",
  "localAddress", "localPort", "lookup", "maxHeaderSize", "method", "path",
  "port", "protocol", "setDefaultHeaders", "setHost", "signal", "socketPath",
  "timeout", "uniqueHeaders",
]);

/** http.createServer / http.Server's documented option keys (Node v24 —
 * http.createServer options + the net.Server knobs it forwards). The
 * lowered pair is requireHostHeader/joinDuplicateHeaders; the rest fence
 * by name here, and unknown keys drop like Node drops them. */
export const HTTP_SERVER_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "IncomingMessage", "ServerResponse", "allowHalfOpen", "connectionsCheckingInterval",
  "headersTimeout", "highWaterMark", "insecureHTTPParser", "joinDuplicateHeaders",
  "keepAlive", "keepAliveInitialDelay", "keepAliveTimeout", "maxHeaderSize",
  "noDelay", "pauseOnConnect", "rejectNonStandardBodyWrites", "requestTimeout",
  "requireHostHeader", "uniqueHeaders",
]);

/** new http.Agent(options)'s documented keys (Node v24 — the Agent
 * constructor table plus the socket.connect() options it forwards into
 * each dial). The lowered set is keepAlive/keepAliveMsecs/maxSockets/
 * maxFreeSockets/timeout/port (+ scheduling, dropped: no free pool
 * exists); the rest fence by name and unknown keys drop like Node. */
export const AGENT_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "family", "hints", "host", "keepAliveInitialDelay", "localAddress",
  "localPort", "lookup", "maxTotalSockets", "noDelay", "path",
]);

/** https.request adds tls.connect's client-side TLS knobs. */
export const HTTPS_CLIENT_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  ...HTTP_CLIENT_DOCUMENTED_OPTIONS,
  "ca", "cert", "checkServerIdentity", "ciphers", "clientCertEngine", "crl",
  "dhparam", "ecdhCurve", "highWaterMark", "honorCipherOrder", "key",
  "maxVersion", "minVersion", "passphrase", "pfx", "privateKeyEngine",
  "privateKeyIdentifier", "rejectUnauthorized", "secureOptions",
  "secureProtocol", "servername", "session", "sessionIdContext",
  "sessionTimeout", "sigalgs", "ticketKeys",
]);

/** tls.createServer / tls.createSecureContext / https.createServer /
 * http2.createSecureServer's documented TLS-side option keys (Node v24 —
 * tls.createSecureContext + tls.createServer + net.createServer). */
export const TLS_SERVER_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "ALPNProtocols", "ALPNCallback", "SNICallback", "allowHalfOpen", "ca",
  "cert", "ciphers", "clientCertEngine", "crl", "dhparam", "ecdhCurve",
  "enableTrace", "handshakeTimeout", "highWaterMark", "honorCipherOrder",
  "keepAlive", "keepAliveInitialDelay", "key", "maxVersion", "minVersion",
  "noDelay", "passphrase", "pauseOnConnect", "pfx", "privateKeyEngine",
  "privateKeyIdentifier", "pskCallback", "pskIdentityHint",
  "rejectUnauthorized", "requestCert", "requestOCSP", "secureContext",
  "secureOptions", "secureProtocol", "sessionIdContext", "sessionTimeout",
  "sigalgs", "ticketKeys",
]);

/** http2.createSecureServer's documented keys: the h2 knobs on top of the
 * TLS server set. */
export const HTTP2_SECURE_SERVER_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  ...TLS_SERVER_DOCUMENTED_OPTIONS,
  "allowHTTP1", "maxDeflateDynamicTableSize", "maxSettings",
  "maxSessionMemory", "maxHeaderListPairs", "maxOutstandingPings",
  "maxSendHeaderBlockLength", "origins", "paddingStrategy",
  "peerMaxConcurrentStreams", "remoteCustomSettings", "selectPadding",
  "settings", "streamResetBurst", "streamResetRate",
  "unknownProtocolTimeout",
]);

/** fs.watch's documented option keys. */
export const FS_WATCH_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "persistent", "recursive", "encoding", "signal",
]);

/** fs.readdirSync's documented option keys. */
export const FS_READDIR_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "encoding", "withFileTypes", "recursive",
]);

/** fs.writeFileSync's documented option keys. */
export const FS_WRITE_FILE_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "encoding", "mode", "flag", "flush", "signal",
]);

/** dns.lookup's documented option keys. */
export const DNS_LOOKUP_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "family", "hints", "all", "order", "verbatim",
]);

/** querystring.parse's documented option keys (Node v24). */
export const QS_PARSE_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "maxKeys", "decodeURIComponent",
]);

/** querystring.stringify's documented option keys (Node v24). */
export const QS_STRINGIFY_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "encodeURIComponent",
]);

/** readline.createInterface's documented option keys. */
export const READLINE_DOCUMENTED_OPTIONS: ReadonlySet<string> = new Set([
  "input", "output", "completer", "terminal", "history", "historySize",
  "removeHistoryDuplicates", "prompt", "crlfDelay", "escapeCodeTimeout",
  "tabSize", "signal",
]);
