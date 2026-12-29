/* `xs.map(() => [])` into a list of lists: each callback's `[]` is a list
 * of what the slot holds. The checker types it `never[]`, which alone would
 * build a `number[]` (GH #1178). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";

/** `node` lowered for a slot of type `expected`, where it is an array's
 * `.map` of a callback that only ever answers a literal `[]` and the slot
 * is a list of lists. Null otherwise, and where the inner elements are or
 * may be numbers or dynamic: `number[][]` is what the call gives by itself. */
export function lowerEmptyListMap(L: Lowerer, node: ts.Expression, expected: IrType): IrExpr | null {
  if (expected.kind !== "array" || expected.elem.kind !== "array" || mayBeNumber(L, expected.elem.elem)) return null;
  const call = unparenthesized(node);
  if (!ts.isCallExpression(call) || call.questionDotToken || call.arguments.length !== 1) return null;
  const access = call.expression;
  if (!ts.isPropertyAccessExpression(access) || access.questionDotToken || access.name.text !== "map" || !L.isStdlibMember(access)) return null;
  const fn = unparenthesized(call.arguments[0]!);
  if (!(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || L.lambdaRetOverrides.has(fn) || !answersEmptyList(L, fn)) return null;
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "array") return null;
  L.lambdaRetOverrides.set(fn, expected.elem);
  try {
    return L.lowerExpr(call);
  } finally {
    L.lambdaRetOverrides.delete(fn);
  }
}

/** The same for the initializer of a local variable with a type annotation. */
export function declaredListMap(L: Lowerer, decl: ts.VariableDeclaration): IrExpr | null {
  const type = decl.type && decl.initializer ? L.mapTypeOf(L.typeOf(decl.name)) : null;
  return type === null ? null : lowerEmptyListMap(L, decl.initializer!, type);
}

/** The same for a returned value, and the `[]` such a callback itself
 * answers. Null for any other returned value. */
export function returnedEmptyLists(L: Lowerer, node: ts.Expression, expected: IrType): IrExpr | null {
  return lowerEmptyListMap(L, node, expected) ?? emptyListAnswer(L, node, expected);
}

/** The `[]` such a callback answers, built as the list `expected` its
 * signature was given. */
function emptyListAnswer(L: Lowerer, node: ts.Expression, expected: IrType): IrExpr | null {
  if (expected.kind !== "array" || !isEmptyList(node)) return null;
  let fn: ts.Node = node.parent;
  while (!ts.isFunctionLike(fn)) fn = fn.parent;
  return L.lambdaRetOverrides.has(fn) ? L.lowerArrayLiteral(unparenthesized(node) as ts.ArrayLiteralExpression, expected) : null;
}

/** Does `fn`, whose result has no annotation, return a literal `[]` on
 * every path? */
function answersEmptyList(L: Lowerer, fn: ts.ArrowFunction | ts.FunctionExpression): boolean {
  if (fn.type !== undefined || fn.asteriskToken || fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return false;
  if (!ts.isBlock(fn.body)) return isEmptyList(fn.body);
  let every = true;
  ts.walkPreorder(fn.body, (n) => {
    if (ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return "skip";
    if (ts.isReturnStatement(n) && (n.expression === undefined || !isEmptyList(n.expression))) every = false;
    return every ? undefined : "stop";
  });
  if (!every) return false;
  // (a path that ends without a `return` adds undefined to the result)
  const sig = L.checker.getSignatureFromDeclaration(fn);
  return sig !== undefined && L.checker.isArrayType(L.checker.getReturnTypeOfSignature(sig));
}

function mayBeNumber(L: Lowerer, t: IrType): boolean {
  if (t.kind === "union") return L.unions.get(t.unionId)?.arms.some((a) => mayBeNumber(L, a)) ?? true;
  return t.kind === "f64" || t.kind === "dyn" || t.kind === "jsval";
}

const isEmptyList = (e: ts.Expression): boolean => {
  const x = unparenthesized(e);
  return ts.isArrayLiteralExpression(x) && x.elements.length === 0;
};

function unparenthesized(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}
