/* An iterator drained into an array where it is made: the places that do
 * so, and an array's own `keys()` and `entries()` there. (A Map's and a
 * Set's are in map.ts and set.ts.) */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, STRING, arrayOf, typeEquals, typeKey, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isStdlibArrayCallee } from "../dyn-array-make.js";
import { presentRecv } from "../exprs/present.js";
import { asDynOperand } from "../exprs/unary.js";
import { arrLen, assign, bin, decl, exprStmt, internHelper, num, ref, ret, whileLoop } from "../stdlib-members/shared.js";

/** Is the iterator `call` makes drained on the spot, with no user code
 * between the two: spread in an array literal, or the sole argument of
 * `new Set(...)` or of a mapper-less `Array.from(...)`? */
export function drainedInPlace(L: Lowerer, call: ts.CallExpression): boolean {
  if (ts.isSpreadElement(call.parent)) return ts.isArrayLiteralExpression(call.parent.parent);
  let arg: ts.Node = call;
  while (ts.isParenthesizedExpression(arg.parent)) arg = arg.parent;
  const outer = arg.parent;
  if (ts.isNewExpression(outer)) {
    return outer.arguments?.length === 1 && outer.arguments[0] === arg &&
      ts.isIdentifier(outer.expression) && outer.expression.text === "Set" &&
      L.isStdlibSymbol(L.resolveValueSymbol(outer.expression) ?? undefined);
  }
  return ts.isCallExpression(outer) && outer.arguments.length === 1 && outer.arguments[0] === arg &&
    ts.isPropertyAccessExpression(outer.expression) && outer.expression.name.text === "from" &&
    L.isStdlibGlobal(outer.expression.expression, "Array");
}

/** Is `t` exactly the tuple `[first, second]`? */
export function isPairOf(L: Lowerer, t: IrType, first: IrType, second: IrType): t is IrType & { kind: "record" } {
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  if (shape?.tuple !== true || shape.fields.length !== 2) return false;
  const at = (name: string): IrType => shape.fields.find((f) => f.name === name)!.type;
  return typeEquals(at("0"), first) && typeEquals(at("1"), second);
}

/** `xs.keys()` and `xs.entries()` of an array, drained in place: a fresh
 * array of the indexes, or of `[index, element]` pairs that share the
 * elements. As in Node a hole counts, its element undefined. An `any[]`
 * receiver may hold anything (a Map, whose keys are others), so of those
 * only the keys of a literal `Array(...)` or `new Array(...)` are taken.
 * Null for every other call, which keeps its refusal. */
export function lowerArrayIterDrain(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
  const method = access.name.text;
  if ((method !== "keys" && method !== "entries") || call.arguments.length > 0) return null;
  if (call.questionDotToken || access.questionDotToken || !L.isStdlibMember(access) || !drainedInPlace(L, call)) return null;
  const loc = locOf(call);
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "array") {
    return method === "keys" && isNewArray(L, access.expression) ? dynKeys(L, L.lowerExpr(access.expression), loc) : null;
  }
  const xs = L.lowerExpr(access.expression);
  if (xs.type.kind !== "array") return null;
  const recv = presentRecv(L, access, xs);
  if (method === "keys") return indexes(L, arrLen(recv, loc), loc);
  const targ = L.checker.getTypeArguments(L.typeOf(call) as ts.TypeReference)[0];
  const pairT = targ ? L.mapTypeOf(targ) : null;
  if (pairT === null || !isPairOf(L, pairT, F64, xs.type.elem)) return null;
  return entriesOf(L, recv, xs.type, pairT, loc);
}

/** Is `e` a call or construction of the global `Array`? */
function isNewArray(L: Lowerer, e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return (ts.isCallExpression(e) || ts.isNewExpression(e)) && isStdlibArrayCallee(L, e.expression);
}

/** The indexes of the dynamic array `made`. */
function dynKeys(L: Lowerer, made: IrExpr, loc: SrcLoc): IrExpr | null {
  if (made.type.kind !== "dyn" && made.type.kind !== "jsval") return null;
  const length: IrExpr = { kind: "dynKeyGet", value: asDynOperand(made), key: { kind: "strLit", value: "length", type: STRING, loc }, type: DYN, loc };
  return indexes(L, { kind: "dynCheck", value: length, type: F64, loc }, loc);
}

/** `[0, 1, …, n - 1]`. */
function indexes(L: Lowerer, n: IrExpr, loc: SrcLoc): IrExpr {
  const outT = arrayOf(F64);
  const callee = internHelper(L, "arr.indexes", "arr.indexes", [{ id: "n.0", type: F64 }], [{ id: "o.0", type: outT }, { id: "i.0", type: F64 }], outT, loc,
    () => filled(outT, ref("n.0", F64, loc), (i) => i, loc));
  return { kind: "call", callee, args: [n], type: outT, loc };
}

/** `[[0, a[0]], [1, a[1]], …]`. */
function entriesOf(L: Lowerer, a: IrExpr, arrT: IrType & { kind: "array" }, pairT: IrType, loc: SrcLoc): IrExpr {
  const outT = arrayOf(pairT);
  const callee = internHelper(L, `arr.entries:${typeKey(arrT)}`, "arr.entries", [{ id: "a.0", type: arrT }], [{ id: "o.0", type: outT }, { id: "i.0", type: F64 }], outT, loc,
    () => filled(outT, arrLen(ref("a.0", arrT, loc), loc), (i) => ({
      kind: "recordLit",
      fields: [{ name: "0", value: i }, { name: "1", value: { kind: "arrayGet", arr: ref("a.0", arrT, loc), index: i, type: arrT.elem, loc } }],
      type: pairT,
      loc,
    }), loc));
  return { kind: "call", callee, args: [a], type: outT, loc };
}

/** The body that gives `n` elements, `at(i)` for each index. */
function filled(outT: IrType, n: IrExpr, at: (i: IrExpr) => IrExpr, loc: SrcLoc) {
  const i = ref("i.0", F64, loc);
  const o = ref("o.0", outT, loc);
  return [
    decl("o.0", { kind: "arrayLit", elems: [], type: outT, loc }, loc),
    decl("i.0", num(0, loc), loc),
    whileLoop(bin("<", i, n, loc), [
      exprStmt({ kind: "arrIntrinsic", method: "push", receiver: o, args: [at(i)], type: F64, loc }, loc),
      assign("i.0", bin("+", i, num(1, loc), loc), loc),
    ], loc),
    ret(o, loc),
  ];
}
