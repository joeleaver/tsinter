/* The type `Array.isArray` and user predicates over it leave behind.
 *
 * The lib declares `isArray(arg: any): arg is any[]`. A mutable array or
 * tuple keeps its type through that test, but a READONLY one is not
 * assignable to `any[]`, so tsc narrows `readonly number[]` to `any[]` and
 * `readonly [number, number]` to `readonly [number, number] & any[]`. From
 * there on the checker types every element, every callback parameter and
 * every result built on them `any`, while the binding itself still holds
 * the typed array.
 *
 * Such a name is read through the array's live view (SEMANTICS.md S115),
 * the dynamic value its `any[]` type means: the receiver of a member read
 * or a method call, and (where it holds a union or a tuple) the source of a
 * `for…of` or a destructuring. What comes out is then the dynamic value the
 * checker's `any` says it is, at every depth, and no consumer sees a typed
 * value under an `any` type. Giving the name its
 * declared type instead would make each consumer disagree with the checker
 * (`p[9] ?? 7` would lose its default to a `number` that "cannot be
 * undefined"). Only `.length`, and an element that goes straight into a typed
 * constant whose uses are all known to take it, are read off the typed array
 * itself (isarray-static-read.ts). */
import * as ts from "../ts7/adapter.js";
import { JSVAL, type IrExpr, type IrType } from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import { refuseStoppingCall } from "./isarray-stops.js";
import type { Lowerer } from "./lowerer.js";

/** Is `t` the representation of a JavaScript array: an array, or a tuple
 * (a fixed-shape record)? */
export function isArrayKind(L: Lowerer, t: IrType): boolean {
  return t.kind === "array" || (t.kind === "record" && L.shapes.get(t.shapeId)?.tuple === true);
}

const partsOf = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);

/** `any[]`, alone or intersected with a tuple or array type. */
export const isAnyArray = (L: Lowerer, t: ts.Type): boolean =>
  (t.isIntersectionType() ? t.getTypes() : [t]).some((x) =>
    L.checker.isArrayType(x) && ((L.checker.getTypeArguments(x as ts.TypeReference)[0]?.flags ?? 0) & ts.TypeFlags.Any) !== 0);

/** Does `node` name a binding or a property of a TypeScript source that an
 * array predicate narrowed to `any[]`, where its declaration says more? */
export function isArrayNarrowed(L: Lowerer, node: ts.Node): boolean {
  let ref = node;
  while (ts.isParenthesizedExpression(ref) || ts.isNonNullExpression(ref)) ref = ref.expression;
  if (!ts.isIdentifier(ref) && !ts.isPropertyAccessExpression(ref)) return false;
  if (isJsSourceFile(ref.getSourceFile())) return false;
  if (!partsOf(L.checker.getTypeAtLocation(ref)).some((t) => isAnyArray(L, t))) return false;
  const sym = L.checker.getSymbolAtLocation(ts.isPropertyAccessExpression(ref) ? ref.name : ref);
  if (sym === undefined) return false;
  const declared = L.checker.getTypeOfSymbol(sym);
  return (declared.flags & ts.TypeFlags.Any) === 0 && !partsOf(declared).some((t) => isAnyArray(L, t));
}

/** The receiver `node` of a member read or call: a narrowed name as its
 * array's view, anything else as it lowers. */
export function lowerReceiver(L: Lowerer, node: ts.Expression): IrExpr {
  const e = L.lowerExpr(node);
  if (!L.sharedDynamic || !isArrayNarrowed(L, node)) return e;
  const read = node.parent;
  if (ts.isPropertyAccessExpression(read) && ts.isCallExpression(read.parent) && read.parent.expression === read) {
    refuseStoppingCall(L, read.parent, read.name.text, e.type);
  }
  return L.coerceInto(node, e, JSVAL);
}

/** Array methods that answer a primitive of one type whatever the array
 * holds, the type the checker gives the call. (`reduce` is none: it answers
 * what its callback returned.) */
const PRIMITIVE_RESULT = new Set([
  "join", "toString", "toLocaleString", "indexOf", "lastIndexOf", "includes", "findIndex", "findLastIndex", "some", "every", "push", "unshift",
]);

/** `result`, the dynamic value the method call `call` on `access` answered,
 * as the string, number or boolean it is when the receiver is a narrowed
 * name and the method always answers one. */
export function narrowedArrayResult(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression, result: IrExpr): IrExpr {
  return PRIMITIVE_RESULT.has(access.name.text) && isArrayNarrowed(L, access.expression) ? L.maybeNarrow(result, call) : result;
}

/** The source `node` of a `for…of` or a destructuring: a narrowed union or
 * tuple as its array's view. A plain array is walked as the typed array it
 * is. */
export function lowerArraySource(L: Lowerer, node: ts.Expression): IrExpr {
  const e = L.lowerExpr(node);
  return e.type.kind !== "array" && L.sharedDynamic && isArrayNarrowed(L, node) ? L.coerceInto(node, e, JSVAL) : e;
}
