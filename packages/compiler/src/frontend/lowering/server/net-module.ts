/* node:net module-function calls (createServer, connect,
 * createConnection — named and namespace import forms) and the connect
 * options bag with its validation ladders. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { ladderFenceExpr } from "../lower-errors.js";
import { isJsSourceFile } from "../../program.js";
import { DYN, F64, IrExpr, IrType, NETSERVER_T, NETSOCKET_T, STRING, SrcLoc } from "../../../ir/nodes.js";
import { builtinModuleFnOf } from "../surfaces/module-lookup.js";
import { lowerHttpModuleCall, lowerHttpsModuleCall } from "./http-server.js";
import { lowerHttp2ModuleCall } from "./http2-module.js";
import { lowerCallbackArg } from "./shared.js";
import { lowerTlsModuleCall } from "./tls.js";

/** The lowered value members of the net module — the surfaces/module-fns.ts table's
 * spoke-side twin (the call SHAPES are all special-cased here, so the
 * entries carry no param/result rows). */
export const NET_MODULE_FNS: ReadonlySet<string> = new Set([
  "createServer",
  "connect",
  "createConnection",
]);

/** Module-function calls on net import bindings: createServer(handler?),
 * connect/createConnection(port[, host][, cb]). Null for other modules
 * (the caller falls through to the ordinary builtin tables); every net
 * member lands here — unlowered ones fence with their module-qualified
 * name. */
export function lowerNetModuleCall(L: Lowerer, expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,): IrExpr | null {
  if (bi.module === "http") return lowerHttpModuleCall(L, expr, bi, loc);
  if (bi.module === "https") return lowerHttpsModuleCall(L, expr, bi, loc);
  if (bi.module === "tls") return lowerTlsModuleCall(L, expr, bi, loc);
  if (bi.module === "http2") return lowerHttp2ModuleCall(L, expr, bi, loc);
  if (bi.module !== "net") return null;
  // Members with ordinary surfaces/module-fns.ts table entries (the autoselect
  // budget pair) ride the generic path — null hands the dispatch back.
  if (builtinModuleFnOf(L, "net", bi.member)) return null;
  const args = expr.arguments;
  if (bi.member === "createServer") {
    if (args.length === 0) {
      return { kind: "libCall", fn: "net.createServer", args: [], type: NETSERVER_T, loc };
    }
    if (args.length === 1) {
      // A provably-non-object, non-function argument (the invalid-input
      // probes: createServer('path'), createServer(0)): Node throws
      // ERR_INVALID_ARG_TYPE on 'options' before any server exists. DYN
      // result — the checked-dynamic lane's concise arrows box it, and
      // the throw means it never materializes.
      if (isJsSourceFile(expr.getSourceFile())) {
        const t = L.mapTypeOf(L.typeOf(args[0]!));
        if (t !== null && (t.kind === "string" || t.kind === "f64" || t.kind === "bool")) {
          const raw = L.lowerExpr(args[0]!);
          return {
            kind: "libCall",
            fn: "error.argTypeThrow",
            args: [
              { kind: "strLit", value: "options", type: STRING, loc },
              { kind: "strLit", value: "of type object", type: STRING, loc },
              { kind: "dynFrom", value: raw, type: DYN, loc },
            ],
            type: NETSERVER_T,
            loc,
          };
        }
      }
      const { cb } = lowerCallbackArg(
        L, args[0]!, "connection handlers", 1,
        (p) => p.kind === "netSocket",
        "use (socket) or ()",
        [NETSOCKET_T],
      );
      return { kind: "libCall", fn: "net.createServerCb", args: [cb], type: NETSERVER_T, loc };
    }
    L.noLowering(
      `createServer with ${args.length} arguments`,
      expr,
      "the supported forms are createServer() and createServer(socket => ...)",
    );
  }
  if (bi.member === "connect" || bi.member === "createConnection") {
    // The options-object form — connect({ port, host?, autoSelectFamily?,
    // lookup? }): portless's createLoopbackConnection. A `lookup` function
    // OVERRIDES resolution: the runtime invokes it as Node does —
    // lookup(hostname, options, callback) with callback(err, addresses)
    // — and dials the answered addresses IN ORDER, each connect failure
    // trying the next (the fixed-list autoSelectFamily behavior;
    // autoSelectFamily must be the literal `true` alongside it, portless's
    // spelling — without it Node would dial only the first address). The
    // no-lookup form is connect(port, host) with the option spellings.
    if (args.length >= 1 && ts.isObjectLiteralExpression(args[0]!)) {
      return lowerNetConnectOptions(L, expr, bi.member, loc);
    }
    // A RUNTIME option bag (a record binding or dyn value — the
    // invalid-input probes build theirs with computed keys): the
    // checked-dynamic walk validates Node-order and the compiler-rendered
    // fence is the post-validation tail.
    if (args.length === 1 && isJsSourceFile(expr.getSourceFile())) {
      const t = L.mapTypeOf(L.typeOf(args[0]!));
      if (t !== null && (t.kind === "dyn" || t.kind === "record")) {
        const raw = L.lowerExpr(args[0]!);
        if (raw.type.kind === "dyn" || L.dynConvertible(raw.type)) {
          const bag: IrExpr = raw.type.kind === "dyn" ? raw : { kind: "dynFrom", value: raw, type: DYN, loc };
          return {
            kind: "libCall",
            fn: "net.connectOptsChk",
            args: [bag, ladderFenceExpr(L, `${bi.member} with a runtime options record`, expr,
              "pass the options as an object literal — port, host, autoSelectFamily, autoSelectFamilyAttemptTimeout, and lookup are the supported options")],
            type: NETSOCKET_T,
            loc,
          };
        }
      }
    }
    if (args.length < 1 || args.length > 3) {
      L.noLowering(
        `${bi.member} with ${args.length} arguments`,
        expr,
        `the supported form is ${bi.member}(port, host?, connectListener?)`,
      );
    }
    const port = L.lowerExprExpecting(args[0]!, F64);
    // The optional middle host: a 2-arg call's second argument is the
    // host when string-typed, the connect listener when func-typed.
    let hostNode: ts.Expression | undefined;
    let cbNode: ts.Expression | undefined;
    if (args.length === 2) {
      if (L.mapTypeOf(L.typeOf(args[1]!))?.kind === "string") hostNode = args[1];
      else cbNode = args[1];
    } else if (args.length === 3) {
      hostNode = args[1];
      cbNode = args[2];
    }
    const host: IrExpr = hostNode
      ? L.lowerExprExpecting(hostNode, STRING)
      : { kind: "strLit", value: "localhost", type: STRING, loc };
    if (!cbNode) {
      return { kind: "libCall", fn: "net.connect", args: [port, host], type: NETSOCKET_T, loc };
    }
    const { cb } = lowerCallbackArg(
      L, cbNode, "connect listeners", 0,
      () => false,
      "use ()",
        [],
    );
    return { kind: "libCall", fn: "net.connectCb", args: [port, host, cb], type: NETSOCKET_T, loc };
  }
  L.noLowering(
    `net.${bi.member}`,
    expr,
    "createServer, connect, and createConnection are the lowered net module functions",
    L.resolveValueSymbol(expr.expression as ts.Identifier),
  );
}

