/* Request-side receivers: method calls on client requests and incoming
 * messages, `req.headers[...]` reads, the h2-only stream/session call
 * shape, and `x instanceof net.Socket` over a socket union. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { builtinEventName } from "../events/builtin-names.js";
import { BOOL, DYN, HTTPREQ_T, IrExpr, IrLibFn, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";
import {
  NARROW_DATA_HINT,
  requireStatementPosition,
  ERROR_T,
  lowerCallbackArg,
  boolLit,
  handleReceiver,
} from "./shared.js";

/** Method calls on ClientRequest receivers: write/end/destroy and
 * on/once("response" | "error" | "timeout" | "close"). Null for other
 * receivers. */
export function lowerHttpClientMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "httpClientReq") return null;
  if (!L.isStdlibMember(access)) return null;
  const name = access.name.text;
  const loc = locOf(call);
  const args = call.arguments;
  if (name === "write" || name === "end") {
    requireStatementPosition(L, call, `request.${name}(...)`);
    const minArgs = name === "write" ? 1 : 0;
    if (args.length < minArgs || args.length > 1) {
      L.noLowering(
        `${name} with ${args.length} arguments`,
        call,
        name === "write" ? "the supported form is write(data)" : "the supported forms are end() and end(data)",
      );
    }
    const receiver = L.lowerExpr(access.expression);
    if (args.length === 0) {
      return { kind: "libCall", fn: "http.clientEnd", args: [receiver], type: VOID, loc };
    }
    const data = L.lowerExpr(args[0]!);
    if (data.type.kind === "string") {
      const fn: IrLibFn = name === "write" ? "http.clientWrite" : "http.clientEndStr";
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    if (data.type.kind === "dyn") {
      // An untyped JS payload — the net.sockWriteDyn story.
      const fn: IrLibFn = name === "write" ? "http.clientWriteDyn" : "http.clientEndDyn";
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    if (data.type.kind === "bytes" && data.type.elem === "u8") {
      const fn: IrLibFn = name === "write" ? "http.clientWriteBytes" : "http.clientEndBytes";
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    L.noLowering(`${name} of '${L.fmt(data.type)}' data`, args[0] ?? call, NARROW_DATA_HINT);
  }
  if (name === "destroy") {
    requireStatementPosition(L, call, "request.destroy()");
    if (args.length !== 0) {
      L.noLowering(`destroy with ${args.length} arguments`, call, "destroy() takes no arguments here");
    }
    const receiver = L.lowerExpr(access.expression);
    return { kind: "libCall", fn: "http.clientDestroy", args: [receiver], type: VOID, loc };
  }
  if ((name === "on" || name === "once" || name === "addListener") && args.length === 2) {
    requireStatementPosition(L, call, `request.${name}(...)`);
    const once = boolLit(name === "once", loc);
    const evT = L.typeOf(args[0]!);
    const event = evT.isStringLiteralType() ? evT.value : null;
    const named = builtinEventName(L, args[0]!, event, 1, "an http request event name");
    const receiver = L.lowerExpr(access.expression);
    if (event === "response") {
      const { cb } = lowerCallbackArg(
        L, args[1]!, "response listeners", 1,
        (p) => p.kind === "httpReq",
        "use (res) or ()",
        [HTTPREQ_T],
      );
      return named({ kind: "libCall", fn: "http.clientOnResponse", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "error") {
      const { cb } = lowerCallbackArg(
        L, args[1]!, "error listeners", 1,
        (p) => p.kind === "object" && p.className === "%Error",
        "use (err) or ()",
        [ERROR_T],
      );
      return named({ kind: "libCall", fn: "http.clientOnError", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "timeout" || event === "close") {
      const { cb } = lowerCallbackArg(L, args[1]!, `${event} listeners`, 0, () => false, "use ()", []);
      const fn: IrLibFn = event === "timeout" ? "http.clientOnTimeout" : "http.clientOnClose";
      return named({ kind: "libCall", fn, args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "upgrade") {
      // The client half of the WebSocket handover: a 101 response fires
      // (res, socket, head) INSTEAD of 'response'; no listener destroys
      // the connection, Node's default.
      const cb = L.lowerExpr(args[1]!);
      if (cb.type.kind !== "func" || cb.type.params.length > 3) {
        L.unsupported(
          "SC1090",
          args[1]!,
          "upgrade listeners with more than three parameters (use (res, socket, head))",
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
          "upgrade listeners whose parameters are not (res: IncomingMessage, socket: Socket, head: Buffer)",
        );
      }
      return named({ kind: "libCall", fn: "http.clientOnUpgrade", args: [receiver, cb, once], type: VOID, loc });
    }
    L.noLowering(
      `request.${name}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
      args[0]!,
      '"response", "upgrade", "error", "timeout", and "close" are the supported request events (as literals)',
    );
  }
  L.noLowering(
    `ClientRequest.${name}`,
    call,
    "write, end, destroy, destroyed, and on/once of response/error/timeout/close are the supported ClientRequest members",
    L.checker.getSymbolAtLocation(access.name),
  );
}

/** True when `node` is the h2-only stream/session CALL shape —
 * `req.stream.destroy()` / `req.session.m(...)` on an identifier
 * receiver mapped httpReq (the calls/call-early.ts streamUndefCall precedent's
 * predicate, shared): on this lowering the member is always undefined,
 * so the CALL always throws — a concise arrow over it (`() =>
 * req.stream.destroy()`) is a throw-only body whose declared return type
 * (ServerHttp2Stream, unmappable) must not decide the lambda's ABI.
 * lambdaSignature consults this and takes void, the `never` stance. */
export function isStreamUndefCallExpr(L: Lowerer, node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isPropertyAccessExpression(node.expression.expression) &&
    !node.expression.expression.questionDotToken &&
    !node.expression.questionDotToken &&
    (node.expression.expression.name.text === "stream" ||
      node.expression.expression.name.text === "session") &&
    ts.isIdentifier(node.expression.expression.expression) &&
    L.mapTypeOf(L.typeOf(node.expression.expression.expression))?.kind === "httpReq" &&
    L.isStdlibMember(node.expression.expression)
  );
}

/** `x instanceof net.Socket` over a UNION-typed x with a netSocket arm —
 * the h2 compat 'connect' listener's narrowing (`resOrSocket instanceof
 * net.Socket`): one runtime tag test; tsc's control-flow narrowing types
 * the branches and reads bridge through maybeNarrow's unionNarrow. Null
 * for every other shape (exprs/instanceof.ts's fences stand). */
export function lowerSocketInstanceOf(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
  const rhs = expr.right;
  const isNetSocketRef =
    (ts.isPropertyAccessExpression(rhs) &&
      rhs.name.text === "Socket" &&
      L.builtinMemberOf(rhs)?.module === "net") ||
    (ts.isIdentifier(rhs) && L.builtinImportOf(rhs)?.module === "net" &&
      L.builtinImportOf(rhs)?.member === "Socket");
  if (!isNetSocketRef) return null;
  const leftT = L.mapTypeOf(L.typeOf(expr.left));
  if (leftT?.kind !== "union") return null;
  const def = L.unions.get(leftT.unionId);
  const tag = def ? def.arms.findIndex((a) => a.kind === "netSocket") : -1;
  if (tag < 0) return null;
  const left = L.lowerExpr(expr.left);
  if (left.type.kind !== "union" || left.type.unionId !== leftT.unionId) return null;
  return { kind: "unionIsTag", unionId: leftT.unionId, tag, negated: false, value: left, type: BOOL, loc };
}

/** True when `node` reads `.headers` off an IncomingMessage — the
 * receiver shape of both header-read forms. */
export function isHttpReqHeaders(L: Lowerer, node: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    !node.questionDotToken &&
    node.name.text === "headers" &&
    L.mapTypeOf(L.typeOf(node.expression))?.kind === "httpReq" &&
    L.isStdlibMember(node)
  );
}

/** `req.headers["x-name"]` — the element twin of the property read below;
 * called from lowerElementAccess (the process.env precedent). Answers the
 * interned `string | undefined` union; names match case-insensitively
 * (the runtime stores them lowercased, like Node). */
export function lowerHttpHeadersElement(L: Lowerer, expr: ts.ElementAccessExpression): IrExpr | null {
  if (!isHttpReqHeaders(L, expr.expression)) return null;
  const recv = (expr.expression as ts.PropertyAccessExpression).expression;
  const key = L.lowerExpr(expr.argumentExpression);
  if (key.type.kind !== "string") {
    L.unsupported("SC1090", expr.argumentExpression, "indexing req.headers with non-string keys");
  }
  const receiver = L.lowerExpr(recv);
  return {
    kind: "libCall",
    fn: "http.reqHeader",
    args: [receiver, key],
    type: L.envValueType(),
    loc: locOf(expr),
  };
}

/** Method calls on IncomingMessage receivers: on/once("data" | "end").
 * Null for other receivers. */
export function lowerHttpReqMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "httpReq") return null;
  if (!L.isStdlibMember(access)) return null;
  const name = access.name.text;
  const loc = locOf(call);
  const args = call.arguments;
  if (name === "resume" || name === "destroy") {
    requireStatementPosition(L, call, `req.${name}()`);
    if (args.length !== 0) {
      L.noLowering(`${name} with ${args.length} arguments`, call, `${name}() takes no arguments here`);
    }
    const receiver = handleReceiver(L, access.expression, HTTPREQ_T);
    const fn: IrLibFn = name === "resume" ? "http.reqResume" : "http.reqDestroy";
    return { kind: "libCall", fn, args: [receiver], type: VOID, loc };
  }
  if (name === "setEncoding") {
    // setEncoding('utf8') — 'data' delivers strings (the chunk-encoding
    // window); other real encodings fence loudly at runtime, unknown
    // names throw Node's ERR_UNKNOWN_ENCODING.
    requireStatementPosition(L, call, "req.setEncoding(...)");
    if (args.length !== 1) {
      L.noLowering(`setEncoding with ${args.length} arguments`, call, "the supported form is setEncoding(encoding)");
    }
    const receiver = handleReceiver(L, access.expression, HTTPREQ_T);
    const enc = L.lowerExprExpecting(args[0]!, STRING);
    return { kind: "libCall", fn: "http.reqSetEncoding", args: [receiver, enc], type: VOID, loc };
  }
  if (name === "pipe") {
    // The proxy legs: req→res (the response body forward), req→clientReq
    // (the request body forward), req→socket (the upgrade-rejection
    // write) — plus socket→socket, which lives on the socket receiver.
    requireStatementPosition(L, call, "req.pipe(...)");
    if (args.length !== 1) {
      L.noLowering(`pipe with ${args.length} arguments`, call, "the supported form is pipe(destination)");
    }
    const receiver = handleReceiver(L, access.expression, HTTPREQ_T);
    const dst = L.lowerExpr(args[0]!);
    const fn: IrLibFn | null =
      dst.type.kind === "httpRes" ? "http.reqPipeRes"
      : dst.type.kind === "httpClientReq" ? "http.reqPipeClient"
      : dst.type.kind === "netSocket" ? "http.reqPipeSock"
      : null;
    if (fn === null) {
      L.noLowering(
        `pipe into '${L.fmt(dst.type)}' destinations`,
        args[0]!,
        "an IncomingMessage pipes into a ServerResponse, a ClientRequest, or a Socket",
      );
    }
    return { kind: "libCall", fn, args: [receiver, dst], type: VOID, loc };
  }
  if ((name === "on" || name === "once" || name === "addListener") && args.length === 2) {
    requireStatementPosition(L, call, `req.${name}(...)`);
    const once = boolLit(name === "once", loc);
    const evT = L.typeOf(args[0]!);
    const event = evT.isStringLiteralType() ? evT.value : null;
    const named = builtinEventName(L, args[0]!, event, 1, "an http request event name");
    const receiver = handleReceiver(L, access.expression, HTTPREQ_T);
    if (event === "data") {
      const { cb } = lowerCallbackArg(
        L, args[1]!, "data listeners", 1,
        (p) => p.kind === "bytes" && p.elem === "u8",
        "use (chunk: Buffer) or ()",
        [DYN],
      );
      return named({ kind: "libCall", fn: "http.reqOnData", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "end") {
      const { cb } = lowerCallbackArg(L, args[1]!, "end listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "http.reqOnEnd", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "error") {
      const { cb } = lowerCallbackArg(
        L, args[1]!, "error listeners", 1,
        (p) => p.kind === "object" && p.className === "%Error",
        "use (err) or ()",
        [ERROR_T],
      );
      return named({ kind: "libCall", fn: "http.reqOnError", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "close") {
      const { cb } = lowerCallbackArg(L, args[1]!, "close listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "http.reqOnClose", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "aborted") {
      // The h2 compat event (Http2ServerRequest 'aborted'); an http/1
      // request registers too and never fires — the parser lane's story.
      const { cb } = lowerCallbackArg(L, args[1]!, "aborted listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "http.reqOnAborted", args: [receiver, cb, once], type: VOID, loc });
    }
    L.noLowering(
      `req.${name}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
      args[0]!,
      '"data", "end", "error", "close", and "aborted" are the supported request events (as literals)',
    );
  }
  L.noLowering(
    `IncomingMessage.${name}`,
    call,
    "url, method, statusCode, statusMessage, socket, headers/rawHeaders reads, resume, destroy, pipe, and on/once of data/end/error/close are the supported IncomingMessage members",
    L.checker.getSymbolAtLocation(access.name),
  );
}
