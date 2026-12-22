/* Conversions into and out of voidResult, a `() => void` call's value kept
 * as a value (SEMANTICS.md S083; void-mode.ts says which programs have
 * one).
 *
 * voidResult is laid out as the kept type (void-kept.ts: undefined, or a
 * record of the value) and is its own IR kind, so every place a value
 * leaves it is one of these, and a place that is not fails to compile or
 * is refused by the void verifier (void-verify.ts):
 *
 *   into voidResult     a used void call is a source (`voidSource`): what
 *                       the function gave, read from the register right
 *                       after the call (void-results.ts); any other value
 *                       is kept as it is
 *   adoption            `await`, an async `return`, a then callback: the
 *                       value as a promise adopts it (`adoptVoid`); a
 *                       place of a type holding it (`void |
 *                       Promise<void>`) keeps that much of it
 *   observers           `===`, `==`, truthiness, `typeof`, `Object.is`,
 *                       printing, templates, `String`, `Number`, `??`,
 *                       `switch`, `throw` and every operator read the
 *                       value itself, as they read an `unknown` holding
 *                       it (`readVoid`)
 *   unknown / any       the value itself
 *   Promise<void>       a promise passes, a thenable is adopted through
 *                       its slot; anything else stops the program by name
 *   undefined           a cast (`g() as undefined`) keeps the voidResult;
 *                       a place that holds only undefined is a run-time
 *                       check (`voidNarrow`) that stops on anything else
 *   never               a cast (`g() as never`) keeps the voidResult; a
 *                       place of any other type takes the value itself
 *                       where it has room for it, and otherwise stops,
 *                       unless nothing reads it (void-never.ts)
 *   a field, an element of type `void` or `undefined`, a `void | T`: the
 *                       value, in an arm of its own (types/void-slot.ts)
 *   another union       (`undefined | T`) a value of one of its types is in
 *                       that arm; anything else stops the program by name
 *   anything else       refused by name at compile time (SC1090). */
import type { Lowerer } from "../lowerer.js";
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrStmt, type IrType, F64, isUnitType, type SrcLoc, typeEquals, typeKey, UNDEFINED_T, VOID, VOID_RESULT } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { PoisonError } from "../lower-errors.js";
import { thenableSlot } from "../../types/thenable-slot.js";
import { defineHelper } from "./helper-fn.js";
import { givenInto, givenType, takesGiven } from "./given-value.js";
import { asKept, keptCheck, keptDrop, keptGiven, keptIsUndefined, keptNothing, keptTruthy, keptType, keptTypeof, keptUnlessAdopted, keptValue, valueTag, voidModeOn, whenValue } from "./void-kept.js";
import { promiseOfGiven, undefinedLit, whenArm } from "./settle.js";
import { awaitVoidUnion } from "./void-await.js";
import { intoUnion, markNever, mayBeNever, neverInto, takesNever } from "./void-never.js";
import { hasVoidPart, isUnitOnly, someNeverReturns, voidCallUsed } from "./void-mode.js";

type UnionT = IrType & { kind: "union" };

/** (takesGiven, as a plain test: its negation narrows nothing.) */
const holdsGiven = (L: Lowerer, t: IrType): boolean => takesGiven(L, t);

const isVoidResult = (t: IrType): boolean => t.kind === "voidResult";

/** The IR type of a parameter of TypeScript type `own` that otherwise maps
 * to `type`: voidResult for a `void` one in void mode. */
export function voidParameterType(L: Lowerer, own: ts.Type, type: IrType): IrType {
  if (!voidModeOn(L) || (own.flags & ts.TypeFlags.Void) === 0 || own.isUnionType()) return type;
  return VOID_RESULT;
}

/** `e` with the type `t` of the same layout: its own, and where `e` only
 * passes a value through (a sequence's result, a ternary's branches),
 * theirs. */
function retyped(e: IrExpr, t: IrType): IrExpr {
  switch (e.kind) {
    case "seqExpr":
      return { ...e, result: retyped(e.result, t), type: t };
    case "ternary":
      return { ...e, then: retyped(e.then, t), else_: retyped(e.else_, t), type: t };
    default:
      return { ...e, type: t } as IrExpr;
  }
}

