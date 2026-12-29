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
 * A generic member's literals are built the same way in a call where this
 * file's `entersWhole` and `argumentsSpelledOut` hold for every argument
 * (closed-slot.ts); in any other call its arguments may be copied as anywhere. */
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrType, type SrcLoc, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { freshLiteralSlotType } from "../../types/fresh-literal-slot.js";
import { esOwnKeyOrder } from "../../types/type-queries.js";
import { cleanFuncAdaptable } from "../fn-value-arity.js";
import type { Lowerer } from "../lowerer.js";
import { resolveObjectLiteralTarget } from "../exprs/object-literal-target.js";
import { orderedShape, orderFields } from "../record-order/shape.js";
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

/** What to say where a value of type `from` does not enter a `to` because it
 * is, or holds, another function than the overloaded one that a slot in `to`
 * holds, both of one signature; else null. */
export function notItsFunction(L: Lowerer, from: IrType, to: IrType, depth = 0): string | null {
  if (depth > 4 || typeEquals(from, to)) return null;
  const inner = (a: IrType, b: IrType): string | null => notItsFunction(L, a, b, depth + 1);
  if (from.kind === "func" && to.kind === "func") {
    const own = L.typeCtx.soleLiterals?.own;
    const [is, only] = [from.sole, to.sole].map((s) => (s === undefined ? null : (own?.bodyNamed(s) ?? null)));
    if (only == null || !typeEquals({ ...from, sole: to.sole! }, to)) return null;
    return `${is == null ? "a function not known to be it" : `the function '${is}'`} in a slot that holds only the overloaded function '${only}' (SEMANTICS.md S173)`;
  }
  if (from.kind === "array" && to.kind === "array") return inner(from.elem, to.elem);
  if (from.kind === "union" || to.kind === "union") {
    const arms = (t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);
    const into = arms(to);
    for (const a of arms(from)) {
      if (into.some((b) => typeEquals(a, b))) continue;
      for (const b of into) {
        const said = inner(a, b);
        if (said !== null) return said;
      }
    }
    return null;
  }
  if (from.kind !== "record" || to.kind !== "record") return null;
  const fields = L.shapes.get(from.shapeId)?.fields ?? [];
  for (const b of L.shapes.get(to.shapeId)?.fields ?? []) {
    const a = fields.find((f) => f.name === b.name);
    const said = a === undefined ? null : inner(a.type, b.type);
    if (said !== null) return said;
  }
  return null;
}

