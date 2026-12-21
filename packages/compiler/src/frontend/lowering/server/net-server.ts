/* Method calls on netServer receivers (listen, close, address, on, ...),
 * the server.close override idiom, and the server-method dispatch over
 * every server-surface receiver kind. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { argGuard } from "../exprs/literal-arg.js";
import { builtinEventName } from "../events/builtin-names.js";
import { guardedEmitterCall } from "../events/shared.js";
import {
  DYN,
  F64,
  funcOf,
  HTTP2SESSION_T,
  IrExpr,
  IrLibFn,
  IrStmt,
  IrType,
  NETSERVER_T,
  NETSOCKET_T,
  STRING,
  SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import { h2HeadersCallbackAdapter } from "./h2-headers.js";
import { lowerH2SessionMethodCall, lowerH2StreamMethodCall } from "./h2-session.js";
import { lowerHttpClientMethodCall, lowerHttpReqMethodCall } from "./http-req.js";
import { lowerHttpResMethodCall } from "./http-res.js";
import { lowerRequestHandlerArg } from "./http-server.js";
import { lowerNetSocketMethodCall } from "./net-socket.js";
import {
  requireStatementPosition,
  ERROR_T,
  receiverReturningCall,
  lowerCallbackArg,
  boolLit,
  isAddressInfoRecord,
  handleReceiver,
} from "./shared.js";

/** `wrapper.close.bind(wrapper)` — the bound REAL close as a VALUE (the
 * portless close-proxy idiom, paired with the `wrapper.close = fn`
 * override assignment): a compiler-emitted closure over the server whose
 * invocation closes DIRECTLY (never through the override, so the
 * override body's `origClose(cb)` cannot recurse) and answers the server
 * (Node's chaining return). The bind argument must be the same server
 * binding as the method receiver — any other `this` would be a
 * different close. Null when the shape doesn't match (generic fences
 * name `.bind` otherwise). */
function lowerServerCloseBind(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (call.questionDotToken || access.questionDotToken) return null;
  if (access.name.text !== "bind") return null;
  const closeAccess = access.expression;
  if (!ts.isPropertyAccessExpression(closeAccess) || closeAccess.name.text !== "close") return null;
  if (L.mapTypeOf(L.typeOf(closeAccess.expression))?.kind !== "netServer") return null;
  if (!L.isStdlibMember(closeAccess)) return null;
  const loc = locOf(call);
  const recvNode = closeAccess.expression;
  const thisArg = call.arguments[0];
  if (
    call.arguments.length !== 1 ||
    !thisArg ||
    !ts.isIdentifier(recvNode) ||
    !ts.isIdentifier(thisArg) ||
    L.resolveValueSymbol(recvNode) !== L.resolveValueSymbol(thisArg)
  ) {
    L.noLowering(
      "close.bind with this argument shape",
      call,
      "the supported form is server.close.bind(server) — the same server binding on both sides",
    );
  }
  const server = L.lowerExpr(thisArg);
  const t = L.mapTypeOf(L.typeOf(call));
  const cbUnion = t?.kind === "func" && t.params.length === 1 ? t.params[0]! : null;
  const cbOk =
    cbUnion?.kind === "union" &&
    (() => {
      const def = L.unions.get(cbUnion.unionId);
      return (
        !!def &&
        def.arms.some((a) => a.kind === "func" && a.params.length <= 1 && a.ret.kind === "void") &&
        def.arms.some((a) => a.kind === "undefinedT")
      );
    })();
  // Both type worlds pass: @types/node spells (callback?: (err?: Error)
  // => void) => Server; the shipped fallback (callback?: () => void) =>
  // void — the emitted adapter follows the mapped shape either way.
  if (!t || t.kind !== "func" || !cbOk || (t.ret.kind !== "netServer" && t.ret.kind !== "void")) {
    L.noLowering(
      "close.bind with this signature",
      call,
      "the bound close is (callback?: (err?: Error) => void) => Server",
    );
  }
  return { kind: "libCall", fn: "net.serverCloseBind", args: [server], type: t, loc };
}