/** True when `t` is the lookup-function shape the connect lowering
 * accepts: (hostname: string, options: unknown, callback) => void where
 * callback is (err: <union with a null arm>, addresses: { address:
 * string, ... }[]) => void — Node's net.LookupFunction as portless
 * declares it. */
function lookupFnShapeOk(L: Lowerer, t: IrType): boolean {
  if (t.kind !== "func" || t.ret.kind !== "void" || t.params.length !== 3) return false;
  if (t.params[0]!.kind !== "string") return false;
  if (t.params[1]!.kind !== "dyn") return false;
  const cbT = t.params[2]!;
  if (cbT.kind !== "func" || cbT.ret.kind !== "void" || cbT.params.length !== 2) return false;
  const errT = cbT.params[0]!;
  if (errT.kind !== "union") return false;
  const errDef = L.unions.get(errT.unionId);
  if (!errDef || !errDef.arms.some((a) => a.kind === "nullT")) return false;
  // Every non-null arm must be the Error root: the emitted answer thunk
  // reads .message off a non-null payload.
  if (!errDef.arms.every((a) => a.kind === "nullT" || (a.kind === "object" && a.className === "%Error"))) {
    return false;
  }
  const addrsT = cbT.params[1]!;
  if (addrsT.kind !== "array" || addrsT.elem.kind !== "record") return false;
  const shape = L.shapes.get(addrsT.elem.shapeId);
  return !!shape && shape.fields.some((f) => f.name === "address" && f.type.kind === "string");
}

