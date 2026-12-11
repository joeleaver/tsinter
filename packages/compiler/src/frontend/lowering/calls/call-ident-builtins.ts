/* `f(...)` where f names a builtin: builtin-module bindings, the assert and
 * node:test modules, Symbol, BigInt and the stdlib global functions
 * (lowerCallInner, calls/call-inner.ts, dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  JSVAL,
  STRING,
  SYMBOL_T,
  SrcLoc,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { builtinFenceHintOf, builtinModuleFnOf } from "../surfaces/module-lookup.js";
import { lowerBigIntGlobalCall } from "../lower-bigint.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { probeLower } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { httpClientFnBindingOf, lowerHttpClientFnCall } from "../server/client-fn.js";
import { lowerStreamModuleCall } from "../stream/module-calls.js";
import { lowerTimersMemberCall } from "./timers.js";
import type { CallOfIdentifier } from "./call-callee.js";

/** `f(...)` through a builtin binding: the promisified execFile binding, a
 * named builtin-module import, the assert and node:test module bindings called
 * directly, and the Symbol and BigInt globals. Undefined for any other
 * callee. */
export function lowerBuiltinBindingCall(L: Lowerer, expr: CallOfIdentifier, loc: SrcLoc): IrExpr | undefined {
  // A call through a `const execFileAsync = promisify(execFile)`
  // binding — the one lowered util.promisify shape: the interned
  // async-exec helper (Node's promisified execFile behind an
  // already-settled promise).
  {
    const sym = L.resolveValueSymbol(expr.expression);
    if (sym && L.promisifiedExecFile.has(sym)) {
      return L.lowerExecFileAsyncCall(expr, loc);
    }
    // A call through a `const requestFn = tls ? https.request :
    // http.request` binding (the client-function ternary): the http
    // client lowering with the RUNTIME-secure dial.
    const rf = sym ? httpClientFnBindingOf(L, sym) : undefined;
    if (rf) return lowerHttpClientFnCall(L, expr, rf, loc);
  }
  const bi = L.builtinImportOf(expr.expression);
  if (bi) {
    // The timers spoke: the node:timers module's exports ARE the
    // timer globals (Node re-exports them), so a named/destructured
    // import lands on the same shared lowering. Unknown members fall
    // through to the module-qualified fence below.
    if (bi.module === "timers") {
      const timersServed = lowerTimersMemberCall(L, expr, bi.member, loc);
      if (timersServed) return timersServed;
    }
    // The server-surface spoke (server/net-module.ts) owns the net module
    // wholesale — call shapes there are all special-cased (closures,
    // optional middles), so it never rides the param-table path.
    const served = L.lowerNetModuleCall(expr, bi, loc);
    if (served) return served;
    // The dgram spoke (lower-dgram.ts) owns dgram and dns the same way.
    const dgramServed = L.lowerDgramDnsModuleCall(expr, bi, loc);
    if (dgramServed) return dgramServed;
    // The assert spoke (lower-assert.ts) owns node:assert the same way
    // (`import { strictEqual } from "node:assert"` and the destructured
    // require twin land here).
    const assertServed = L.lowerAssertModuleCall(expr, bi, loc);
    if (assertServed) return assertServed;
    // The node:test spoke (lower-test.ts) owns node:test the same way
    // (`import { test, describe } from "node:test"` and the
    // destructured require twin land here).
    const testServed = L.lowerNodeTestModuleCall(expr, bi, loc);
    if (testServed) return testServed;
    // The util spoke (inspect/) owns inspect/format —
    // `const { inspect } = require('util')` and the named-import
    // twin land here.
    const utilServed = L.lowerUtilModuleCall(expr, bi, loc);
    if (utilServed) return utilServed;
    // The stream spoke owns finished/pipeline (the callback forms)
    // and getDefaultHighWaterMark the same way.
    const streamServed = lowerStreamModuleCall(L, expr, bi, loc);
    if (streamServed) return streamServed;
    const fsTs = L.lowerFsToUnixTimestampCall(expr, bi, loc);
    if (fsTs) return fsTs;
    // The fs validation-ladder spoke (checked-dynamic lane): misuse
    // of implemented-namespace members throws Node's typed errors
    // instead of meeting the table fence.
    const fsLadder = L.lowerFsLadderCall(expr, bi, loc);
    if (fsLadder) return fsLadder;
    // The crypto introspection statics (getFips and the name lists)
    // bake at the call site — no runtime entry exists to table.
    const cryptoServed = L.lowerCryptoModuleCall(expr, bi, loc);
    if (cryptoServed) return cryptoServed;
    const builtinFn = builtinModuleFnOf(L, bi.module, bi.member);
    if (!builtinFn) {
      // Typed by @types/node (the fallback declarations only declare
      // what lowers, so this form is a type error there), no lowering:
      // the module-qualified member names the gap, and the ALIASED
      // symbol (the @types/node declaration) picks the blame wording.
      // Buffer-bound members (zlib, crypto.randomBytes) carry their
      // specific hint.
      L.noLowering(
        `${bi.module}.${bi.member}`,
        expr,
        builtinFenceHintOf(bi.module, bi.member),
        L.resolveValueSymbol(expr.expression),
      );
    }
    return L.lowerBuiltinModuleCall(expr, bi, builtinFn, loc);
  }
  // The assert module binding called DIRECTLY (`assert(x)` — a default
  // import or the CJS `const assert = require("assert")`): Node's
  // module object IS assert.ok; namespace-import bindings fence inside
  // (ES namespace objects are not callable in Node).
  {
    const direct = L.lowerAssertDirectCall(expr, loc);
    if (direct) return direct;
  }
  // The node:test module binding called DIRECTLY (`test(...)` — a
  // default import or the CJS `const test = require('node:test')`):
  // Node's module object IS the test function.
  {
    const direct = L.lowerTestDirectCall(expr, loc);
    if (direct) return direct;
  }
  // `Symbol(desc?)` — the global Symbol factory (provenance like
  // parseInt: a user function shadowing the name has a different,
  // non-stdlib symbol). A fresh runtime-unique identity per call;
  // the optional description must be a string (Node ToStrings other
  // values — no static lowering, fenced with the honest hint).
  // `new Symbol()` throws in Node and is a checker error — the
  // generic new fence keeps it.
  // `BigInt(x)` (lower-bigint.ts): a bigint, number, string or boolean
  // argument; `new BigInt()` is a checker error.
  if (
    expr.expression.text === "BigInt" &&
    L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
  ) {
    return lowerBigIntGlobalCall(L, expr);
  }
  if (
    expr.expression.text === "Symbol" &&
    L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
  ) {
    if (expr.arguments.length > 1) {
      L.noLowering(`Symbol with ${expr.arguments.length} arguments`, expr);
    }
    const argNode = expr.arguments[0];
    // A literal `undefined` argument IS the no-description form
    // (Symbol(undefined).description is undefined, like Symbol()).
    if (
      !argNode ||
      (ts.isIdentifier(argNode) && argNode.text === "undefined")
    ) {
      return { kind: "libCall", fn: "sym.newAnon", args: [], type: SYMBOL_T, loc };
    }
    const desc = L.lowerExpr(argNode);
    if (desc.type.kind !== "string") {
      L.noLowering(
        `Symbol with a '${L.fmt(desc.type)}' description`,
        argNode,
        "only string descriptions lower (Node would ToString the value — convert it explicitly)",
      );
    }
    return { kind: "libCall", fn: "sym.new", args: [desc], type: SYMBOL_T, loc };
  }
  return undefined;
}

