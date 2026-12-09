/* lowerServerProperty: the server-surface property reads
 * (req.url/method/statusCode/socket/headers, res.headersSent,
 * socket.remoteAddress, request.destroyed, the composed
 * `server.address().port`, ...). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import {
  arrayOf,
  BOOL,
  DYN,
  F64,
  HTTP2SESSION_T,
  HTTP2STREAM_T,
  HTTPCLIENTREQ_T,
  HTTPREQ_T,
  HTTPRES_T,
  IrExpr,
  IrLibFn,
  IrType,
  NETSERVER_T,
  NETSOCKET_T,
  NULL_T,
  STRING,
} from "../../../ir/nodes.js";
import { headersSnapshotHelper } from "./h2-session.js";
import { isHttpReqHeaders } from "./http-req.js";
import { boolLit, handleReceiver } from "./shared.js";

/** The composed `server.address().port` read — the crypto
 * randomBytes(n).toString(enc) precedent: the AddressInfo record between
 * the two reads never materializes; the runtime answers the bound port
 * directly. Null for every other property shape. */
export function lowerServerProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (expr.questionDotToken) return null;
  const loc = locOf(expr);
  // req.url / req.method — always-present strings on server requests;
  // req.headers.NAME — the `string | undefined` union (envGet's type).
  const recvKind = L.mapTypeOf(L.typeOf(expr.expression))?.kind;
  if (recvKind === "httpReq" && L.isStdlibMember(expr)) {
    const name = expr.name.text;
    if (name === "url" || name === "method") {
      const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
      const fn: IrLibFn = name === "url" ? "http.reqUrl" : "http.reqMethod";
      return { kind: "libCall", fn, args: [receiver], type: STRING, loc };
    }
    if (name === "statusCode") {
      // `number | undefined` — a real status on client responses, the
      // undefined arm on server requests (Node's IncomingMessage split).
      const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
      return { kind: "libCall", fn: "http.reqStatusCode", args: [receiver], type: L.withUndefinedArm(F64), loc };
    }
    if (name === "socket") {
      const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
      return { kind: "libCall", fn: "http.reqSocket", args: [receiver], type: NETSOCKET_T, loc };
    }
    if (name === "httpVersion") {
      const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
      return { kind: "libCall", fn: "http.reqHttpVersion", args: [receiver], type: STRING, loc };
    }
    if (name === "httpVersionMajor" || name === "httpVersionMinor") {
      const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
      const fn: IrLibFn = name === "httpVersionMajor" ? "http.reqHttpVersionMajor" : "http.reqHttpVersionMinor";
      return { kind: "libCall", fn, args: [receiver], type: F64, loc };
    }
    if (name === "aborted" || name === "complete") {
      // The compat pair's flags (Http2ServerRequest); an http/1 request
      // answers aborted: false and complete-once-ended the same way.
      const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
      const fn: IrLibFn = name === "aborted" ? "http.reqAborted" : "http.reqComplete";
      return { kind: "libCall", fn, args: [receiver], type: BOOL, loc };
    }
    if (name === "rawHeaders") {
      // [name, value, name, value, ...] in arrival order, names in their
      // ORIGINAL case — Node's shape; a fresh string[] per read.
      const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
      return { kind: "libCall", fn: "http.reqRawHeaders", args: [receiver], type: arrayOf(STRING), loc };
    }
    if (name === "statusMessage") {
      // `string | undefined` — the reason phrase on client responses (""
      // when the status line carried none), undefined on server requests
      // (the statusCode split).
      const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
      return { kind: "libCall", fn: "http.reqStatusMessage", args: [receiver], type: L.envValueType(), loc };
    }
    if (name === "stream" || name === "session") {
      // Http2ServerRequest's h2-only members. On the allowHTTP1 lowering
      // every connection is HTTP/1.1, where Node answers undefined for
      // both — the CALL forms lower in calls/call-inner.ts (guarded ?. no-ops,
      // unguarded throws Node's exact TypeError); a bare read in any
      // other position has no undefined-typed value form here, so the
      // fence names the compiling shapes.
      L.noLowering(
        `reading '${name}' (an HTTP/2-only member) from a request`,
        expr,
        "the allowHTTP1 lowering serves every connection as HTTP/1.1, where Node answers undefined — method calls compile (req.stream?.on(...) no-ops; unguarded req.stream.on(...) throws Node's TypeError); other reads have no lowering",
      );
    }
    if (name === "headers") {
      // `req.headers` as a VALUE — the `{ ...req.headers }` spread and
      // record flows: a fresh snapshot record per read (Node's spread
      // copies too; the per-name READS keep their direct lowerings).
      const mapped = L.mapTypeOf(L.typeOf(expr));
      if (mapped?.kind === "record") {
        const helper = headersSnapshotHelper(L, mapped.shapeId, loc);
        if (helper !== null) {
          const receiver = handleReceiver(L, expr.expression, HTTPREQ_T);
          return { kind: "call", callee: helper, args: [receiver], type: mapped, loc };
        }
      }
      L.unsupported(
        "SC1090",
        expr,
        "req.headers as a value of this type (read one header: req.headers.name or req.headers[name])",
      );
    }
  }
  if (recvKind === "httpRes" && L.isStdlibMember(expr) && expr.name.text === "stream") {
    L.noLowering(
      "reading 'stream' (an HTTP/2-only member) from a response",
      expr,
      "the allowHTTP1 lowering serves every connection as HTTP/1.1, where Node answers undefined — guard method calls with '?.' or drop the use",
    );
  }
  if (recvKind === "netSocket" && expr.name.text === "encrypted") {
    // `boolean | undefined` — Node types `encrypted` on TLSSocket only
    // (true from construction); reading it off a plain socket answers
    // undefined. The @types/node idiom reaches it through a cast
    // (`socket as net.Socket & { encrypted?: boolean }` — proxy.ts's
    // isEncrypted), so the member's declaration is USER code and the
    // stdlib-provenance check deliberately does not apply: the receiver
    // KIND is a real socket either way, and `encrypted` on a socket has
    // exactly one meaning.
    const receiver = handleReceiver(L, expr.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "net.sockEncrypted", args: [receiver], type: L.withUndefinedArm(BOOL), loc };
  }
  if (recvKind === "netSocket" && expr.name.text === "authorized") {
    // TLSSocket.authorized — Node's verify verdict (false on plain
    // sockets, servers without requestCert, and unverified clients).
    // Like `encrypted`, no stdlib-provenance gate: the member has exactly
    // one meaning on a socket-kind receiver.
    const receiver = handleReceiver(L, expr.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "tls.sockAuthorized", args: [receiver], type: BOOL, loc };
  }
  if (recvKind === "netSocket" && expr.name.text === "authorizationError") {
    // TLSSocket.authorizationError — the verify-failure CODE STRING
    // (DEPTH_ZERO_SELF_SIGNED_CERT, ...) or null when authorized/never
    // verified: Node's exact value shape (a string, not an Error).
    const receiver = handleReceiver(L, expr.expression, NETSOCKET_T);
    const type: IrType = { kind: "union", unionId: L.unions.intern([STRING, NULL_T]) };
    return { kind: "libCall", fn: "tls.sockAuthError", args: [receiver], type, loc };
  }
  if (recvKind === "netSocket" && L.isStdlibMember(expr) && expr.name.text === "destroyed") {
    // true once the fd is gone (destroy() or full close) — Node's flag,
    // the proxy's re-entrant teardown guard.
    const receiver = handleReceiver(L, expr.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "net.sockDestroyed", args: [receiver], type: BOOL, loc };
  }
  if (recvKind === "netSocket" && L.isStdlibMember(expr) && expr.name.text === "writable") {
    // Node's stream answer: the write half is open — no end() yet, no FIN
    // sent, fd alive (connecting sockets answer true; writes queue). The
    // proxy's "may I still answer 502" guard.
    const receiver = handleReceiver(L, expr.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "net.sockWritable", args: [receiver], type: BOOL, loc };
  }
  if (recvKind === "netSocket" && L.isStdlibMember(expr) && expr.name.text === "bytesWritten") {
    // Every byte the write paths accepted (buffered included — Node
    // counts those too; plaintext on TLS sockets).
    const receiver = handleReceiver(L, expr.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "net.sockBytesWritten", args: [receiver], type: F64, loc };
  }
  if (recvKind === "netSocket" && L.isStdlibMember(expr) && expr.name.text === "readable") {
    // true until the read half is done (peer FIN / destroy).
    const receiver = handleReceiver(L, expr.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "net.sockReadable", args: [receiver], type: BOOL, loc };
  }
  if (recvKind === "netSocket" && L.isStdlibMember(expr) && expr.name.text === "remoteAddress") {
    // `string | undefined` — Node's read-time caching: a value read while
    // connected survives destroy; never-read sockets answer undefined
    // after close.
    const receiver = handleReceiver(L, expr.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "net.sockRemoteAddress", args: [receiver], type: L.envValueType(), loc };
  }
  if (recvKind === "httpClientReq" && L.isStdlibMember(expr) && expr.name.text === "destroyed") {
    const receiver = handleReceiver(L, expr.expression, HTTPCLIENTREQ_T);
    return { kind: "libCall", fn: "http.clientDestroyed", args: [receiver], type: BOOL, loc };
  }
  if (isHttpReqHeaders(L, expr.expression)) {
    const receiver = handleReceiver(L, (expr.expression as ts.PropertyAccessExpression).expression, HTTPREQ_T);
    const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc };
    return { kind: "libCall", fn: "http.reqHeader", args: [receiver, key], type: L.envValueType(), loc };
  }
  if (recvKind === "httpRes" && L.isStdlibMember(expr) && expr.name.text === "headersSent") {
    const receiver = handleReceiver(L, expr.expression, HTTPRES_T);
    return { kind: "libCall", fn: "http.resHeadersSent", args: [receiver], type: BOOL, loc };
  }
  if (recvKind === "httpRes" && L.isStdlibMember(expr) && expr.name.text === "statusCode") {
    // 200 until assigned — Node's fresh-response default; the assignment
    // twin lives in lowerHttpResPropertyAssignment.
    const receiver = handleReceiver(L, expr.expression, HTTPRES_T);
    return { kind: "libCall", fn: "http.resStatusGet", args: [receiver], type: F64, loc };
  }
  if (recvKind === "httpRes" && L.isStdlibMember(expr) && expr.name.text === "statusMessage") {
    // The assigned reason phrase, or the current status code's default
    // when none was set (Node answers undefined until the head goes out
    // — divergence: this surface is string-typed, the checker's shape).
    const receiver = handleReceiver(L, expr.expression, HTTPRES_T);
    return { kind: "libCall", fn: "http.resStatusMsgGet", args: [receiver], type: STRING, loc };
  }
  if (recvKind === "http2Session" && L.isStdlibMember(expr)) {
    const m = expr.name.text;
    const recv = () => handleReceiver(L, expr.expression, HTTP2SESSION_T);
    if (m === "closed") return { kind: "libCall", fn: "http2.sessionClosed", args: [recv()], type: BOOL, loc };
    if (m === "destroyed") return { kind: "libCall", fn: "http2.sessionDestroyed", args: [recv()], type: BOOL, loc };
    if (m === "encrypted") return { kind: "libCall", fn: "http2.sessionEncrypted", args: [recv()], type: BOOL, loc };
    if (m === "type") return { kind: "libCall", fn: "http2.sessionType", args: [recv()], type: F64, loc };
    if (m === "alpnProtocol") return { kind: "libCall", fn: "http2.sessionAlpn", args: [recv()], type: STRING, loc };
    if (m === "socket") return { kind: "libCall", fn: "http2.sessionSocket", args: [recv()], type: NETSOCKET_T, loc };
    if (m === "pendingSettingsAck") return { kind: "libCall", fn: "http2.sessionPendingSettingsAck", args: [recv()], type: BOOL, loc };
    if (m === "localSettings" || m === "remoteSettings") {
      // The settings record crosses as a dyn value (the d.ts types it
      // `any`): member reads ride the checked-dynamic keyed read.
      return {
        kind: "libCall", fn: "http2.sessionSettingsGet",
        args: [recv(), boolLit(m === "localSettings", loc)], type: DYN, loc,
      };
    }
  }
  if (recvKind === "http2Stream" && L.isStdlibMember(expr)) {
    const m = expr.name.text;
    const recv = () => handleReceiver(L, expr.expression, HTTP2STREAM_T);
    if (m === "id") return { kind: "libCall", fn: "http2.streamId", args: [recv()], type: F64, loc };
    if (m === "rstCode") return { kind: "libCall", fn: "http2.streamRstCode", args: [recv()], type: F64, loc };
    if (m === "destroyed") return { kind: "libCall", fn: "http2.streamDestroyed", args: [recv()], type: BOOL, loc };
    if (m === "closed") return { kind: "libCall", fn: "http2.streamClosed", args: [recv()], type: BOOL, loc };
    if (m === "aborted") return { kind: "libCall", fn: "http2.streamAborted", args: [recv()], type: BOOL, loc };
    if (m === "pending") return { kind: "libCall", fn: "http2.streamPending", args: [recv()], type: BOOL, loc };
    if (m === "session") return { kind: "libCall", fn: "http2.streamSession", args: [recv()], type: HTTP2SESSION_T, loc };
  }
  if (expr.name.text !== "port") return null;
  const recv = expr.expression;
  if (!ts.isCallExpression(recv) || recv.questionDotToken || recv.arguments.length !== 0) return null;
  if (!ts.isPropertyAccessExpression(recv.expression)) return null;
  const inner = recv.expression;
  if (inner.name.text !== "address" || inner.questionDotToken) return null;
  if (L.mapTypeOf(L.typeOf(inner.expression))?.kind !== "netServer") return null;
  if (!L.isStdlibMember(inner)) return null;
  const receiver = handleReceiver(L, inner.expression, NETSERVER_T);
  return { kind: "libCall", fn: "net.serverPort", args: [receiver], type: F64, loc };
}
