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
import type { LowerResult } from "../lower-api.js";
import { anySlot, genericMember, stripParens } from "../calls/generic-any-value.js";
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
 * member, at any depth? A literal read at its static type, or one built
 * without its generic members (genericsLeftOut), does not. */
export function writesGenericMember(L: Lowerer, e0: ts.Expression): boolean {
  const e = stripParens(e0);
  if (L.typedSlotLiterals.has(e) || L.genericsLeftOut === "all" || L.genericsLeftOut.has(e)) return false;
  if (!ts.isObjectLiteralExpression(e)) return valueParts(e).some((x) => writesGenericMember(L, x));
  const writes = e.properties.some((p) => genericMember(L, p) !== null || (ts.isPropertyAssignment(p) && writesGenericMember(L, p.initializer)));
  if (writes) L.genericLiterals.add(e);
  return writes;
}

/** The literals the next lowering builds without their generic members, as
 * their static types read: the one way every literal was built before
 * GH #870, so a program that compiled then still does. */
export type GenericsLeftOut = ReadonlySet<ts.Node> | "all";

/** The innermost literals with generic members that a refusal of a lowering
 * lies in. */
export function refusedLiterals(L: Lowerer, result: LowerResult): ReadonlySet<ts.Node> {
  const found = new Set<ts.Node>();
  for (const d of result.diagnostics) {
    const around = [...L.genericLiterals].filter((n) => n.getSourceFile().fileName === d.loc.file && d.loc.start >= n.pos && d.loc.start < n.end);
    const inner = around.reduce<ts.Node | null>((a, n) => a === null || n.end - n.pos < a.end - a.pos ? n : a, null);
    if (inner !== null) found.add(inner);
  }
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
  if (!L.sharedDynamic || !writesGenericMember(L, expr)) return false;
  const context = L.checker.getContextualType(expr);
  if (context === undefined ? !anySlot(L, expr) : L.mapTypeOf(context)?.kind !== "jsval" && !anySlot(L, expr)) return false;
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
  return L.checker.getPropertiesOfType(t).some((s) => {
    const m = L.checker.getTypeOfSymbol(s);
    return isGenericCallableMemberType(m, L.checker) || typeLosesGenericMember(L, m, seen);
  });
}

/** Do two values written in place hold the same generic functions, by name,
 * at the same members (and hold any)? */
export function sameGenericMembers(L: Lowerer, a: ts.Expression, b: ts.Expression): boolean {
  if (!writesGenericMember(L, a) && !writesGenericMember(L, b)) return false;
  const same = (a0: ts.Expression, b0: ts.Expression): boolean => {
    const x = stripParens(a0);
    const y = stripParens(b0);
    if (!writesGenericMember(L, x) && !writesGenericMember(L, y)) return true;
    if (ts.isArrayLiteralExpression(x) && ts.isArrayLiteralExpression(y)) {
      return x.elements.length === y.elements.length && x.elements.every((e, i) => same(e, y.elements[i]!));
    }
    if (!ts.isObjectLiteralExpression(x) || !ts.isObjectLiteralExpression(y)) return sameReads(x, y);
    const mx = genericParts(L, x);
    const my = genericParts(L, y);
    return mx !== null && my !== null && mx.size === my.size && [...mx].every(([name, v]) => {
      const w = my.get(name);
      return w !== undefined && (v.nested !== undefined && w.nested !== undefined ? same(v.nested, w.nested) : v.fn === w.fn);
    });
  };
  return same(a, b);
}

/** Are `x` and `y` one text that makes no function and calls nothing, so
 * that two evaluations in a row give the same functions? */
function sameReads(x: ts.Expression, y: ts.Expression): boolean {
  const pure = (n: ts.Node): boolean => {
    if (ts.isFunctionLike(n) || ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isAwaitExpression(n) || ts.isYieldExpression(n)) return false;
    let ok = true;
    n.forEachChild((c) => { ok &&= pure(c); });
    return ok;
  };
  return x.getText() === y.getText() && pure(x);
}

/** One generic part of a literal: a function's symbol, or a literal. */
interface GenericPart {
  readonly fn?: ts.Symbol;
  readonly nested?: ts.Expression;
}

/** The members of `x` that are generic functions (each as the declaration
 * its identifier names) or write one in place, by name; null where one is
 * not a named function. */
function genericParts(L: Lowerer, x: ts.ObjectLiteralExpression): Map<string, GenericPart> | null {
  const parts = new Map<string, GenericPart>();
  for (const p of x.properties) {
    const name = staticName(L, p);
    const nested = ts.isPropertyAssignment(p) && writesGenericMember(L, p.initializer);
    if (genericMember(L, p) === null && !nested) continue;
    if (name === null || parts.has(name)) return null;
    if (nested) {
      parts.set(name, { nested: p.initializer });
      continue;
    }
    const ref = ts.isPropertyAssignment(p) ? stripParens(p.initializer) : null;
    const sym = ts.isShorthandPropertyAssignment(p) ? L.checker.getShorthandAssignmentValueSymbol(p)
      : ref !== null && ts.isIdentifier(ref) ? L.checker.getSymbolAtLocation(ref) : undefined;
    if (sym === undefined) return null;
    parts.set(name, { fn: aliasedFunction(L, sym) });
  }
  return parts;
}

/** The function `sym` names, through imports and `const` aliases of it. */
function aliasedFunction(L: Lowerer, sym: ts.Symbol): ts.Symbol {
  const target = sym.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(sym) : sym;
  const decl = L.checker.declarationsOf(target)[0];
  if (decl === undefined || !ts.isVariableDeclaration(decl) || decl.initializer === undefined || (decl.parent.flags & ts.NodeFlags.Const) === 0) return target;
  const init = stripParens(decl.initializer);
  const next = ts.isIdentifier(init) ? L.checker.getSymbolAtLocation(init) : undefined;
  return next === undefined ? target : aliasedFunction(L, next);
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
  if (own !== null && L.jsonSafe(own)) markTypedSlot(L, e);
}

function writesGenericToJson(L: Lowerer, e: ts.Expression): boolean {
  const x = stripParens(e);
  if (!ts.isObjectLiteralExpression(x)) return valueParts(x).some((el) => writesGenericToJson(L, el));
  return x.properties.some((p) => (genericMember(L, p) !== null && [null, "toJSON"].includes(staticName(L, p))) ||
    (ts.isPropertyAssignment(p) && writesGenericToJson(L, p.initializer)));
}

/** The literals `e` writes in place are read at their static types. */
export function markTypedSlot(L: Lowerer, e: ts.Expression): void {
  const x = stripParens(e);
  if (ts.isArrayLiteralExpression(x) || ts.isObjectLiteralExpression(x)) L.typedSlotLiterals.add(x);
  if (ts.isObjectLiteralExpression(x)) {
    for (const p of x.properties) if (ts.isPropertyAssignment(p)) markTypedSlot(L, p.initializer);
  } else {
    for (const part of valueParts(x)) markTypedSlot(L, part);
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
  return { kind: "record", shapeId: L.shapes.intern(fields, false, undefined, esOwnKeyOrder(order)) };
}
