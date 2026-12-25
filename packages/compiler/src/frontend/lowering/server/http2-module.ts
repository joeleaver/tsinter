/* lowerHttp2ModuleCall: node:http2 module-function calls and their options. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import {
  BOOL,
  BYTES_U8,
  canConvertToDyn,
  DYN,
  HTTP2SESSION_T,
  IrExpr,
  IrType,
  NETSERVER_T,
  NETSOCKET_T,
  STRING,
  SrcLoc,
} from "../../../ir/nodes.js";
import { builtinFenceHintOf } from "../surfaces/module-lookup.js";
import { fenceOrDropOptionKey, HTTP2_SECURE_SERVER_DOCUMENTED_OPTIONS } from "../surfaces/options.js";
import { lowerRequestHandlerArg } from "./http-server.js";
import { lowerCallbackArg } from "./shared.js";
import { notEvaluated } from "../exprs/not-evaluated.js";

/** The h2 SESSION-tuning options of http2.createSecureServer: knobs that
 * configure HTTP/2 sessions, which the allowHTTP1 lowering never creates
 * (every connection serves HTTP/1.1 — SEMANTICS.md divergence 57). They
 * are accepted and IGNORED — Node before 22.11 ignores the streamReset
 * pair the same way — but only with LITERAL values, so nothing observable
 * (a call, a read) is silently skipped. */
const HTTP2_IGNORED_TUNING_OPTIONS: ReadonlySet<string> = new Set([
  "streamResetBurst",
  "streamResetRate",
  "maxSessionMemory",
  "maxDeflateDynamicTableSize",
  "maxSettings",
  "maxHeaderListPairs",
  "maxOutstandingPings",
  "maxSendHeaderBlockLength",
  "paddingStrategy",
  "peerMaxConcurrentStreams",
  "settings",
]);

const SNI_HINT =
  "SNICallback lowers as a direct option or the conditional spread " +
  "...(x ? { SNICallback: x } : {}) — the callback is (servername, cb) => void " +
  "with cb: (err: Error | null, ctx?: tls.SecureContext) => void";

/** Strips parentheses and type assertions: the portless spelling wraps
 * an options spread as `...({ ... } as Record<string, unknown>)`. */
export function stripParensAndCasts(node: ts.Expression): ts.Expression {
  let e = node;
  for (;;) {
    if (ts.isParenthesizedExpression(e)) e = e.expression;
    else if (ts.isAsExpression(e) || ts.isTypeAssertion(e)) e = e.expression;
    else return e;
  }
}

/** Module-function calls on http2 import bindings. The ONE lowered member
 * is createSecureServer with allowHTTP1: true — the honest HTTP/1.1
 * fallback: the existing TLS server + HTTP/1.1 parser, ALPN advertising
 * http/1.1 only (h2-capable clients negotiate down; h2-only clients fail
 * the handshake — SEMANTICS.md divergence 57). The handler arrives later
 * via server.on("request", ...); h2 sessions (connect, the h2c
 * createServer) and h2-only servers keep their fences. */