/** Whether `t` is a union a kept value is an arm of (`void | T` in void
 * mode, types/void-slot.ts). */
const holdsKept = (L: Lowerer, t: IrType): boolean => t.kind === "union" && voidModeOn(L) && valueTag(L, t.unionId) >= 0;

/** Whether `e` may hold what a `() => void` call gave: a voidResult, or a
 * `void | T`, which every door below reads as one. */
export const isVoidHeld = (L: Lowerer, e: IrExpr): boolean => e.type.kind === "voidResult" || holdsKept(L, e.type);

/** `e`, of type voidResult, as the kept type it is laid out as: the one way
 * anything reads it. Not exported: a consumer outside this file goes through
 * one of the doors below. */
export function keptView(L: Lowerer, e: IrExpr): IrExpr {
  if (holdsKept(L, e.type)) return asKept(L, e);
  if (e.type.kind !== "voidResult") throw new Error(`void-narrow: a kept view of a '${e.type.kind}'`);
  return retyped(e, keptType(L));
}

/** Whether the read `node` of a `void | T` is taken whole, whatever
 * TypeScript narrowed it to: a place that adopts or observes any value. (A
 * narrowed read anywhere else takes the arm, and stops by name on what a
 * void call gave.) */
export function readsWholeVoid(node: ts.Node): boolean {
  let e = node;
  while (ts.isParenthesizedExpression(e.parent) || ts.isNonNullExpression(e.parent)) e = e.parent;
  const p = e.parent;
  return ts.isAwaitExpression(p) || ts.isTypeOfExpression(p) || ts.isTemplateSpan(p) ||
    (ts.isCallExpression(p) && p.expression !== e && ts.isPropertyAccessExpression(p.expression) && ts.isIdentifier(p.expression.expression) && p.expression.expression.text === "console");
}

/** `e`, a read of a `void | T` that TypeScript narrowed to other types than
 * what a void call gave: that stops the program by name (`x !== undefined`
 * says nothing about it), any other member is itself. */
export function ruledOut(L: Lowerer, e: IrExpr): IrExpr {
  const { loc, type } = e;
  const callee = defineHelper(L, `void.ruledOut:${typeKey(type)}`, loc, { params: [type], ret: type }, (_, held) => [
    ...whenValue(L, held!, () => [{
      kind: "runtimeFence",
      code: "SC1090",
      message: `a '() => void' function's result kept in a '${L.fmt(type)}' and read as another of its types is not supported yet (SEMANTICS.md S083) [SC1090 at a narrowed read of it]`,
      loc,
    }]),
    { kind: "return", value: held!, loc },
  ]);
  return { kind: "call", callee, args: [e], type, loc };
}

/** `e`, a read of a `void` or `undefined` field or element (types/void-
 * slot.ts), as the voidResult it holds; any other `e` unchanged. */
export function slotRead(L: Lowerer, e: IrExpr): IrExpr {
  return voidModeOn(L) && e.type.kind === "union" && typeEquals(e.type, keptType(L)) ? retyped(e, VOID_RESULT) : e;
}

/** `e` as a promise adopts it (`await`, an async `return`). */
export function adoptVoid(L: Lowerer, e: IrExpr): IrExpr {
  return isVoidHeld(L, e) ? keptGiven(L, keptView(L, e)) : e;
}

/** `await` of what `operand` lowers, by `awaited`. A void call's value cast
 * to `never` may go into a place that reads what it fulfils with: that is
 * the value, unless a promise adopts something of it (then undefined: the
 * value of an adopted promise is not kept, GH #686). */
export function awaitNever(L: Lowerer, operand: () => IrExpr, awaited: (operand: IrExpr) => IrExpr): IrExpr {
  const e = operand();
  if (holdsKept(L, e.type)) return awaitVoidUnion(L, e as IrExpr & { type: { kind: "union" } }, awaited);
  if (e.type.kind !== "voidResult" || !mayBeNever(e)) return awaited(e);
  const { loc } = e;
  const local = L.declareHiddenLocal("%awaited", VOID_RESULT);
  const held: IrExpr = { kind: "varRef", localId: local.id, type: VOID_RESULT, loc };
  const stmts: IrStmt[] = [{ kind: "varDecl", localId: local.id, init: e, loc }, { kind: "exprStmt", expr: awaited(held), loc }];
  return { kind: "seqExpr", stmts, result: markNever(retyped(keptUnlessAdopted(L, keptView(L, held)), VOID_RESULT)), type: VOID_RESULT, loc };
}

