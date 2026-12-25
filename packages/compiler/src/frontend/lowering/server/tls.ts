/* node:tls: server options (static or walked at runtime), tls.connect,
 * the tls module-function calls, and tls.rootCertificates. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { ladderFenceExpr } from "../lower-errors.js";
import { isJsSourceFile, locOf } from "../../program.js";
import {
  arrayOf,
  BYTES_U8,
  canConvertToDyn,
  DYN,
  F64,
  IrExpr,
  NETSERVER_T,
  NETSOCKET_T,
  SECURECTX_T,
  STRING,
  UNDEFINED_T,
  SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import { builtinFenceHintOf } from "../surfaces/module-lookup.js";
import { notEvaluated } from "../exprs/not-evaluated.js";
import { fenceOrDropOptionKey, sideEffectFreeOptionValue, TLS_SERVER_DOCUMENTED_OPTIONS } from "../surfaces/options.js";
import { lowerCallbackArg } from "./shared.js";

/** The cert/key PEM option of tls.createServer / https.createServer: an
 * OBJECT LITERAL whose lowered `cert` and `key` entries are strings or
 * Buffers (fs.readFileSync either way — portless reads Buffers) — a
 * runtime-valued (dyn) entry rides the tls.pemDyn extraction, throwing
 * the fence at runtime for non-PEM kinds (the divergence-66 stance).
 * Every other key fences by name; SNICallback gets the pointed hint. */
function lowerTlsServerOptions(L: Lowerer, node: ts.Expression, what: string): { cert: IrExpr; key: IrExpr } {
  if (!ts.isObjectLiteralExpression(node)) {
    L.noLowering(
      `${what} with a non-literal options argument`,
      node,
      "pass the options as an object literal: { cert, key }",
    );
  }
  const loc = locOf(node);
  let cert: IrExpr | null = null;
  let key: IrExpr | null = null;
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
    const k = (prop.name as ts.Identifier | ts.StringLiteral).text;
    if (k !== "cert" && k !== "key") {
      const init = ts.isPropertyAssignment(prop) ? prop.initializer : null;
      if ((k === "ca" || k === "rejectUnauthorized") &&
          (init === null || sideEffectFreeOptionValue(init))) {
        // Both are inert without requestCert (which fences): the server's
        // `ca` verifies CLIENT certificates and rejectUnauthorized only
        // gates that verification — Node-observably droppable, matching
        // the runtime walk's split (effectful values keep the fence).
        notEvaluated(L, prop);
        continue;
      }
      if (k === "requestCert" &&
          (init === null || init.kind === ts.SyntaxKind.FalseKeyword)) {
        continue; // Node's false default, spelled out
      }
      fenceOrDropOptionKey(
        L, prop, k, what, TLS_SERVER_DOCUMENTED_OPTIONS,
        "cert and key (PEM strings or Buffers) are the supported options",
        {
          SNICallback:
            "SNICallback lowers only on http2.createSecureServer({ allowHTTP1: true, ... }) — serve one cert/key pair here",
          requestCert:
            "client-certificate handshakes are not modeled (SEMANTICS.md divergence 55) — requestCert: false is the lowered value",
        },
      );
      continue; // an undocumented key, dropped like Node drops it
    }
    let v = initializer !== null
      ? L.lowerExpr(initializer)
      : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
    const isArrayOfPem =
      v.type.kind === "array" &&
      (v.type.elem.kind === "string" || (v.type.elem.kind === "bytes" && v.type.elem.elem === "u8"));
    if (v.type.kind === "dyn" || isArrayOfPem) {
      // A runtime PEM value (fixtures.readKey(...) — the suite's shape) or
      // the one-element-array multi-context spelling: the runtime
      // extraction accepts strings/Buffers (and one-element arrays of
      // those) and throws the catchable fence otherwise.
      v = {
        kind: "libCall",
        fn: "tls.pemDyn",
        args: [
          v.type.kind === "dyn" ? v : { kind: "dynFrom", value: v, type: DYN, loc },
          { kind: "strLit", value: `a ${what} '${k}' option`, type: STRING, loc },
        ],
        type: BYTES_U8,
        loc,
      };
    } else if (v.type.kind !== "string" && !(v.type.kind === "bytes" && v.type.elem === "u8")) {
      L.noLowering(
        `a ${what} '${k}' option of '${L.fmt(v.type)}' values`,
        prop,
        "cert/key are PEM strings or Buffers here",
      );
    }
    if (k === "cert") cert = v;
    else key = v;
  }
  if (cert === null || key === null) {
    L.noLowering(
      `${what} without both cert and key`,
      node,
      "the supported options object is { cert, key } (PEM strings or Buffers)",
    );
  }
  return { cert, key };
}

