/* The generic functions of an object literal built for a dynamic slot
 * (GH #870). A record shape leaves its generic members out: calls of them
 * resolve statically, against the literal (types/record-type.ts
 * isGenericCallableMemberType). A reader that holds the literal as `any`
 * has no such declaration to resolve against, only the object, so a literal
 * whose slot is dynamic builds at its own shape with a dynamic field for
 * each of them (calls/generic-any-value.ts). */
import * as ts from "../../ts7/adapter.js";
import { DYN, shapeFieldCopy, type IrExpr, type IrType } from "../../../ir/nodes.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { esOwnKeyOrder } from "../../types/type-queries.js";
import { anySlot, genericMember, stripParens } from "../calls/generic-any-value.js";
import { genericValuesOn } from "../calls/generic-lowering.js";
import type { Lowerer } from "../lowerer.js";
import { asDynOperand } from "./unary.js";
import { islandLiteralClaims } from "./expr-island-literal.js";
import { literalComputedKey, propNameText } from "./object-literal-keys.js";
import { resolveObjectLiteralTarget } from "./object-literal-target.js";

/** The name of a member the program text spells, or null. */
function staticName(L: Lowerer, p: ts.ObjectLiteralElementLike): string | null {
  if (ts.isSpreadAssignment(p)) return null;
  const n = p.name;
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) return propNameText(L, n);
  return ts.isComputedPropertyName(n) && literalComputedKey(L, n) !== null ? propNameText(L, n) : null;
}

/** The expressions whose values are, or are held in, the value of `e`: an
 * array literal's elements, a conditional's or a logical operator's
 * operands, an assertion's operand. None for any other expression. */
function valueParts(e: ts.Expression): readonly ts.Expression[] {
  if (ts.isArrayLiteralExpression(e)) return e.elements;
  if (ts.isConditionalExpression(e)) return [e.whenTrue, e.whenFalse];
  if (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) return [e.expression];
  if (!ts.isBinaryExpression(e)) return [];
  const op = e.operatorToken.kind;
  if (op === ts.SyntaxKind.CommaToken) return [e.right];
  return op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken ? [e.left, e.right] : [];
}

/** Does the value `e` writes in place hold a literal with a generic
 * member, at any depth, in a lowering that keeps them? A literal read at
 * its static type does not. */
export function writesGenericMember(L: Lowerer, e: ts.Expression): boolean {
  return holdsGenericMember(L, e) && genericValuesOn(L, e);
}

function holdsGenericMember(L: Lowerer, e0: ts.Expression): boolean {
  const e = stripParens(e0);
  if (L.typedSlotLiterals.has(e)) return false;
  if (!ts.isObjectLiteralExpression(e)) return valueParts(e).some((x) => holdsGenericMember(L, x));
  return e.properties.some((p) => genericMember(L, p) !== null || (ts.isPropertyAssignment(p) && holdsGenericMember(L, p.initializer)));
}

/** A result of `fn`, its concise body or a `return`'s operand, that writes a
 * generic member; null where there is none. */
export function returnedGenericMember(L: Lowerer, fn: ts.ArrowFunction | ts.FunctionExpression): ts.Expression | null {
  if (!ts.isBlock(fn.body)) return writesGenericMember(L, fn.body) ? fn.body : null;
  let found: ts.Expression | null = null;
  ts.walkPreorder(fn.body, (n) => {
    if (ts.isFunctionLike(n)) return "skip";
    if (ts.isReturnStatement(n) && n.expression !== undefined && writesGenericMember(L, n.expression)) found = n.expression;
    return found !== null ? "stop" : undefined;
  });
  return found;
}

/** The literals `e` writes in place, whose slot is now dynamic. */
export function markDynamicSlot(L: Lowerer, e: ts.Expression): void {
  const x = stripParens(e);
  L.genericAnySlots.add(x);
  for (const part of valueParts(x)) markDynamicSlot(L, part);
}

