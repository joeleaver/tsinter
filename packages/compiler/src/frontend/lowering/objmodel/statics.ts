/* The Object statics over dynamic operands: `Object.prototype` as a
 * value, `Object.prototype.hasOwnProperty.call(o, k)`, and
 * Object.<member>(...) (defineProperty, keys, getPrototypeOf, ...). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, JSVAL, STRING, type IrExpr } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { lowerHasOwnCall } from "../calls/has-own.js";
import { symbolKeyOf } from "./keys.js";
import { omActive, strip, isDynNode, js, undefJs, lib } from "./shared.js";

/** `Object.prototype` as a value. */
export function lowerObjectPrototypeRead(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (!omActive(L)) return null;
  if (expr.name.text !== "prototype" || !L.isStdlibGlobal(expr.expression, "Object")) return null;
  // `Object.prototype.hasOwnProperty.call(...)` and kin keep their own
  // pattern lowering.
  const p = expr.parent;
  if (p !== undefined && ts.isPropertyAccessExpression(p) && p.expression === expr) return null;
  return lib("om.objectProto", [], locOf(expr));
}

const OM_PRIM_OK = new Set(["defineProperty", "defineProperties", "create", "setPrototypeOf", "getOwnPropertyDescriptor"]);

/** `Object.prototype.hasOwnProperty.call(o, k)` (and `{}.hasOwnProperty`)
 * over a dynamic receiver: the own-key test. */
export function lowerHasOwnPropertyCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  if (!omActive(L)) return null;
  const callee = strip(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "call" || call.arguments.length !== 2) return null;
  const hop = strip(callee.expression);
  if (!ts.isPropertyAccessExpression(hop) || hop.name.text !== "hasOwnProperty") return null;
  const base = strip(hop.expression);
  const isObjProto = ts.isPropertyAccessExpression(base) && base.name.text === "prototype" && L.isStdlibGlobal(base.expression, "Object");
  const isEmptyLit = ts.isObjectLiteralExpression(base) && base.properties.length === 0;
  if (!isObjProto && !isEmptyLit) return null;
  // A typed receiver (a record): Object.hasOwn's own-key answer — the same
  // test (portability-zip's `Object.prototype.hasOwnProperty.call(files,
  // path)`).
  if (!isDynNode(L, call.arguments[0]!)) return lowerHasOwnCall(L, call, call.arguments[0]!, call.arguments[1]!);
  const loc = locOf(call);
  const recv = { kind: "dynFromJsval", value: js(L, call.arguments[0]!), type: DYN, loc } as IrExpr;
  const keyNode = call.arguments[1]!;
  const key0 = L.lowerExpr(keyNode);
  const key: IrExpr = key0.type.kind === "string" ? key0 : ({ kind: "toString", operand: key0, type: STRING, loc: locOf(keyNode) } as IrExpr);
  return { kind: "libCall", fn: "dyn.hasOwn", args: [recv, key], type: BOOL, loc } as IrExpr;
}

