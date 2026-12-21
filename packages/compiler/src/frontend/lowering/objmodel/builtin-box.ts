/* Builtins as dynamic values: the standard-library Error, Object and
 * globalThis taken as values, their statics called through the value,
 * and Node's own global-object property names. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { JSVAL, STRING, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { omActive, strip, js, lib } from "./shared.js";
import { calleeNameOf } from "../calls/call-printer.js";

/* ── builtins as dynamic values: Error, Object, globalThis ─────────── */

/** Error's own statics, readable through the dynamic Error value. */
const ERROR_STATICS = new Set(["captureStackTrace", "stackTraceLimit", "prepareStackTrace", "isError", "prototype"]);

const BOX_BUILTINS = new Set(["Error", "Object", "globalThis"]);

/** Node v24.18.1's global object's own property names, measured on the
 * reference host (`Object.getOwnPropertyNames(globalThis)`): what `in`
 * answers through the globalThis value (units U3 + U4). */
const NODE24_GLOBALS: readonly string[] = [
  "Object", "Function", "Array", "Number", "parseFloat", "parseInt", "Infinity", "NaN",
  "undefined", "Boolean", "String", "Symbol", "Date", "Promise", "RegExp", "Error",
  "AggregateError", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError",
  "URIError", "globalThis", "JSON", "Math", "Intl", "ArrayBuffer", "Atomics", "Uint8Array",
  "Int8Array", "Uint16Array", "Int16Array", "Uint32Array", "Int32Array", "BigUint64Array",
  "BigInt64Array", "Uint8ClampedArray", "Float32Array", "Float64Array", "DataView", "Map",
  "BigInt", "Set", "Iterator", "WeakMap", "WeakSet", "Proxy", "Reflect", "FinalizationRegistry",
  "WeakRef", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent", "escape",
  "unescape", "eval", "isFinite", "isNaN", "console", "process", "global", "Buffer",
  "clearImmediate", "setImmediate", "URL", "URLSearchParams", "DOMException", "AbortController",
  "AbortSignal", "Event", "EventTarget", "CustomEvent", "TextEncoder", "TextDecoder",
  "TransformStream", "TransformStreamDefaultController", "WritableStream",
  "WritableStreamDefaultController", "WritableStreamDefaultWriter", "ReadableStream",
  "ReadableStreamDefaultReader", "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest",
  "ReadableByteStreamController", "ReadableStreamDefaultController", "ByteLengthQueuingStrategy",
  "CountQueuingStrategy", "TextEncoderStream", "TextDecoderStream", "CompressionStream",
  "DecompressionStream", "clearInterval", "clearTimeout", "setInterval", "setTimeout",
  "queueMicrotask", "structuredClone", "atob", "btoa", "BroadcastChannel", "MessageChannel",
  "MessagePort", "Blob", "File", "Performance", "PerformanceEntry", "PerformanceMark",
  "PerformanceMeasure", "PerformanceObserver", "PerformanceObserverEntryList",
  "PerformanceResourceTiming", "performance", "URLPattern", "fetch", "FormData", "Headers",
  "Request", "Response", "MessageEvent", "CloseEvent", "WebSocket", "crypto", "Crypto",
  "CryptoKey", "SubtleCrypto", "SuppressedError", "DisposableStack", "AsyncDisposableStack",
  "Float16Array", "SharedArrayBuffer", "WebAssembly", "Navigator", "navigator",
];

/** Is `name` one of Node's own global-object properties (NODE24_GLOBALS)? */
export function isNodeGlobalName(name: string): boolean {
  return NODE24_GLOBALS.includes(name);
}

/** Is this identifier a standard-library `Error` / `Object` /
 * `globalThis` in a position that takes the value itself (not a call,
 * `new`, `instanceof`, `typeof`, a heritage clause or a static member the
 * existing lowering serves)? */