/** The options argument of tls/https createServer, split three ways: an
 * object literal takes the static walk above; a RUNTIME (dyn) value — the
 * checked-dynamic JS lane's record — passes whole to the runtime walk
 * (scr_tls_srv_opts_walk: same member split, fences thrown at runtime,
 * the divergence-66 stance); anything else keeps the compile fence. */
/** The option keys whose Node argument contracts the runtime walker
 * validates (scr_tls_opts_validate) — a literal carrying any of them
 * rides WHOLE to the walker so the typed ladders run in Node's order
 * (the static walk would fence them before validating). */
const TLS_VALIDATED_OPTIONS: ReadonlySet<string> = new Set([
  "ciphers", "passphrase", "ecdhCurve", "sessionIdContext",
  "clientCertEngine", "privateKeyEngine", "privateKeyIdentifier",
  "minVersion", "maxVersion", "handshakeTimeout", "keepAliveInitialDelay",
  "sessionTimeout", "ticketKeys",
]);

/** True when a literal options bag carries a runtime-validated key (and
 * the source is JS — TypeScript keeps its compile fences). */
function tlsLiteralNeedsRuntimeWalk(node: ts.ObjectLiteralExpression): boolean {
  if (!isJsSourceFile(node.getSourceFile())) return false;
  return node.properties.some((p) =>
    (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
    (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
    TLS_VALIDATED_OPTIONS.has(p.name.text),
  );
}

export function lowerTlsServerOptionsOrDyn(
  L: Lowerer, node: ts.Expression, what: string,
): { cert: IrExpr; key: IrExpr; dyn?: undefined } | { dyn: IrExpr } {
  if (ts.isObjectLiteralExpression(node) && !tlsLiteralNeedsRuntimeWalk(node)) {
    return lowerTlsServerOptions(L, node, what);
  }
  const v = L.lowerExpr(node);
  if (v.type.kind === "dyn") return { dyn: v };
  // A typed options RECORD binding (`const options = { key, cert, ... };
  // createServer(options)` — the Node-suite spelling): box it into the
  // dyn and hand the whole record to the runtime walk (the divergence-66
  // stance — members read at runtime, out-of-bounds ones throw the
  // catchable fence, undefined/undocumented ones drop). canConvertToDyn
  // now folds in the bytes-bearing option records the walker can box.
  if (canConvertToDyn(v.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
    return { dyn: { kind: "dynFrom", value: v, type: DYN, loc: locOf(node) } };
  }
  L.noLowering(
    `${what} with a non-literal options argument`,
    node,
    "pass the options as an object literal: { cert, key }",
  );
}

/** tls.connect — the TLS client socket. The lowered forms are
 * connect(options[, cb]) and connect(port[, host][, options][, cb]) with
 * a RUNTIME options record (the checked-dynamic JS lane's shape — a dyn
 * value, or a record that converts): the runtime walk implements
 * port/host/rejectUnauthorized/ca/servername and throws the catchable
 * fence for other documented members (the divergence-66 stance). The
 * callback (and 'secureConnect'/'connect' listeners) fires
 * post-handshake — Node's secureConnect timing. */
function lowerTlsConnectCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  const args = expr.arguments;
  const FORMS_HINT =
    "the supported forms are connect(options[, cb]) and connect(port[, host][, options][, cb]) — options implement port/host/rejectUnauthorized/ca/servername";
  if (args.length < 1 || args.length > 4 || args.some(ts.isSpreadElement)) {
    L.noLowering(`tls.connect with ${args.length} arguments`, expr, FORMS_HINT);
  }
  const isFuncish = (a: ts.Expression): boolean =>
    ts.isFunctionExpression(a) || ts.isArrowFunction(a) ||
    L.checker.getCallSignatures(L.typeOf(a)).length > 0;
  const isObjectish = (a: ts.Expression): boolean => {
    if (ts.isObjectLiteralExpression(a)) return true;
    if (isFuncish(a) || ts.isStringLiteralLike(a) || ts.isNumericLiteral(a)) return false;
    const t = L.typeOf(a);
    return (t.flags & ts.TypeFlags.Object) !== 0;
  };
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  let port: IrExpr = num(-1); // -1: the runtime reads options.port
  let host: IrExpr = { kind: "strLit", value: "", type: STRING, loc }; // "": options.host / localhost
  let optsNode: ts.Expression | null = null;
  let i = 0;
  if (isObjectish(args[0]!)) {
    optsNode = args[0]!;
    i = 1;
  } else if (isFuncish(args[0]!)) {
    L.noLowering("tls.connect with a callback-first argument shape", expr, FORMS_HINT);
  } else {
    const p = L.lowerExpr(args[0]!);
    if (p.type.kind === "f64") port = p;
    else if (p.type.kind === "dyn") port = { kind: "dynCheck", value: p, type: F64, loc };
    else L.noLowering(`tls.connect with a '${L.fmt(p.type)}' port`, args[0]!, FORMS_HINT);
    i = 1;
    if (i < args.length && !isFuncish(args[i]!) && !isObjectish(args[i]!)) {
      const h = L.lowerExpr(args[i]!);
      if (h.type.kind === "string") host = h;
      else if (h.type.kind === "dyn") host = { kind: "dynCheck", value: h, type: STRING, loc };
      else L.noLowering(`tls.connect with a '${L.fmt(h.type)}' host`, args[i]!, FORMS_HINT);
      i++;
    }
    if (i < args.length && isObjectish(args[i]!)) {
      optsNode = args[i]!;
      i++;
    }
  }
  // The options value rides whole to the runtime walk: dyn passes
  // directly; a typed record that converts boxes into the checked-dynamic tree.
  let opts: IrExpr;
  if (optsNode !== null) {
    const o = L.lowerExpr(optsNode);
    if (o.type.kind === "dyn") {
      opts = o;
    } else if (canConvertToDyn(o.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
      opts = { kind: "dynFrom", value: o, type: DYN, loc };
    } else {
      L.noLowering(
        `tls.connect with a '${L.fmt(o.type)}' options record`,
        optsNode,
        FORMS_HINT,
      );
    }
  } else {
    if (port.kind === "numLit" && port.value === -1) {
      L.noLowering("tls.connect without a port or options", expr, FORMS_HINT);
    }
    // No options: Node's defaults (rejectUnauthorized: true) — the
    // runtime walk reads an absent record (the dyn undefined).
    opts = {
      kind: "dynFrom",
      value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
      type: DYN,
      loc,
    };
  }
  let cb: IrExpr | null = null;
  if (i < args.length) {
    if (i !== args.length - 1 || !isFuncish(args[i]!)) {
      L.noLowering("tls.connect with this argument shape", expr, FORMS_HINT);
    }
    const r = lowerCallbackArg(
      L, args[i]!, "secureConnect listeners", 0,
      () => false,
      "use ()",
      [],
    );
    cb = r.cb;
  }
  return cb !== null
    ? { kind: "libCall", fn: "tls.connectCb", args: [port, host, opts, cb], type: NETSOCKET_T, loc }
    : { kind: "libCall", fn: "tls.connect", args: [port, host, opts], type: NETSOCKET_T, loc };
}

/** Module-function calls on tls import bindings: createServer(options[,
 * secureConnectionListener]) — the listener fires post-handshake with a
 * socket that behaves exactly like a net socket. Everything else the
 * module declares fences qualified (createSecureContext and connect
 * carry pointed hints from the fence-hint table). */
export function lowerTlsModuleCall(L: Lowerer, expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,): IrExpr {
  const args = expr.arguments;
  if (bi.member === "createServer") {
    if (args.length < 1 || args.length > 2) {
      L.noLowering(
        `createServer with ${args.length} arguments`,
        expr,
        "the supported form is createServer({ cert, key }, socket => ...)",
      );
    }
    const opts = lowerTlsServerOptionsOrDyn(L, args[0]!, "tls.createServer");
    if (args.length === 1) {
      return opts.dyn !== undefined
        ? { kind: "libCall", fn: "tls.createServerDyn", args: [opts.dyn], type: NETSERVER_T, loc }
        : { kind: "libCall", fn: "tls.createServer", args: [opts.cert, opts.key], type: NETSERVER_T, loc };
    }
    const { cb } = lowerCallbackArg(
      L, args[1]!, "secureConnection listeners", 1,
      (p) => p.kind === "netSocket",
      "use (socket) or ()",
      [NETSOCKET_T],
    );
    return opts.dyn !== undefined
      ? { kind: "libCall", fn: "tls.createServerDynCb", args: [opts.dyn, cb], type: NETSERVER_T, loc }
      : { kind: "libCall", fn: "tls.createServerCb", args: [opts.cert, opts.key, cb], type: NETSERVER_T, loc };
  }
  if (bi.member === "connect") {
    return lowerTlsConnectCall(L, expr, loc);
  }
  if (bi.member === "getCACertificates" && args.length === 1 && !args.some(ts.isSpreadElement) &&
      isJsSourceFile(expr.getSourceFile())) {
    // The type-argument ladder (validateString + the documented name
    // set); the real CA list has no lowering, so a valid name meets the
    // compiler-rendered fence after the validation.
    const raw = L.lowerExpr(args[0]!);
    if (raw.type.kind === "dyn" || raw.kind === "unitLit" || L.dynConvertible(raw.type)) {
      const t: IrExpr = raw.type.kind === "dyn" ? raw : { kind: "dynFrom", value: raw, type: DYN, loc };
      return {
        kind: "libCall",
        fn: "tls.caCertsChk",
        args: [t, ladderFenceExpr(L, "tls.getCACertificates", expr)],
        type: L.mapTypeOf(L.typeOf(expr)) ?? DYN,
        loc,
      };
    }
  }
  if (bi.member === "createSecureContext") {
    // createSecureContext({ cert, key }) → the opaque SecureContext handle
    // an SNI callback answers with. The minimal honest form: exactly the
    // cert/key pair (PEM strings or Buffers — the createServer options
    // walk, reused); ca/ciphers/etc. fence by name there.
    if (args.length !== 1) {
      L.noLowering(
        `createSecureContext with ${args.length} arguments`,
        expr,
        "the supported form is createSecureContext({ cert, key })",
      );
    }
    const opts = lowerTlsServerOptionsOrDyn(L, args[0]!, "tls.createSecureContext");
    if (opts.dyn !== undefined) {
      return { kind: "libCall", fn: "tls.createSecureContextDyn", args: [opts.dyn], type: SECURECTX_T, loc };
    }
    return { kind: "libCall", fn: "tls.createSecureContext", args: [opts.cert, opts.key], type: SECURECTX_T, loc };
  }
  // The CA-store introspection pair (its own link gate in the C runtime,
  // no mbedTLS): getCACertificates(type?) answers the per-type cached PEM
  // string array (an omitted type completes to "default", Node's own
  // default; unknown strings throw Node's ERR_INVALID_ARG_VALUE at
  // runtime), and setDefaultCACertificates(certs) replaces the default
  // set and the client trust anchors. rootCertificates is a VALUE read —
  // lowerTlsRootCertificates below.
  if (bi.member === "getCACertificates") {
    if (args.length > 1) {
      L.noLowering(`getCACertificates with ${args.length} arguments`, expr);
    }
    const typeArg: IrExpr = args.length === 1
      ? L.lowerExprExpecting(args[0]!, STRING)
      : { kind: "strLit", value: "default", type: STRING, loc };
    return { kind: "libCall", fn: "tlsca.get", args: [typeArg], type: arrayOf(STRING), loc };
  }
  if (bi.member === "setDefaultCACertificates") {
    if (args.length !== 1) {
      L.noLowering(`setDefaultCACertificates with ${args.length} arguments`, expr);
    }
    const certs = L.lowerExpr(args[0]!);
    if (certs.type.kind !== "array" || certs.type.elem.kind !== "string") {
      L.noLowering(
        `setDefaultCACertificates of a '${L.fmt(certs.type)}' value`,
        args[0]!,
        "a string[] of PEM certificates is the lowered shape — decode Buffer/typed-array entries to strings first",
      );
    }
    return { kind: "libCall", fn: "tlsca.set", args: [certs], type: VOID, loc };
  }
  L.noLowering(
    `tls.${bi.member}`,
    expr,
    builtinFenceHintOf("tls", bi.member) ??
      "createServer({ cert, key }, handler) and createSecureContext({ cert, key }) are the lowered tls module functions",
    L.resolveValueSymbol(expr.expression as ts.Identifier),
  );
}

/** The tls.rootCertificates VALUE read (any import spelling): the same
 * cached array getCACertificates("bundled") answers — Node's own
 * equality (test-tls-get-ca-certificates-bundled pins certs ===
 * rootCertificates). Null for other members (the property chains keep
 * trying). */
export function lowerTlsRootCertificates(L: Lowerer, bi: { module: string; member: string }, loc: SrcLoc): IrExpr | null {
  if (bi.module !== "tls" || bi.member !== "rootCertificates") return null;
  return { kind: "libCall", fn: "tlsca.root", args: [], type: arrayOf(STRING), loc };
}