export function lowerHttp2ModuleCall(L: Lowerer, expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,): IrExpr {
  const args = expr.arguments;
  if (bi.member === "createServer") {
    // The REAL h2c server (scr_http2.c). An options object literal is
    // accepted and ignored (h2 session-tuning knobs; the honest-defaults
    // stance) — a NON-literal options argument or an eager (req, res)
    // handler is NOT the lowered shape (register via server.on("stream")).
    let handlerNode: ts.Expression | null = null;
    for (const a of args) {
      if (ts.isObjectLiteralExpression(a)) { // tuning options: ignored
        notEvaluated(L, a);
        continue;
      }
      if (ts.isFunctionExpression(a) || ts.isArrowFunction(a)) {
        notEvaluated(L, handlerNode ?? undefined);
        handlerNode = a;
        continue;
      }
      // A function-typed OR dyn argument is the eager compat handler
      // (`createServer(common.mustCall(handler))` — the suite's shape);
      // anything else is a tuning-options VALUE — accepted and never
      // evaluated (h2 knobs this core runs at defaults; the options
      // expression is a pure read in every suite shape).
      const t = L.typeOf(a);
      if (L.checker.getCallSignatures(t).length > 0 ||
          (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) {
        notEvaluated(L, handlerNode ?? undefined);
        handlerNode = a;
      } else {
        notEvaluated(L, a);
      }
    }
    if (handlerNode === null) {
      return { kind: "libCall", fn: "http2.createServer", args: [], type: NETSERVER_T, loc };
    }
    // An eager (req, res) handler is the COMPAT surface: the handler
    // becomes the first 'request' listener (Node's exact route), and the
    // pair it receives ARE the http req/res handles — Http2ServerRequest/
    // Http2ServerResponse over h2 streams (scr_http2.c's compat layer).
    const cb = lowerRequestHandlerArg(L, handlerNode);
    return { kind: "libCall", fn: "http2.createServerReq", args: [cb], type: NETSERVER_T, loc };
  }
  if (bi.member === "connect") {
    // http2.connect(authority[, listener]) — the h2c client. The
    // authority is a string (URL objects and an options record fence).
    if (args.length < 1 || args.length > 3) {
      L.noLowering(`http2.connect with ${args.length} arguments`, expr,
        "the supported form is connect(authority[, options][, listener]) with a string authority");
    }
    const auth = L.lowerExpr(args[0]!);
    if (auth.type.kind !== "string") {
      L.noLowering(`http2.connect with a '${L.fmt(auth.type)}' authority`, args[0]!,
        "the authority is a string here (\"http://host:port\")");
    }
    // connect(authority, options[, listener]): session-tuning options
    // are accepted and never evaluated (the core runs at defaults) —
    // EXCEPT createConnection (a transport change: fence) and the TLS
    // client knobs an https authority reads: rejectUnauthorized (a
    // literal bool) and ca (a PEM string/Buffer — runtime values ride
    // the pemDyn extraction). On an http authority both are inert,
    // exactly Node. A DYN second argument is the LISTENER
    // (`connect(url, mustCall(cb))`, the suite's shape — options arrive
    // as object literals); the dyn flavor adapts through the checked
    // function boundary below.
    let listenerNode: ts.Expression | undefined = args[1];
    let reject: IrExpr = { kind: "boolLit", value: true, type: BOOL, loc };
    let ca: IrExpr = { kind: "strLit", value: "", type: STRING, loc };
    const arg1IsDyn = args.length >= 2 &&
      (L.typeOf(args[1]!).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
    if (args.length >= 2 && !arg1IsDyn &&
        L.checker.getCallSignatures(L.typeOf(args[1]!)).length === 0) {
      if (ts.isObjectLiteralExpression(args[1]!)) {
        for (const pr of (args[1] as ts.ObjectLiteralExpression).properties) {
          // Plain `name: value` and shorthand `{ ca }` both carry the
          // option; a shorthand's value is the same-named identifier.
          let name: string;
          let valueNode: ts.Expression;
          if (ts.isPropertyAssignment(pr) && ts.isIdentifier(pr.name)) {
            name = pr.name.text;
            valueNode = pr.initializer;
          } else if (ts.isShorthandPropertyAssignment(pr)) {
            name = (pr.name as ts.Identifier).text;
            valueNode = pr.name as ts.Identifier;
          } else {
            notEvaluated(L, pr);
            continue;
          }
          if (name !== "ca") notEvaluated(L, valueNode);
          if (name === "createConnection") {
            L.noLowering("http2.connect with a createConnection option", args[1]!,
              "custom transports are not modeled — connect dials TCP itself");
          }
          if (name === "rejectUnauthorized") {
            if (valueNode.kind === ts.SyntaxKind.FalseKeyword) {
              reject = { kind: "boolLit", value: false, type: BOOL, loc };
            } else if (valueNode.kind !== ts.SyntaxKind.TrueKeyword) {
              L.noLowering("http2.connect with a non-literal rejectUnauthorized option", pr,
                "spell it true or false — it gates the https authority's certificate verification");
            }
          }
          if (name === "ca") {
            const v = L.lowerExpr(valueNode);
            if (v.type.kind === "string" || (v.type.kind === "bytes" && v.type.elem === "u8")) {
              ca = v;
            } else if (v.type.kind === "dyn") {
              ca = {
                kind: "libCall",
                fn: "tls.pemDyn",
                args: [v, { kind: "strLit", value: "an http2.connect 'ca' option", type: STRING, loc }],
                type: BYTES_U8,
                loc,
              };
            } else {
              L.noLowering(`an http2.connect 'ca' option of '${L.fmt(v.type)}' values`, pr,
                "ca is a PEM string or Buffer here");
            }
          }
        }
      } else {
        notEvaluated(L, args[1]);
      }
      listenerNode = args[2];
    } else if (args.length === 3) {
      notEvaluated(L, args[1]);
      listenerNode = args[2];
    }
    if (listenerNode !== undefined) {
      // The listener is the 'connect' once-listener: (session, socket) or
      // fewer. Its result is ignored (voidized); handles pass by ref.
      const { cb } = lowerCallbackArg(
        L, listenerNode, "connect listeners", 2,
        (p) => p.kind === "http2Session" || p.kind === "netSocket",
        "use (session, socket), (session), or ()",
        [HTTP2SESSION_T, NETSOCKET_T],
      );
      return { kind: "libCall", fn: "http2.connectCb", args: [auth, reject, ca, cb], type: HTTP2SESSION_T, loc };
    }
    return { kind: "libCall", fn: "http2.connect", args: [auth, reject, ca], type: HTTP2SESSION_T, loc };
  }
  if (bi.member === "getDefaultSettings") {
    // The constant defaults record, as a dyn value (the d.ts types it
    // `any` — reads ride the checked-dynamic keyed read).
    return { kind: "libCall", fn: "http2.getDefaultSettings", args: [], type: DYN, loc };
  }
  if (bi.member === "createSecureServer") {
    if (args.length < 1 || args.length > 2) {
      L.noLowering(
        `createSecureServer with ${args.length} arguments`,
        expr,
        "the supported forms are createSecureServer(options[, onRequestHandler]) with options { allowHTTP1?, cert, key }",
      );
    }
    const optsNode = args[0]!;
    // The eager (req, res) handler — Node routes it as the first
    // 'request' listener; both flavors' compat layers serve it (the
    // allowHTTP1 server's HTTP/1.1 handles, the h2 server's compat
    // handles over streams).
    const handlerNode = args.length === 2 ? args[1]! : null;
    if (!ts.isObjectLiteralExpression(optsNode)) {
      // The RUNTIME options record (the divergence-66 stance, the
      // tls/https.createServerDyn precedent): allowHTTP1/cert/key read
      // at runtime, out-of-bounds TLS members throw the catchable
      // runtime fence, h2 session-tuning keys drop exactly like the
      // literal walk ignores them.
      const v = L.lowerExpr(optsNode);
      let dynOpts: IrExpr;
      if (v.type.kind === "dyn") {
        dynOpts = v;
      } else if (canConvertToDyn(v.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
        dynOpts = { kind: "dynFrom", value: v, type: DYN, loc: locOf(optsNode) };
      } else {
        L.noLowering(
          "createSecureServer with a non-literal options argument",
          optsNode,
          "pass the options as an object literal ({ allowHTTP1: true, cert, key }) or a runtime record of those members",
        );
      }
      if (handlerNode === null) {
        return { kind: "libCall", fn: "http2.createSecureServerDyn", args: [dynOpts], type: NETSERVER_T, loc };
      }
      const cb = lowerRequestHandlerArg(L, handlerNode);
      return { kind: "libCall", fn: "http2.createSecureServerDynCb", args: [dynOpts, cb], type: NETSERVER_T, loc };
    }
    let cert: IrExpr | null = null;
    let key: IrExpr | null = null;
    let sni: IrExpr | null = null;
    let allowHttp1 = false;
    // The SNICallback value shape: (servername: string, cb) => void where
    // cb is (err: Error | null, ctx?: SecureContext) => void — cb may
    // declare fewer params (the emitted answer thunk matches its ABI),
    // but what it does declare must carry the arms the thunk decodes.
    const sniShapeOk = (t: IrType): boolean => {
      if (t.kind !== "func" || t.ret.kind !== "void" || t.params.length !== 2) return false;
      if (t.params[0]!.kind !== "string") return false;
      const cbT = t.params[1]!;
      if (cbT.kind !== "func" || cbT.ret.kind !== "void" || cbT.params.length > 2) return false;
      const armKinds = (u: IrType): string[] =>
        u.kind === "union" ? (L.unions.get(u.unionId)?.arms ?? []).map((a) => a.kind) : [];
      const p0 = cbT.params[0];
      if (p0 !== undefined && !armKinds(p0).includes("nullT")) return false;
      const p1 = cbT.params[1];
      if (p1 !== undefined && !armKinds(p1).includes("secureCtx")) return false;
      return true;
    };
    const lowerSniValue = (node: ts.Expression, blame: ts.Node): void => {
      const v = L.lowerExpr(node);
      const funcArm =
        v.type.kind === "func"
          ? v.type
          : v.type.kind === "union"
            ? (L.unions.get(v.type.unionId)?.arms ?? []).find((a) => a.kind === "func")
            : undefined;
      const unionOk =
        v.type.kind !== "union" ||
        ((L.unions.get(v.type.unionId)?.arms ?? []).length === 2 &&
          (L.unions.get(v.type.unionId)?.arms ?? []).some((a) => a.kind === "undefinedT"));
      if (funcArm === undefined || !unionOk || !sniShapeOk(funcArm)) {
        L.noLowering(`a createSecureServer SNICallback of '${L.fmt(v.type)}' values`, blame, SNI_HINT);
      }
      sni = v;
    };
    const lowerOption = (prop: ts.ObjectLiteralElementLike): void => {
      if (ts.isSpreadAssignment(prop)) {
        // Spreads of INLINE object literals (parens/as-casts stripped —
        // the `...({ streamResetBurst: 10000 } as Record<string,
        // unknown>)` spelling) flatten into the same option walk. The
        // CONDITIONAL spread `...(x ? { SNICallback: x } : {})` — the
        // portless proxy shape — lowers as the SNICallback | undefined
        // union: the spread includes the option exactly when x is truthy,
        // and a func | undefined union is truthy exactly on its func arm,
        // so passing the union (undefined arm = no callback) is the same
        // semantics — PROVIDED the included value IS the condition, which
        // the text check pins. Any other spread operand is opaque to the
        // static walk.
        const inner = stripParensAndCasts(prop.expression);
        if (ts.isConditionalExpression(inner)) {
          const whenTrue = stripParensAndCasts(inner.whenTrue);
          const whenFalse = stripParensAndCasts(inner.whenFalse);
          const condText = inner.condition.getText();
          const ok =
            ts.isObjectLiteralExpression(whenTrue) &&
            ts.isObjectLiteralExpression(whenFalse) &&
            whenFalse.properties.length === 0 &&
            whenTrue.properties.length === 1 &&
            ts.isPropertyAssignment(whenTrue.properties[0]!) &&
            (ts.isIdentifier(whenTrue.properties[0]!.name) ||
              ts.isStringLiteral(whenTrue.properties[0]!.name)) &&
            (whenTrue.properties[0]!.name as ts.Identifier | ts.StringLiteral).text === "SNICallback" &&
            whenTrue.properties[0]!.initializer.getText() === condText;
          if (!ok) {
            L.noLowering(
              "createSecureServer options with a conditional spread",
              prop,
              "the lowered conditional spread is exactly ...(x ? { SNICallback: x } : {}) — the included value must BE the condition",
            );
          }
          lowerSniValue(inner.condition, prop);
          return;
        }
        if (!ts.isObjectLiteralExpression(inner)) {
          L.noLowering(
            "createSecureServer options with a computed spread",
            prop,
            `spreads must be inline object literals here; ${SNI_HINT}`,
          );
        }
        for (const p of inner.properties) lowerOption(p);
        return;
      }
      let initializer: ts.Expression | null;
      if (ts.isPropertyAssignment(prop) &&
          (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
        initializer = prop.initializer;
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        initializer = null;
      } else {
        L.noLowering(
          "createSecureServer options with computed keys",
          prop,
          "each option must be a plain `name: value` (or shorthand) entry with a literal key",
        );
      }
      const k = (prop.name as ts.Identifier | ts.StringLiteral).text;
      if (k === "allowHTTP1") {
        // A literal true or false: true keeps the compatibility server
        // (HTTP/1.1 only — divergence 57's remaining arm); false IS the
        // absent default — the h2-only ALPN server below. A runtime
        // value would pick a protocol stack dynamically — fence.
        if (initializer !== null && initializer.kind === ts.SyntaxKind.FalseKeyword) return;
        if (initializer === null || initializer.kind !== ts.SyntaxKind.TrueKeyword) {
          L.noLowering(
            "createSecureServer with a non-literal allowHTTP1 option",
            prop,
            "allowHTTP1 picks the protocol stack (true: the HTTP/1.1 compatibility server; false/absent: the ALPN=h2 server) — spell it as a literal",
          );
        }
        allowHttp1 = true;
        return;
      }
      if (k === "cert" || k === "key") {
        let v = initializer !== null
          ? L.lowerExpr(initializer)
          : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
        if (v.type.kind === "dyn") {
          // A runtime PEM value (fixtures.readKey(...)): the tls walk's
          // runtime extraction, same fences at runtime.
          v = {
            kind: "libCall",
            fn: "tls.pemDyn",
            args: [v, { kind: "strLit", value: `a createSecureServer '${k}' option`, type: STRING, loc }],
            type: BYTES_U8,
            loc,
          };
        } else if (v.type.kind !== "string" && !(v.type.kind === "bytes" && v.type.elem === "u8")) {
          L.noLowering(
            `a createSecureServer '${k}' option of '${L.fmt(v.type)}' values`,
            prop,
            "cert/key are PEM strings or Buffers here",
          );
        }
        if (k === "cert") cert = v;
        else key = v;
        return;
      }
      if (HTTP2_IGNORED_TUNING_OPTIONS.has(k)) {
        // Ignored, literals only (see the set's comment). `settings` takes
        // a NESTED literal of literals (`settings: { enableConnectProtocol:
        // true }` — the portless RFC 8441 advertisement): every member is
        // itself inert h2-session state, so the same no-observable-skip
        // argument covers the one level of nesting.
        const isScalarLiteral = (e: ts.Expression): boolean =>
          ts.isNumericLiteral(e) || ts.isStringLiteralLike(e) ||
          e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword;
        const isLiteralObjectOfLiterals = (e: ts.Expression): boolean =>
          ts.isObjectLiteralExpression(e) &&
          e.properties.every(
            (p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && isScalarLiteral(p.initializer),
          );
        if (initializer !== null &&
            (isScalarLiteral(initializer) || isLiteralObjectOfLiterals(initializer))) {
          return;
        }
        L.noLowering(
          `createSecureServer option '${k}' with a non-literal value`,
          prop,
          "h2 session-tuning options are accepted with literal values (settings: a literal of literals) and ignored — the allowHTTP1 lowering serves HTTP/1.1 only, which has no h2 sessions to tune",
        );
      }
      if (k === "SNICallback") {
        if (initializer === null) {
          L.noLowering("createSecureServer with a shorthand SNICallback option", prop, "spell it out: SNICallback: theCallback");
        }
        lowerSniValue(initializer, prop);
        return;
      }
      fenceOrDropOptionKey(
        L, prop, k, "createSecureServer", HTTP2_SECURE_SERVER_DOCUMENTED_OPTIONS,
        "allowHTTP1: true, cert, key, and SNICallback are the supported options (h2 session-tuning options are accepted as literals and ignored)",
      );
      // An undocumented key, dropped like Node drops it.
    };
    for (const prop of optsNode.properties) lowerOption(prop);
    if (cert === null || key === null) {
      L.noLowering(
        "createSecureServer without both cert and key",
        optsNode,
        "the supported options object is { allowHTTP1?, cert, key } (PEM strings or Buffers)",
      );
    }
    if (sni !== null && handlerNode !== null) {
      L.noLowering(
        "createSecureServer with both an SNICallback and an eager handler",
        expr,
        "register the handler separately: server.on(\"request\", (req, res) => ...)",
      );
    }
    if (!allowHttp1) {
      // The REAL h2-over-TLS server: ALPN
      // advertises h2 alone and the h2 session attaches at establishment
      // — 'stream'/'session' listeners, exactly the h2c server's surface.
      // SNI callbacks are an https-path feature; the h2 stack serves one
      // cert/key pair.
      if (sni !== null) {
        L.noLowering(
          "createSecureServer with an SNICallback and no allowHTTP1",
          optsNode,
          "SNICallback lowers on the allowHTTP1 compatibility server — the ALPN=h2 server serves one cert/key pair",
        );
      }
      if (handlerNode !== null) {
        const cb = lowerRequestHandlerArg(L, handlerNode);
        return { kind: "libCall", fn: "http2.createSecureServerH2Req", args: [cert, key, cb], type: NETSERVER_T, loc };
      }
      return { kind: "libCall", fn: "http2.createSecureServerH2", args: [cert, key], type: NETSERVER_T, loc };
    }
    if (sni !== null) {
      return { kind: "libCall", fn: "http2.createSecureServerSni", args: [cert, key, sni], type: NETSERVER_T, loc };
    }
    if (handlerNode !== null) {
      const cb = lowerRequestHandlerArg(L, handlerNode);
      return { kind: "libCall", fn: "http2.createSecureServerReq", args: [cert, key, cb], type: NETSERVER_T, loc };
    }
    return { kind: "libCall", fn: "http2.createSecureServer", args: [cert, key], type: NETSERVER_T, loc };
  }
  L.noLowering(
    `http2.${bi.member}`,
    expr,
    builtinFenceHintOf("http2", bi.member) ??
      "createSecureServer({ allowHTTP1: true, cert, key }) is the lowered http2 surface — it serves HTTP/1.1 only (ALPN never advertises h2); h2 sessions have no lowering",
    L.resolveValueSymbol(expr.expression as ts.Identifier),
  );
}