export function builtinBoxPosition(L: Lowerer, id: ts.Identifier): string | null {
  if (!omActive(L)) return null;
  // Node's `global` is the same object as globalThis, and so is a local
  // alias of it (`const g = globalThis`, surfaces/provenance.ts
  // stdlibGlobalAliasDecl): the same box.
  const name = id.text === "Error" || id.text === "Object" || id.text === "globalThis"
    ? id.text
    : stdlibGlobalNameOf(L, id) === "globalThis" ? "globalThis" : null;
  if (name === null || !BOX_BUILTINS.has(name)) return null;
  if (!L.isStdlibGlobal(id, name)) return null;
  let child: ts.Node = id;
  let p = id.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) {
    child = p;
    p = p.parent;
  }
  if (p === undefined) return null;
  if (ts.isPropertyAccessExpression(p) && p.expression === child) {
    const m = p.name.text;
    if (name === "Error") {
      // `Error.captureStackTrace(this, …)` over a statically typed class
      // instance keeps its own lowering (commander's error constructors:
      // lowerErrorCaptureStackTrace, or its refusal) — the dynamic value's
      // capture applies to dynamic objects only (S132 U3+U4 amendment (g4)).
      const call = p.parent;
      if (m === "captureStackTrace" && call !== undefined && ts.isCallExpression(call) && call.expression === p && call.arguments.length >= 1 &&
        !ts.isSpreadElement(call.arguments[0]!) && L.mapTypeOf(L.typeOf(call.arguments[0]!))?.kind === "object") return null;
      return ERROR_STATICS.has(m) ? name : null;
    }
    if (name === "globalThis") {
      // a member the standard library declares keeps its own lowering
      // (the object's own aliases aside: `globalThis.global` must be the
      // box itself, so it reads through the box and stops by name)
      if (m === "global" || m === "globalThis") return name;
      const t = L.checker.getTypeAtLocation(id);
      return L.checker.getPropertyOfType(t, m) === undefined ? name : null;
    }
    return null;
  }
  if (ts.isElementAccessExpression(p) && p.expression === child) {
    // GH #238 (review): `Error["prototype"]` is `Error.prototype`.
    if (name === "Error") return ts.isStringLiteralLike(p.argumentExpression) && p.argumentExpression.text === "prototype" ? name : null;
    return name === "globalThis" ? name : null;
  }
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression === child) return null;
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && p.right === child) return null;
  if (ts.isTypeOfExpression(p) || ts.isExpressionWithTypeArguments(p) || ts.isHeritageClause(p) || ts.isDecorator(p)) return null;
  if (ts.isShorthandPropertyAssignment(p) || ts.isExportSpecifier(p) || ts.isImportSpecifier(p)) return null;
  // `const { crypto } = globalThis`: destructuring a builtin keeps its own
  // member-token lowering (the standard globals read through it)
  if (ts.isVariableDeclaration(p) && p.initializer === child && !ts.isIdentifier(p.name)) return null;
  return name;
}

/** Is `e` the globalThis box (`globalThis`, `global`) in a position that
 * takes the value? */
export function isGlobalBox(L: Lowerer, e: ts.Expression): boolean {
  const x = strip(e);
  return ts.isIdentifier(x) && builtinBoxPosition(L, x) === "globalThis";
}

/** The builtin as its dynamic value. */
export function lowerBuiltinBox(L: Lowerer, id: ts.Identifier): IrExpr | null {
  const name = builtinBoxPosition(L, id);
  if (name === null) return null;
  return builtinBoxValue(L, id, name);
}

/** The right side of `v instanceof Error` on the dynamic path: the Error
 * value (om/construct.ts instanceOf answers isError for it). */
export function builtinBoxOperand(L: Lowerer, right: ts.Expression): IrExpr | null {
  const r = strip(right);
  if (!omActive(L) || !ts.isIdentifier(r) || r.text !== "Error" || !L.isStdlibGlobal(r, "Error")) return null;
  return builtinBoxValue(L, r, "Error");
}

function builtinBoxValue(L: Lowerer, id: ts.Identifier, name: string): IrExpr {
  const loc = locOf(id);
  // globalThis: Node's own global object's names (NODE24_GLOBALS, measured;
  // not the type declarations, which name globals Node does not have —
  // localStorage, CommonJS's module-scope names — and miss some it does —
  // navigator, WebSocket): each is a hidden accessor that stops by name
  // when read through the value.
  const globals = name === "globalThis" ? NODE24_GLOBALS.join("\n") : "";
  return lib("om.builtinValue", [{ kind: "strLit", value: name, type: STRING, loc } as IrExpr, { kind: "strLit", value: globals, type: STRING, loc } as IrExpr], loc);
}

/** The global object as its dynamic value, at no source spelling (the
 * ambient-global reads of ambient-globals.ts). */
export function globalObjectValue(loc: SrcLoc): IrExpr {
  return lib("om.builtinValue", [{ kind: "strLit", value: "globalThis", type: STRING, loc } as IrExpr, { kind: "strLit", value: NODE24_GLOBALS.join("\n"), type: STRING, loc } as IrExpr], loc);
}

/** `Error.captureStackTrace(o)` and the other statics the dynamic value
 * serves, called: a method call on the value. */
export function lowerBuiltinBoxCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  const callee = strip(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression)) return null;
  const box = lowerBuiltinBox(L, callee.expression);
  if (box === null) return null;
  if (call.arguments.some((a) => ts.isSpreadElement(a))) return null;
  const loc = locOf(call);
  // the member read off the value, then called (these statics ignore
  // their receiver)
  const fn: IrExpr = { kind: "jsOp", op: "getProp", name: callee.name.text, args: [box], type: JSVAL, loc } as IrExpr;
  return { kind: "jsOp", op: "callFn", args: [fn, ...call.arguments.map((a) => js(L, a))], type: JSVAL, loc, spelling: calleeNameOf(L, callee) } as IrExpr;
}
