/* S125-L, M4 (SEMANTICS.md S125 amendment (L)): an options bag on the
 * dynamic arm.
 *
 * An object literal passed directly to a plain function (`seed({ src, tgt,
 * n: 1 })`) whose field would otherwise take a judged copy of a dynamic
 * value (`src` a package's result held on the arm) cannot hold that value in
 * a typed record field: fields never take the arm (decision J4, kept by Joe
 * on 2026-11-26). Instead the WHOLE literal is the arm site: the next pass
 * builds it as an island literal — a dynamic object, as Node builds it —
 * and the callee's per-call-site instance binds the parameter on the arm
 * (width-instances.ts widthSpecializedCall), so the callee reads and writes
 * the very object the caller built:
 *   - a dynamic field value enters as itself (shared);
 *   - a typed field value enters as its live view (S115 (a)), so a write
 *     through the bag reaches the caller's typed value and back;
 *   - the literal's keys, their order and every `undefined`-valued key are
 *     the literal's own, as in Node (S091's typed-record rule, which drops
 *     an optional key holding undefined, does not apply to a dynamic
 *     object), and its values evaluate left to right.
 *   - an object or array literal nested in it (a field's value, an
 *     element, at any depth) is fresh, so it is built as an island literal
 *     too and keeps every key Node keeps (bagPart); one whose own form does
 *     not fit leaves the whole bag typed.
 * The key is the literal's own (`dynArmKey(literal)`): the same key a
 * judged copy of the literal at its argument slot uses, so when the
 * callee's instance does not lower, that copy and its refusal come back by
 * name (with M0's attribution, arm-failures.ts).
 *
 * Left typed (the field's copy keeps its refusal by name): a literal with
 * a spread, a computed key, a method or an accessor; a literal any of whose
 * field values is (or holds) a class instance, whose crossing would be by
 * copy (decision Q1); a literal in any other position (a nested literal, a
 * method's argument, a returned literal: J4); and a callee the per-call-site
 * instance cannot bind (generic, a declaration file's, reads `arguments`,
 * a rest, optional or destructured parameter at the literal's position). */
import * as ts from "../ts7/adapter.js";
import type { IrType } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { PoisonError } from "./lower-errors.js";
import { isDynArmSite } from "./dyn-arm.js";
import { armForOfLiteral } from "./dyn-arm-forof.js";
import { bodyReadsArguments } from "./calls/lambdas.js";
import { isThisParameter } from "./calls/params.js";

function parentPastParens(n: ts.Node): { up: ts.Node | undefined; child: ts.Node } {
  let child = n;
  let up = n.parent;
  while (up !== undefined && (ts.isParenthesizedExpression(up) || ts.isNonNullExpression(up))) {
    child = up;
    up = up.parent;
  }
  return { up, child };
}

/** The object literal whose field's value `n` is (`{ k: n }`, or the
 * shorthand `{ n }` reached at its name or the shorthand itself), or null. */
function fieldLiteralOf(n: ts.Node): ts.ObjectLiteralExpression | null {
  if (ts.isShorthandPropertyAssignment(n)) return ts.isObjectLiteralExpression(n.parent) ? n.parent : null;
  const { up, child } = parentPastParens(n);
  if (up === undefined) return null;
  if (ts.isShorthandPropertyAssignment(up) && up.name === child) return ts.isObjectLiteralExpression(up.parent) ? up.parent : null;
  if (ts.isPropertyAssignment(up) && up.initializer === child) return ts.isObjectLiteralExpression(up.parent) ? up.parent : null;
  return null;
}

/** Does the IR type hold a class instance (itself, a union arm, a field or
 * an element)? Such a value would cross into the bag by copy. */
function holdsClassInstance(L: Lowerer, t: IrType | null, seen = new Set<string>()): boolean {
  if (t === null) return false;
  if (t.kind === "object") return true;
  if (t.kind === "array") return holdsClassInstance(L, t.elem, seen);
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => holdsClassInstance(L, a, seen));
  if (t.kind !== "record" || seen.has(t.shapeId)) return false;
  seen.add(t.shapeId);
  const shape = L.shapes.get(t.shapeId);
  return shape !== undefined && (shape.fields.some((f) => holdsClassInstance(L, f.type, seen)) ||
    (shape.indexValue !== undefined && holdsClassInstance(L, shape.indexValue, seen)));
}

/** The literal's own form fits the island literal: only `name: value` and
 * shorthand entries under identifier or string keys, no value a class
 * instance, and every literal nested in it (a field's value, an element,
 * at any depth: nestedForm) fitting too. */