/** A conditional or a logical operator whose arms write generic members into
 * a dynamic slot: each arm is its own object there, so each enters the slot
 * as itself. (The arms' joined static type leaves the generic members
 * out.) */
export function dynamicArms(L: Lowerer, expr: ts.ConditionalExpression | ts.BinaryExpression): boolean {
  if (!holdsGenericMember(L, expr)) return false;
  const context = L.checker.getContextualType(expr);
  if (context === undefined ? !anySlot(L, expr) : L.mapTypeOf(context)?.kind !== "jsval" && !anySlot(L, expr)) return false;
  if (!genericValuesOn(L, expr)) return false;
  markDynamicSlot(L, expr);
  return true;
}

/** Does the value of `e` hold, outside the literals written in place, a
 * record whose static shape leaves a generic member out? */
export function losesGenericMember(L: Lowerer, e: ts.Expression): boolean {
  const x = stripParens(e);
  if (ts.isArrayLiteralExpression(x)) return x.elements.some((el) => losesGenericMember(L, ts.isSpreadElement(el) ? el.expression : el));
  if (!ts.isObjectLiteralExpression(x)) return typeLosesGenericMember(L, L.typeOf(x), new Set());
  return x.properties.some((p) => {
    if (ts.isPropertyAssignment(p)) return losesGenericMember(L, p.initializer);
    if (ts.isSpreadAssignment(p)) return losesGenericMember(L, p.expression);
    return ts.isShorthandPropertyAssignment(p) && typeLosesGenericMember(L, L.typeOf(p.name), new Set());
  });
}

function typeLosesGenericMember(L: Lowerer, t: ts.Type, seen: Set<ts.Type>): boolean {
  if (seen.has(t)) return false;
  seen.add(t);
  if (t.isUnionType()) return t.getTypes().some((m) => typeLosesGenericMember(L, m, seen));
  const mapped = L.mapTypeOf(t);
  if (mapped?.kind === "array") {
    const elem = L.checker.getIndexInfosOfType(t)[0]?.valueType;
    return elem !== undefined && typeLosesGenericMember(L, elem, seen);
  }
  if (mapped?.kind !== "record") return false;
  const isTuple = L.shapes.get(mapped.shapeId)?.tuple === true;
  return L.checker.getPropertiesOfType(t).some((s) => {
    const m = L.checker.getTypeOfSymbol(s);
    return (isGenericCallableMemberType(m, L.checker) && !(isTuple && isArrayMethod(L, s))) || typeLosesGenericMember(L, m, seen);
  });
}

/** Is `member`, a tuple type's, one that every array inherits (`map`)? It is
 * on Array.prototype, so no copy, print or comparison of own properties asks
 * for it (SEMANTICS.md S173). Not one the program declares too: then a tuple
 * of that type may own it. Asked only of a lowering with closed slots: in
 * another the answer would change which lowering a program that builds gets
 * (GenericLowering.isWhole). */
function isArrayMethod(L: Lowerer, member: ts.Symbol): boolean {
  if (L.typeCtx.soleLiterals === undefined) return false;
  const declarations = L.checker.declarationsOf(member);
  return declarations.length > 0 && declarations.every((d) => L.isStdlibFile(d.getSourceFile()));
}

/** A literal with generic function members, for a serializer: the dynamic
 * object where its type allows (it holds only what crosses). */
export function genericLiteralAsDynamic(L: Lowerer, node: ts.Expression, value: IrExpr): IrExpr {
  if (value.type.kind !== "record" && value.type.kind !== "array") return value;
  return writesGenericMember(L, node) && L.jsvalLiftable(value.type) ? asDynOperand(L.jsvalIn(value, node)) : value;
}

/** JSON.stringify's argument: a literal whose static type holds everything
 * the text will. It writes no function, so a generic one may stay left out,
 * unless it is the `toJSON` that gives the text. */
export function markJsonLiteral(L: Lowerer, e: ts.Expression): void {
  if (!writesGenericMember(L, e) || writesGenericToJson(L, e)) return;
  const own = L.mapTypeOf(L.typeOf(stripParens(e)));
  if (own !== null && L.jsonSafe(own)) markUnseenSlot(L, e);
}

