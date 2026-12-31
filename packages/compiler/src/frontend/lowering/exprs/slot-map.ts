/* `c ? { ...v } : {}` and `m ?? { ...v }` in the slot of a map (#1323), in a
 * program that is refused without this.
 *
 * A record with an index signature is a map here. In such a slot an object
 * literal is built as the slot's map, or as a dynamic object that enters it,
 * with every key it is given. The checker's type of the whole expression is
 * made of the literals' own types, which name no key of an `unknown` spread:
 * `{}` above. To pass the object through that type loses its keys, or refuses
 * them. So the expression has the map in that type's place.
 *
 * ONLY WITH THE LIFT "keys of a spread in a map slot" (refusal-lifts.ts), that
 * is, in a program refused in every round without it. A program that builds
 * goes through the checker's type. Where a spread is copied into the map from
 * that type, a pass over the finished program keeps its keys (GH #1432,
 * spread-arm-keys.ts); what that pass leaves alone loses them silently, and
 * #1323 is open for it. Without the lift no slot is noted (`inSlot`), and
 * nothing here changes the lowering.
 *
 * WHERE. Only where the checker's type would end in that very map too, as a copy
 * of the keys it names (`landsIn`). What the program narrows or casts the map
 * itself to is then what it would be. In a slot `Record<string, unknown> | K` an
 * object of type `{ k: number }` goes in as a K, and `x as K` reads it as one;
 * there the checker's type stands.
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
import { compiledBy } from "../lift-evidence.js";
import type { Lift } from "../refusal-lifts.js";
import { spreadsIn } from "../width-copy-tables.js";
import { bindOnce } from "./operands.js";

const LIFT: Lift = "keys of a spread in a map slot";

/** A slot being filled: its type, and how the expression in it may be the
 * slot's map (entersMap, asked once). */
export interface Slot {
  readonly type: IrType;
  enters?: Enters | null;
}

/** The types a slot holds, and whether a record of another type goes in too. */
interface Enters {
  readonly whole: ts.Expression;
  readonly type: IrType;
  readonly arms: readonly IrType[];
  readonly besideRecord: boolean;
}

/** `lower()`, the value of `node`, which the caller then converts to `type`.
 * Without the lift the slot of a map is only looked at, and the lift asked for:
 * a `type` that is still to be mapped would leave a trace, and is not. */
export function inSlot(L: Lowerer, node: ts.Expression, type: IrType | (() => IrType | undefined) | undefined, lower: () => IrExpr): IrExpr {
  const value = resultOf(node);
  if (type === undefined || !(ts.isConditionalExpression(value) || isLogical(value)) || isJsSourceFile(node.getSourceFile())) return lower();
  if ((typeof type !== "function" && !holdsAnyMap(L, armsOf(L, type))) || !answersLiteral(value) || !L.refusalLifts.takes(LIFT, valuesOf(node))) return lower();
  const slot = typeof type === "function" ? type() : type;
  if (slot === undefined) return lower();
  const before = L.slots.get(node);
  L.slots.set(node, { type: slot });
  try {
    return lower();
  } finally {
    if (before === undefined) L.slots.delete(node);
    else L.slots.set(node, before);
  }
}

/** `node` and those whose value it may answer that can be the object: without the
 * lift the refusal names one of them, the operator or the arm that the checker's
 * type does not hold. A call, say, is not among them: what is refused there is
 * the call, for another lift perhaps. */
function valuesOf(node: ts.Expression): readonly ts.Expression[] {
  const e = resultOf(node);
  if (!ts.isObjectLiteralExpression(e) && !ts.isIdentifier(e) && !ts.isConditionalExpression(e) && !isLogical(e)) return [];
  const own = e === node ? [e] : [node, e];
  if (ts.isConditionalExpression(e)) return [...own, ...valuesOf(e.whenTrue), ...valuesOf(e.whenFalse)];
  return isLogical(e) ? [...own, ...valuesOf(e.left), ...valuesOf(e.right)] : own;
}

/** May the value of `node` be an object literal? */
function answersLiteral(node: ts.Expression): boolean {
  const e = resultOf(node);
  if (ts.isConditionalExpression(e)) return answersLiteral(e.whenTrue) || answersLiteral(e.whenFalse);
  if (isLogical(e)) return (!isAnd(e) && answersLiteral(e.left)) || answersLiteral(e.right);
  return ts.isObjectLiteralExpression(e);
}

const holdsAnyMap = (L: Lowerer, arms: readonly IrType[]): boolean => arms.some((arm) => arm.kind === "jsval" || shapeOfMap(L, arm) !== null);

/** A value `expr` may answer: an arm or an operand, as it is lowered. */
export interface SlotValue {
  readonly node: ts.Expression;
  readonly value: IrExpr;
}

/** The type of `expr` when one of its `values` is an object built for the map
 * its slot wants, and `own`, the checker's type of `expr`, cannot hold that
 * map: `own` with the map in place of its records, or the dynamic type. Null
 * when `own` stands. The caller converts the values to it. */
export function slotMapType(L: Lowerer, expr: ts.Expression, own: IrType | null, values: readonly SlotValue[]): IrType | null {
  const type = mapInPlace(L, expr, own, values);
  if (type !== null) compiledBy(L, LIFT, valuesOf(expr));
  return type;
}

