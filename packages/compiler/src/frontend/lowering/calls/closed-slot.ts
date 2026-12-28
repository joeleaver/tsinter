/* The closed slot of a generic interface member that one object literal
 * implements (types/sole-literal.ts, SEMANTICS.md S173): the literal's own
 * function going in, and what a call through it gives. */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";
import { funcOf, typeEquals } from "../../../ir/nodes.js";
import { ReturnedLiterals, sameResult } from "../../types/closed-result.js";
import { type SoleFn, writtenResult } from "../../types/sole-literal.js";
import { soleName } from "../../types/sole-member.js";
import type { Lowerer } from "../lowerer.js";
import { noteFamilyResult } from "../record-families.js";
import { forwardedValue } from "./forwarded-member.js";
import { keptMemberOf, keptValue } from "./kept-member.js";

/** The value `prop` puts into a field of type `slot`, or null when that is
 * no closed slot. Any function but the slot's own is refused. */
export function closedSlotValue(L: Lowerer, prop: ts.ObjectLiteralElementLike, slot: IrType): IrExpr | null {
  if (slot.kind !== "func" || slot.sole === undefined) return null;
  // (An overloaded function is a declaration; its name gives the closure.)
  if (L.typeCtx.soleLiterals?.own.isBody(slot.sole) === true) return null;
  const forwarded = forwardedValue(L, prop, slot);
  if (forwarded !== null) return forwarded;
  let fn: ts.Node = prop;
  if (ts.isPropertyAssignment(prop)) {
    fn = prop.initializer;
    while (ts.isParenthesizedExpression(fn)) fn = fn.expression;
  }
  if ((!ts.isMethodDeclaration(fn) && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) || soleName(fn) !== slot.sole) {
    L.unsupported("SC1090", prop, "another function than the one object literal's in a generic interface member (its slot takes that literal's function alone)");
  }
  const kept = keptMemberOf(L, slot);
  if (kept !== null) return keptValue(L, kept, slot);
  L.lambdaRetOverrides.set(fn, slot.ret);
  L.closedSlotKeys.argument(fn); // what it returns is built as the slot's result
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
 * interface. It has to be the type of the slot and of the function, or each
 * of the three has to take all of the object literals the function returns
 * (types/closed-result.ts): anything else is refused, but two record types
 * that make a family are noted: with them as one shape the types are the same
 * (record-families.ts). */
export function closedCallResult(L: Lowerer, call: ts.CallExpression, out: IrExpr): IrExpr {
  if (call.questionDotToken !== undefined) L.unsupported("SC1090", call, "an optional call ('?.(') of a generic interface member with a closed slot");
  const want = L.mapTypeOf(L.typeOf(call));
  if (want === null) L.badType(call, L.typeOf(call));
  const fn = soleFnOf(L, call);
  const gives = fn === null ? null : writtenResult(fn, L.typeCtx);
  const same = (t: IrType): boolean => sameResult(L.unions, t, want, (call.flags & ts.NodeFlags.OptionalChain) !== 0);
  const shown = (): boolean => {
    const literals = fn === null ? null : ReturnedLiterals.of(fn, L.typeCtx);
    const types = [gives!, out.type, want];
    if (literals === null || !types.every((t) => literals.fit(t))) return false;
    for (const t of types) L.closedSlotKeys.note(literals.lacked(t), out.loc);
    return true;
  };
  if (gives === null || !((same(gives) && same(out.type)) || shown())) {
    if (gives !== null) noteFamilyResult(L, gives, want, out.loc);
    L.unsupported("SC1090", call, `a generic interface member's result read as a '${L.fmt(want)}', where its one function gives a '${L.fmt(gives ?? out.type)}'`);
  }
  return typeEquals(want, out.type) ? out : L.coerceInto(call, out, want);
}
