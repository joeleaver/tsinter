/* Which values Object.assign may write into a field of a record
 * (object-static-assign-lift.ts). TypeScript does not ask: its result type is
 * `T & U`, whatever the fields of `U` are. So a value of a type that the field
 * cannot hold is told apart here, before the lowering would check it at run
 * time and stop where Node goes on. */
import * as ts from "../../ts7/adapter.js";
import { NULL_T, UNDEFINED_T, type IrType, isUnitType, pureArityDrop, typeEquals } from "../../../ir/nodes.js";
import { armRooted } from "../dyn-arm-rooted.js";
import type { Lowerer } from "../lowerer.js";

/** The type of the values of `node`; `undefined` and `null` have their own.
 * Null: one that has no mapping of its own (`[]`). What is read off a parsed
 * value that the program uses as it is (dyn-arm.ts) has its declared type: it is
 * checked where it is stored, as in `target.key = value`. */
export function typeOfValue(L: Lowerer, node: ts.Expression): IrType | null {
  const t = armRooted(L, node) ? L.checker.getTypeAtLocation(node) : L.typeOf(node);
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

/** `node` as a list literal that is to be built at the list or tuple type
 * `to`, and not at its own type: `[2, 3]` is a `number[]` by itself. */
export function listLiteralInto(L: Lowerer, node: ts.Expression, to: IrType): ts.ArrayLiteralExpression | null {
  const list = ts.isParenthesizedExpression(node) ? listLiteralInto(L, node.expression, to) : node;
  if (list === null || !ts.isArrayLiteralExpression(list)) return null;
  return to.kind === "array" || (to.kind === "record" && L.shapes.get(to.shapeId)?.tuple === true) ? list : null;
}

/** Does each element of `list` enter its place in a list or tuple of type
 * `to` whole? */
function elementsEnter(L: Lowerer, list: ts.ArrayLiteralExpression, to: IrType): boolean {
  const places = to.kind === "record" ? L.shapes.get(to.shapeId)?.fields : undefined;
  if (places !== undefined && places.length !== list.elements.length) return false;
  return list.elements.every((element, i) => {
    const place = to.kind === "array" ? to.elem : places?.find((f) => f.name === String(i))?.type;
    return place !== undefined && !ts.isOmittedExpression(element) && !ts.isSpreadElement(element) &&
      entersWhole(L, element, typeOfValue(L, element), place);
  });
}

/** Does each property of `literal` enter its place in a record of type `to`
 * whole, and is every key there that `to` asks for? */
function membersEnter(L: Lowerer, literal: ts.ObjectLiteralExpression, to: IrType & { kind: "record" }): boolean {
  const slot = L.shapes.get(to.shapeId);
  if (slot === undefined || slot.tuple === true || slot.indexValue !== undefined) return false;
  const given = new Set<string>();
  return literal.properties.every((prop) => {
    if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) return false;
    if (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name)) return false;
    const name = prop.name.text;
    given.add(name);
    const place = slot.fields.find((f) => f.name === name)?.type;
    const value = ts.isPropertyAssignment(prop) ? prop.initializer : prop.name;
    return place !== undefined && entersWhole(L, value, typeOfValue(L, value), place);
  }) && slot.fields.every((f) => f.optional === true || given.has(f.name));
}

/** Is `node`, a value of the type `own` (typeOfValue), one that a slot of type
 * `to` holds whole, a copy included? A copy is judged where it is made, as any
 * other (SEMANTICS.md S125). */
export function entersWhole(L: Lowerer, node: ts.Expression, own: IrType | null, to: IrType): boolean {
  if (ts.isParenthesizedExpression(node)) return entersWhole(L, node.expression, own, to);
  const list = listLiteralInto(L, node, to);
  if (list !== null) return elementsEnter(L, list, to);
  if (ts.isObjectLiteralExpression(node)) {
    const records = to.kind === "union" ? L.unions.get(to.unionId)?.arms ?? [] : [to];
    if (records.some((r) => r.kind === "record" && membersEnter(L, node, r))) return true;
  }
  if (own !== null) return fits(L, own, to, new Set());
  return (ts.isArrayLiteralExpression(node) && node.elements.length === 0) || ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

/** `entersWhole` by the types alone. `asked`: the pairs being compared. A
 * record of a type without fields enters no type that has some: as with a
 * whole source, its keys may have been lost. */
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
  if (source.fields.length === 0 && (slot.fields.length > 0 || slot.indexValue !== undefined)) return false;
  const { indexValue } = slot;
  return slot.fields.every((f) => {
    const own = source.fields.find((x) => x.name === f.name);
    return own === undefined ? f.optional === true : fits(L, own.type, f.type, asked);
  }) && (indexValue === undefined || source.fields.every((f) => slot.fields.some((x) => x.name === f.name) || fits(L, f.type, indexValue, asked)));
}
