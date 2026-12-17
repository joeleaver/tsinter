/* The types `Array.isArray` and user predicates over it leave behind.
 *
 * The lib declares `isArray(arg: any): arg is any[]`. A mutable array or
 * tuple keeps its type through that test, but a READONLY one is not
 * assignable to `any[]`, so tsc narrows `readonly number[]` to `any[]` and
 * `readonly [number, number]` to `readonly [number, number] & any[]` (a
 * predicate over `unknown[]` intersects the same way). The value is still
 * the array or tuple of its declaration: the narrowing says which values
 * reach the read, never what their elements are. `predicateReadType`
 * answers the declared array type for a read through such a name, so the
 * static array and tuple paths apply, and `lowerArrayCallback`
 * gives an unannotated callback the element type it is called with.
 *
 * Only READS: an element write (`p[0] = "x"`) and the name itself as a
 * value keep the checker's type, whose paths store through the shared view
 * and stop by name on a value the array cannot hold (SEMANTICS.md S115). */
import * as ts from "../ts7/adapter.js";
import type { IrExpr, IrType } from "../../ir/nodes.js";
import { typeEquals } from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import type { Lowerer } from "./lowerer.js";

/** Is `t` the representation of a JavaScript array: an array, or a tuple
 * (a fixed-shape record)? */
export function isArrayKind(L: Lowerer, t: IrType): boolean {
  return t.kind === "array" || (t.kind === "record" && L.shapes.get(t.shapeId)?.tuple === true);
}

const partsOf = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);
const isArrayOrTuple = (L: Lowerer, t: ts.Type): boolean => L.checker.isArrayType(t) || L.checker.isTupleType(t);

/** `any[]`, `unknown[]` and their readonly forms. */
function isUntypedArray(L: Lowerer, t: ts.Type): boolean {
  return L.checker.isArrayType(t) &&
    ((L.checker.getTypeArguments(t as ts.TypeReference)[0]?.flags ?? 0) & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
}

/** Did a predicate leave `t`: arrays only, at least one of them an untyped
 * array or an intersection with the predicate's array type? */
function isPredicateArray(L: Lowerer, t: ts.Type): boolean {
  if ((t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Union | ts.TypeFlags.Intersection)) === 0) return false;
  let left = false;
  for (const part of partsOf(t)) {
    if (part.isIntersectionType()) {
      if (!part.getTypes().some((x) => isArrayOrTuple(L, x))) return false;
      left = true;
    } else if (isUntypedArray(L, part)) left = true;
    else if (!isArrayOrTuple(L, part)) return false;
  }
  return left;
}

const unwrapped = (node: ts.Node): ts.Node => {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  return n;
};

/** `node` climbed out of its parentheses and `!`. */
const climbed = (node: ts.Node): ts.Node => {
  let n = node;
  while (n.parent !== undefined && (ts.isParenthesizedExpression(n.parent) || ts.isNonNullExpression(n.parent))) n = n.parent;
  return n;
};

/** Is the access `e` written, deleted or updated rather than read? */
function isWritten(e: ts.Node): boolean {
  const n = climbed(e);
  const p = n.parent;
  if (p === undefined) return false;
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    return p.left === n && op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment;
  }
  if (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) {
    return p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken;
  }
  if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === n) return true;
  // a destructuring assignment's target: `[p[0]] = …`, `({ a: p[0] } = …)`
  return ts.isDeleteExpression(p) || ts.isArrayLiteralExpression(p) || ts.isSpreadElement(p) || ts.isPropertyAssignment(p)
    ? ts.isDeleteExpression(p) || inAssignmentPattern(p)
    : false;
}

/** Is `node` inside an array or object literal that is the target of a
 * destructuring assignment? */
function inAssignmentPattern(node: ts.Node): boolean {
  let n = node;
  for (;;) {
    const p = n.parent;
    if (p === undefined) return false;
    if (ts.isBinaryExpression(p)) {
      if (p.operatorToken.kind !== ts.SyntaxKind.EqualsToken || p.left !== n) return false;
      return true;
    }
    if (ts.isForOfStatement(p)) return p.initializer === n;
    if (!(ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p) || ts.isPropertyAssignment(p) || ts.isSpreadElement(p) || ts.isParenthesizedExpression(p))) return false;
    n = p;
  }
}

/** Is `node` read AS an array here: the receiver of a member or element
 * read or of a method call, or the source of a `for…of`, a spread or a
 * destructuring declaration? */
