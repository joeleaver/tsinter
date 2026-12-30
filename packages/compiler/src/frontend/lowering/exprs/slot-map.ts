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
 * The slot is the type the lowering converts the value to, told by the place
 * that converts it (`inSlot`), never the checker's contextual type: under
 * `satisfies R`, or as an argument whose type parameter is still inferred, that
 * type only checks, and the value goes on with its own. A place that does not
 * tell keeps the checker's type of the expression.
 *
 * Nor does a typed record (`m` above of type `{ a: number }`) become a map
 * here because a literal stands beside it: the copy would lose what the type
 * does not name, or its class (`entersMap`).
 *
 * TypeScript sources only: a JavaScript arrow under `@returns` converts its
 * result to the checker's own type once more, which a map cannot enter. */
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrType, type SrcLoc, BOOL, JSVAL, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { isConstAssertionTypeNode } from "../../types/const-assertion.js";
import type { Lowerer } from "../lowerer.js";
import { spreadsIn } from "../width-copy-tables.js";
import { bindOnce } from "./operands.js";

/** A slot being filled: its type, and how the expression in it may be the
 * slot's map (entersMap, asked once). */
export interface Slot {
  readonly type: IrType;
  enters?: Enters | null;
}

/** The types a slot holds, and whether a record of another type goes in too. */
interface Enters {
  readonly arms: readonly IrType[];
  readonly besideRecord: boolean;
}

/** `lower()`, the value of `node`, which the caller then converts to `type`. */
export function inSlot(L: Lowerer, node: ts.Expression, type: IrType | undefined, lower: () => IrExpr): IrExpr {
  const value = resultOf(node);
  if (type === undefined || !(ts.isConditionalExpression(value) || isLogical(value)) || isJsSourceFile(node.getSourceFile())) return lower();
  const before = L.slots.get(node);
  L.slots.set(node, { type });
  try {
    return lower();
  } finally {
    if (before === undefined) L.slots.delete(node);
    else L.slots.set(node, before);
  }
}

/** A value `expr` may answer: an arm or an operand, as it is lowered. */
export interface SlotValue {
  readonly node: ts.Expression;
  readonly value: IrExpr;
}

/** The type of `expr` when one of its `values` is an object built for the map
 * its slot wants, and `own`, the checker's type of `expr`, cannot hold that
 * map: `own` with the map in place of the records its slot has not, or the
 * dynamic type. Null when `own` stands. */
export function slotMapType(L: Lowerer, expr: ts.Expression, own: IrType | null, values: readonly SlotValue[]): IrType | null {
  if ((own?.kind !== "record" && own?.kind !== "union") || L.slots.size === 0) return null;
  const filled = slotOf(L, expr);
  if (filled === null) return null;
  const { arms: slot, besideRecord } = filled;
  const maps = slot.filter((arm) => shapeOfMap(L, arm) !== null);
  // An empty literal loses nothing in any type.
  const full = values.filter(({ node }) => !isEmpty(node));
  const isLiteral = ({ node }: SlotValue): boolean => ts.isObjectLiteralExpression(resultOf(node));
  const dynamic = full.some((v) => v.value.type.kind === "jsval" && isLiteral(v));
  // A `Record<string, any>` slot is dynamic itself, as is the result of a
  // function on the dynamic arm: it takes the objects as they are.
  const asBuilt = (v: SlotValue): boolean => v.value.type.kind === "jsval" || (isLiteral(v) && shapeOfMap(L, v.value.type) !== null);
  if (slot.some((arm) => arm.kind === "jsval") && full.some((v) => isLiteral(v) && asBuilt(v)) && values.every((v) => asBuilt(v) || isUnitType(v.value.type))) return JSVAL;
  const built = maps.filter((map) => full.some(({ value }) => holds(L, value.type, map)) || (dynamic && maps.length === 1 && takesAnyValue(L, map)));
  if (built.length !== 1 || holds(L, own, built[0]!)) return null;
  if (besideRecord) for (const { value } of values) for (const spread of spreadsIn(value)) if (!L.besideRecord.has(spread)) L.besideRecord.set(spread, own);
  const arms = [built[0]!, ...armsOf(L, own).filter((arm) => arm.kind !== "record" || includes(slot, arm))];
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
  const type = slotMapType(L, expr, own, [{ node: expr.left, value: left }, { node: expr.right, value: right }]);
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

/** The type the value of a cast's operand is converted to, for `inSlot`: the
 * one the cast names. A cast of the cast (`x as R as T`) erases that one. */
export function castSlot(L: Lowerer, cast: ts.AsExpression | ts.TypeAssertion): IrType | undefined {
  let up = cast.parent;
  while (ts.isParenthesizedExpression(up) || ts.isSatisfiesExpression(up) || ts.isNonNullExpression(up)) up = up.parent;
  if (ts.isAssertionExpression(up) || isConstAssertionTypeNode(cast.type)) return undefined;
  return L.mapTypeOf(L.checker.getTypeFromTypeNode(cast.type)) ?? undefined;
}

/** Is `expr` in a slot whose map its value may be? */
export const fillsMapSlot = (L: Lowerer, expr: ts.Expression): boolean => slotOf(L, expr) !== null;

/** The slot of `expr`, where its value may be the slot's map; null where the
 * checker's type stands. The slot is that of the outermost expression `expr`
 * is a value of: one answer for all its parts, since each part's value goes
 * through the types of those around it. */
function slotOf(L: Lowerer, expr: ts.Expression): Enters | null {
  let whole = expr;
  let slot = L.slots.get(whole);
  while (slot === undefined && isValueOf(whole, whole.parent)) {
    whole = whole.parent as ts.Expression;
    slot = L.slots.get(whole);
  }
  if (slot === undefined) return null;
  if (slot.enters === undefined) slot.enters = entersMap(L, whole, armsOf(L, slot.type));
  return slot.enters;
}

/** Is the value of `node`, when it is evaluated to one, that of `parent`? */
function isValueOf(node: ts.Node, parent: ts.Node): boolean {
  if (ts.isParenthesizedExpression(parent) || ts.isSatisfiesExpression(parent)) return true;
  if (ts.isConditionalExpression(parent)) return node !== parent.condition;
  if (!ts.isBinaryExpression(parent)) return false;
  const op = parent.operatorToken.kind;
  if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) return true;
  return node === parent.right && (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.CommaToken);
}

