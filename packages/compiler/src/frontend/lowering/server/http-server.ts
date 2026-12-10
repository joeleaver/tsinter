/* http and https module-function calls (createServer and its options,
 * the call-form Server, https request/get), the request-handler
 * argument, and `new http.Server(...)` / `new http(s).Agent(...)`. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import {
  BOOL,
  canBoxFuncIntoDyn,
  DYN,
  F64,
  funcOf,
  HTTPREQ_T,
  HTTPRES_T,
  IrExpr,
  IrStmt,
  NETSERVER_T,
  STRING,
  SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import { AGENT_DOCUMENTED_OPTIONS, fenceOrDropOptionKey, HTTP_SERVER_DOCUMENTED_OPTIONS } from "../surfaces/options.js";
import { lowerHttpClientCall } from "./http-client.js";
import { stripParensAndCasts } from "./http2-module.js";
import { voidizedCallback } from "./shared.js";
import { lowerTlsServerOptionsOrDyn } from "./tls.js";

/** The (req, res) request-handler argument — http.createServer's, https
 * createServer's, http.Server's, and server.on("request")'s shared shape
 * check: at most two parameters typed (IncomingMessage, ServerResponse).
 * A value-returning handler adapts through the cast-and-discard helper
 * (Node ignores handler results — the writeHead-chaining body
 * `(req, res) => res.writeHead(200).end()` is the motivating shape). */