/** `e` as an observer reads it: a voidResult is the value itself, as an
 * `unknown` holds it. */
export function readVoid(L: Lowerer, e: IrExpr): IrExpr {
  return isVoidHeld(L, e) ? keptValue(L, keptView(L, e)) : e;
}

/** `typeof e` of a voidResult. */
export const voidTypeof = (L: Lowerer, e: IrExpr): IrExpr => keptTypeof(L, keptView(L, e));

/** The truthiness of a voidResult. */
export const voidTruthy = (L: Lowerer, e: IrExpr): IrExpr => keptTruthy(L, keptView(L, e));

/** Whether a voidResult is undefined, or with `nullish` null too. */
export const voidIsUndefined = (L: Lowerer, e: IrExpr, nullish = false): IrExpr => keptIsUndefined(L, keptView(L, e), nullish);

const giving = new WeakMap<Lowerer, boolean>();
/** Whether the program has a cast that lets a function typed `never` return. */
function neversGive(L: Lowerer): boolean {
  let known = giving.get(L);
  if (known === undefined) giving.set(L, (known = someNeverReturns(L.checker, L.program.getSourceFiles())));
  return known;
}

/** The call `e`, lowered from `node`: in void mode, a used call typed
 * `void` or `undefined` (void-mode.ts isUnitOnly) whose IR result is void
 * is a source of voidResult, what the function gave (void-results.ts reads
 * it from the register right after the call). So is one typed `never`, in a
 * program where such a function can return (`neversGive`). */
export function voidSource(L: Lowerer, node: ts.CallExpression, e: IrExpr): IrExpr {
  if (!voidModeOn(L) || e.type.kind !== "void") return e;
  const type = L.checker.getTypeAtLocation(node);
  const never = (type.flags & ts.TypeFlags.Never) !== 0;
  if (!(never ? neversGive(L) : isUnitOnly(type)) || !voidCallUsed(L.checker, node)) return e;
  return never ? markNever(sourceOf(L, e)) : sourceOf(L, e);
}

/** The void call `call` (an adapter's, in a slot that gives a union) with
 * what it gave, in void mode. */
export const voidCallValue = (L: Lowerer, call: IrExpr): IrExpr => (voidModeOn(L) ? sourceOf(L, call) : call);

/** The void call `call` (an adapter's, fn-adapters.ts) as a promise-typed
 * slot's result `to`: what it gave, adopted (`g as () => Promise<void>`),
 * or null when `to` is no `Promise<void>`. Void mode or not: the cast's
 * value is no `void` value, so the gate's scan does not see it, and the
 * result is built of the given union only (no voidResult is left). */
export function voidCallAsPromise(L: Lowerer, call: IrExpr, to: IrType): IrExpr | null {
  if (call.type.kind !== "void" || to.kind !== "promise" || to.inner.kind !== "void") return null;
  return givenAsPromise(L, voidModeOn(L) ? adoptVoid(L, sourceOf(L, call)) : { ...sourceIn(L, call, givenType(L)), type: givenType(L) });
}

/** `node`, the right side of an assignment whose own value is read (`w = o.r
 * = g()`), for a place of type `to` that may not hold what a void call
 * gave: the call's value in a variable of its own, `kept`, and what the
 * place gets of it, `stored`. The assignment's value is `kept`, as in
 * JavaScript, not what the place holds. Null where `node` is no such value,
 * and is not lowered yet. */
export function keptApart(L: Lowerer, node: ts.Expression, to: IrType): { decl: IrStmt | null; stored: IrExpr; kept: IrExpr | null } | null {
  if (!voidModeOn(L) || to.kind === "voidResult") return null;
  const type = L.typeOf(node);
  if (!isUnitOnly(type) && (type.flags & ts.TypeFlags.Never) === 0) return null;
  const e = L.lowerExpr(node);
  if (e.type.kind !== "voidResult") return { decl: null, stored: L.coerceInto(node, e, to), kept: null };
  const { loc } = e;
  const local = L.declareHiddenLocal("%asg.kept", VOID_RESULT);
  let kept: IrExpr = { kind: "varRef", localId: local.id, type: VOID_RESULT, loc };
  if (mayBeNever(e)) kept = markNever(kept);
  return { decl: { kind: "varDecl", localId: local.id, init: e, loc }, stored: L.coerceInto(node, kept, to), kept };
}

