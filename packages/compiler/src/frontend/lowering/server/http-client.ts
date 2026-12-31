/* The http/https client request (request/get and their options), and its headers option. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import {
  arrayOf,
  BOOL,
  DYN,
  F64,
  HTTPCLIENTREQ_T,
  HTTPREQ_T,
  IrExpr,
  IrLibFn,
  IrStmt,
  STRING,
  UNDEFINED_T,
  SrcLoc,
} from "../../../ir/nodes.js";
import { fenceOrDropOptionKey, HTTP_CLIENT_DOCUMENTED_OPTIONS, HTTPS_CLIENT_DOCUMENTED_OPTIONS } from "../surfaces/options.js";
import { evaluatedAround } from "../exprs/literal-arg.js";
import { readableLater } from "../exprs/operand-hold.js";
import { conditionalSpreadOf } from "../exprs/object-literal-members.js";
import type { HttpClientFnBinding } from "./client-fn.js";
import { atHeaderKey, checkedHeaders, headerKeyGuard, staticHeaderKeyOf } from "./h2-headers.js";
import { stripParensAndCasts } from "./http2-module.js";
import { lowerCallbackArg, boolLit } from "./shared.js";
import { testedNow } from "../exprs/carried-tests.js";

/** http.request(options[, cb]) / http.get(options[, cb]) — the client.
 * The options argument must be an OBJECT LITERAL; the lowered keys are
 * hostname/host, port, path, method, timeout, and headers (a nested
 * object literal with string values, or any Record whose values are
 * strings / `string | undefined` — the env.pairs shape). Every other key
 * fences by name. The callback registers as once('response'); get() is
 * request() plus the eager end(). A URL-STRING first argument takes the
 * requestUrl row instead (both schemes; see below). `secure` is the https
 * spelling: port defaults to 443 and the rejectUnauthorized (boolean)
 * and ca (PEM string/Buffer) options join the lowered set. A
 * HttpClientFnBinding as `secure` is the requestFn-binding mode: whether
 * the dial is TLS is a RUNTIME bool (the binding's condition, re-lowered
 * per use — a pure identifier read), the port default follows it (443 /
 * 80), the https extras stay lowered (the plain arm ignores them at
 * runtime, exactly Node's http.request with TLS options), and the one
 * supported options SPREAD is the conditional `...(c ? {
 * rejectUnauthorized: <bool> } : {})` (either orientation) — the
 * portless isProxyRunning shape. */