function readAsArray(node: ts.Node): boolean {
  const n = climbed(node);
  const p = n.parent;
  if (p === undefined) return false;
  if (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) return p.expression === n && !isWritten(p);
  if (ts.isForOfStatement(p)) return p.expression === n;
  if (ts.isSpreadElement(p)) return p.expression === n;
  return ts.isVariableDeclaration(p) && p.initializer === n && !ts.isIdentifier(p.name);
}

/** The type the binding or property `node` names was declared with. */
function declaredTypeOf(L: Lowerer, node: ts.Node): ts.Type | null {
  if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return null;
  const sym = L.checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
  return sym === undefined ? null : L.checker.getTypeOfSymbol(sym);
}

/** Arms no JavaScript array can be boxed under. */
const NEVER_ARRAY = new Set<IrType["kind"]>([
  "undefinedT", "nullT", "string", "f64", "bool", "bigint", "symbol", "object", "record", "func", "map", "set", "promise", "regex", "bytes", "arraybuffer",
]);

/** What a read through `node`, which the checker types `t`, reads: the
 * array or tuple type of its declaration where `t` is what an array
 * predicate left of it. Several array members (`readonly number[] |
 * readonly string[]`) answer the whole declared type for a `.length` read
 * and where the checker's own type cannot carry them; the union paths
 * pick the array arms (exprs/array-union-read.ts). Null for everything else,
 * among it a declaration that may hold an array dynamically. */
function arrayNarrowedType(L: Lowerer, node: ts.Node, t: ts.Type): ts.Type | null {
  const ref = unwrapped(node);
  if (!ts.isIdentifier(ref) && !ts.isPropertyAccessExpression(ref)) return null;
  if (!isPredicateArray(L, t) || !readAsArray(node)) return null;
  const declared = declaredTypeOf(L, ref);
  if (declared === null) return null;
  const parts = partsOf(declared);
  const arrays = parts.filter((p) => isArrayOrTuple(L, p));
  if (arrays.length === 0 || arrays.some((a) => isUntypedArray(L, a))) return null;
  const whole = L.mapTypeOf(declared);
  if (whole === null) return null;
  if (whole.kind !== "union") return arrays.length === parts.length && isArrayKind(L, whole) ? declared : null;
  const arms = L.unions.get(whole.unionId)?.arms ?? [];
  if (!arms.every((a) => a.kind === "array" || NEVER_ARRAY.has(a.kind))) return null;
  if (arrays.length === 1) {
    const arm = L.mapTypeOf(arrays[0]!);
    return arm !== null && L.armTag(whole.unionId, arm) >= 0 ? arrays[0]! : null;
  }
  const use = climbed(node).parent;
  const lengthRead = use !== undefined && ts.isPropertyAccessExpression(use) && use.name.text === "length";
  // `any[]` over plain arrays reads its elements through the dynamic view;
  // a tuple arm has none.
  return lengthRead || !isUntypedArray(L, t) || arms.some((a) => a.kind === "record" && isArrayKind(L, a)) ? declared : null;
}

/** Array methods that answer an element or undefined, and the ones that
 * answer an array of the receiver's elements. */
const ELEMENT_RESULT = new Set(["at", "find", "findLast", "pop", "shift"]);
const ARRAY_RESULT = new Set(["filter", "slice", "concat", "splice", "reverse", "sort", "toReversed", "toSorted", "toSpliced", "with", "fill", "copyWithin"]);

/** The type of a method call the checker types `any` or `any[]` only
 * because an array predicate narrowed its receiver (`p.at(-1)`,
 * `p.slice(1).at(0)`): what the declared array type's own `find` and
 * `slice` answer, an element or undefined and a fresh array. */
function narrowedResultType(L: Lowerer, call: ts.CallExpression, t: ts.Type): ts.Type | null {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || ((t.flags & ts.TypeFlags.Any) === 0 && !isUntypedArray(L, t))) return null;
  const like = ELEMENT_RESULT.has(callee.name.text) ? "find" : ARRAY_RESULT.has(callee.name.text) ? "slice" : null;
  if (like === null) return null;
  const recvT = predicateReadType(L, callee.expression, L.checker.getTypeAtLocation(callee.expression));
  if (recvT === null || recvT.isUnionType()) return null;
  const method = L.checker.getPropertyOfType(recvT, like);
  const sig = method === undefined ? undefined : L.checker.getCallSignatures(L.checker.getTypeOfSymbol(method)).at(-1);
  return sig === undefined ? null : L.checker.getReturnTypeOfSignature(sig);
}

/** The type the expression `node` has where the checker's answer `t` is
 * what an array predicate left: the declared array of a narrowed name, or
 * the result of one of its methods. Null when `t` stands. */