function writesGenericToJson(L: Lowerer, e: ts.Expression): boolean {
  const x = stripParens(e);
  if (!ts.isObjectLiteralExpression(x)) return valueParts(x).some((el) => writesGenericToJson(L, el));
  return x.properties.some((p) => (genericMember(L, p) !== null && [null, "toJSON"].includes(staticName(L, p))) ||
    (ts.isPropertyAssignment(p) && writesGenericToJson(L, p.initializer)));
}

/** The literals `e` writes in place are read at their static types, by code
 * that cannot tell that a generic function is left out. */
export function markUnseenSlot(L: Lowerer, e: ts.Expression): void {
  markTypedSlot(L, e, true);
}

/** The literals `e` writes in place are read at their static types. */
export function markTypedSlot(L: Lowerer, e: ts.Expression, unseen = false): void {
  const x = stripParens(e);
  if (unseen) L.unseenSlotLiterals.add(x);
  if (ts.isArrayLiteralExpression(x) || ts.isObjectLiteralExpression(x)) L.typedSlotLiterals.add(x);
  if (ts.isObjectLiteralExpression(x)) {
    for (const p of x.properties) if (ts.isPropertyAssignment(p)) markTypedSlot(L, p.initializer, unseen);
  } else {
    for (const part of valueParts(x)) markTypedSlot(L, part, unseen);
  }
}

/** The type of a nested value that writes generic members, as a field: the
 * record a literal builds as, with its own dynamic fields, so that the
 * literal holding it keeps the form it has without them; or the dynamic
 * value, for a literal that builds as the dynamic object, and an array or a
 * conditional, whose parts share no one record type. */
function nestedType(L: Lowerer, e: ts.Expression): IrType {
  const x = stripParens(e);
  markDynamicSlot(L, x);
  if (!ts.isObjectLiteralExpression(x) || islandLiteralClaims(L, x)) return DYN;
  const target = resolveObjectLiteralTarget(L, x).mapped;
  return target?.kind === "record" ? target : DYN;
}

/** `own`, the literal's own record type, with a dynamic field for each
 * member it would lose, here and in the literals nested in it. */
export function withGenericMembers(L: Lowerer, expr: ts.ObjectLiteralExpression, own: IrType & { kind: "record" }): IrType & { kind: "record" } {
  if (!writesGenericMember(L, expr)) return own;
  const shape = L.shapes.get(own.shapeId);
  if (shape === undefined || shape.tuple === true || shape.indexValue !== undefined) return own;
  const dynamic = new Map<string, IrType>();
  for (const p of expr.properties) {
    const name = staticName(L, p);
    if (name === null) continue;
    if (genericMember(L, p) !== null) dynamic.set(name, DYN);
    else if (ts.isPropertyAssignment(p) && writesGenericMember(L, p.initializer)) dynamic.set(name, nestedType(L, p.initializer));
    else dynamic.delete(name); // (a later member of the name wins)
  }
  if (dynamic.size === 0) return own;
  const kept = shape.fields.filter((f) => !dynamic.has(f.name)).map((f) => shapeFieldCopy(f));
  const fields = [...kept, ...[...dynamic].map(([name, type]) => ({ name, type }))].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const order = expr.properties.some((p) => ts.isSpreadAssignment(p))
    ? [...(shape.declaredOrder ?? shape.fields.filter((f) => f.internal !== true).map((f) => f.name))]
    : [];
  for (const p of expr.properties) {
    const name = staticName(L, p);
    if (name !== null && !order.includes(name)) order.push(name);
  }
  const shapeId = L.shapes.intern(fields, false, undefined, esOwnKeyOrder(order));
  const held = L.genericShapes.get(shapeId) ?? new Set();
  for (const name of dynamic.keys()) held.add(name);
  L.genericShapes.set(shapeId, held);
  return { kind: "record", shapeId };
}
