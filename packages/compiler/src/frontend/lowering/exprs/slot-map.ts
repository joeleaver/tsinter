/* `c ? { ...v } : {}` and `m ?? { ...v }` in the slot of a map (#1323).
 *
 * A record with an index signature is a map here. In such a slot an object
 * literal is built as the slot's map, or as a dynamic object that enters it,
 * with every key it is given. The checker's type of the whole expression is
 * made of the literals' own types, which name no key of an `unknown` spread:
 * `{}` above. To pass the object through that type loses its keys, or refuses
 * them. So the expression has the map in that type's place, as two `return`
 * statements instead of the `?:` have.
 *
 * TypeScript sources only: a JavaScript arrow under `@returns` converts its
 * result to the checker's own type once more, which a map cannot enter. */
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrType, type SrcLoc, BOOL, JSVAL, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import { unwrapTs } from "../island-views/freshness.js";
import { bindOnce } from "./operands.js";

/** A value `expr` may answer: an arm or an operand, and the type it is lowered to. */
export interface SlotValue {
  readonly node: ts.Expression;
  readonly type: IrType;
}

/** The type of `expr` when one of its `values` is an object built for the map
 * its slot wants, and `own`, the checker's type of `expr`, cannot hold that
 * map: `own` with the map in place of its records, or the dynamic type. Null when `own` stands. */
export function slotMapType(L: Lowerer, expr: ts.Expression, own: IrType | null, values: readonly SlotValue[]): IrType | null {
  if ((own?.kind !== "record" && own?.kind !== "union") || isJsSourceFile(expr.getSourceFile())) return null;
  const slot = slotArms(L, expr);
  const maps = slot.filter((arm) => shapeOfMap(L, arm) !== null);
  // An empty literal loses nothing in any type.
  const full = values.filter(({ node }) => !isEmpty(node));
  const dynamic = full.some(({ node, type }) => type.kind === "jsval" && ts.isObjectLiteralExpression(resultOf(node)));
  // A `Record<string, any>` slot is dynamic itself: it takes the objects as they are.
  if (dynamic && slot.some((arm) => arm.kind === "jsval") && values.every(({ type }) => type.kind === "jsval" || isUnitType(type))) return JSVAL;
  const built = maps.filter((map) => full.some(({ type }) => holds(L, type, map)) || (dynamic && maps.length === 1 && takesAnyValue(L, map)));
  if (built.length !== 1 || holds(L, own, built[0]!)) return null;
  const arms = [built[0]!, ...armsOf(L, own).filter((arm) => arm.kind !== "record")];
  return arms.length === 1 ? arms[0]! : { kind: "union", unionId: L.unions.intern(arms) };
}

/** `left ?? right`, or `left || right`, where `left` is one record or a unit and
 * a literal on either side is built for the map the slot wants: a value of that
 * type (slotMapType). `right` is lowered, `own` is the checker's type. Null when
 * `own` stands. */
export function defaultInSlotMap(L: Lowerer, expr: ts.BinaryExpression, own: IrType | null, left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr | null {
  if (left.type.kind !== "union") return null;
  const { unionId } = left.type;
  const arms = armsOf(L, left.type);
  const tag = arms.findIndex((arm) => !isUnitType(arm));
  // (A record is always truthy: `||` takes its default where `??` does.)
  if (arms[tag]?.kind !== "record" || arms.filter((arm) => !isUnitType(arm)).length !== 1) return null;
  const held = arms[tag];
  const type = slotMapType(L, expr, own, [{ node: expr.left, type: held }, { node: expr.right, type: right.type }]);
  if (type === null) return null;
  const value = L.coerceInto(expr.right, right, type);
  if (typeEquals(type, left.type) || typeEquals(type, held)) return { kind: "nullish", left, right: value, type, loc };
  // The left's record enters the type in its own branch.
  return bindOnce(L, left, loc, (read) => ({
    kind: "ternary",
    cond: { kind: "unionIsTag", unionId, tag, negated: false, value: read, type: BOOL, loc },
    then: L.coerceInto(expr, { kind: "unionNarrow", unionId, tag, value: read, type: held, loc }, type),
    else_: value,
    type,
    loc,
  }));
}

/** The types the slot of `expr` holds; an async function's result, awaited. */
function slotArms(L: Lowerer, expr: ts.Expression): readonly IrType[] {
  let slot = L.checker.getContextualType(expr);
  if (slot?.isUnionType() && slot.getTypes().some((t) => t.getSymbol()?.name === "PromiseLike")) slot = L.checker.getAwaitedType(slot) ?? slot;
  const mapped = slot ? L.mapTypeOf(slot) : null;
  return mapped === null ? [] : armsOf(L, mapped);
}

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

const holds = (L: Lowerer, t: IrType, map: IrType): boolean => armsOf(L, t).some((arm) => typeEquals(arm, map));

function shapeOfMap(L: Lowerer, t: IrType) {
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  return shape !== undefined && !shape.tuple && shape.indexValue !== undefined ? shape : null;
}

/** Can a dynamic object enter the map `map` whatever its values are? Into a
 * `Record<string, string>` it may stop, in a program that reads no key too. */
function takesAnyValue(L: Lowerer, map: IrType): boolean {
  const shape = shapeOfMap(L, map);
  return shape !== null && shape.fields.length === 0 && (shape.indexValue!.kind === "dyn" || shape.indexValue!.kind === "jsval");
}

/** The expression whose value `node` answers: under parentheses, casts, commas. */
function resultOf(node: ts.Expression): ts.Expression {
  const e = unwrapTs(node);
  return ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.CommaToken ? resultOf(e.right) : e;
}

/** Is `node` an empty object literal, or a `?:` of only such? */
function isEmpty(node: ts.Expression): boolean {
  const e = resultOf(node);
  if (ts.isConditionalExpression(e)) return isEmpty(e.whenTrue) && isEmpty(e.whenFalse);
  return ts.isObjectLiteralExpression(e) && e.properties.length === 0;
}