/** Can every value of `whole` go into a slot of the types `arms` without a
 * typed record made a map on the way? Null if not. A record of a type the slot
 * has goes in as it is, and so does a map.
 *
 * One other record is let in: of the checker's own type of `whole`, beside
 * dynamic objects only (`c ? { ...v } : q` with `q` of type `{ a?: number }`).
 * Such a program built before too, with that same record copied into the
 * slot's map, but lost the keys of the dynamic object. Where it did not build,
 * since it lists the keys of such a record (GH #148), it stays refused: the
 * spread is judged as the exit into that type it was (`L.besideRecord`). */
function entersMap(L: Lowerer, whole: ts.Expression, arms: readonly IrType[]): Enters | null {
  if (!arms.some((arm) => arm.kind === "jsval" || shapeOfMap(L, arm) !== null)) return null;
  let besideRecord = false;
  let fixed = false;
  const own = L.mapTypeOf(L.typeOf(whole));
  const ownArms = own === null ? [] : armsOf(L, own).filter((arm) => !isUnitType(arm));
  const armEnters = (arm: IrType): boolean => {
    const shape = arm.kind === "record" ? L.shapes.get(arm.shapeId) : undefined;
    if (shape === undefined || shape.tuple || includes(arms, arm)) return true;
    if (shape.indexValue !== undefined) return shape.fields.length === 0;
    besideRecord = true;
    return ownArms.length === 1 && typeEquals(ownArms[0]!, arm);
  };
  const enters = (e: ts.Expression): boolean => {
    const node = resultOf(e);
    if (ts.isObjectLiteralExpression(node)) {
      fixed ||= !isEmpty(node) && !spreadsDynamic(L, node);
      return true;
    }
    if (ts.isConditionalExpression(node)) return enters(node.whenTrue) && enters(node.whenFalse);
    if (isLogical(node)) return (isAnd(node) || enters(node.left)) && enters(node.right);
    const type = L.mapTypeOf(L.typeOf(node));
    return type !== null && armsOf(L, type).every(armEnters);
  };
  return enters(whole) && !(besideRecord && fixed) ? { arms, besideRecord } : null;
}

/** `a ?? b`, `a || b` or `a && b`. */
function isLogical(e: ts.Expression): e is ts.BinaryExpression {
  const op = ts.isBinaryExpression(e) ? e.operatorToken.kind : undefined;
  return op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken;
}

const isAnd = (e: ts.BinaryExpression): boolean => e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;

/** Does the literal spread an `unknown`, `object` or `any` value? It is built as a dynamic object then. */
function spreadsDynamic(L: Lowerer, literal: ts.ObjectLiteralExpression): boolean {
  return literal.properties.some((p) => {
    const kind = ts.isSpreadAssignment(p) ? L.mapTypeOf(L.typeOf(p.expression))?.kind : undefined;
    return kind === "jsval" || kind === "dyn";
  });
}

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

const includes = (arms: readonly IrType[], type: IrType): boolean => arms.some((arm) => typeEquals(arm, type));

const holds = (L: Lowerer, t: IrType, map: IrType): boolean => includes(armsOf(L, t), map);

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

/** The expression whose value `node` answers: under parentheses, `satisfies`
 * and commas. (A cast may convert: its value is of the type it names.) */
function resultOf(node: ts.Expression): ts.Expression {
  if (ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node)) return resultOf(node.expression);
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken ? resultOf(node.right) : node;
}

/** Is `node` an empty object literal, or a `?:` of only such? */
function isEmpty(node: ts.Expression): boolean {
  const e = resultOf(node);
  if (ts.isConditionalExpression(e)) return isEmpty(e.whenTrue) && isEmpty(e.whenFalse);
  return ts.isObjectLiteralExpression(e) && e.properties.length === 0;
}
