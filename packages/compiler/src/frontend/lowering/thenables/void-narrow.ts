/* Conversions into and out of voidResult, a `() => void` call's value kept
 * as a value (SEMANTICS.md S083; void-mode.ts says which programs have
 * one).
 *
 * voidResult is laid out as the given union (undefined | Promise<void> | a
 * void thenable, given-value.ts) and is its own IR kind, so every place a
 * value leaves it is one of these, and a place that is not fails to
 * compile or fails the void verifier (void-verify.ts):
 *
 *   into voidResult     a unit (undefined) takes the undefined arm; a used
 *                       void call is a source (`voidSource`): what the
 *                       function gave, read from the register right after
 *                       the call (void-results.ts); a dynamic value takes
 *                       the checked conversion to void, as before
 *   the given union     a taught consumer reads the value as the union it
 *                       is laid out as (`givenView`, `viewVoid`): adoption
 *                       (`await`, an async `return`, a then callback),
 *                       `===` and `==` against undefined or null,
 *                       truthiness, `typeof`, `Object.is`; a place of a
 *                       type holding it (`void | Promise<void>`) keeps it
 *   a union place       a void field or element, a `T | void`: #785's way
 *                       for now, what the function gave is dropped there
 *                       (lost-void.ts refuses that where a promise may
 *                       adopt it)
 *   unknown / any       the promise or object crosses as itself
 *   Promise<void>       a promise passes, a thenable is adopted through
 *                       its slot; undefined stops the program by name
 *   undefined           `voidNarrow`, a run-time check (a cast, printing,
 *                       a template, `??`: `readVoid`, `voidText`):
 *                       undefined passes (and every reader of undefined
 *                       then reads it);
 *                       anything else stops the program by name (SC1090):
 *                       Node would have the promise or the object there
 *   anything else       refused by name at compile time (SC1090). */
import type { Lowerer } from "../lowerer.js";
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrStmt, type IrType, F64, STRING, isUnitType, NULL_T, type SrcLoc, typeEquals, typeKey, UNDEFINED_T, VOID, VOID_RESULT } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { PoisonError } from "../lower-errors.js";
import { unitOnlyUnion } from "../../types/type-queries.js";
import { thenableSlot } from "../../types/thenable-slot.js";
import { defineHelper } from "./helper-fn.js";
import { givenInto, givenIntoDynamic, givenType, takesGiven } from "./given-value.js";
import { promiseOfGiven, undefinedLit, whenArm } from "./settle.js";
import { hasVoidPart, isUnitOnly, voidCallUsed } from "./void-mode.js";
import { storedInGiven } from "./void-places.js";
import { noteVoidCoercion } from "./lost-void.js";

type UnionT = IrType & { kind: "union" };

/** (takesGiven, as a plain test: its negation narrows nothing.) */
const holdsGiven = (L: Lowerer, t: IrType): boolean => takesGiven(L, t);

/** Whether the program's void mode is on (void-mode.ts). */
export const voidModeOn = (L: Lowerer): boolean => L.typeCtx.voidMode === true;

export const isVoidResult = (t: IrType): boolean => t.kind === "voidResult";

/** The IR type of a binding of TypeScript type `own` that otherwise maps
 * to `type`: voidResult for a `void` one in void mode. */
export function voidBindingType(L: Lowerer, own: ts.Type, type: IrType): IrType {
  return voidModeOn(L) && (own.flags & ts.TypeFlags.Void) !== 0 && !own.isUnionType() ? VOID_RESULT : type;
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

/** `e`, of type voidResult, read as the given union it is laid out as: the
 * one way a taught consumer reads it. */
export function givenView(L: Lowerer, e: IrExpr): IrExpr {
  if (e.type.kind !== "voidResult") throw new Error(`void-narrow: a given view of a '${e.type.kind}'`);
  return retyped(e, givenType(L));
}

/** `e` as a promise adopts it (`await`, an async `return`): a voidResult
 * through its given view. */
export function adoptVoid(L: Lowerer, e: IrExpr): IrExpr {
  return e.type.kind === "voidResult" ? givenView(L, e) : e;
}

/** `e` as a taught observer reads it: a voidResult through its given
 * view (a tag test: `===`, `==`, truthiness, `typeof`, `Object.is`). */
export function viewVoid(L: Lowerer, e: IrExpr): IrExpr {
  return e.type.kind === "voidResult" ? givenView(L, observed(L, e, false)) : e;
}

/** `e` as a reader of undefined reads it (printing, string conversion,
 * `Number`, `??`, an operator): a voidResult through voidNarrow. `strict`
 * also refuses a variable's value where calls may hide one (`??`, refused
 * on any void value before void mode). */
export function readVoid(L: Lowerer, e: IrExpr, strict = false): IrExpr {
  return e.type.kind === "voidResult" ? voidNarrow(L, observed(L, e, strict), UNDEFINED_T) : e;
}

/** `e`'s text (a template, `String(e)`): "undefined", once what it gave is
 * checked to be undefined. */
export function voidText(L: Lowerer, e: IrExpr): IrExpr {
  observed(L, e, false);
  const loc = e.loc;
  return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: voidNarrow(L, e, VOID), loc }], result: { kind: "strLit", value: "undefined", type: STRING, loc }, type: STRING, loc };
}