export function lowerRequestHandlerArg(L: Lowerer, node: ts.Expression): IrExpr {
  const cb = L.lowerExpr(node);
  if (cb.type.kind === "dyn") {
    // A CHECKED-DYNAMIC handler (test/common's mustCall wrapper around
    // the (req, res) listener — the canonical suite shape): adapt
    // through the dynCheck function boundary. The adapter boxes req/res
    // as dyn HANDLE values (SCR_DYN_HANDLE — reference identity) and
    // calls the wrapper through the checked-dynamic machinery; member
    // uses inside the wrapped body dispatch back onto the same http
    // entry points at runtime.
    return { kind: "dynCheck", value: cb, type: funcOf([HTTPREQ_T, HTTPRES_T], VOID), loc: locOf(node) };
  }
  if (
    cb.type.kind === "func" &&
    (cb.type.rest === true ||
      (cb.type.params.length > 0 && cb.type.params.every((p) => p.kind === "dyn"))) &&
    canBoxFuncIntoDyn(cb.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
  ) {
    // A hoisted plain-JS handler (`http.createServer(handle)` where
    // `function handle(req, res)` has no contextual type — dyn params),
    // or an arguments-reading rest function: box it and adapt exactly
    // like the dyn case — req/res arrive as HANDLE boxes and the body's
    // member uses dispatch at runtime.
    const boxed: IrExpr = { kind: "dynFrom", value: cb, type: DYN, loc: locOf(node) };
    return { kind: "dynCheck", value: boxed, type: funcOf([HTTPREQ_T, HTTPRES_T], VOID), loc: locOf(node) };
  }
  if (cb.type.kind !== "func" || cb.type.params.length > 2) {
    L.unsupported(
      "SC1090",
      node,
      "request handlers with more than two parameters (use (req, res))",
    );
  }
  const [p0, p1] = cb.type.params;
  if ((p0 !== undefined && p0.kind !== "httpReq") || (p1 !== undefined && p1.kind !== "httpRes")) {
    L.unsupported(
      "SC1090",
      node,
      "request handlers whose parameters are not (req: IncomingMessage, res: ServerResponse)",
    );
  }
  return voidizedCallback(L, cb, locOf(node));
}

/** The http.createServer / http.Server options object — { requireHostHeader?,
 * joinDuplicateHeaders?, ... }: requireHostHeader (a boolean: whether a
 * Host-less HTTP/1.1 request is answered 400, Node's default true) and
 * joinDuplicateHeaders: true (repeated request-header reads join ", ")
 * lower. Other documented keys fence by name; unknown keys drop like
 * Node drops them. Answers whether joinDuplicateHeaders was requested
 * and the requireHostHeader value (null when absent). */
function lowerHttpServerOptions(L: Lowerer, node: ts.Expression, what: string): { joinDup: boolean; requireHost: IrExpr | null } {
  if (!ts.isObjectLiteralExpression(node)) {
    L.noLowering(
      `${what} with a non-literal options argument`,
      node,
      "pass the options as an object literal: { requireHostHeader?, joinDuplicateHeaders? }",
    );
  }
  let joinDup = false;
  let requireHost: IrExpr | null = null;
  for (const prop of node.properties) {
    let initializer: ts.Expression | null;
    if (ts.isPropertyAssignment(prop) &&
        (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      initializer = prop.initializer;
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      initializer = null;
    } else {
      L.noLowering(
        `${what} options with computed keys or spreads`,
        prop,
        "each option must be a plain `name: value` (or shorthand) entry with a literal key",
      );
    }
    const key = (prop.name as ts.Identifier | ts.StringLiteral).text;
    if (key === "requireHostHeader") {
      // A boolean value. Node's validateBoolean would answer anything
      // else with its inspect of the value, so other types (a dyn value
      // included) fence.
      const v = initializer !== null
        ? L.lowerExpr(initializer)
        : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
      if (v.type.kind !== "bool") {
        L.noLowering(
          `${what} with a requireHostHeader option of '${L.fmt(v.type)}' values`,
          prop,
          "requireHostHeader is a boolean",
        );
      }
      requireHost = v;
      continue;
    }
    if (key === "joinDuplicateHeaders") {
      // Literal true/false: the flag decides parse-time read semantics,
      // so a runtime value would silently pick one — fence dynamics.
      if (initializer !== null && initializer.kind === ts.SyntaxKind.TrueKeyword) {
        joinDup = true;
        continue;
      }
      if (initializer !== null && initializer.kind === ts.SyntaxKind.FalseKeyword) {
        continue; /* Node's default: repeats keep the first value */
      }
      L.noLowering(
        `${what} with a non-literal joinDuplicateHeaders option`,
        prop,
        "the lowered forms are the literals joinDuplicateHeaders: true (repeats join \", \") and false (the keep-first default)",
      );
    }
    fenceOrDropOptionKey(
      L, prop, key, what, HTTP_SERVER_DOCUMENTED_OPTIONS,
      "requireHostHeader and joinDuplicateHeaders are the supported options",
    );
    // An undocumented key, dropped like Node drops it.
  }
  return { joinDup, requireHost };
}

/** The shared createServer([options][, handler]) shapes behind
 * http.createServer, http.Server, and `new http.Server`: no arguments
 * (the on("request") route), a lone handler, a lone options object, and
 * (options, handler). joinDuplicateHeaders wraps the construction in the
 * flag-setting helper. */
function lowerHttpCreateServerForms(L: Lowerer, expr: ts.CallExpression | ts.NewExpression,
  what: string, loc: SrcLoc,): IrExpr {
  const args = expr.arguments ?? ([] as unknown as ts.NodeArray<ts.Expression>);
  if (args.length > 2) {
    L.noLowering(
      `${what} with ${args.length} arguments`,
      expr,
      `the supported forms are ${what}([options][, (req, res) => ...])`,
    );
  }
  let optsNode: ts.Expression | null = null;
  let handlerNode: ts.Expression | null = null;
  if (args.length === 2) {
    optsNode = args[0]!;
    handlerNode = args[1]!;
  } else if (args.length === 1) {
    if (ts.isObjectLiteralExpression(args[0]!)) optsNode = args[0]!;
    else handlerNode = args[0]!;
  }
  const opts = optsNode !== null ? lowerHttpServerOptions(L, optsNode, what) : { joinDup: false, requireHost: null };
  const { joinDup, requireHost } = opts;
  // Node evaluates the options before the handler; the handler lowers to
  // a closure value (no effects), so the server call can come first.
  const server: IrExpr = handlerNode !== null
    ? { kind: "libCall", fn: "http.createServer", args: [lowerRequestHandlerArg(L, handlerNode)], type: NETSERVER_T, loc }
    : { kind: "libCall", fn: "http.createServerEmpty", args: [], type: NETSERVER_T, loc };
  if (!joinDup && requireHost === null) return server;
  // The flag-setting composition: an interned helper takes the fresh
  // server (and the requireHostHeader value), sets the parser flags, and
  // answers it — one expression.
  const key = `server.opts.${joinDup ? 1 : 0}.${requireHost !== null ? 1 : 0}`;
  const existing = L.arrHofHelpers.get(key);
  const name = existing ?? `%server.opts.${L.arrHofHelpers.size}`;
  if (!existing) {
    L.arrHofHelpers.set(key, name);
    const ref: IrExpr = { kind: "varRef", localId: "s.0", type: NETSERVER_T, loc };
    const flag: IrExpr = { kind: "varRef", localId: "h.0", type: BOOL, loc };
    const body: IrStmt[] = [];
    if (joinDup) {
      body.push({
        kind: "exprStmt",
        expr: { kind: "libCall", fn: "http.serverJoinDupHeaders", args: [ref], type: VOID, loc },
        loc,
      });
    }
    if (requireHost !== null) {
      body.push({
        kind: "exprStmt",
        expr: { kind: "libCall", fn: "http.serverRequireHost", args: [ref, flag], type: VOID, loc },
        loc,
      });
    }
    body.push({ kind: "return", value: ref, loc });
    L.liftedFns.push({
      name,
      params: [
        { localId: "s.0", name: "s", type: NETSERVER_T },
        ...(requireHost !== null ? [{ localId: "h.0", name: "h", type: BOOL }] : []),
      ],
      returnType: NETSERVER_T,
      locals: [
        { id: "s.0", name: "s", type: NETSERVER_T, mutable: false },
        ...(requireHost !== null ? [{ id: "h.0", name: "h", type: BOOL, mutable: false }] : []),
      ],
      body,
      loc,
    });
  }
  return { kind: "call", callee: name, args: requireHost !== null ? [server, requireHost] : [server], type: NETSERVER_T, loc };
}

/** `new http.Server([options][, handler])` — the constructor spelling of
 * createServer (Node's Server class IS the factory's product); called
 * from lowerNew ahead of the stdlib-constructor fence. Null when the
 * callee is not the http module's Server. */
/** `new http.Agent(opts?)` / `new https.Agent(opts?)` (property access or
 * named import): the Agent lowers to a checked-dynamic HANDLE —
 * getName/destroy and the sockets/requests/freeSockets counters dispatch
 * through the dyn handle ops, and the request path threads it (the
 * requestAgent rows). Options parse at the LITERAL construction site:
 * keepAlive (a boolean value), keepAliveMsecs / maxSockets /
 * maxFreeSockets / timeout / port as numbers (Node's values, negatives
 * included), scheduling as a string (validated at runtime), other
 * documented keys fence by name, and undocumented keys drop like Node
 * drops them. Null when the callee isn't the http/https Agent. */
export function lowerHttpAgentNew(L: Lowerer, expr: ts.NewExpression): IrExpr | null {
  const callee = expr.expression;
  const bi =
    ts.isPropertyAccessExpression(callee) && callee.name.text === "Agent"
      ? L.builtinMemberOf(callee)
      : ts.isIdentifier(callee)
        ? L.builtinImportOf(callee)
        : null;
  if (!bi || bi.member !== "Agent" || (bi.module !== "http" && bi.module !== "https")) return null;
  const loc = locOf(expr);
  const api = `new ${bi.module}.Agent`;
  const numLit = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const boolAt = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  // An absent option is the value Node's own `opts.x || default` reads as
  // absent (0, '') — so a negative number reaches the runtime as itself.
  // `port` is the one every number counts for (agent options override
  // the request's port), so it carries a presence flag.
  let keepAlive: IrExpr = boolAt(false);
  let kaMsecs: IrExpr = numLit(0);
  let maxSockets: IrExpr = numLit(0);
  let maxFree: IrExpr = numLit(0);
  let timeout: IrExpr = numLit(0);
  let port: IrExpr = numLit(0);
  let hasPort: IrExpr = boolAt(false);
  let scheduling: IrExpr = { kind: "strLit", value: "", type: STRING, loc };
  const args = expr.arguments ?? [];
  if (args.length > 1) {
    L.noLowering(`${api} with ${args.length} arguments`, expr, "the supported form is new Agent(options?)");
  }
  if (args.length === 1) {
    const optsNode = stripParensAndCasts(args[0]!);
    if (!ts.isObjectLiteralExpression(optsNode)) {
      L.noLowering(
        `${api} with a non-literal options value`,
        args[0]!,
        "spell the options as an object literal at the construction site",
      );
    }
    for (const prop of optsNode.properties) {
      if (ts.isSpreadAssignment(prop)) {
        L.noLowering(`${api} with an options spread`, prop, "write each option inline");
      }
      let initializer: ts.Expression | null;
      if (ts.isPropertyAssignment(prop) &&
          (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
        initializer = prop.initializer;
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        initializer = null;
      } else {
        L.noLowering(
          `${api} options with computed keys`,
          prop,
          "each option must be a plain `name: value` (or shorthand) entry with a literal key",
        );
      }
      const key = (prop.name as ts.Identifier | ts.StringLiteral).text;
      const lowerVal = (want: "bool" | "f64"): IrExpr => {
        const v = initializer !== null
          ? L.lowerExpr(initializer)
          : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
        if (v.type.kind === "dyn") {
          return { kind: "dynCheck", value: v, type: want === "bool" ? BOOL : F64, loc: locOf(prop) };
        }
        if (v.type.kind !== want) {
          L.noLowering(
            `a ${api} '${key}' option of '${L.fmt(v.type)}' values`,
            prop,
            want === "bool" ? "the option value must be a boolean" : "the option value must be a number",
          );
        }
        return v;
      };
      switch (key) {
        case "keepAlive":
          keepAlive = lowerVal("bool");
          break;
        case "keepAliveMsecs":
          kaMsecs = lowerVal("f64");
          break;
        case "maxSockets":
          maxSockets = lowerVal("f64");
          break;
        case "maxFreeSockets":
          maxFree = lowerVal("f64");
          break;
        case "timeout":
          timeout = lowerVal("f64");
          break;
        case "port":
          // Node's agent options override the request's (addRequest /
          // createSocket merge them over it): getName and the dial use it.
          port = lowerVal("f64");
          hasPort = boolAt(true);
          break;
        case "scheduling": {
          // Node reads `scheduling || 'lifo'` and validates it against
          // fifo/lifo (ERR_INVALID_ARG_VALUE) in the runtime. A non-string
          // value would need Node's inspect of it in that message, so only
          // strings lower.
          const v = initializer !== null
            ? L.lowerExpr(initializer)
            : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
          if (v.type.kind !== "string") {
            L.noLowering(
              `a ${api} 'scheduling' option of '${L.fmt(v.type)}' values`,
              prop,
              "scheduling is the string 'fifo' or 'lifo'",
            );
          }
          scheduling = v;
          break;
        }
        default:
          fenceOrDropOptionKey(
            L, prop, key, api, AGENT_DOCUMENTED_OPTIONS,
            "keepAlive, keepAliveMsecs, maxSockets, maxFreeSockets, timeout, port, and scheduling are the supported options",
          );
      }
    }
  }
  return {
    kind: "libCall",
    fn: "http.agentNew",
    args: [boolAt(bi.module === "https"), keepAlive, kaMsecs, maxSockets, maxFree, timeout, port, hasPort, scheduling],
    type: DYN,
    loc,
  };
}

export function lowerHttpServerNew(L: Lowerer, expr: ts.NewExpression): IrExpr | null {
  const callee = expr.expression;
  const isHttpServer =
    (ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "Server" &&
      L.builtinMemberOf(callee)?.module === "http") ||
    (ts.isIdentifier(callee) &&
      L.builtinImportOf(callee)?.module === "http" &&
      L.builtinImportOf(callee)?.member === "Server");
  if (!isHttpServer) return null;
  return lowerHttpCreateServerForms(L, expr, "new http.Server", locOf(expr));
}

/** Module-function calls on http import bindings: createServer([options][,
 * handler]) and the call-form Server (Node's constructor works without
 * `new` — test/parallel's http.Server(fn) spelling). The handler takes
 * (req, res), (req), or () — runtime adapters bridge each shape.
 * Everything else the module declares fences qualified. */
export function lowerHttpModuleCall(L: Lowerer, expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,): IrExpr {
  if (bi.member === "createServer" || bi.member === "Server") {
    return lowerHttpCreateServerForms(L, expr, `http.${bi.member}`, loc);
  }
  if (bi.member === "request" || bi.member === "get") {
    return lowerHttpClientCall(L, expr, bi.member, loc);
  }
  L.noLowering(
    `http.${bi.member}`,
    expr,
    "createServer, Server, request, and get are the lowered http module functions",
    L.resolveValueSymbol(expr.expression as ts.Identifier),
  );
}

/** Module-function calls on https import bindings: createServer(options,
 * handler) and request/get — the http client lowering with the secure
 * extras (port 443 default, rejectUnauthorized, ca). */
export function lowerHttpsModuleCall(L: Lowerer, expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,): IrExpr {
  const args = expr.arguments;
  if (bi.member === "createServer") {
    if (args.length < 1 || args.length > 2) {
      L.noLowering(
        `createServer with ${args.length} arguments`,
        expr,
        "the supported form is createServer({ cert, key }, (req, res) => ...)",
      );
    }
    const opts = lowerTlsServerOptionsOrDyn(L, args[0]!, "https.createServer");
    if (args.length === 1) {
      // The handler-less form: 'request' listeners arrive later via
      // server.on("request", ...) — the createSecureServer emission's
      // NULL-handler shape, here for the runtime-options record only
      // (the literal path keeps its historical two-argument surface).
      if (opts.dyn !== undefined) {
        return { kind: "libCall", fn: "https.createServerDyn", args: [opts.dyn], type: NETSERVER_T, loc };
      }
      L.noLowering(
        "createServer with 1 arguments",
        expr,
        "the supported form is createServer({ cert, key }, (req, res) => ...)",
      );
    }
    const cb = lowerRequestHandlerArg(L, args[1]!);
    return opts.dyn !== undefined
      ? { kind: "libCall", fn: "https.createServerDynCb", args: [opts.dyn, cb], type: NETSERVER_T, loc }
      : { kind: "libCall", fn: "https.createServer", args: [opts.cert, opts.key, cb], type: NETSERVER_T, loc };
  }
  if (bi.member === "request" || bi.member === "get") {
    return lowerHttpClientCall(L, expr, bi.member, loc, true);
  }
  L.noLowering(
    `https.${bi.member}`,
    expr,
    "createServer, request, and get are the lowered https module functions",
    L.resolveValueSymbol(expr.expression as ts.Identifier),
  );
}
