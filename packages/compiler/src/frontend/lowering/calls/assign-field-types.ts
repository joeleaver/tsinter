/* Which values Object.assign may write into a field of a record
 * (object-static-assign-lift.ts). TypeScript does not ask: its result type is
 * `T & U`, whatever the fields of `U` are. So a value of a type that the field
 * cannot hold is told apart here, before the lowering would check it at run
 * time and stop where Node goes on. */
import * as ts from "../../ts7/adapter.js";
import { NULL_T, UNDEFINED_T, type IrType, isUnitType, pureArityDrop, typeEquals } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";

/** The type of the values of `node`; `undefined` and `null` have their own.
 * Null: one that has no mapping of its own (`[]`). */
export function typeOfValue(L: Lowerer, node: ts.Expression): IrType | null {
  const t = L.typeOf(node);
  if ((t.flags & ts.TypeFlags.Undefined) !== 0) return UNDEFINED_T;
  return (t.flags & ts.TypeFlags.Null) !== 0 ? NULL_T : L.mapTypeOf(t);
}

/** Does every value of type `from` enter a slot of type `to` as itself: the
 * same object, never a copy, and with no check? */
export function keepsValue(L: Lowerer, from: IrType, to: IrType): boolean {
  if (typeEquals(from, to)) return true;
  if (from.kind === "union") {
    return to.kind === "union" && (L.unions.get(from.unionId)?.arms ?? []).every((arm) => L.armTag(to.unionId, arm) >= 0);
  }
  if (to.kind === "union") return L.armTag(to.unionId, from) >= 0;
  if (from.kind === "object" && to.kind === "object") return L.isSubclassOf(from.className, to.className);
  return pureArityDrop(from, to);
}

/** Is a value of the type `own` (typeOfValue) one that a slot of type `to` holds whole, a copy included? A copy is judged where it is
 * made, as any other (SEMANTICS.md S125). `node`: the expression, where there
 * is one. */
export function entersWhole(L: Lowerer, node: ts.Expression | null, own: IrType | null, to: IrType): boolean {
  let e = node;
  while (e !== null && ts.isParenthesizedExpression(e)) e = e.expression;
  const literal = e !== null && (ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e));
  if (own === null) return literal || (e !== null && (ts.isArrowFunction(e) || ts.isFunctionExpression(e)));
  // (As a source without fields: keys may have been lost.)
  if (!literal && holdsNoFields(L, own)) return false;
  return fits(L, own, to, new Set());
}

/** Is it a record of a type without fields, or a union with one? */
function holdsNoFields(L: Lowerer, t: IrType): boolean {
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((arm) => holdsNoFields(L, arm));
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  return shape !== undefined && shape.fields.length === 0 && shape.indexValue === undefined && shape.tuple !== true;
}

/** `entersWhole` by the types alone. `asked`: the pairs being compared. */
function fits(L: Lowerer, from: IrType, to: IrType, asked: Set<string>): boolean {
  if (typeEquals(from, to) || to.kind === "dyn" || to.kind === "jsval") return true;
  if (from.kind === "dyn" || from.kind === "jsval") return false;
  if (from.kind === "union") {
    const arms = L.unions.get(from.unionId)?.arms ?? [];
    return arms.length > 0 && arms.every((arm) => fits(L, arm, to, asked));
  }
  if (to.kind === "union") {
    return L.armTag(to.unionId, from) >= 0 || (!isUnitType(from) && (L.unions.get(to.unionId)?.arms ?? []).some((arm) => fits(L, from, arm, asked)));
  }
  if (from.kind === "object" && to.kind === "object") return L.isSubclassOf(from.className, to.className);
  if (from.kind === "func" && to.kind === "func") {
    return from.params.length <= to.params.length &&
      from.params.every((p, i) => fits(L, to.params[i]!, p, asked)) &&
      (to.ret.kind === "void" || fits(L, from.ret, to.ret, asked));
  }
  if (from.kind === "array" && to.kind === "array") return L.unitOnlyElem(from.elem) || fits(L, from.elem, to.elem, asked);
  if (from.kind !== "record") return false;
  const source = L.shapes.get(from.shapeId);
  if (source === undefined) return false;
  if (to.kind === "array") return source.tuple === true && source.fields.every((f) => fits(L, f.type, to.elem, asked));
  if (to.kind !== "record") return false;
  const pair = `${from.shapeId}>${to.shapeId}`;
  if (asked.has(pair)) return true;
  asked.add(pair);
  const slot = L.shapes.get(to.shapeId);
  if (slot === undefined || (source.tuple === true) !== (slot.tuple === true)) return false;
  const { indexValue } = slot;
  return slot.fields.every((f) => {
    const own = source.fields.find((x) => x.name === f.name);
    return own === undefined ? f.optional === true : fits(L, own.type, f.type, asked);
  }) && (indexValue === undefined || source.fields.every((f) => slot.fields.some((x) => x.name === f.name) || fits(L, f.type, indexValue, asked)));
}