/** The call `e`, lowered from `node`: in void mode, a used call typed `void`
 * (void-mode.ts isVoidCallType) whose IR result is void is a source of
 * voidResult, what the function gave
 * (void-results.ts reads it from the register right after the call). */
export function voidSource(L: Lowerer, node: ts.CallExpression, e: IrExpr): IrExpr {
  if (!voidModeOn(L) || e.type.kind !== "void") return e;
  const t = L.checker.getTypeAtLocation(node);
  if (!isUnitOnly(t) || !voidCallUsed(L.checker, node)) return e;
  const source = sourceOf(L, e);
  if (hasVoidPart(t)) hiding(L).add(source);
  return source;
}

/** The sources whose call is typed `void` (a call TypeScript lets hide any
 * value), per lowering. */
const hidingSources = new WeakMap<Lowerer, WeakSet<IrExpr>>();
function hiding(L: Lowerer): WeakSet<IrExpr> {
  let set = hidingSources.get(L);
  if (set === undefined) hidingSources.set(L, (set = new WeakSet()));
  return set;
}

/** Whether `e`'s value is, at one of its ends, a `void`-typed call's own. */
function hidingAt(L: Lowerer, e: IrExpr): boolean {
  switch (e.kind) {
    case "seqExpr":
      return hidingAt(L, e.result);
    case "ternary":
      return hidingAt(L, e.then) || hidingAt(L, e.else_);
    default:
      return hiding(L).has(e);
  }
}

/** `e`, a voidResult read as a value on the spot. Where a function in the
 * program returns a value the given union has no place for (void-mode.ts
 * `buildVoidHides`), a `void`-typed call may hide it (#686), so reading the
 * call's value stays refused by name, as before void mode; with `strict`, a
 * void variable's too. */
function observed(L: Lowerer, e: IrExpr, strict: boolean): IrExpr {
  if (L.typeCtx.voidHides !== true || !(strict || hidingAt(L, e))) return e;
  return refuse(L, e.loc, "reading a '() => void' call's value, in a program with a function that returns a value such a call would not keep (a number, a string, an object that is no promise; #686)");
}

/** The void call `call` (an adapter's, fn-adapters.ts) as a promise-typed
 * slot's result `to`: what it gave, adopted (`g as () => Promise<void>`),
 * or null when `to` is no `Promise<void>`. Void mode or not: the cast's
 * value is no `void` value, so the gate's scan does not see it, and the
 * result is built of the given union only (no voidResult is left). */
export function voidCallAsPromise(L: Lowerer, call: IrExpr, to: IrType): IrExpr | null {
  if (call.type.kind !== "void" || to.kind !== "promise" || to.inner.kind !== "void") return null;
  return voidAsPromise(L, sourceOf(L, call));
}

/** `e as T` (as-expression.ts) over `e`, with `to` the target's TypeScript
 * type: a voidResult `e` converted to what `T` maps to (itself where `T`
 * still has `void` in it); any other `e` unchanged. */
export function voidCast(L: Lowerer, e: IrExpr, cast: ts.AsExpression | ts.TypeAssertion): IrExpr {
  if (e.type.kind !== "voidResult") return e;
  observed(L, e, false);
  // The cast's value stored into a place of the given type keeps what the
  // function gave (`const r: undefined | Promise<void> = g() as undefined`):
  // the voidResult goes on to that place's coercion.
  if (storedInGiven(L.checker, L.typeCtx.voidPlaces, cast)) return e;
  const to = L.checker.getTypeFromTypeNode(cast.type);
  const target = hasVoidPart(to) ? null : L.mapTypeOf(to);
  if (target === null) return e;
  // `undefined` alone maps to VOID, which has no value: the checked
  // undefined itself.
  return target.kind === "void" ? voidNarrow(L, e, UNDEFINED_T) : L.coerceToExpected(e, target);
}