/** Object.<member>(...) over a dynamic operand, or null. */
export function lowerObjModelStatic(L: Lowerer, call: ts.CallExpression, member: string): IrExpr | null {
  if (!omActive(L)) return null;
  const args = call.arguments;
  if (args.some((a) => ts.isSpreadElement(a))) return null;
  const loc = locOf(call);
  // A dynamic first operand, or a primitive one (Node's TypeErrors and
  // primitive answers come from the same helpers).
  const prim = (e: ts.Expression): boolean => {
    const k = L.mapTypeOf(L.typeOf(e))?.kind;
    return k === "f64" || k === "string" || k === "bool" || k === "undefinedT" || k === "nullT";
  };
  const dyn0 = args.length > 0 && (isDynNode(L, args[0]!) || (OM_PRIM_OK.has(member) && prim(args[0]!)));
  const isProtoExpr = (e: ts.Expression | undefined): boolean => {
    if (e === undefined) return false;
    const x = strip(e);
    return ts.isPropertyAccessExpression(x) && x.name.text === "prototype" && L.isStdlibGlobal(x.expression, "Object");
  };
  switch (member) {
    case "defineProperty": {
      if (!dyn0 || args.length < 3) return null;
      // A well-known symbol key (`Symbol.hasInstance`): its reserved
      // string key (om/layout.ts SYM_KEY_PREFIX).
      const k = strip(args[1]!);
      if (ts.isPropertyAccessExpression(k) && L.isStdlibGlobal(k.expression, "Symbol")) {
        if (k.name.text !== "hasInstance") return null;
        const key: IrExpr = { kind: "jsMarshal", value: { kind: "strLit", value: "\uD800@@" + k.name.text, type: STRING, loc }, type: JSVAL, loc } as IrExpr;
        return lib("om.defineProperty", [js(L, args[0]!), key, js(L, args[2]!)], loc);
      }
      // any other symbol key: its reserved string (symbols.ts keyStr)
      const symKey = symbolKeyOf(L, args[1]!);
      if (symKey !== null) {
        const target = js(L, args[0]!);
        const key: IrExpr = { kind: "jsMarshal", value: symKey, type: JSVAL, loc } as IrExpr;
        return lib("om.defineProperty", [target, key, js(L, args[2]!)], loc);
      }
      return lib("om.defineProperty", [js(L, args[0]!), js(L, args[1]!), js(L, args[2]!)], loc);
    }
    case "getOwnPropertySymbols":
      if (!dyn0) return null;
      return lib("dyn.ownSymbols", [{ kind: "dynFromJsval", value: js(L, args[0]!), type: DYN, loc } as IrExpr], loc, DYN);
    case "defineProperties":
      if (!dyn0 || args.length < 2) return null;
      return lib("om.defineProperties", [js(L, args[0]!), js(L, args[1]!)], loc);
    case "getOwnPropertyDescriptor":
      if (!dyn0 || args.length < 1) return null;
      {
        const symKey = args.length > 1 ? symbolKeyOf(L, args[1]!) : null;
        if (symKey !== null) {
          const target = js(L, args[0]!);
          return lib("om.getOwnPropertyDescriptor", [target, { kind: "jsMarshal", value: symKey, type: JSVAL, loc } as IrExpr], loc);
        }
      }
      return lib("om.getOwnPropertyDescriptor", [js(L, args[0]!), args.length > 1 ? js(L, args[1]!) : undefJs(loc)], loc);
    case "getOwnPropertyDescriptors":
      if (!dyn0) return null;
      return lib("om.getOwnPropertyDescriptors", [js(L, args[0]!)], loc);
    case "getOwnPropertyNames":
      if (!dyn0) return null;
      return lib("om.getOwnPropertyNames", [js(L, args[0]!)], loc);
    case "getPrototypeOf":
      if (!dyn0) return null;
      return lib("om.getPrototypeOf", [js(L, args[0]!)], loc);
    case "setPrototypeOf":
      if (!dyn0 || args.length < 2) return null;
      return lib("om.setPrototypeOf", [js(L, args[0]!), js(L, args[1]!)], loc);
    case "create": {
      if (args.length < 1) return null;
      const p0 = strip(args[0]!);
      const nullProto = p0.kind === ts.SyntaxKind.NullKeyword;
      if (!(dyn0 || isProtoExpr(args[0]) || (nullProto && args.length > 1))) return null;
      const proto = nullProto ? ({ kind: "jsOp", op: "nullLit", args: [], type: JSVAL, loc } as IrExpr) : js(L, args[0]!);
      return lib("om.create", [proto, args.length > 1 ? js(L, args[1]!) : undefJs(loc)], loc);
    }
    case "freeze":
    case "seal":
    case "preventExtensions": {
      if (!dyn0) return null;
      const level = member === "freeze" ? 2 : member === "seal" ? 1 : 0;
      return lib("om.integrity", [js(L, args[0]!), { kind: "numLit", value: level, type: F64, loc }], loc);
    }
    case "isFrozen":
    case "isSealed":
    case "isExtensible": {
      if (!dyn0) return null;
      const level = member === "isFrozen" ? 2 : member === "isSealed" ? 1 : 0;
      return lib("om.isIntegrity", [js(L, args[0]!), { kind: "numLit", value: level, type: F64, loc }], loc, BOOL);
    }
    default:
      return null;
  }
}