export function predicateReadType(L: Lowerer, node: ts.Node, t: ts.Type): ts.Type | null {
  if (isJsSourceFile(node.getSourceFile())) return null;
  const e = unwrapped(node);
  return ts.isCallExpression(e) ? narrowedResultType(L, e, t) : arrayNarrowedType(L, node, t);
}

/** Does `typeOf` answer a declared array for the read `node` in place of
 * what an array predicate left? */
export function isArrayNarrowed(L: Lowerer, node: ts.Node): boolean {
  return predicateReadType(L, node, L.checker.getTypeAtLocation(node)) !== null;
}

/** The arms of the union value `node` reads that the checker admits there,
 * when every one of them is an array or a tuple: their tags. Null when
 * another kind of value is admitted too. */
export function admittedArrayArms(L: Lowerer, node: ts.Expression, unionId: string): number[] | null {
  const arms = L.unions.get(unionId)?.arms ?? [];
  if (isPredicateArray(L, L.checker.getTypeAtLocation(node))) {
    const tags = arms.flatMap((a, i) => (isArrayKind(L, a) ? [i] : []));
    return tags.length > 0 && arms.every((a) => a.kind === "array" || NEVER_ARRAY.has(a.kind)) ? tags : null;
  }
  const tags = new Set<number>();
  for (const part of partsOf(L.typeOf(node))) {
    const arm = isArrayOrTuple(L, part) ? L.mapTypeOf(part) : null;
    const tag = arm === null || !isArrayKind(L, arm) ? -1 : L.armTag(unionId, arm);
    if (tag < 0) return null;
    tags.add(tag);
  }
  return [...tags];
}

/** Lowers `callback`, an argument of an array method that calls it with
 * `lead` (then the index and the array, of type `arrT`), its unannotated
 * parameters bound to what they are given where the checker lost it.
 * `ret` is what the method needs back, when its parameters fix it. */
export function lowerArrayCallback(L: Lowerer, callback: ts.Expression, lead: readonly IrType[], arrT: IrType, ret: IrType | null = null): IrExpr {
  const bound = narrowedCallbackParams(L, callback, lead, arrT);
  if (bound === null) return L.lowerExpr(callback);
  const before = L.implicitParamTypes;
  const returns = ret !== null && returnsAny(L, callback) && !L.lambdaRetOverrides.has(callback);
  L.implicitParamTypes = bound;
  if (returns) L.lambdaRetOverrides.set(callback, ret);
  try {
    return L.lowerExpr(callback);
  } finally {
    L.implicitParamTypes = before;
    if (returns) L.lambdaRetOverrides.delete(callback);
  }
}

/** Does the checker infer `any` for what the inline `callback` returns? */
function returnsAny(L: Lowerer, callback: ts.Expression): boolean {
  if ((!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) || callback.type !== undefined) return false;
  const sig = L.checker.getSignatureFromDeclaration(callback);
  return sig !== undefined && (L.checker.getReturnTypeOfSignature(sig).flags & ts.TypeFlags.Any) !== 0;
}

/** The bindings of the unannotated parameters of an inline callback whose
 * receiver an array predicate narrowed: the checker types them `any` from
 * the narrowed receiver, while the loop hands them the receiver's own
 * elements. Null when there is nothing to bind. */
function narrowedCallbackParams(L: Lowerer, callback: ts.Expression, lead: readonly IrType[], arrT: IrType): Map<ts.Symbol, ts.Type> | null {
  if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) return null;
  const call = callback.parent;
  if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return null;
  const recv = call.expression.expression;
  const recvT = predicateReadType(L, recv, L.checker.getTypeAtLocation(recv));
  if (recvT === null || recvT.isUnionType()) return null;
  const elems = L.checker.getTypeArguments(recvT as ts.TypeReference);
  const given = [...lead, null, arrT];
  const out = new Map<ts.Symbol, ts.Type>(L.implicitParamTypes ?? []);
  const before = out.size;
  callback.parameters.forEach((p, i) => {
    const want = given[i] ?? null;
    if (want === null || !ts.isIdentifier(p.name) || p.type !== undefined || p.initializer !== undefined || p.dotDotDotToken !== undefined) return;
    const sym = L.checker.getSymbolAtLocation(p.name);
    const t = L.checker.getTypeAtLocation(p.name);
    if (sym === undefined || ((t.flags & ts.TypeFlags.Any) === 0 && !isPredicateArray(L, t))) return;
    const bound = i === lead.length + 1 ? recvT : elems[0];
    const ir = bound === undefined ? null : L.mapTypeOf(bound);
    if (bound !== undefined && ir !== null && typeEquals(ir, want)) out.set(sym, bound);
  });
  return out.size > before ? out : null;
}