/** `e as T` (as-expression.ts) over `e`, with `to` the target's TypeScript
 * type: a voidResult `e` converted to what `T` maps to (itself where `T`
 * still has `void` in it, or is `undefined` or `never`); any other `e` unchanged. */
export function voidCast(L: Lowerer, e: IrExpr, cast: ts.AsExpression | ts.TypeAssertion): IrExpr {
  if (e.type.kind !== "voidResult") return e;
  const to = L.checker.getTypeFromTypeNode(cast.type);
  const target = hasVoidPart(to) ? null : L.mapTypeOf(to);
  if (target === null) return e;
  // (`undefined` alone maps to VOID. A cast converts nothing: the value
  // stays what the function gave, whatever reads it next. So with `never`,
  // which maps to a placeholder.)
  if ((to.flags & ts.TypeFlags.Never) !== 0) return markNever(e);
  if (target.kind !== "void" && !isUnitType(target)) return L.coerceToExpected(e, target);
  return e;
}

/** The operand `e as T` lowers: in void mode, under a cast to a type of
 * only `undefined`, or to `never` (`g() as unknown as undefined`), the `as unknown` and
 * `as any` steps over a `void` value are skipped — pure typing, so the
 * value stays the voidResult it is (voidCast), and is not checked as a
 * dynamic value read as undefined. Otherwise the operand itself. */
