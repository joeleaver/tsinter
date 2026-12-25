/* The closed slot of a generic interface member that one object literal
 * implements (types/sole-literal.ts, SEMANTICS.md S173): the literal's own
 * function going in, and what a call through it gives. */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";
import { funcOf, typeEquals } from "../../../ir/nodes.js";
import { givenByFunction, keepsAll } from "../../types/closed-result.js";
import { type SoleFn, soleName, writtenResult } from "../../types/sole-literal.js";
import type { Lowerer } from "../lowerer.js";

/** The value `prop` puts into a field of type `slot`, or null when that is
 * no closed slot. Any function but the slot's own is refused. */
export function closedSlotValue(L: Lowerer, prop: ts.ObjectLiteralElementLike, slot: IrType): IrExpr | null {
  if (slot.kind !== "func" || slot.sole === undefined) return null;
  let fn: ts.Node = prop;
  if (ts.isPropertyAssignment(prop)) {
    fn = prop.initializer;
    while (ts.isParenthesizedExpression(fn)) fn = fn.expression;
  }
  if ((!ts.isMethodDeclaration(fn) && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) || soleName(fn) !== slot.sole) {
    L.unsupported("SC1090", prop, "another function than the one object literal's in a generic interface member (its slot takes that literal's function alone)");
  }
  L.lambdaRetOverrides.set(fn, slot.ret);
  const value = L.lowerLambda(fn);
  const lifted = value.kind === "closure" ? L.liftedFns.find((f) => f.name === value.fnName) : undefined;
  if (value.kind !== "closure" || lifted === undefined || !typeEquals(funcOf(slot.params, slot.ret), value.type)) {
    L.unsupported("SC1090", fn, "a generic interface member implemented by a function whose compiled form is not the one its slot has");
  }
  lifted.sole = slot.sole;
  return { ...value, type: slot };
}

/** The function that `call` calls through a closed slot, or null. */
function soleFnOf(L: Lowerer, call: ts.CallExpression): SoleFn | null {
  const access = call.expression;
  if (!ts.isPropertyAccessExpression(access)) return null;
  const member = L.checker.getPropertyOfType(L.checker.getNonNullableType(L.checker.getTypeAtLocation(access.expression)), access.name.text);
  return member === undefined ? null : (L.typeCtx.soleLiterals?.implementationOf(member) ?? null);
}

/** What a call through a closed slot gives, as the type the call has in the
 * interface. The slot's result (closedSlotType) is another type than that in
 * many calls, and the call is refused unless nothing it can read is lost on
 * the way from what the function gives (types/closed-result.ts). An `any`
 * goes into no void type (S172): coerceInto refuses it. */
export function closedCallResult(L: Lowerer, call: ts.CallExpression, out: IrExpr): IrExpr {
  const want = L.mapTypeOf(L.typeOf(call));
  if (want === null) L.badType(call, L.typeOf(call));
  const fn = soleFnOf(L, call);
  const gives = fn === null ? null : writtenResult(fn, L.typeCtx);
  const given = fn === null ? null : givenByFunction(L.checker, fn);
  if (gives === null || !keepsAll(L, gives, want, given) || !keepsAll(L, out.type, want, given)) {
    L.unsupported("SC1090", call, `a generic interface member's result read as a '${L.fmt(want)}', where its one function gives a '${L.fmt(gives ?? out.type)}'`);
  }
  return typeEquals(want, out.type) ? out : L.coerceInto(call, out, want);
}
