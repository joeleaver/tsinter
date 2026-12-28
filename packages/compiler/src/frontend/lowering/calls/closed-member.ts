/* Calls of an overloaded or a given member that has a closed slot
 * (types/sole-member.ts, SEMANTICS.md S173).
 *
 * TypeScript checks such a call against the interface; the function that
 * runs has parameters and a result of its own. So the arguments are compiled
 * for the function, not for the interface, and JavaScript's rule is kept:
 * the function gets the very objects the call names. An object or array
 * literal written in the call is built as the function's parameter from the
 * start; any other object has to have the parameter's type already. A copy
 * would be a second object, so where one would be needed the call is
 * refused, also where a call elsewhere may copy (S125).
 *
 * A generic member's literals are built the same way where this file's
 * `valueKept` says they can be (closed-slot.ts); its other arguments may be
 * copied as anywhere. */
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrType, type SrcLoc, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { freshLiteralSlotType } from "../../types/fresh-literal-slot.js";
import { esOwnKeyOrder } from "../../types/type-queries.js";
import { cleanFuncAdaptable } from "../fn-value-arity.js";
import type { Lowerer } from "../lowerer.js";
import { canKeepOrder } from "../record-order/live.js";
import { orderFields } from "../record-order/shape.js";
import { omittedArgFor } from "./params.js";

type FuncT = IrType & { kind: "func" };

/** Is `t` the slot of an overloaded or a given member? */
export function isMemberSlot(L: Lowerer, t: FuncT): boolean {
  return t.sole !== undefined && L.typeCtx.soleLiterals?.own.names.has(t.sole) === true;
}

/** The type of the function `name` read as a value, where an overloaded
 * member holds it: that member's closed slot, wherever it is read.
 * `compiled` is the function's own type. Null: no member holds it. */
export function memberFunctionSlot(L: Lowerer, name: ts.Identifier, compiled: IrType): FuncT | null {
  const type = L.typeOf(name);
  if (!L.typeCtx.soleLiterals?.own.bodyOf(L.checker.getCallSignatures(type))) return null;
  const slot = L.mapTypeOf(type);
  if (slot?.kind !== "func" || slot.sole === undefined) return null;
  if (compiled.kind === "func" && typeEquals({ ...compiled, sole: slot.sole }, slot)) return slot;
  return L.unsupported("SC1090", name, "an overloaded function in an interface member, whose compiled form is not the one its slot has");
}

/** The arguments `nodes` of the call `blame` through the slot `t`. */
export function memberArgs(L: Lowerer, t: FuncT, nodes: readonly ts.Expression[], loc: SrcLoc, blame: ts.Node): IrExpr[] {
  if (nodes.length > t.params.length || nodes.some((a) => ts.isSpreadElement(a))) {
    L.unsupported("SC1090", blame, "a spread argument, or more arguments than the function takes, in the call of an interface member with a closed slot");
  }
  const args = nodes.map((a, i) => {
    const to = t.params[i]!;
    const value = L.lowerExpr(a);
    const lit = literalOf(a);
    if (!keeps(L, value.type, to) || (lit !== null && !builtAs(L, lit, value.type))) {
      L.unsupported("SC1090", a, `an argument of type '${L.fmt(value.type)}' for an interface member whose function takes a '${L.fmt(to)}' (it would be a copy, and the function would get another object)`);
    }
    return into(L, a, value, to);
  });
  for (const to of t.params.slice(nodes.length)) {
    const absent = omittedArgFor(L, to, loc);
    if (absent === null) L.unsupported("SC1090", blame, "calls omitting a non-optional parameter of the callee's type");
    args.push(absent);
  }
  return args;
}

/** What the call `call` through such a slot gives, as the type of the
 * signature it resolved to: that of the function, or one arm of it. No one
 * checked the function's body against its overloads, so another arm ends the
 * program by name. */
export function memberResult(L: Lowerer, call: ts.CallExpression, out: IrExpr): IrExpr {
  const resolved = L.checker.getResolvedSignature(call);
  // (From the declaration: in an optional chain the resolved one adds
  // undefined, which the chain does itself.)
  const written = resolved === undefined ? undefined : L.checker.signatureDeclaration(resolved);
  const signature = written === undefined ? undefined : L.checker.getSignatureFromDeclaration(written as ts.SignatureDeclaration);
  const want = signature === undefined ? null : L.mapTypeOf(L.checker.getReturnTypeOfSignature(signature));
  if (want !== null && typeEquals(want, out.type)) return out;
  const helper = want === null || want.kind === "union" || out.type.kind !== "union" ? null
    : L.narrowedArmHelper(out.type.unionId, want, out.loc, (what) => `an overloaded function gave ${what} where the overload called says '${L.fmt(want)}' [SC1090 at the call of an interface member]`);
  if (want === null || helper === null) {
    L.unsupported("SC1090", call, `the call of an overloaded interface member as a '${want === null ? "?" : L.fmt(want)}', where its function gives a '${L.fmt(out.type)}'`);
  }
  return { kind: "call", callee: helper, args: [out], type: want, loc: out.loc };
}

/** `value`, which `keeps` lets in, as a `to`: a function first as the
 * function type a union has for it. */
function into(L: Lowerer, node: ts.Expression, value: IrExpr, to: IrType): IrExpr {
  if (typeEquals(value.type, to)) return value;
  const arms = value.type.kind === "func" && to.kind === "union" ? L.unions.get(to.unionId)?.arms : undefined;
  const arm = arms?.find((a) => typeEquals(value.type, a)) ?? arms?.find((a) => keeps(L, value.type, a));
  return L.coerceInto(node, arm === undefined ? value : L.coerceInto(node, value, arm), to);
}