/** `f(...)` of a stdlib global function: parseInt / parseFloat / isNaN /
 * isFinite, the URI coders, atob / btoa, and the island-backed globals.
 * Undefined for any other callee. */
export function lowerStaticGlobalFnCall(L: Lowerer, expr: CallOfIdentifier, loc: SrcLoc): IrExpr | undefined {
  // STATIC parseInt/parseFloat/isNaN/isFinite (num.parseInt /
  // num.parseFloat / num.isNaN / number.isFinite — scr_string.c,
  // scr_lib.c; ECMA-exact, Node is the oracle). Provenance like the
  // island globals: a user function shadowing the name has a
  // different, non-stdlib symbol. parseInt's omitted radix completes
  // to 0 — the spec's "undefined" (base 10 with the 0x hex escape);
  // parseFloat lowers the STRING form only (Node would ToString other
  // values — no static story); isNaN/isFinite's arguments are
  // checker-pinned (or checked) to number, where the global's ToNumber
  // coercion is the identity and the tests are Number.isNaN /
  // Number.isFinite exactly (ms's `isFinite(val)` guard).
  if (
    (expr.expression.text === "parseInt" || expr.expression.text === "isNaN") &&
    L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
  ) {
    const name = expr.expression.text;
    const maxArgs = name === "parseInt" ? 2 : 1;
    if (expr.arguments.length < 1 || expr.arguments.length > maxArgs) {
      L.noLowering(
        `${name} with ${expr.arguments.length} argument${expr.arguments.length === 1 ? "" : "s"}`,
        expr,
      );
    }
    // GH #187: in a program that can hold a bigint, an `any` argument
    // takes the global's own coercion: ToNumber (a bigint's
    // TypeError), ToString (a bigint's decimal text).
    const wideArg = L.bigWiden && (L.typeOf(expr.arguments[0]!).flags & ts.TypeFlags.Any) !== 0
      ? L.lowerExpr(expr.arguments[0]!) : null;
    if (wideArg !== null && wideArg.type.kind === "jsval") {
      if (name === "isNaN") {
        const num: IrExpr = { kind: "jsOp", op: "plus", args: [wideArg], type: JSVAL, loc };
        return { kind: "libCall", fn: "num.isNaN", args: [{ kind: "dynCheck", value: asDynOperand(num), type: F64, loc }], type: BOOL, loc };
      }
      const radix: IrExpr = expr.arguments[1]
        ? L.lowerExprExpecting(expr.arguments[1], F64)
        : { kind: "numLit", value: 0, type: F64, loc };
      return { kind: "libCall", fn: "num.parseInt", args: [{ kind: "jsOp", op: "toStr", args: [wideArg], type: STRING, loc }, radix], type: F64, loc };
    }
    if (name === "isNaN") {
      const x = L.lowerExprExpecting(expr.arguments[0]!, F64);
      return { kind: "libCall", fn: "num.isNaN", args: [x], type: BOOL, loc };
    }
    // GH #104 (SEMANTICS.md S119): ToString of a slot holding
    // undefined is the text "undefined" (NaN).
    const s = undefinedAsText(L, L.lowerExprExpecting(expr.arguments[0]!, STRING), loc);
    const radix: IrExpr = expr.arguments[1]
      ? L.lowerExprExpecting(expr.arguments[1], F64)
      : { kind: "numLit", value: 0, type: F64, loc };
    return { kind: "libCall", fn: "num.parseInt", args: [s, radix], type: F64, loc };
  }
  // STATIC parseFloat/isFinite over exactly-typed arguments —
  // parseInt's siblings (num.parseFloat is ECMA 19.2.4's decimal-
  // literal prefix parse in scr_string.c; a number-typed isFinite IS
  // Number.isFinite — the global's ToNumber coercion is the identity
  // there, ms's `isFinite(val)` guard). Other argument types fall
  // through to today's island path (--dynamic) or its SC2012 fence:
  // the ToNumber/ToString coercions on arbitrary values stay engine
  // territory. The probe never emits — lowering is IR construction.
  if (
    (expr.expression.text === "parseFloat" || expr.expression.text === "isFinite") &&
    expr.arguments.length === 1 &&
    L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
  ) {
    const name = expr.expression.text;
    const probed = probeLower(L, expr.arguments[0]!);
    if (name === "parseFloat" && probed?.type.kind === "string") {
      return { kind: "libCall", fn: "num.parseFloat", args: [undefinedAsText(L, probed, loc)], type: F64, loc };
    }
    if (name === "isFinite" && probed?.type.kind === "f64") {
      return { kind: "libCall", fn: "number.isFinite", args: [probed], type: BOOL, loc };
    }
  }
  // STATIC encodeURIComponent/encodeURI/decodeURIComponent
  // (str.encodeUriComponent / str.encodeUri / str.decodeUriComponent —
  // scr_string.c; ECMA-exact over the runtime's UTF-8 strings, Node
  // is the oracle). Provenance like parseInt: a user function
  // shadowing the name has a different, non-stdlib symbol. The
  // ENCODERS accept string | number | boolean — the spec ToStrings
  // first, which ensureString reproduces exactly for these types;
  // they are total (the spec's URIError is the unpaired surrogate,
  // which cannot exist in well-formed UTF-8). decode THROWS the
  // spec's URIError ("URI malformed") catchably and keeps the
  // string-only argument rule.
  if (
    (expr.expression.text === "encodeURIComponent" ||
      expr.expression.text === "encodeURI" ||
      expr.expression.text === "decodeURIComponent") &&
    L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
  ) {
    const name = expr.expression.text;
    if (expr.arguments.length !== 1) {
      L.noLowering(
        `${name} with ${expr.arguments.length} argument${expr.arguments.length === 1 ? "" : "s"}`,
        expr,
      );
    }
    const loc = locOf(expr);
    const argNode = expr.arguments[0]!;
    if (name === "decodeURIComponent") {
      const d = L.lowerExpr(argNode);
      if (d.type.kind !== "string") {
        L.noLowering(
          `${name} with a '${L.fmt(d.type)}' argument`,
          argNode,
          "only string arguments lower (Node would ToString the value — convert it explicitly)",
        );
      }
      return { kind: "libCall", fn: "str.decodeUriComponent", args: [L.undefSlots ? undefinedAsText(L, d, loc) : d], type: STRING, loc };
    }
    const raw = L.ensureString(L.lowerExpr(argNode), argNode);
    const s = L.undefSlots ? undefinedAsText(L, raw, loc) : raw;
    return {
      kind: "libCall",
      fn: name === "encodeURIComponent" ? "str.encodeUriComponent" : "str.encodeUri",
      args: [s],
      type: STRING,
      loc,
    };
  }
  // STATIC atob/btoa (str.atob / str.btoa — scr_string.c; WHATWG
  // forgiving-base64, Node is the oracle). The argument crosses as a
  // dyn value: WebIDL ToString runs in the runtime over the dyn kind
  // (Node's atob(null) decodes "null"), a malformed input throws the
  // catchable DOMException InvalidCharacterError, and the
  // zero-argument call throws Node's TypeError [ERR_MISSING_ARGS].
  // Provenance like parseInt: a shadowing user function has a
  // different, non-stdlib symbol.
  if (
    (expr.expression.text === "atob" || expr.expression.text === "btoa") &&
    L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
  ) {
    const name = expr.expression.text;
    if (expr.arguments.length === 0) {
      return { kind: "libCall", fn: "str.b64Missing", args: [], type: STRING, loc };
    }
    if (expr.arguments.length > 1) {
      L.noLowering(`${name} with ${expr.arguments.length} arguments`, expr);
    }
    const argNode = expr.arguments[0]!;
    const v = L.lowerExpr(argNode);
    let data: IrExpr;
    if (v.type.kind === "dyn") {
      data = v;
    } else if (v.kind === "unitLit" || (v.type.kind !== "jsval" && L.dynConvertible(v.type))) {
      data = { kind: "dynFrom", value: v, type: DYN, loc };
    } else {
      L.noLowering(
        `${name} with a '${L.fmt(v.type)}' argument`,
        argNode,
        "string-convertible arguments lower (Node ToStrings the value — convert it explicitly)",
      );
    }
    return {
      kind: "libCall",
      fn: name === "atob" ? "str.atob" : "str.btoa",
      args: [data],
      type: STRING,
      loc,
    };
  }
  // Island-backed globals (parseFloat, isFinite): the engine's own
  // global function executes — callFn(globalGet(name)) — and the
  // result exits to the declared static type. A user function
  // shadowing the name has a different, non-stdlib symbol.
  const islFn = L.islandGlobalFnOf(expr.expression);
  if (islFn && expr.arguments.length !== islFn.args.length) {
    const name = expr.expression.text;
    L.noLowering(
      `${name} with ${expr.arguments.length} argument${expr.arguments.length === 1 ? "" : "s"}`,
      expr,
    );
  }
  if (islFn && expr.arguments.length === islFn.args.length) {
    L.requireDynamicApi(`'${expr.expression.text}'`, expr);
    const callee: IrExpr = {
      kind: "jsOp", op: "globalGet", name: expr.expression.text, args: [], type: JSVAL, loc,
    };
    const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
    const result: IrExpr = {
      kind: "jsOp", op: "callFn", args: [callee, ...args], type: JSVAL, loc,
    };
    return { kind: "jsExit", value: result, type: islFn.ret, loc };
  }
  return undefined;
}