function bagForm(L: Lowerer, lit: ts.ObjectLiteralExpression): boolean {
  for (const p of lit.properties) {
    if (ts.isShorthandPropertyAssignment(p)) {
      if (p.objectAssignmentInitializer !== undefined) return false;
    } else if (ts.isPropertyAssignment(p)) {
      if (!(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return false;
      if (p.name.text === "__proto__") return false;
    } else return false;
    if (!valueFits(L, ts.isShorthandPropertyAssignment(p) ? p.name : p.initializer)) return false;
  }
  return true;
}

/** A value of the bag (or of a literal nested in it) fits: a nested object
 * or array literal fits as a whole (it is built as an island literal too,
 * keeping every key and element Node keeps: bagPart), any other value
 * holds no class instance. */
function valueFits(L: Lowerer, value: ts.Node): boolean {
  const lit = pastNeutral(value);
  if (ts.isObjectLiteralExpression(lit)) return bagForm(L, lit);
  if (ts.isArrayLiteralExpression(lit)) {
    return lit.elements.every((el) => !ts.isSpreadElement(el) && !ts.isOmittedExpression(el) && valueFits(L, el));
  }
  // A cast of a literal (`{ e: undefined } as D`, `as const`): the cast
  // lowers its operand to the cast's type, a typed record whose keys
  // follow S091, so the bag stays typed and keeps its refusal by name.
  if (castsLiteral(lit)) return false;
  try {
    return !holdsClassInstance(L, L.mapTypeOf(L.typeOf(value)));
  } catch (e) {
    if (e instanceof PoisonError) return false;
    throw e;
  }
}

/** The wrappers that never change a literal's value or its lowering:
 * parentheses, `satisfies` (it checks, the literal keeps its own type) and
 * `!` (a literal is never nullish). */
function isNeutral(n: ts.Node): n is ts.ParenthesizedExpression | ts.SatisfiesExpression | ts.NonNullExpression {
  return ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n);
}

function pastNeutral(n: ts.Node): ts.Node {
  while (isNeutral(n)) n = n.expression;
  return n;
}

function castsLiteral(n: ts.Node): boolean {
  let e = n;
  while (isNeutral(e) || ts.isAsExpression(e) || ts.isTypeAssertion(e)) {
    if (ts.isAsExpression(e) || ts.isTypeAssertion(e)) {
      const inner = pastNeutral(e.expression);
      if (ts.isObjectLiteralExpression(inner) || ts.isArrayLiteralExpression(inner)) return true;
    }
    e = e.expression;
  }
  return false;
}

/** The literal is a direct argument of a direct call of a plain function
 * whose parameter at its position the per-call-site instance can bind on
 * the arm (widthSpecializedCall's own conditions). */
function bagCallSlot(L: Lowerer, lit: ts.ObjectLiteralExpression): boolean {
  const { up, child } = parentPastParens(lit);
  if (up === undefined || !ts.isCallExpression(up) || !ts.isIdentifier(up.expression)) return false;
  const i = up.arguments.indexOf(child as ts.Expression);
  if (i < 0 || up.arguments.some((a) => ts.isSpreadElement(a))) return false;
  const sym = L.resolveValueSymbol(up.expression);
  const decls = sym ? L.checker.declarationsOf(sym) : [];
  if (decls.length !== 1) return false;
  const decl = decls[0]!;
  if (!ts.isFunctionDeclaration(decl) || decl.body === undefined || decl.typeParameters !== undefined || decl.asteriskToken !== undefined) return false;
  if (decl.getSourceFile().isDeclarationFile || bodyReadsArguments(decl)) return false;
  const param = decl.parameters[i];
  if (param === undefined || !ts.isIdentifier(param.name) || param.dotDotDotToken !== undefined || param.questionToken !== undefined || isThisParameter(param)) return false;
  return true;
}

/** M4: the options-bag literal a judged exit at `n` (a field's value) lands
 * in, when that literal can be the arm site; null otherwise. */
export function bagLiteralOf(L: Lowerer, n: ts.Node): ts.ObjectLiteralExpression | null {
  const lit = fieldLiteralOf(n);
  if (lit === null || !bagCallSlot(L, lit) || !bagForm(L, lit)) return null;
  return lit;
}

/** M4: is this object literal an options bag on the dynamic arm this pass
 * (built as the island literal, its argument bound on the arm)? */
export function armBag(L: Lowerer, lit: ts.ObjectLiteralExpression): boolean {
  return isDynArmSite(L, lit) && bagCallSlot(L, lit) && bagForm(L, lit);
}

/** M4: is this object or array literal nested in an options bag on the
 * dynamic arm (a field's value or an element, at any depth)? It is fresh —
 * nothing but the bag holds it — so it is built as an island literal too:
 * a typed view of it would answer the typed record's keys (S091), not the
 * literal's own (`d: { e: undefined }` keeps `e`, as in Node). Parentheses,
 * `satisfies` and `!` around it are looked through (isNeutral). */
export function bagPart(L: Lowerer, lit: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression): boolean {
  let child: ts.Node = lit;
  let up = lit.parent;
  while (up !== undefined && isNeutral(up)) {
    child = up;
    up = up.parent;
  }
  if (up === undefined) return false;
  let holder: ts.Node | undefined;
  if (ts.isPropertyAssignment(up) && up.initializer === child) holder = up.parent;
  else if (ts.isArrayLiteralExpression(up) && up.elements.includes(child as ts.Expression)) holder = up;
  if (holder === undefined) return false;
  // (M) (A) a for-of head literal on the arm holds its nested literals the
  // same way (dyn-arm-forof.ts).
  if (ts.isArrayLiteralExpression(holder)) return armForOfLiteral(L, holder) || bagPart(L, holder);
  return ts.isObjectLiteralExpression(holder) && (armBag(L, holder) || bagPart(L, holder));
}