export function lowerHttpClientCall(L: Lowerer, expr: ts.CallExpression, member: "request" | "get",
  loc: SrcLoc, secure: boolean | HttpClientFnBinding = false): IrExpr {
  const binding = typeof secure === "object" ? secure : null;
  const secureish = binding !== null || secure === true;
  /** A FRESH lowering of the binding's secure condition (pure identifier
   * read — each use is its own IR). */
  const secureExpr = (): IrExpr => {
    const c = L.lowerCondition(binding!.cond);
    return binding!.trueSecure
      ? c
      : { kind: "unary", op: "!", operand: c, type: BOOL, loc };
  };
  const args = expr.arguments;
  if (args.length < 1 || args.length > 2) {
    L.noLowering(
      `${member} with ${args.length} arguments`,
      expr,
      `the supported form is ${member}(options[, callback])`,
    );
  }
  const optsNode = args[0]!;
  if (!ts.isObjectLiteralExpression(optsNode)) {
    const t = L.mapTypeOf(L.typeOf(optsNode));
    if ((t?.kind === "string" || t?.kind === "url") && binding === null) {
      // The URL-string form — http.get(`http://127.0.0.1:${port}/x`[, cb])
      // and its https spelling: the runtime parses through the WHATWG unit
      // and dials; unparsable inputs and a scheme that is not the calling
      // module's throw catchably (may-throw seed). No options means Node's
      // defaults, which for https is verification against the default
      // trust anchors. The requestFn binding has no URL row — whether the
      // dial is TLS is only known at runtime there, and the two schemes
      // reject each other's URLs.
      // A URL OBJECT is its href through the same parse — Node's own
      // reading of the argument, and the serialization round-trips.
      const url: IrExpr = t.kind === "url"
        ? { kind: "libCall", fn: "url.href", args: [L.lowerExpr(optsNode)], type: STRING, loc }
        : L.lowerExprExpecting(optsNode, STRING);
      const methodLit: IrExpr = { kind: "strLit", value: "GET", type: STRING, loc };
      const autoEnd = boolLit(member === "get", loc);
      const isTls = secure === true;
      if (args.length === 1) {
        const fn = isTls ? "https.requestUrl" as const : "http.requestUrl" as const;
        return { kind: "libCall", fn, args: [url, methodLit, autoEnd], type: HTTPCLIENTREQ_T, loc };
      }
      const { cb } = lowerCallbackArg(
        L, args[1]!, "response callbacks", 1,
        (p) => p.kind === "httpReq",
        "use (res) or ()",
        [HTTPREQ_T],
      );
      const fn = isTls ? "https.requestUrlCb" as const : "http.requestUrlCb" as const;
      return { kind: "libCall", fn, args: [url, methodLit, autoEnd, cb], type: HTTPCLIENTREQ_T, loc };
    }
    L.noLowering(
      t?.kind === "string"
        ? `a URL-string first argument through a request-function binding`
        : `${member} with a non-literal options argument`,
      optsNode,
      t?.kind === "string"
        // Only the binding mode reaches here now: the scheme would have to
        // agree with a dial chosen at runtime.
        ? "call http.request / https.request directly for the URL-string form, or pass the options as an object literal"
        : "pass the options as an object literal: { hostname, port, path, method, timeout?, headers? }",
    );
  }
  let host: IrExpr | null = null;
  let port: IrExpr | null = null;
  let path: IrExpr | null = null;
  let method: IrExpr | null = null;
  let timeout: IrExpr | null = null;
  let headers: IrExpr | null = null;
  let reject: IrExpr | null = null;
  let ca: IrExpr | null = null;
  let connCb: IrExpr | null = null;
  /** agent: false through a request-function binding (whose rows take no
   * agent) — inject Connection: close into the request head. */
  let agentClose: ts.Node | null = null;
  /** agent: <Agent value> (or false) — the requestAgent rows thread it. */
  let agentVal: IrExpr | null = null;
  /** The agent: false entry, when agentVal is its dyn false. */
  let agentFalse: ts.Node | null = null;
  /** The checks of the header names the text does not prove (S162). */
  const headerChecks: IrStmt[] = [];
  for (const prop of optsNode.properties) {
    // Shorthand entries ({ port } for { port: port }) are the natural
    // spelling at these call sites — the shorthand's VALUE lowering
    // resolves the local binding (lowerShorthandValue), not the property
    // symbol.
    // The conditional-spread idiom `...(c ? { rejectUnauthorized: <bool>
    // } : {})` (either orientation) — the portless isProxyRunning shape:
    // the option applies exactly when c holds, and Node's default (true,
    // verify) is what the empty arm leaves in place, so the value lowers
    // as one ternary over c. Only the https-capable modes accept it (the
    // plain client has no TLS layer to configure).
    if (ts.isSpreadAssignment(prop)) {
      const cs = conditionalSpreadOf(prop.expression);
      if (cs !== null && cs !== "unsupported" && cs.props.length === 1 &&
          cs.props[0]!.name.text === "rejectUnauthorized" &&
          ts.isPropertyAssignment(cs.props[0]!) && secureish) {
        const cond = L.lowerCondition(cs.cond);
        const v = L.lowerExpr((cs.props[0] as ts.PropertyAssignment).initializer);
        if (v.type.kind !== "bool") {
          L.noLowering(
            `a ${member} 'rejectUnauthorized' option of '${L.fmt(v.type)}' values`,
            cs.props[0]!,
            "the option value must be a boolean",
          );
        }
        const dflt = boolLit(true, loc); /* Node's default: verify */
        reject = {
          kind: "ternary",
          cond,
          then: cs.whenTrue ? v : dflt,
          else_: cs.whenTrue ? dflt : v,
          type: BOOL,
          loc,
        };
        continue;
      }
      L.noLowering(
        `${member} with this options spread`,
        prop,
        secureish
          ? "the one supported spread is the conditional `...(c ? { rejectUnauthorized: <bool> } : {})` (either orientation) — write other members inline"
          : "spreads have no lowering here — write each option inline",
      );
    }
    let initializer: ts.Expression | null;
    if (ts.isPropertyAssignment(prop) &&
        (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      initializer = prop.initializer;
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      initializer = null;
    } else {
      L.noLowering(
        `${member} options with computed keys`,
        prop,
        "each option must be a plain `name: value` (or shorthand) entry with a literal key",
      );
    }
    const key = (prop.name as ts.Identifier | ts.StringLiteral).text;
    const lowerVal = (want: "string" | "f64"): IrExpr => {
      const v = initializer !== null
        ? L.lowerExpr(initializer)
        : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
      // A checked-dynamic value (an untyped JS binding carrying the
      // port/path through a helper): dynCheck validates it into the
      // option's type — a mismatch is the catchable path-annotated
      // TypeError, the boundary's stance.
      if (v.type.kind === "dyn") {
        return { kind: "dynCheck", value: v, type: want === "string" ? STRING : F64, loc: locOf(prop) };
      }
      if (v.type.kind !== want) {
        L.noLowering(
          `a ${member} '${key}' option of '${L.fmt(v.type)}' values`,
          prop,
          want === "string" ? "the option value must be a string" : "the option value must be a number",
        );
      }
      return v;
    };
    switch (key) {
      case "hostname":
      case "host":
        host = lowerVal("string");
        break;
      case "port":
        port = lowerVal("f64");
        break;
      case "path":
        path = lowerVal("string");
        break;
      case "method":
        method = lowerVal("string");
        break;
      case "timeout": {
        // Node: `options.timeout !== undefined` → getTimerDuration, so the
        // runtime takes the value itself (a dyn value unchecked: Node's
        // validateNumber answers a non-number) and `undefined` for none.
        const v = initializer !== null
          ? L.lowerExpr(initializer)
          : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
        if (v.type.kind === "dyn") {
          timeout = v;
        } else if (v.type.kind === "f64") {
          timeout = { kind: "dynFrom", value: v, type: DYN, loc: locOf(prop) };
        } else {
          L.noLowering(
            `a ${member} 'timeout' option of '${L.fmt(v.type)}' values`,
            prop,
            "the option value must be a number",
          );
        }
        break;
      }
      case "headers":
        if (initializer === null) {
          L.noLowering(`${member} with a shorthand headers option`, prop, "spell it out: headers: theHeaders");
        }
        headers = lowerClientHeadersOption(L, initializer, headerChecks);
        break;
      case "createConnection": {
        // The caller's own dialer: a `() => net.Socket` closure the
        // runtime invokes once, synchronously (the proxy's loopback
        // dial). https keeps the fence — the TLS client owns its socket —
        // and the binding mode inherits it (its https arm would).
        if (secureish) {
          L.noLowering(
            `${member} with a createConnection option`,
            prop,
            "the https client dials its own TLS socket — pass hostname/port",
          );
        }
        if (initializer === null) {
          L.noLowering(`${member} with a shorthand createConnection option`, prop, "spell it out: createConnection: theDialer");
        }
        const v = L.lowerExpr(initializer);
        if (v.type.kind !== "func" || v.type.params.length !== 0 || v.type.ret.kind !== "netSocket") {
          L.noLowering(
            `a ${member} 'createConnection' option of '${L.fmt(v.type)}' values`,
            prop,
            "the dialer is () => net.Socket — no arguments, returning the socket to use",
          );
        }
        connCb = v;
        break;
      }
      case "rejectUnauthorized": {
        if (!secureish) {
          L.noLowering(
            `${member} option 'rejectUnauthorized'`,
            prop,
            "rejectUnauthorized is an https.request option — the plain http client has no TLS layer",
          );
        }
        const v = initializer !== null
          ? L.lowerExpr(initializer)
          : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
        if (v.type.kind !== "bool") {
          L.noLowering(
            `a ${member} 'rejectUnauthorized' option of '${L.fmt(v.type)}' values`,
            prop,
            "the option value must be a boolean",
          );
        }
        reject = v;
        break;
      }
      case "ca": {
        if (!secureish) {
          L.noLowering(
            `${member} option 'ca'`,
            prop,
            "ca is an https.request option — the plain http client has no TLS layer",
          );
        }
        const v = initializer !== null
          ? L.lowerExpr(initializer)
          : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
        if (v.type.kind !== "string" && !(v.type.kind === "bytes" && v.type.elem === "u8")) {
          L.noLowering(
            `a ${member} 'ca' option of '${L.fmt(v.type)}' values`,
            prop,
            "the ca is a PEM string or Buffer here",
          );
        }
        ca = v;
        break;
      }
      case "agent": {
        // Node's agent option. `false` asks for a one-shot dial with
        // Connection: close — exactly the compiled client's connection
        // model, so it LOWERS (the header injects below). null/undefined
        // pick the default agent, whose keep-alive request header the
        // compiled client already sends (socket REUSE stays the
        // documented divergence either way). An Agent VALUE (the lowered
        // `new http.Agent(...)` handle — a checked-dynamic value) threads
        // through the requestAgent rows: getName-keyed maxSockets
        // accounting over one-dial-per-request connections; a runtime
        // non-Agent value is Node's ERR_INVALID_ARG_TYPE.
        const e = initializer !== null ? stripParensAndCasts(initializer) : null;
        if (e !== null && e.kind === ts.SyntaxKind.FalseKeyword) {
          // Node: `new defaultAgent.constructor()` — a fresh default Agent
          // per request. The agent rows take it as the dyn `false` both
          // runtimes read as that one-shot Agent.
          if (binding !== null) {
            agentClose = prop;
            break;
          }
          agentVal = {
            kind: "dynFrom",
            value: { kind: "boolLit", value: false, type: BOOL, loc: locOf(prop) },
            type: DYN,
            loc: locOf(prop),
          };
          agentFalse = prop;
          break;
        }
        if (e !== null &&
            (e.kind === ts.SyntaxKind.NullKeyword ||
             (ts.isIdentifier(e) && e.text === "undefined"))) {
          break; // the default agent: what the agent-free call compiles
        }
        const v = initializer !== null
          ? L.lowerExpr(initializer)
          : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
        if (v.type.kind !== "dyn") {
          L.noLowering(
            `a ${member} 'agent' option of '${L.fmt(v.type)}' values`,
            prop,
            "the agent is the checked-dynamic Agent handle new http.Agent(...) answers " +
              "(or false / null / undefined)",
          );
        }
        agentVal = v;
        break;
      }
      default:
        fenceOrDropOptionKey(
          L, prop, key, member,
          secureish ? HTTPS_CLIENT_DOCUMENTED_OPTIONS : HTTP_CLIENT_DOCUMENTED_OPTIONS,
          secureish
            ? "hostname/host, port, path, method, timeout, headers, agent, rejectUnauthorized, and ca are the supported options"
            : "hostname/host, port, path, method, timeout, headers, and agent are the supported options",
        );
    }
  }
  if (agentClose !== null) {
    // agent: false through a request-function binding → Node's one-shot
    // Agent sends `Connection: close` and tears the socket down with the
    // response, which is the binding rows' own connection model, so the
    // header is the whole lowering. A user-set connection header would
    // keep that Agent's socket alive instead, and a non-literal headers
    // record cannot be checked for one: both fence.
    const strLitAt = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
    if (headers === null) {
      headers = { kind: "arrayLit", elems: [strLitAt("Connection"), strLitAt("close")], type: arrayOf(STRING), loc };
    } else if (headers.kind === "arrayLit") {
      const hasConnection = headers.elems.some(
        (el, i) => i % 2 === 0 && el.kind === "strLit" && el.value.toLowerCase() === "connection",
      );
      if (hasConnection) {
        L.noLowering(
          `${member} through a module-function binding with agent: false and a Connection header`,
          agentClose,
          "call http.request/https.request directly for agent: false with a Connection header",
        );
      }
      headers = { ...headers, elems: [...headers.elems, strLitAt("Connection"), strLitAt("close")] };
    } else {
      L.noLowering(
        `${member} with agent: false and a non-literal headers record`,
        agentClose,
        "agent: false lowers by injecting Connection: close into a LITERAL headers object — " +
          "add connection: \"close\" to the record instead, or write the headers inline",
      );
    }
  }
  const strLit = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
  const numLit = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  if (connCb !== null && (host !== null || port !== null)) {
    // Node would use host/port only for the Host header once a dialer
    // exists — a silent half-use; set headers.host instead.
    L.noLowering(
      `${member} mixing createConnection with hostname/host/port`,
      optsNode,
      "the dialer supplies the socket — set the Host header via headers: { host: ... } instead",
    );
  }
  if (agentVal !== null && connCb !== null) {
    L.noLowering(
      agentFalse !== null ? `${member} mixing agent: false with createConnection` : `${member} mixing an agent value with createConnection`,
      agentFalse ?? optsNode,
      agentFalse !== null
        ? "Node's one-shot Agent dials with its own createConnection and ignores the option — pass one or the other"
        : "both own the dial — pass one or the other",
    );
  }
  if (agentVal !== null && binding !== null) {
    L.noLowering(
      `${member} through a module-function binding with an agent value`,
      optsNode,
      "call http.request/https.request directly when passing an Agent",
    );
  }
  // The library call takes the options in its own order, not the
  // literal's. Where a header name is checked, an option may write the key
  // another reads, so each is evaluated at its place in the literal.
  const held: IrStmt[] = [];
  if (headerChecks.length > 0) {
    const hold = (e: IrExpr | null): IrExpr | null => {
      if (e === null) return e;
      if (readableLater(L, e)) return testedNow(e, held);
      const t = L.declareHiddenLocal("%opt", e.type);
      held.push({ kind: "varDecl", localId: t.id, init: e, loc });
      return { kind: "varRef", localId: t.id, type: e.type, loc };
    };
    for (const prop of optsNode.properties) {
      const key = ts.isSpreadAssignment(prop) ? "rejectUnauthorized" : (prop.name as ts.Identifier | ts.StringLiteral).text;
      if (key === "hostname" || key === "host") host = hold(host);
      else if (key === "port") port = hold(port);
      else if (key === "path") path = hold(path);
      else if (key === "method") method = hold(method);
      else if (key === "timeout") timeout = hold(timeout);
      else if (key === "headers") headers = hold(headers);
      else if (key === "createConnection") connCb = hold(connCb);
      else if (key === "rejectUnauthorized") reject = hold(reject);
      else if (key === "ca") ca = hold(ca);
      else if (key === "agent") agentVal = hold(agentVal);
    }
  }
  /** The request, once the callback has evaluated and the names are checked. */
  const request = (fn: IrLibFn, opts: IrExpr[], cb: IrExpr[]): IrExpr => {
    const call = (after: IrExpr[]): IrExpr => ({ kind: "libCall", fn, args: [...opts, ...after], type: HTTPCLIENTREQ_T, loc });
    if (headerChecks.length === 0) return call(cb);
    const { stmts, after } = evaluatedAround(L, [], [], cb, loc);
    return { kind: "seqExpr", stmts: [...held, ...stmts, ...headerChecks], result: call(after), type: HTTPCLIENTREQ_T, loc };
  };
  host ??= strLit("localhost");
  // The binding mode's default port follows the runtime dial: 443 on the
  // TLS arm, 80 on the plain one — exactly each client's own default.
  // With an AGENT the sentinel -1 says "no port option": the runtime
  // consults the agent's (settable) defaultPort first, Node's merge.
  port ??= binding !== null
    ? { kind: "ternary", cond: secureExpr(), then: numLit(443), else_: numLit(80), type: F64, loc }
    : agentVal !== null ? numLit(-1)
    : numLit(secure === true ? 443 : 80);
  path ??= strLit("/");
  method ??= strLit("GET");
  timeout ??= {
    kind: "dynFrom",
    value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
    type: DYN,
    loc,
  };
  headers ??= { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc };
  const autoEnd = boolLit(member === "get", loc);
  if (connCb !== null) {
    const base = [connCb, path, method, timeout, headers, autoEnd];
    if (args.length === 1) {
      return request("http.requestConn", base, []);
    }
    const { cb } = lowerCallbackArg(
      L, args[1]!, "response callbacks", 1,
      (p) => p.kind === "httpReq",
      "use (res) or ()",
      [HTTPREQ_T],
    );
    return request("http.requestConnCb", base, [cb]);
  }
  const base = [host, port, path, method, timeout, headers, autoEnd];
  if (secureish) {
    reject ??= boolLit(true, loc); /* Node's default: verify */
    ca ??= strLit(""); /* none: /etc/ssl/cert.pem stands in for Node's roots */
    base.push(reject, ca);
  }
  if (agentVal !== null) base.push(agentVal);
  if (binding !== null) base.unshift(secureExpr());
  if (args.length === 1) {
    const fn: IrLibFn = binding !== null ? "https.requestFn"
      : secure === true ? (agentVal !== null ? "https.requestAgent" : "https.request")
      : agentVal !== null ? "http.requestAgent" : "http.request";
    return request(fn, base, []);
  }
  const { cb } = lowerCallbackArg(
    L, args[1]!, "response callbacks", 1,
    (p) => p.kind === "httpReq",
    "use (res) or ()",
    [HTTPREQ_T],
  );
  const fn: IrLibFn = binding !== null ? "https.requestFnCb"
    : secure === true ? (agentVal !== null ? "https.requestAgentCb" : "https.requestCb")
    : agentVal !== null ? "http.requestAgentCb" : "http.requestCb";
  return request(fn, base, [cb]);
}

/** The headers option of http.request: an object literal with literal
 * keys and string values packs into the flat [k0, v0, k1, v1, ...] pairs
 * array directly; any other expression must be a Record whose values are
 * strings (or `string | undefined` — absent entries drop, the env-option
 * rule), flattened by the interned env.pairs helper. `late` takes the
 * checks of the keys the text does not prove (headerKeyGuard) where the
 * caller evaluates more before Node reads the names; without it they run
 * right after the literal. */
export function lowerClientHeadersOption(L: Lowerer, node: ts.Expression, late?: IrStmt[]): IrExpr {
  const loc = locOf(node);
  if (ts.isObjectLiteralExpression(node)) {
    const elems: IrExpr[] = [];
    const checks: IrStmt[] = late ?? [];
    for (const prop of node.properties) {
      const key = ts.isPropertyAssignment(prop) ? staticHeaderKeyOf(L, prop) : null;
      if (!ts.isPropertyAssignment(prop) || key === null) {
        L.noLowering(
          "request headers with dynamic keys, spreads, or shorthand entries",
          prop,
          "each header must be a `name: value` entry whose key is a literal (or a string-literal-typed const: [PORTLESS_HEADER])",
        );
      }
      const guard = headerKeyGuard(L, prop, key);
      let value = L.lowerExpr(prop.initializer);
      if (value.type.kind === "f64") {
        // Node formats number values via String(n) — the same ToString.
        value = { kind: "toString", operand: value, type: STRING, loc };
      }
      if (value.type.kind !== "string") {
        L.noLowering(
          `request header values of type '${L.fmt(value.type)}'`,
          prop.initializer,
          "header values are strings or numbers here",
        );
      }
      elems.push({ kind: "strLit", value: key, type: STRING, loc });
      elems.push(atHeaderKey(guard, value));
      if (guard !== null) checks.push(...guard.check);
    }
    const pairs: IrExpr = { kind: "arrayLit", elems, type: arrayOf(STRING), loc };
    return late === undefined ? checkedHeaders(L, pairs, checks, loc) : pairs;
  }
  const v = L.lowerExpr(node);
  if (v.type.kind !== "record") {
    L.noLowering(
      `request headers of '${L.fmt(v.type)}' values`,
      node,
      "pass an object literal or a Record<string, string>",
    );
  }
  const helper = L.headersToPairsHelper(v.type.shapeId, loc);
  if (helper === null) {
    L.noLowering(
      `request headers of '${L.fmt(v.type)}' values`,
      node,
      "header values must be strings (or string | undefined)",
    );
  }
  return { kind: "call", callee: helper, args: [v], type: arrayOf(STRING), loc };
}
