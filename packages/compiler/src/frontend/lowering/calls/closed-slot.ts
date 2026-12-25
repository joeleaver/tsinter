/* The closed slot of a generic interface member that one object literal
 * implements (types/sole-literal.ts, SEMANTICS.md S173): the literal's own
 * function going in, and what a call through it gives. */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";
import { funcOf, typeEquals } from "../../../ir/nodes.js";
import { soleName } from "../../types/sole-literal.js";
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

/** What a call through a closed slot gives, as the type the call has in the
 * interface: the slot's result has each type parameter at its constraint. */
export function closedCallResult(L: Lowerer, call: ts.CallExpression, out: IrExpr): IrExpr {
  const want = L.mapTypeOf(L.typeOf(call));
  if (want === null) L.badType(call, L.typeOf(call));
  if (typeEquals(want, out.type)) return out;
  // The caller's `T` is void where the function gives a value (S172).
  if (want.kind === "void") L.unsupported("SC1090", call, "a generic interface member called for nothing ('void') whose function gives a value");
  return L.coerceInto(call, out, want);
}