export function voidCastOperand(L: Lowerer, expr: ts.AsExpression | ts.TypeAssertion): ts.Expression {
  const to = L.checker.getTypeFromTypeNode(expr.type);
  if (!voidModeOn(L) || !(isUnitOnly(to) || (to.flags & ts.TypeFlags.Never) !== 0)) return expr.expression;
  let op = expr.expression;
  for (;;) {
    let inner: ts.Expression = op;
    while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
    if (!ts.isAsExpression(inner) && !ts.isTypeAssertion(inner)) return op;
    if ((L.checker.getTypeFromTypeNode(inner.type).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0) return op;
    if (!hasVoidPart(L.checker.getTypeAtLocation(inner.expression))) return op;
    op = inner.expression;
  }
}

const isCall = (e: IrExpr): boolean => e.kind === "call" || e.kind === "callValue" || e.kind === "virtualCall";

/** The void call `e` marked as a source of a value of `type`, the kept type
 * (or with void mode off the given one), for void-results.ts. */
const sourceIn = (L: Lowerer, e: IrExpr, type: UnionT): IrExpr & { kind: "unionWrap" } =>
  ({ kind: "unionWrap", unionId: type.unionId, tag: L.armTag(type.unionId, UNDEFINED_T), value: e, given: true, type, loc: e.loc });
const sourceOf = (L: Lowerer, e: IrExpr): IrExpr => ({ ...sourceIn(L, e, keptType(L)), type: VOID_RESULT });

function refuse(L: Lowerer, loc: SrcLoc, feature: string): never {
  L.pushDiag(unsupportedDiag("SC1090", loc, feature));
  throw new PoisonError();
}

/** The undefined a voidResult `e` holds, read as `to`: a run-time check
 * that stops the program by name (SC1090) where it holds anything else,
 * which Node would read there. `to` takes undefined (VOID, a unit), or is
 * `never`'s placeholder (F64), where TypeScript's narrowing has ruled
 * undefined out and the check always stops. */
function voidNarrow(L: Lowerer, e: IrExpr, to: IrType): IrExpr {
  const { loc } = e;
  const never = to.kind === "f64";
  const check = never
    ? keptCheck(L, "never", keptView(L, e), "a '() => void' function's result read where TypeScript types it 'never' (a non-null assertion) is not supported yet [SC1090 at a read of the result]", true)
    : keptCheck(L, "narrow", keptView(L, e), "a '() => void' function's result read as 'undefined' where the function returned another value, which Node reads there, is not supported yet [SC1090 at a read of the result]");
  if (to.kind === "void") return check;
  const checked: IrStmt = { kind: "exprStmt", expr: check, loc };
  if (never) return { kind: "seqExpr", stmts: [checked], result: { kind: "numLit", value: 0, type: F64, loc }, type: F64, loc };
  return L.coerceToExpected({ kind: "seqExpr", stmts: [checked], result: undefinedLit(loc), type: UNDEFINED_T, loc }, to);
}

/** voidResult `e` as a Promise<void>: a promise passes, a thenable is
 * adopted through its slot; anything else stops the program by name. */
const voidAsPromise = (L: Lowerer, e: IrExpr): IrExpr => givenAsPromise(L, adoptVoid(L, e));

function givenAsPromise(L: Lowerer, given: IrExpr): IrExpr {
  const { loc } = given;
  const slot = thenableSlot(L, VOID);
  const name = defineHelper(L, "void.promise:", loc, { params: [givenType(L)], ret: slot.promise }, (_, held) => [
    ...whenArm(L, held!, UNDEFINED_T, () => [{
      kind: "runtimeFence",
      code: "SC1090",
      message: "a '() => void' function's result read as a 'Promise<void>' where the function returned no promise is not supported yet [SC1090 at a read of the result]",
      loc,
    }]),
    { kind: "return", value: promiseOfGiven(L, held!), loc },
  ]);
  return L.coerceToExpected({ kind: "call", callee: name, args: [given], type: slot.promise, loc }, { kind: "promise", inner: VOID });
}

/** `expr` converted to `expected` where either is voidResult (void mode). */
export function coerceVoidResult(L: Lowerer, expr: IrExpr, expected: IrType): IrExpr {
  const { loc } = expr;
  if (typeEquals(expr.type, expected)) return expr;
  if (isVoidResult(expected)) return intoVoidResult(L, expr);
  // A `void` or `undefined` field or element (types/void-slot.ts) has the
  // layout voidResult has.
  if (typeEquals(expected, keptType(L))) return keptView(L, expr);
  if (expected.kind === "dyn" || expected.kind === "jsval") return L.coerceToExpected(readVoid(L, expr), expected);
  if (expected.kind === "promise" && expected.inner.kind === "void") return voidAsPromise(L, expr);
  if (mayBeNever(expr) && takesNever(expected)) return neverInto(L, keptView(L, expr), expected);
  if (expected.kind === "union" && holdsGiven(L, expected)) {
    return adoptedInto(L, expr, expected, (held) => givenInto(L, keptGiven(L, held), expected as UnionT));
  }
  if (expected.kind === "union" && L.armTag(expected.unionId, UNDEFINED_T) >= 0) return intoUnion(L, keptView(L, expr), expected);
  if (expected.kind === "void" || isUnitType(expected) || expected.kind === "f64") return voidNarrow(L, expr, expected);
  return refuse(L, loc, `a '() => void' function's result where a '${L.fmt(expected)}' is expected`);
}

/** What `into` answers for the kept value `expr`, evaluated once, in a place
 * that keeps only what a promise adopts of it. */
function adoptedInto(L: Lowerer, expr: IrExpr, type: IrType, into: (held: IrExpr) => IrExpr): IrExpr {
  const { loc } = expr;
  const callee = defineHelper(L, `void.into:${typeKey(type)}`, loc, { params: [keptType(L)], ret: type }, (_, held) => [
    { kind: "exprStmt", expr: keptDrop(L, held!), loc },
    { kind: "return", value: into(held!), loc },
  ]);
  return { kind: "call", callee, args: [keptView(L, expr)], type, loc };
}

/** Any value as a voidResult: a void call lowered by a path of its own is a
 * source all the same. */
function intoVoidResult(L: Lowerer, expr: IrExpr): IrExpr {
  const { loc } = expr;
  if (expr.type.kind === "void") {
    if (isCall(expr)) return sourceOf(L, expr);
    return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr, loc }], result: retyped(keptNothing(L, loc), VOID_RESULT), type: VOID_RESULT, loc };
  }
  return retyped(asKept(L, expr), VOID_RESULT);
}