function mapInPlace(L: Lowerer, expr: ts.Expression, own: IrType | null, values: readonly SlotValue[]): IrType | null {
  if ((own?.kind !== "record" && own?.kind !== "union") || L.slots.size === 0) return null;
  const filled = slotOf(L, expr);
  if (filled === null) return null;
  const { arms: slot, besideRecord } = filled;
  const maps = slot.filter((arm) => shapeOfMap(L, arm) !== null);
  // An empty literal loses nothing in any type.
  const full = values.filter(({ node }) => !isEmpty(node));
  const isLiteral = ({ node }: SlotValue): boolean => ts.isObjectLiteralExpression(resultOf(node));
  const dynamic = full.some((v) => v.value.type.kind === "jsval" && isLiteral(v));
  const records = recordsOf(L, own);
  // A `Record<string, any>` slot is dynamic itself, as is the result of a
  // function on the dynamic arm: it takes the objects as they are.
  const asBuilt = (v: SlotValue): boolean => v.value.type.kind === "jsval" || (isLiteral(v) && shapeOfMap(L, v.value.type) !== null);
  if (slot.some((arm) => arm.kind === "jsval") && records.every((arm) => landsIn(L, arm, filled.type)?.kind !== "record") && full.some((v) => isLiteral(v) && asBuilt(v)) && values.every((v) => asBuilt(v) || isUnitType(v.value.type))) {
    return JSVAL;
  }
  const built = maps.filter((map) => full.some(({ value }) => holds(L, value.type, map)) || (dynamic && maps.length === 1 && takesAnyValue(L, map)));
  const map = built[0];
  if (map === undefined || built.length !== 1 || holds(L, own, map)) return null;
  if (!records.every((arm) => typeEquals(landsIn(L, arm, filled.type) ?? own, map))) return null;
  if (besideRecord) for (const { value } of values) for (const spread of spreadsIn(value)) if (!L.besideRecord.has(spread)) L.besideRecord.set(spread, own);
  const arms = [map, ...armsOf(L, own).filter((arm) => !records.includes(arm))];
  return arms.length === 1 ? arms[0]! : { kind: "union", unionId: L.unions.intern(arms) };
}

/** Does `context`, the checker's contextual type of the `?:` `expr` in the slot
 * of a map, lack a null or undefined that `expr` may answer? The operators
 * around `expr` drop it: `a || (c ? { ...v } : b) || {}`, `b` of type
 * `R | null`. Then `expr` has its own type: `withMap` (slotMapType), or `own`
 * where that one needs no map put in and is `context` but for the null. */
export function unitBesideMap(L: Lowerer, expr: ts.ConditionalExpression, withMap: IrType | null, own: IrType | null, context: IrType | null): boolean {
  const type = withMap ?? own;
  if (type === null || context === null || !fillsMapSlot(L, expr)) return false;
  const arms = armsOf(L, type);
  const known = armsOf(L, context);
  return arms.some((arm) => isUnitType(arm) && !includes(known, arm)) && (withMap !== null || arms.every((arm) => isUnitType(arm) || includes(known, arm)));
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

/** The type of the slot `type` that a record of type `arm` is converted to
 * (coerceToExpected): its own, the only one it can be copied into, or the first
 * map. Null where none is known. */
function landsIn(L: Lowerer, arm: IrType, type: IrType): IrType | null {
  if (type.kind !== "union") return type;
  const arms = armsOf(L, type);
  if (includes(arms, arm)) return arm;
  const lift = L.widthLiftPlan(arm, type);
  if (lift !== null) return lift.how === "liftWrap" ? lift.arm : null;
  return arms.find((to) => shapeOfMap(L, to) !== null) ?? null;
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
  if (slot.enters === undefined) slot.enters = entersMap(L, whole, slot.type);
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

/** Can every value of `whole` go into the slot `type` without a typed record
 * made a map on the way? Null if not. A map goes in as it is.
 *
 * One other record is let in: of the checker's own type of `whole`, beside
 * dynamic objects only (`c ? { ...v } : q` with `q` of type `{ a?: number }`).
 * Where the program lists the keys of such a record (GH #148) it stays refused:
 * the spread is judged as an exit into that type (`L.besideRecord`). */
function entersMap(L: Lowerer, whole: ts.Expression, type: IrType): Enters | null {
  const arms = armsOf(L, type);
  if (!holdsAnyMap(L, arms)) return null;
  let besideRecord = false;
  let fixed = false;
  const own = L.mapTypeOf(L.typeOf(whole));
  const ownArms = own === null ? [] : armsOf(L, own).filter((arm) => !isUnitType(arm));
  const armEnters = (arm: IrType): boolean => {
    const shape = arm.kind === "record" ? L.shapes.get(arm.shapeId) : undefined;
    if (shape === undefined || shape.tuple) return true;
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
  return enters(whole) && !(besideRecord && fixed) ? { whole, type, arms, besideRecord } : null;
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

/** The records of `t` that are no tuples: what an object literal can be. */
const recordsOf = (L: Lowerer, t: IrType): readonly IrType[] => armsOf(L, t).filter((arm) => arm.kind === "record" && L.shapes.get(arm.shapeId)?.tuple !== true);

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