const isScalar = (t: IrType): boolean => t.kind === "f64" || t.kind === "string" || t.kind === "bool" || isUnitType(t);

/** Does a value of type `from` enter a `to` as itself: no object copied? */
function keeps(L: Lowerer, from: IrType, to: IrType): boolean {
  if (typeEquals(from, to)) return true;
  if (from.kind === "union") {
    const arms = L.unions.get(from.unionId)?.arms;
    return arms !== undefined && arms.every((a) => keeps(L, a, to));
  }
  if (to.kind === "union") return L.unions.get(to.unionId)?.arms.some((a) => keeps(L, from, a)) === true;
  if (isScalar(from)) return to.kind === "dyn" || to.kind === "jsval" || to.kind === from.kind;
  if (from.kind === "object" && to.kind === "object") return L.isSubclassOf(from.className, to.className);
  // (A result that `to` calls void would be lost.)
  return from.kind === "func" && to.kind === "func" && cleanFuncAdaptable(L, from, to) && (to.ret.kind !== "void" || from.ret.kind === "void");
}

type Literal = ts.ObjectLiteralExpression | ts.ArrayLiteralExpression;

/** The object or array literal that `e` is, parentheses aside, or null. */
export function literalOf(e: ts.Expression): Literal | null {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return ts.isObjectLiteralExpression(x) || ts.isArrayLiteralExpression(x) ? x : null;
}

/** Is `lit` built as a `slot` with each object in it kept? */
function builtAs(L: Lowerer, lit: Literal, slot: IrType): boolean {
  if (ts.isArrayLiteralExpression(lit)) {
    if (slot.kind === "array") return lit.elements.every((e) => valueKept(L, e, slot.elem));
    const shape = slot.kind === "record" ? L.shapes.get(slot.shapeId) : undefined;
    return shape?.tuple === true && lit.elements.every((e, i) => shape.fields[i] !== undefined && valueKept(L, e, shape.fields[i]!.type));
  }
  const shape = slot.kind === "record" ? L.shapes.get(slot.shapeId) : undefined;
  if (shape === undefined || shape.tuple === true) return false;
  return lit.properties.every((p) => {
    if (ts.isSpreadAssignment(p) || p.name === undefined || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return false;
    const name = p.name.text;
    const field = shape.fields.find((f) => f.name === name)?.type;
    if (field === undefined) return false;
    if (ts.isPropertyAssignment(p)) return valueKept(L, p.initializer, field);
    if (!ts.isMethodDeclaration(p) && !ts.isShorthandPropertyAssignment(p)) return false;
    const symbol = ts.isShorthandPropertyAssignment(p) ? L.checker.getShorthandAssignmentValueSymbol(p) : undefined;
    const own = L.mapTypeOf(symbol === undefined ? L.checker.getTypeAtLocation(p) : L.checker.getTypeOfSymbol(symbol));
    return own !== null && keeps(L, own, field);
  });
}

/** Does the value `e`, written in a literal or in a call, enter a place of
 * type `slot` as itself? */
export function valueKept(L: Lowerer, e: ts.Expression, slot: IrType): boolean {
  if (ts.isParenthesizedExpression(e)) return valueKept(L, e.expression, slot);
  if (ts.isSpreadElement(e) || ts.isOmittedExpression(e)) return false;
  if (ts.isConditionalExpression(e)) return valueKept(L, e.whenTrue, slot) && valueKept(L, e.whenFalse, slot);
  const lit = literalOf(e);
  if (lit === null) {
    const own = L.mapTypeOf(L.typeOf(e));
    return own !== null && keeps(L, own, slot);
  }
  const own = builtType(L, lit);
  return own !== null && keeps(L, own, slot) && builtAs(L, lit, own);
}

/** The type `lit` is built as (exprs/object-literal-target.ts, array-literal.ts). */
function builtType(L: Lowerer, lit: Literal): IrType | null {
  const context = freshLiteralSlotType(L.checker, L.isStdlibFile, L.staticAliases, lit, L.typeCtx.soleLiterals?.own) ?? L.checker.getContextualType(lit) ?? L.typeOf(lit);
  // (A call that infers a kept member's types has the bare type parameter as
  // the context: the literal is built as its own type.)
  return L.mapTypeOf(L.checker.getNonNullableType(context)) ?? L.mapTypeOf(L.typeOf(lit));
}

/** Does every object literal that is `e` or a value in it list its keys as
 * Node does? A record whose type has no optional field lists them in its
 * type's order, however the literal spells them (S041). */
export function keysInOrder(L: Lowerer, e: ts.Expression): boolean {
  if (ts.isConditionalExpression(e)) return keysInOrder(L, e.whenTrue) && keysInOrder(L, e.whenFalse);
  const lit = literalOf(e);
  if (lit === null) return !ts.isParenthesizedExpression(e) || keysInOrder(L, e.expression);
  if (ts.isArrayLiteralExpression(lit)) return lit.elements.every((x) => keysInOrder(L, x));
  const own = builtType(L, lit);
  const shape = own?.kind === "record" ? L.shapes.get(own.shapeId) : undefined;
  if (shape === undefined) return false;
  // (`valueKept` lets in no other kind of name, and no spread.)
  const spelled = new Set(lit.properties.flatMap((p) => (!ts.isSpreadAssignment(p) && p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? [p.name.text] : [])));
  const fields = orderFields(shape);
  const listed = fields.map((f) => f.name).filter((n) => spelled.has(n));
  const storesOrder = canKeepOrder(shape) && fields.some((f) => f.optional === true);
  return (storesOrder || esOwnKeyOrder([...spelled]).every((n, i) => n === listed[i]))
    && lit.properties.every((p) => !ts.isPropertyAssignment(p) || keysInOrder(L, p.initializer));
}