/** The operand `e as T` lowers: in void mode, under a cast to a type of
 * only `undefined` (`g() as unknown as undefined`), the `as unknown` and
 * `as any` steps over a `void` value are skipped — pure typing, so the
 * value is read as undefined where the cast is (voidCast), not checked
 * as a dynamic value. Otherwise the operand itself. */
export function voidCastOperand(L: Lowerer, expr: ts.AsExpression | ts.TypeAssertion): ts.Expression {
  if (!voidModeOn(L) || !isUnitOnly(L.checker.getTypeFromTypeNode(expr.type))) return expr.expression;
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

function sourceOf(L: Lowerer, e: IrExpr): IrExpr {
  const given = givenType(L);
  return { kind: "unionWrap", unionId: given.unionId, tag: L.armTag(given.unionId, UNDEFINED_T), value: e, given: true, type: VOID_RESULT, loc: e.loc };
}

/** Whether `e` is a void call's own value marked as a source. */
const isSource = (e: IrExpr): boolean => e.kind === "unionWrap" && e.given === true && e.type.kind === "voidResult";

function refuse(L: Lowerer, loc: SrcLoc, feature: string): never {
  L.pushDiag(unsupportedDiag("SC1090", loc, feature));
  throw new PoisonError();
}

/** The undefined a voidResult `e` holds, read as `to`: a run-time check
 * that stops the program by name (SC1090) where it holds a promise or an
 * object, which Node would read there. `to` takes undefined (VOID, a unit,
 * a union with an undefined arm), or is `never`'s placeholder (F64), where
 * TypeScript's narrowing has ruled undefined out and the check always
 * stops. */
export function voidNarrow(L: Lowerer, e: IrExpr, to: IrType): IrExpr {
  const { loc } = e;
  const never = to.kind === "f64";
  const check = checkGivenNothing(L, givenView(L, e), never);
  if (to.kind === "void") return check;
  const checked: IrStmt = { kind: "exprStmt", expr: check, loc };
  if (never) return { kind: "seqExpr", stmts: [checked], result: { kind: "numLit", value: 0, type: F64, loc }, type: F64, loc };
  return L.coerceToExpected({ kind: "seqExpr", stmts: [checked], result: undefinedLit(loc), type: UNDEFINED_T, loc }, to);
}

/** The check, a void call, that `held` (of the given type) is undefined:
 * the program stops by name (SC1090) where it is a promise or an object,
 * and always with `never`. */
export function checkGivenNothing(L: Lowerer, held: IrExpr, never = false): IrExpr {
  const { loc } = held;
  const given = givenType(L) as UnionT;
  const fence: IrStmt = {
    kind: "runtimeFence",
    code: "SC1090",
    message: never
      ? "a '() => void' function's result read where TypeScript types it 'never' (a non-null assertion) is not supported yet [SC1090 at a read of the result]"
      : "a '() => void' function's result read as 'undefined' where the function returned a promise or an object, which Node reads there, is not supported yet [SC1090 at a read of the result]",
    loc,
  };
  const name = defineHelper(L, `void.narrow:${never ? "never" : "undefined"}`, loc, { params: [given], ret: VOID }, (_, h) => [
    ...(never ? [fence] : L.unions.get(given.unionId)!.arms.filter((a) => a.kind !== "undefinedT").flatMap((arm) => whenArm(L, h!, arm, () => [fence]))),
    { kind: "return", value: null, loc },
  ]);
  return { kind: "call", callee: name, args: [held], type: VOID, loc };
}

/** voidResult `e` as a Promise<void>: a promise passes, a thenable is
 * adopted through its slot; undefined stops the program by name. */
function voidAsPromise(L: Lowerer, e: IrExpr): IrExpr {
  const { loc } = e;
  const given = givenType(L) as UnionT;
  const slot = thenableSlot(L, VOID);
  const name = defineHelper(L, "void.promise", loc, { params: [given], ret: slot.promise }, (_, held) => [
    ...whenArm(L, held!, UNDEFINED_T, () => [{
      kind: "runtimeFence",
      code: "SC1090",
      message: "a '() => void' function's result read as a 'Promise<void>' where the function returned nothing is not supported yet [SC1090 at a read of the result]",
      loc,
    }]),
    { kind: "return", value: promiseOfGiven(L, held!), loc },
  ]);
  return L.coerceToExpected({ kind: "call", callee: name, args: [givenView(L, e)], type: slot.promise, loc }, { kind: "promise", inner: VOID });
}

/** `expr` converted to `expected` where either is voidResult (void mode). */
export function coerceVoidResult(L: Lowerer, expr: IrExpr, expected: IrType): IrExpr {
  const { loc } = expr;
  if (typeEquals(expr.type, expected)) return expr;
  if (isVoidResult(expected)) {
    // A unit (or a void value that is no source: `undefined as void`).
    // A value of the given type (a `void | Promise<void>` place, a void
    // field or element a promise adopts from) is what the function gave.
    if (expr.type.kind === "union" && holdsGiven(L, expr.type)) {
      const given = givenType(L);
      return retyped(typeEquals(expr.type, given) ? expr : L.coerceToExpected(expr, given), VOID_RESULT);
    }
    if (expr.type.kind === "void" || isUnitType(expr.type) || (expr.type.kind === "union" && L.unions.get(expr.type.unionId)!.arms.every(isUnitType))) return intoVoidResult(L, expr);
    // The checked conversion a dynamic value takes into void (SC1100 names
    // anything but null and undefined).
    if (expr.type.kind === "dyn" || expr.type.kind === "jsval") return intoVoidResult(L, L.coerceToExpected(expr, unitOnlyUnion(L.unions)));
    return refuse(L, loc, `a '${L.fmt(expr.type)}' where a '() => void' function's result is kept`);
  }
  // Out of voidResult.
  if (expected.kind === "dyn" || expected.kind === "jsval") return givenIntoDynamic(L, givenView(L, expr), expected);
  if (expected.kind === "promise" && expected.inner.kind === "void") return voidAsPromise(L, expr);
  if (expected.kind === "union" && holdsGiven(L, expected)) return givenInto(L, givenView(L, expr), expected as UnionT);
  if (expected.kind === "void" || isUnitType(expected) || expected.kind === "f64" || (expected.kind === "union" && L.armTag(expected.unionId, UNDEFINED_T) >= 0)) {
    // A union place (a void field or element, a `T | void`) keeps #785's
    // way until those places hold voidResult: what the function gave is
    // dropped there, as a void call's own value is (the unadopted wrap), and
    // thenables/lost-void.ts refuses that by name where a promise may adopt
    // it. A scalar read is checked (voidNarrow).
    if (expected.kind === "union") {
      if (isSource(expr)) return L.coerceToExpected((expr as IrExpr & { kind: "unionWrap" }).value, expected);
      noteVoidCoercion(L, givenView(L, expr), expected);
      return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr, loc }], result: L.coerceToExpected(undefinedLit(loc), expected), type: expected, loc };
    }
    return voidNarrow(L, expr, expected);
  }
  return refuse(L, loc, `a '() => void' function's result where a '${L.fmt(expected)}' is expected`);
}