/** `wrapper.close = fn` (the close-override assignment — stmts/expr-statement.ts
 * routes property-assignment statements here before its generic fence):
 * the function value MOVES into the server's override slot behind an
 * emitted zero-arg wrapper; server.close() runs it instead of closing,
 * and the override reaches the real close through its bound origClose.
 * Null when the target isn't a net.Server close member. */
export function lowerServerCloseOverrideAssignment(L: Lowerer, left: ts.Expression,
  right: ts.Expression, loc: SrcLoc,): IrStmt | null {
  if (!ts.isPropertyAccessExpression(left) || left.questionDotToken) return null;
  if (left.name.text !== "close") return null;
  if (L.mapTypeOf(L.typeOf(left.expression))?.kind !== "netServer") return null;
  const server = L.lowerExpr(left.expression);
  const value = L.lowerExpr(right);
  const t = value.type;
  const cbUnion = t.kind === "func" && t.params.length === 1 ? t.params[0]! : null;
  const shapeOk =
    cbUnion?.kind === "union" &&
    (t.kind === "func" && (t.ret.kind === "netServer" || t.ret.kind === "void")) &&
    (() => {
      const def = L.unions.get(cbUnion.unionId);
      return (
        !!def &&
        def.arms.some((a) => a.kind === "func" && a.params.length <= 1 && a.ret.kind === "void") &&
        def.arms.some((a) => a.kind === "undefinedT")
      );
    })();
  if (!shapeOk) {
    L.noLowering(
      "assigning this value to server.close",
      right,
      "the override must be a (callback?: (err?: Error) => void) => Server function",
    );
  }
  return {
    kind: "exprStmt",
    expr: { kind: "libCall", fn: "net.serverSetCloseOverride", args: [server, value], type: VOID, loc },
    loc,
  };
}

/** Method calls on net.Server receivers: listen(port[, cb]), close([cb]),
 * on/once("connection" | "error" | "close", cb). address() alone fences
 * toward the composed address().port read. Null for other receivers. */
function lowerNetServerMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "netServer") return null;
  if (!L.isStdlibMember(access)) return null;
  const name = access.name.text;
  const loc = locOf(call);
  const args = call.arguments;
  if (name === "listen") {
    if (args.length < 1 || args.length > 3) {
      L.noLowering(
        `listen with ${args.length} arguments`,
        call,
        "the supported form is listen(port[, host][, callback]) — port 0 binds an ephemeral port",
      );
    }
    // Node answers the server (`return this` chaining — `const s =
    // http.createServer(...).listen(0)`, `server.listen(0).address()`):
    // statement position keeps the plain void call; a consumed result
    // rides the interned receiver-returning helper.
    const listenResult = (fn: IrLibFn, callArgs: IrExpr[]): IrExpr => {
      if (ts.isExpressionStatement(call.parent)) {
        return { kind: "libCall", fn, args: callArgs, type: VOID, loc };
      }
      return receiverReturningCall(L, fn, callArgs, NETSERVER_T, loc);
    };
    const receiver = handleReceiver(L, access.expression, NETSERVER_T);
    // The options-object form — listen({ port, host?, ipv6Only? }[, cb]),
    // the portless listenOnProxyInterface shape: host binds that ONE
    // address (an IP literal — the runtime has no resolver here; absent
    // = Node's host-less dual-stack any), ipv6Only sets IPV6_V6ONLY
    // (truthiness, like Node's option handling — `boolean | undefined`
    // flows). Every other key fences by name.
    if (ts.isObjectLiteralExpression(args[0]!)) {
      let port: IrExpr | null = null;
      let host: IrExpr | null = null;
      let v6only: IrExpr | null = null;
      for (const prop of (args[0] as ts.ObjectLiteralExpression).properties) {
        let initializer: ts.Expression | null;
        if (ts.isPropertyAssignment(prop) &&
            (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
          initializer = prop.initializer;
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          initializer = null;
        } else {
          L.noLowering(
            "listen options with computed keys or spreads",
            prop,
            "each option must be a plain `name: value` (or shorthand) entry with a literal key",
          );
        }
        const key = (prop.name as ts.Identifier | ts.StringLiteral).text;
        if (key === "port") {
          port = initializer !== null
            ? L.lowerExpr(initializer)
            : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
          if (port.type.kind !== "f64") {
            L.noLowering(`a listen 'port' option of '${L.fmt(port.type)}' values`, prop, "the port is a number here");
          }
        } else if (key === "host") {
          host = initializer !== null
            ? L.lowerExpr(initializer)
            : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
          if (host.type.kind !== "string") {
            L.noLowering(`a listen 'host' option of '${L.fmt(host.type)}' values`, prop, "the host is an IP string here");
          }
        } else if (key === "ipv6Only") {
          if (initializer !== null) {
            v6only = L.lowerCondition(initializer); /* truthiness: `boolean | undefined` flows */
          } else {
            const v = L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
            if (v.type.kind !== "bool") {
              L.noLowering(
                `a listen 'ipv6Only' option of '${L.fmt(v.type)}' values`,
                prop,
                "spell the option out (ipv6Only: value) so non-boolean values can narrow",
              );
            }
            v6only = v;
          }
        } else if (key === "signal" && ts.isPropertyAssignment(prop) &&
                   isJsSourceFile(call.getSourceFile())) {
          // A provably-non-AbortSignal signal (the invalid-input probes:
          // strings, numbers, plain records) throws Node's
          // validateAbortSignal ladder; plausible signal values keep the
          // fence — abort-driven close has no lowering yet.
          const raw = L.lowerExpr(prop.initializer);
          const provablyNot = raw.type.kind === "string" || raw.type.kind === "f64" ||
            raw.type.kind === "bool" || raw.type.kind === "record" || raw.type.kind === "array";
          if (provablyNot && L.dynConvertible(raw.type)) {
            return {
              kind: "libCall",
              fn: "error.propTypeThrow",
              args: [
                { kind: "strLit", value: "options.signal", type: STRING, loc },
                { kind: "strLit", value: "an instance of AbortSignal", type: STRING, loc },
                { kind: "dynFrom", value: raw, type: DYN, loc },
              ],
              type: ts.isExpressionStatement(call.parent) ? VOID : NETSERVER_T,
              loc,
            };
          }
          L.noLowering(
            `listen option 'signal'`,
            prop,
            "abort-driven close has no lowering yet — port, host, and ipv6Only are the supported listen options",
          );
        } else {
          L.noLowering(
            `listen option '${key}'`,
            prop,
            "port, host, and ipv6Only are the supported listen options",
          );
        }
      }
      if (port === null) {
        L.noLowering(
          "listen options without a port",
          args[0]!,
          "the supported options object is { port, host?, ipv6Only? } — port 0 binds an ephemeral port",
        );
      }
      host ??= { kind: "strLit", value: "", type: STRING, loc }; /* "" = the dual-stack any default */
      v6only ??= boolLit(false, loc);
      if (args.length === 1) {
        return listenResult("net.listenOpts", [receiver, port, host, v6only]);
      }
      // The callback may be an OPTIONAL binding — `(() => void) |
      // undefined`, portless's listenOnProxyInterface pass-through: the
      // emitter unwraps the union (the SNICallback conditional-spread
      // pattern) and the runtime takes NULL for the undefined arm. A
      // checked-dynamic callback (a JS wrapper value) adapts through the
      // dynCheck function boundary.
      let cbV = L.lowerExpr(args[1]!);
      if (cbV.type.kind === "dyn") {
        cbV = { kind: "dynCheck", value: cbV, type: funcOf([], VOID), loc };
      }
      const cbFuncOk = (t: IrType): boolean =>
        t.kind === "func" && t.params.length === 0 && t.ret.kind === "void";
      const cbOk =
        cbFuncOk(cbV.type) ||
        (cbV.type.kind === "union" &&
          (() => {
            const def = L.unions.get((cbV.type as IrType & { kind: "union" }).unionId);
            return (
              !!def &&
              def.arms.length === 2 &&
              def.arms.some(cbFuncOk) &&
              def.arms.some((a) => a.kind === "undefinedT")
            );
          })());
      if (!cbOk) {
        L.unsupported(
          "SC1090",
          args[1]!,
          `listen callbacks of type '${L.fmt(cbV.type)}' (use () — an optional \`(() => void) | undefined\` binding also flows)`,
        );
      }
      return listenResult("net.listenOptsCb", [receiver, port, host, v6only, cbV]);
    }
    const port = L.lowerExprExpecting(args[0]!, F64);
    // The optional middle host — listen(port, '127.0.0.1'[, cb]): a
    // string-typed second argument is the bind address (the net.connect
    // disambiguation), routed through the options-form entry.
    let hostNode: ts.Expression | undefined;
    let cbNode: ts.Expression | undefined;
    if (args.length === 2) {
      if (L.mapTypeOf(L.typeOf(args[1]!))?.kind === "string") hostNode = args[1];
      else cbNode = args[1];
    } else if (args.length === 3) {
      hostNode = args[1];
      cbNode = args[2];
    }
    if (hostNode !== undefined) {
      const host = L.lowerExprExpecting(hostNode, STRING);
      const v6only = boolLit(false, loc);
      if (!cbNode) return listenResult("net.listenOpts", [receiver, port, host, v6only]);
      const { cb } = lowerCallbackArg(L, cbNode, "listen callbacks", 0, () => false, "use ()", []);
      return listenResult("net.listenOptsCb", [receiver, port, host, v6only, cb]);
    }
    if (!cbNode) {
      return listenResult("net.listen", [receiver, port]);
    }
    const { cb } = lowerCallbackArg(L, cbNode, "listen callbacks", 0, () => false, "use ()", []);
    return listenResult("net.listenCb", [receiver, port, cb]);
  }
  if (name === "close") {
    requireStatementPosition(L, call, "server.close(...)");
    if (args.length > 1) {
      L.noLowering(`close with ${args.length} arguments`, call, "the supported form is close([callback])");
    }
    const receiver = handleReceiver(L, access.expression, NETSERVER_T);
    if (args.length === 0) {
      return { kind: "libCall", fn: "net.serverClose", args: [receiver], type: VOID, loc };
    }
    const { cb } = lowerCallbackArg(L, args[0]!, "close callbacks", 0, () => false, "use ()", []);
    return { kind: "libCall", fn: "net.serverCloseCb", args: [receiver, cb], type: VOID, loc };
  }
  if ((name === "on" || name === "once" || name === "addListener") && args.length === 2) {
    requireStatementPosition(L, call, `server.${name}(...)`);
    const once = boolLit(name === "once", loc);
    const evT = L.typeOf(args[0]!);
    const event = evT.isStringLiteralType() ? evT.value : null;
    const named = builtinEventName(L, args[0]!, event, 1, "a server event name");
    const receiver = handleReceiver(L, access.expression, NETSERVER_T);
    if (event === "connection" || event === "secureConnection") {
      // 'secureConnection' rides the same list: a TLS server's
      // 'connection' listeners are DEFERRED to handshake completion
      // (scr_net_server_defer_connections), which IS Node's
      // secureConnection timing; on a plain net server the name would
      // never fire in Node either — the runtime entry gates on the
      // deferral flag so the split stays exact.
      const { cb } = lowerCallbackArg(
        L, args[1]!, `${event} listeners`, 1,
        (p) => p.kind === "netSocket",
        "use (socket) or ()",
        [NETSOCKET_T],
      );
      const fn: IrLibFn = event === "connection" ? "net.serverOnConnection" : "net.serverOnSecureConnection";
      return named({ kind: "libCall", fn, args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "error") {
      const { cb } = lowerCallbackArg(
        L, args[1]!, "error listeners", 1,
        (p) => p.kind === "object" && p.className === "%Error",
        "use (err) or ()",
        [ERROR_T],
      );
      return named({ kind: "libCall", fn: "net.serverOnError", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "close") {
      const { cb } = lowerCallbackArg(L, args[1]!, "close listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "net.serverOnClose", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "listening") {
      // The deferred bind emit — listen(port, cb)'s event twin: fires
      // once after a successful listen; late registrations on an
      // already-listening server never fire (Node's once-per-listen).
      const { cb } = lowerCallbackArg(L, args[1]!, "listening listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "net.serverOnListening", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "request") {
      // The 'request' event — http.createServer(handler)'s event twin, and
      // the way an http2 allowHTTP1 server (created handler-less) gets its
      // handler. Same (req, res) shapes as the createServer callback; on a
      // server with no HTTP parser (net.createServer) the registration is
      // Node-honest dead weight: the event never fires there either.
      const cb = lowerRequestHandlerArg(L, args[1]!);
      return named({ kind: "libCall", fn: "http.serverOnRequest", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "stream") {
      // The h2c server's request event: (stream, headers, flags). The
      // adapter builds the headers record from the pairs the runtime
      // hands over. Dead weight on a non-h2 server (never fires).
      const cb = h2HeadersCallbackAdapter(L, args[1]!, "stream listeners", "http2Stream", false, loc);
      return named({ kind: "libCall", fn: "http2.serverOnStream", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "session") {
      // The h2c server's per-connection session event: (session). The
      // result is voidized; the handle passes by reference.
      const { cb } = lowerCallbackArg(
        L, args[1]!, "session listeners", 1,
        (p) => p.kind === "http2Session",
        "use (session) or ()",
        [HTTP2SESSION_T],
      );
      return named({ kind: "libCall", fn: "http2.serverOnSession", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "connect") {
      // HTTP CONNECT — the tunneling handover: (req, socket, head), fired
      // INSTEAD of 'request' for CONNECT-method requests (the 'upgrade'
      // machinery's twin; no listener destroys the socket, Node's
      // default). Under the allowHTTP1 lowering the h2 compat server's
      // 'connect' only ever fires for HTTP/1.1 CONNECT, so the second
      // argument is ALWAYS the raw socket — a listener typing it
      // `Http2ServerResponse | net.Socket` (portless's RFC 8441 handler)
      // takes the union with the socket wrapped at its arm; `instanceof
      // net.Socket` narrows it (always true at runtime here, exactly like
      // Node's allowHTTP1 HTTP/1.1 arm).
      const cb = L.lowerExpr(args[1]!);
      if (cb.type.kind !== "func" || cb.type.params.length > 3) {
        L.unsupported(
          "SC1090",
          args[1]!,
          "connect listeners with more than three parameters (use (req, socket, head))",
        );
      }
      if (cb.type.ret.kind !== "void") {
        L.unsupported(
          "SC1090",
          args[1]!,
          "connect listeners returning a value (make the callback body a block)",
        );
      }
      const [p0, p1, p2] = cb.type.params;
      const sockParamOk = (t: IrType): boolean => {
        if (t.kind === "netSocket") return true;
        if (t.kind !== "union") return false;
        const def = L.unions.get(t.unionId);
        return !!def && def.arms.some((a) => a.kind === "netSocket");
      };
      if (
        (p0 !== undefined && p0.kind !== "httpReq") ||
        (p1 !== undefined && !sockParamOk(p1)) ||
        (p2 !== undefined && !(p2.kind === "bytes" && p2.elem === "u8"))
      ) {
        L.unsupported(
          "SC1090",
          args[1]!,
          "connect listeners whose parameters are not (req: IncomingMessage, socket: Socket — or a union carrying the Socket arm, the h2 compat shape, head: Buffer)",
        );
      }
      return named({ kind: "libCall", fn: "http.serverOnConnect", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "upgrade") {
      // The WebSocket handover: (req, socket, head) — Node fires it
      // INSTEAD of 'request' for Connection: upgrade requests, hands the
      // socket over raw with the bytes read past the head, and destroys
      // the socket when no listener exists. Registration works on every
      // server kind (a parserless net server never fires it, like Node).
      const cb = L.lowerExpr(args[1]!);
      if (cb.type.kind !== "func" || cb.type.params.length > 3) {
        L.unsupported(
          "SC1090",
          args[1]!,
          "upgrade listeners with more than three parameters (use (req, socket, head))",
        );
      }
      if (cb.type.ret.kind !== "void") {
        L.unsupported(
          "SC1090",
          args[1]!,
          "upgrade listeners returning a value (make the callback body a block)",
        );
      }
      const [p0, p1, p2] = cb.type.params;
      if (
        (p0 !== undefined && p0.kind !== "httpReq") ||
        (p1 !== undefined && p1.kind !== "netSocket") ||
        (p2 !== undefined && !(p2.kind === "bytes" && p2.elem === "u8"))
      ) {
        L.unsupported(
          "SC1090",
          args[1]!,
          "upgrade listeners whose parameters are not (req: IncomingMessage, socket: Socket, head: Buffer)",
        );
      }
      return named({ kind: "libCall", fn: "http.serverOnUpgrade", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "sessionError") {
      // 'sessionError' is an HTTP/2 SESSION event — the allowHTTP1
      // lowering serves every connection as HTTP/1.1, so no session ever
      // exists and the event NEVER fires (SEMANTICS.md divergence 57).
      // The registration is honest dead weight: the callback is built and
      // released, never called — so its parameters need no checking
      // beyond the closure shape.
      const cb = L.lowerExpr(args[1]!);
      if (cb.type.kind !== "func" || cb.type.ret.kind !== "void") {
        L.unsupported(
          "SC1090",
          args[1]!,
          "sessionError listeners returning a value (make the callback body a block)",
        );
      }
      return named({ kind: "libCall", fn: "http2.serverOnSessionError", args: [receiver, cb], type: VOID, loc });
    }
    L.noLowering(
      `server.${name}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
      args[0]!,
      '"connection", "request", "stream", "session", "upgrade", "connect", "error", "close", "listening", and "sessionError" are the supported server events (as literals)',
    );
  }
  if (name === "emit") {
    // The demux route: emit("connection", socket) hands an accepted
    // socket to ANOTHER server (portless's first-byte TLS peek). Only
    // the literal "connection" form lowers; Node's boolean result is
    // dropped (statement position required).
    requireStatementPosition(L, call, "server.emit(...)");
    const evT = args.length >= 1 ? L.typeOf(args[0]!) : null;
    const event = evT?.isStringLiteralType() ? evT.value : null;
    if (event !== "connection" || args.length !== 2) {
      L.noLowering(
        `server.emit(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
        call,
        'emit("connection", socket) is the supported emit form (the demux route)',
      );
    }
    // A held name other than "connection" stops, whatever it is: a listener
    // the program filed under it (builtin-names.ts lowers none) would run.
    const guard = argGuard(L, args[0]!, ["connection"], "a server event name");
    const receiver = handleReceiver(L, access.expression, NETSERVER_T);
    const sock = L.lowerExpr(args[1]!);
    if (sock.type.kind !== "netSocket") {
      L.noLowering(
        `emit("connection", …) with a '${L.fmt(sock.type)}' argument`,
        args[1]!,
        "the second argument must be a net socket",
      );
    }
    return guardedEmitterCall(L, guard, { kind: "libCall", fn: "net.serverEmitConnection", args: [receiver, sock], type: VOID, loc }, call);
  }
  if (name === "address") {
    // The full AddressInfo record (the dgram.address materialization).
    // The composed `server.address().port` read already lowered through
    // the property path; this is the record-valued remainder (`const a =
    // server.address()` — the listen-callback shape).
    if (args.length !== 0) {
      L.noLowering(`address with ${args.length} arguments`, call, "address() takes no arguments");
    }
    const result = L.mapTypeOf(L.typeOf(call));
    if (!result || !isAddressInfoRecord(L, result)) {
      L.noLowering(
        "address() where the result is not the {address, family, port} record",
        call,
        "the AddressInfo shape is the supported result",
      );
    }
    const receiver = handleReceiver(L, access.expression, NETSERVER_T);
    return { kind: "libCall", fn: "net.serverAddress", args: [receiver], type: result, loc };
  }
  L.noLowering(
    `Server.${name}`,
    call,
    "listen, close, address().port, emit(\"connection\", socket), and on/once of connection/request/upgrade/error/close/listening/sessionError are the supported Server members",
    L.checker.getSymbolAtLocation(access.name),
  );
}

/** The method-call dispatch for both server-surface receiver kinds — one
 * entry in calls/call-method.ts's intrinsic chain (the lowerChildMethodCall
 * slot). Null when the receiver is neither. */
export function lowerServerMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (call.questionDotToken || access.questionDotToken) return null;
  return (
    lowerServerCloseBind(L, call, access) ??
    lowerNetServerMethodCall(L, call, access) ??
    lowerNetSocketMethodCall(L, call, access) ??
    lowerH2SessionMethodCall(L, call, access) ??
    lowerH2StreamMethodCall(L, call, access) ??
    lowerHttpReqMethodCall(L, call, access) ??
    lowerHttpResMethodCall(L, call, access) ??
    lowerHttpClientMethodCall(L, call, access)
  );
}