/** The arguments `nodes` of the call `blame` through the slot `t`. */
export function memberArgs(L: Lowerer, t: FuncT, nodes: readonly ts.Expression[], loc: SrcLoc, blame: ts.Node): IrExpr[] {
  if (nodes.length > t.params.length || nodes.some((a) => ts.isSpreadElement(a))) {
    L.unsupported("SC1090", blame, "a spread argument, or more arguments than the function takes, in the call of an interface member with a closed slot");
  }
  const args = nodes.map((a, i) => {
    L.closedSlotKeys.argument(a);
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

/** Does a value of type `from` enter a `to` as itself: no object copied?
 * `calls`: nor one that a function among them takes or gives, when called? */
function keeps(L: Lowerer, from: IrType, to: IrType, calls = false): boolean {
  if (typeEquals(from, to)) return true;
  if (from.kind === "union") {
    const arms = L.unions.get(from.unionId)?.arms;
    return arms !== undefined && arms.every((a) => keeps(L, a, to, calls));
  }
  if (to.kind === "union") return L.unions.get(to.unionId)?.arms.some((a) => keeps(L, from, a, calls)) === true;
  if (isScalar(from)) return to.kind === "dyn" || to.kind === "jsval" || to.kind === from.kind;
  if (from.kind === "object" && to.kind === "object") return L.isSubclassOf(from.className, to.className);
  // (A result that `to` calls void would be lost.)
  return from.kind === "func" && to.kind === "func" && cleanFuncAdaptable(L, from, to) && (to.ret.kind !== "void" || from.ret.kind === "void") && !(calls && copiesInCalls(L, from, to));
}

/** May a call of a `from` function through a `to` slot copy a record into
 * another record type? Of all that the adapter converts (coercibleValue) one
 * union into another does. (An `any` result read as a record does too, as in
 * any call of such a function.) What it cannot convert stops the program by
 * name. */
function copiesInCalls(L: Lowerer, from: FuncT, to: FuncT): boolean {
  if (typeEquals(from, to)) return false;
  // (A rest list is packed by other code.)
  if (from.rest === true || to.rest === true) return true;
  const copied = (a: IrType, b: IrType): boolean => a.kind === "union" && b.kind === "union" && !keeps(L, a, b, true);
  return copied(from.ret, to.ret) || from.params.some((p, i) => to.params[i] !== undefined && copied(to.params[i], p));
}

type Literal = ts.ObjectLiteralExpression | ts.ArrayLiteralExpression;

/** The object or array literal that `e` is, parentheses aside, or null. */
export function literalOf(e: ts.Expression): Literal | null {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return ts.isObjectLiteralExpression(x) || ts.isArrayLiteralExpression(x) ? x : null;
}

/** Is `lit` built as a `slot` with each object in it kept? (`calls`: keeps.) */
function builtAs(L: Lowerer, lit: Literal, slot: IrType, calls = false): boolean {
  if (ts.isArrayLiteralExpression(lit)) {
    if (slot.kind === "array") return lit.elements.every((e) => valueKept(L, e, slot.elem, calls));
    const shape = slot.kind === "record" ? L.shapes.get(slot.shapeId) : undefined;
    return shape?.tuple === true && lit.elements.every((e, i) => shape.fields[i] !== undefined && valueKept(L, e, shape.fields[i]!.type, calls));
  }
  const shape = slot.kind === "record" ? L.shapes.get(slot.shapeId) : undefined;
  if (shape === undefined || shape.tuple === true) return false;
  return lit.properties.every((p) => {
    if (ts.isSpreadAssignment(p) || p.name === undefined || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return false;
    const name = p.name.text;
    const field = shape.fields.find((f) => f.name === name)?.type;
    // (For a generic member `keysSpelledOut` finds such a key too.)
    if (field === undefined) return false;
    if (ts.isPropertyAssignment(p)) return valueKept(L, p.initializer, field, calls);
    if (!ts.isMethodDeclaration(p) && !ts.isShorthandPropertyAssignment(p)) return false;
    const symbol = ts.isShorthandPropertyAssignment(p) ? L.checker.getShorthandAssignmentValueSymbol(p) : undefined;
    const own = L.mapTypeOf(symbol === undefined ? L.checker.getTypeAtLocation(p) : L.checker.getTypeOfSymbol(symbol));
    return own !== null && keeps(L, own, field, calls);
  });
}

/** Does the value `e`, written in a literal or in a call, enter a place of
 * type `slot` as itself? (`calls`: keeps.) */
function valueKept(L: Lowerer, e: ts.Expression, slot: IrType, calls = false): boolean {
  if (ts.isParenthesizedExpression(e)) return valueKept(L, e.expression, slot, calls);
  // (A hole stops the program by name, whatever its list is built as.)
  if (ts.isSpreadElement(e) || ts.isOmittedExpression(e)) return false;
  if (ts.isConditionalExpression(e)) return valueKept(L, e.whenTrue, slot, calls) && valueKept(L, e.whenFalse, slot, calls);
  const lit = literalOf(e);
  if (lit === null) {
    const own = L.mapTypeOf(L.typeOf(e));
    return own !== null && keeps(L, own, slot, calls);
  }
  const own = builtType(L, lit);
  return own !== null && keeps(L, own, slot, calls) && builtAs(L, lit, own, calls);
}

/** Does the argument `a` of a generic member's call enter the function's
 * parameter, a `to`, with no record copied into another type: a value that has
 * the type, a literal that is built as it, or a function whose calls copy none? */
export function entersWhole(L: Lowerer, a: ts.Expression, to: IrType): boolean {
  return valueKept(L, a, to, true);
}

/** The type that the place of `lit` asks for. A literal is built as it but in
 * the cases of exprs/object-literal-target.ts and array-literal.ts. */
function builtType(L: Lowerer, lit: Literal): IrType | null {
  const context = freshLiteralSlotType(L.checker, L.isStdlibFile, L.staticAliases, lit, L.typeCtx.soleLiterals?.own) ?? L.checker.getContextualType(lit) ?? L.typeOf(lit);
  // (A call that infers a kept member's types has the bare type parameter as
  // the context: the literal is built as its own type.)
  return L.mapTypeOf(L.checker.getNonNullableType(context)) ?? L.mapTypeOf(L.typeOf(lit));
}

/** `spelledOut` for all the arguments of `call`. (A function among them is made
 * for the program to run: its literals are like any elsewhere.) */
export function argumentsSpelledOut(L: Lowerer, call: ts.CallExpression): boolean {
  return call.arguments.every((a) => {
    let e = a;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    return isFunctionOrClass(e) || spelledOut(L, e);
  });
}

/** Does every object and array literal in the argument `e` spell out what it is
 * built as: every key that its type does not call optional, in the order in
 * which the record lists them, and every element of a tuple?
 *
 * TypeScript lets the function's parameter ask for more than the interface's
 * does, and such a key would be there, holding undefined, where Node has none.
 * A record whose type has no optional field lists its keys in its type's order,
 * however the literal spells them (S041). Literals inside a cast, an operator
 * or another call count too, and those that a function gives such a call back;
 * the others in a function are like any elsewhere in the program.
 *
 * closed-slot-keys.ts asks about keys too, but answers something else: it
 * refuses a program that could see an added key, and does not follow a literal
 * into a cast or an inner call. Here such a literal only keeps the call from
 * being built for the function. */
function spelledOut(L: Lowerer, e: ts.Node): boolean {
  if (isFunctionOrClass(e)) return !isPartOfCall(e) || givesSpelledOut(L, e);
  if (ts.isObjectLiteralExpression(e) && !keysSpelledOut(L, e)) return false;
  if (ts.isArrayLiteralExpression(e)) {
    const own = builtType(L, e);
    const shape = own?.kind === "record" ? L.shapes.get(own.shapeId) : undefined;
    // (A spread in a cast list has no length here; such a list is refused later too.)
    if (shape?.tuple === true && (e.elements.length !== shape.fields.length || e.elements.some((x) => ts.isSpreadElement(x)))) return false;
  }
  if ((ts.isAsExpression(e) || ts.isTypeAssertion(e)) && !castKeeps(L, e)) return false;
  return ts.forEachChild(e, (child) => !spelledOut(L, child) || undefined) === undefined;
}

/** Is the value of the cast `e` the one that is cast? A cast into another type
 * is a copy here, which may have a key more. (A literal is built as the cast's
 * type: it is looked at itself.) */
function castKeeps(L: Lowerer, e: ts.AsExpression | ts.TypeAssertion): boolean {
  if (literalOf(e.expression) !== null) return true;
  const [from, to] = [L.mapTypeOf(L.typeOf(e.expression)), L.mapTypeOf(L.typeOf(e))];
  return from !== null && to !== null && (isScalar(to) || keeps(L, from, to, true));
}

const isFunctionOrClass = (e: ts.Node): boolean => ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isMethodDeclaration(e) || ts.isClassExpression(e);

/** Is `e` an argument of a call, or what it calls? */
function isPartOfCall(e: ts.Node): boolean {
  let at = e.parent;
  while (ts.isParenthesizedExpression(at)) at = at.parent;
  return ts.isCallExpression(at) || ts.isNewExpression(at);
}

/** `spelledOut` for what the function `fn` returns. */
function givesSpelledOut(L: Lowerer, fn: ts.Node): boolean {
  if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) return spelledOut(L, fn.body);
  const visit = (n: ts.Node): true | undefined => {
    if (isFunctionOrClass(n) || ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) return undefined;
    if (ts.isReturnStatement(n)) return n.expression !== undefined && !spelledOut(L, n.expression) ? true : undefined;
    return ts.forEachChild(n, visit);
  };
  return ts.forEachChild(fn, visit) === undefined;
}

function keysSpelledOut(L: Lowerer, lit: ts.ObjectLiteralExpression): boolean {
  const context = builtType(L, lit);
  // Asked of the code that builds it: behind `satisfies`, and with a key that
  // its place lacks, a literal is built as its own type, not as its place's. In
  // a place that says nothing of its keys that is right; else it is converted.
  const own = context === null || context.kind === "union" ? null : resolveObjectLiteralTarget(L, lit).mapped;
  if (own === null || context === null || !(context.kind === "dyn" || context.kind === "jsval" || typeEquals(own, context))) return false;
  const shape = own.kind === "record" ? L.shapes.get(own.shapeId) : undefined;
  if (shape === undefined) return false;
  const spelled = new Set<string>();
  for (const p of lit.properties) {
    if (ts.isSpreadAssignment(p) || p.name === undefined || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return false;
    spelled.add(p.name.text);
  }
  const fields = orderFields(shape);
  if (fields.some((f) => f.optional !== true && !spelled.has(f.name))) return false;
  const listed = fields.map((f) => f.name).filter((n) => spelled.has(n));
  // (None that the type lacks: the check above leaves no such literal.)
  if (listed.length !== spelled.size) return false;
  // (Without an optional field a record stores its order only where other code
  // needs that, record-order/live.ts: not relied on here.)
  const storesOrder = fields.some((f) => f.optional === true) && orderedShape(L, shape.id) !== null;
  return storesOrder || esOwnKeyOrder([...spelled]).every((n, i) => n === listed[i]);
}