/** A unit value in voidResult: the given union's undefined arm, after
 * `expr`'s effects. A null (a `null` the checked conversion of a dynamic
 * value let through, or a unit union's null arm) stops the program by name:
 * the given union has no place for it, and Node keeps it. */
function intoVoidResult(L: Lowerer, expr: IrExpr): IrExpr {
  const { loc } = expr;
  const given = givenType(L) as UnionT;
  const undef: IrExpr = { kind: "unionWrap", unionId: given.unionId, tag: L.armTag(given.unionId, UNDEFINED_T), value: undefinedLit(loc), type: VOID_RESULT, loc };
  if (expr.kind === "unitLit" && expr.type.kind === "undefinedT") return undef;
  // (A void call lowered by a path of its own: a source all the same.)
  if (expr.type.kind === "void" && isCall(expr)) {
    // (Its TypeScript type is not at hand: taken as one that may hide.)
    const source = sourceOf(L, expr);
    hiding(L).add(source);
    return source;
  }
  let run: IrExpr = expr;
  if (expr.type.kind === "union" && L.armTag(expr.type.unionId, NULL_T) >= 0) {
    const name = defineHelper(L, `void.unit:${typeKey(expr.type)}`, loc, { params: [expr.type], ret: VOID }, (_, held) => [
      ...whenArm(L, held!, NULL_T, () => [{
        kind: "runtimeFence",
        code: "SC1090",
        message: "a null kept where a '() => void' function's result is kept is not supported yet [SC1090 at a 'void' place]",
        loc,
      }]),
      { kind: "return", value: null, loc },
    ]);
    run = { kind: "call", callee: name, args: [expr], type: VOID, loc };
  } else if (expr.type.kind === "nullT") {
    return refuse(L, loc, "a null kept where a '() => void' function's result is kept");
  }
  return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: run, loc }], result: undef, type: VOID_RESULT, loc };
}