/** net.connect / net.createConnection with an OPTIONS OBJECT: { port,
 * host?, autoSelectFamily?, lookup? }. Without `lookup` this is the
 * (port, host) form in option spelling; with it the runtime drives the
 * caller's resolver and dials its answered addresses in order (the
 * fixed-list autoSelectFamily behavior — the literal `true` is required
 * alongside, portless's createLoopbackConnection). Other keys fence by
 * name; a connect listener argument is supported on the no-lookup form
 * only. */
function lowerNetConnectOptions(L: Lowerer, expr: ts.CallExpression, member: string, loc: SrcLoc): IrExpr {
  const args = expr.arguments;
  const optsNode = args[0] as ts.ObjectLiteralExpression;
  const isJs = isJsSourceFile(expr.getSourceFile());
  // The checked-dynamic option-bag route (JS sources): a literal with
  // computed keys (the invalid-input probes' spelling) or an objectMode-
  // trio member rides WHOLE to the runtime walk — Node's Socket-ctor
  // validation order (the trio's ERR_INVALID_ARG_VALUE first, then
  // port/host/autoSelectFamily), with the compiler-rendered fence as the
  // post-validation tail.
  if (isJs) {
    const needsBag = optsNode.properties.some((p) =>
      (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) ||
      (ts.isPropertyAssignment(p) && ts.isComputedPropertyName(p.name)) ||
      ["objectMode", "readableObjectMode", "writableObjectMode"].includes(
        (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
        (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : "",
      ),
    );
    if (needsBag) {
      const raw = L.lowerExpr(optsNode);
      if (raw.type.kind === "dyn" || L.dynConvertible(raw.type)) {
        const bag: IrExpr = raw.type.kind === "dyn" ? raw : { kind: "dynFrom", value: raw, type: DYN, loc };
        return {
          kind: "libCall",
          fn: "net.connectOptsChk",
          args: [bag, ladderFenceExpr(L, `${member} with these options`, optsNode,
            "port, host, autoSelectFamily, autoSelectFamilyAttemptTimeout, and lookup are the supported options")],
          type: NETSOCKET_T,
          loc,
        };
      }
    }
  }
  let port: IrExpr | null = null;
  let host: IrExpr | null = null;
  let lookup: IrExpr | null = null;
  let autoSelect = false;
  let attempt: IrExpr | null = null;
  let optionThrow: IrExpr | null = null;
  const propThrow = (name: string, expected: string, got: IrExpr): IrExpr => ({
    kind: "libCall",
    fn: "error.propTypeThrow",
    args: [
      { kind: "strLit", value: name, type: STRING, loc },
      { kind: "strLit", value: expected, type: STRING, loc },
      got.type.kind === "dyn" ? got : { kind: "dynFrom", value: got, type: DYN, loc },
    ],
    type: NETSOCKET_T,
    loc,
  });
  for (const prop of optsNode.properties) {
    let initializer: ts.Expression | null;
    if (ts.isPropertyAssignment(prop) &&
        (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      initializer = prop.initializer;
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      initializer = null;
    } else {
      L.noLowering(
        `${member} options with computed keys or spreads`,
        prop,
        "each option must be a plain `name: value` (or shorthand) entry with a literal key",
      );
    }
    const key = (prop.name as ts.Identifier | ts.StringLiteral).text;
    const lowerVal = (): IrExpr =>
      initializer !== null
        ? L.lowerExpr(initializer)
        : L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment);
    if (key === "port") {
      port = lowerVal();
      if (port.type.kind !== "f64") {
        L.noLowering(`a ${member} 'port' option of '${L.fmt(port.type)}' values`, prop, "the port is a number here");
      }
    } else if (key === "host") {
      host = lowerVal();
      if (host.type.kind !== "string") {
        // A provably-non-string host (the invalid-input probes): Node's
        // lookupAndConnect throws ERR_INVALID_ARG_TYPE at connect time.
        if (isJs && (host.type.kind === "dyn" || L.dynConvertible(host.type))) {
          optionThrow ??= propThrow("options.host", "of type string", host);
          host = null;
          continue;
        }
        L.noLowering(`a ${member} 'host' option of '${L.fmt(host.type)}' values`, prop, "the host is a string here");
      }
    } else if (key === "autoSelectFamily") {
      // The literal `true` only: it is what licenses the try-each-address
      // dial below (false/dynamic would mean Node's single-address dial,
      // which the lookup form does not implement).
      if (initializer === null || initializer.kind !== ts.SyntaxKind.TrueKeyword) {
        // A provably-non-boolean value throws Node's validateBoolean
        // ladder instead of fencing.
        const raw = initializer !== null && isJs ? L.lowerExpr(initializer) : null;
        if (raw !== null && raw.type.kind !== "bool" &&
            (raw.type.kind === "dyn" || L.dynConvertible(raw.type))) {
          optionThrow ??= propThrow("options.autoSelectFamily", "of type boolean", raw);
          continue;
        }
        L.noLowering(
          `${member} with a non-literal autoSelectFamily option`,
          prop,
          "the lowered form is autoSelectFamily: true beside a lookup function",
        );
      }
      autoSelect = true;
    } else if (key === "autoSelectFamilyAttemptTimeout") {
      // The attempt budget validates at runtime (Node's validateInt32-
      // from-1 ladder) and is then inert — the single dial has nothing
      // to time, the autoSelectFamily simplification's sibling.
      const raw = lowerVal();
      if (!(raw.type.kind === "dyn" || raw.kind === "unitLit" || L.dynConvertible(raw.type))) {
        L.noLowering(
          `a ${member} 'autoSelectFamilyAttemptTimeout' option of '${L.fmt(raw.type)}' values`,
          prop,
          "the budget is a number here",
        );
      }
      attempt = raw.type.kind === "dyn" ? raw : { kind: "dynFrom", value: raw, type: DYN, loc };
    } else if (key === "lookup") {
      if (initializer === null) {
        L.noLowering(`${member} with a shorthand lookup option`, prop, "spell it out: lookup: theResolver");
      }
      lookup = L.lowerExpr(initializer);
      if (!lookupFnShapeOk(L, lookup.type)) {
        L.noLowering(
          `a ${member} 'lookup' option of '${L.fmt(lookup.type)}' values`,
          prop,
          "the lowered resolver is (hostname: string, options: unknown, callback: (err: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void) => void",
        );
      }
    } else {
      L.noLowering(
        `${member} option '${key}'`,
        prop,
        "port, host, autoSelectFamily, and lookup are the supported options",
      );
    }
  }
  // A collected option-contract violation replaces the whole call: Node
  // throws it from Socket.connect before dialing (port validation held —
  // the port arm above fenced non-number ports already).
  if (optionThrow !== null) return optionThrow;
  if (port === null) {
    L.noLowering(
      `${member} options without a port`,
      optsNode,
      "the supported options object is { port, host?, autoSelectFamily?, lookup? }",
    );
  }
  host ??= { kind: "strLit", value: "localhost", type: STRING, loc };
  if (attempt !== null) {
    if (lookup !== null || args.length !== 1) {
      L.noLowering(
        `${member} with an autoSelectFamilyAttemptTimeout beside a lookup or connect listener`,
        expr,
        "the validated-budget form is the bare options call — register listeners separately",
      );
    }
    return { kind: "libCall", fn: "net.connectAttempt", args: [port, host, attempt], type: NETSOCKET_T, loc };
  }
  if (lookup !== null) {
    if (!autoSelect) {
      L.noLowering(
        `${member} with a lookup but no autoSelectFamily: true`,
        optsNode,
        "the lookup form dials every answered address in order — Node does that under autoSelectFamily: true, so spell it",
      );
    }
    if (args.length !== 1) {
      L.noLowering(
        `${member} with a lookup and a connect listener`,
        expr,
        "register the listener separately: socket.once('connect', ...)",
      );
    }
    return { kind: "libCall", fn: "net.connectLookup", args: [port, host, lookup], type: NETSOCKET_T, loc };
  }
  if (args.length === 1) {
    return { kind: "libCall", fn: "net.connect", args: [port, host], type: NETSOCKET_T, loc };
  }
  if (args.length !== 2) {
    L.noLowering(
      `${member} with ${args.length} arguments`,
      expr,
      `the supported form is ${member}(options[, connectListener])`,
    );
  }
  const { cb } = lowerCallbackArg(
    L, args[1]!, "connect listeners", 0,
    () => false,
    "use ()",
        [],
  );
  return { kind: "libCall", fn: "net.connectCb", args: [port, host, cb], type: NETSOCKET_T, loc };
}
