/* The closed slot of a generic interface member that one object literal
 * implements (types/sole-literal.ts, SEMANTICS.md S173): the literal's own
 * function going in, and what a call through it gives. */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";
import { funcOf, typeEquals } from "../../../ir/nodes.js";
import { givesNoObject, soleName } from "../../types/sole-literal.js";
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

/** Whether a `from` turned into a `to` holds all that the program can read of
 * it as a `to`. A dynamic value does: its conversion is checked against the
 * whole of `to`. A record does only if it has the very fields of the other:
 * the compiler chose the slot's record (a type parameter's constraint), and
 * the value may have held a field more, which would now read undefined. */
function givesAll(L: Lowerer, from: IrType, to: IrType, open: readonly string[] = []): boolean {
  if (typeEquals(from, to) || from.kind === "dyn" || from.kind === "jsval") return true;
  if (from.kind === "union") return L.unions.get(from.unionId)!.arms.every((a) => givesAll(L, a, to, open));
  if (to.kind === "union") return isPrimitive(from) || L.unions.get(to.unionId)!.arms.some((a) => givesAll(L, from, a, open));
  if (from.kind === "array" && to.kind === "array") return givesAll(L, from.elem, to.elem, open);
  if (from.kind === "set" && to.kind === "set") return givesAll(L, from.elem, to.elem, open);
  if (from.kind === "map" && to.kind === "map") return givesAll(L, from.key, to.key, open) && givesAll(L, from.value, to.value, open);
  if (from.kind === "promise" && to.kind === "promise") return givesAll(L, from.inner, to.inner, open);
  if (from.kind === "record" && to.kind === "record") {
    const pair = `${from.shapeId}>${to.shapeId}`;
    if (open.includes(pair)) return true;
    const [a, b] = [L.shapes.get(from.shapeId), L.shapes.get(to.shapeId)];
    if (a === undefined || b === undefined || a.fields.length !== b.fields.length) return false;
    if ((a.indexValue === undefined) !== (b.indexValue === undefined)) return false;
    if (a.indexValue !== undefined && !givesAll(L, a.indexValue, b.indexValue!, [...open, pair])) return false;
    return a.fields.every((f) => {
      const g = b.fields.find((x) => x.name === f.name);
      return g !== undefined && givesAll(L, f.type, g.type, [...open, pair]);
    });
  }
  return isPrimitive(from);
}

const PRIMITIVES: ReadonlySet<IrType["kind"]> = new Set(["f64", "string", "bool", "bigint", "symbol", "undefinedT", "nullT", "void"]);
const isPrimitive = (t: IrType): boolean => PRIMITIVES.has(t.kind);

/** Does the function `call` calls give no object for a type parameter? */
function readsNoObject(L: Lowerer, call: ts.CallExpression): boolean {
  const access = call.expression;
  if (!ts.isPropertyAccessExpression(access)) return false;
  const member = L.checker.getPropertyOfType(L.checker.getNonNullableType(L.checker.getTypeAtLocation(access.expression)), access.name.text);
  const fn = member === undefined ? null : (L.typeCtx.soleLiterals?.implementationOf(member) ?? null);
  return fn !== null && givesNoObject(L.checker, member!, fn);
}

/** What a call through a closed slot gives, as the type the call has in the
 * interface. The slot's result is the function's own, or has each type
 * parameter at its constraint (closedSlotType). An `any` goes into no void
 * type (S172): coerceInto refuses it. */
export function closedCallResult(L: Lowerer, call: ts.CallExpression, out: IrExpr): IrExpr {
  const want = L.mapTypeOf(L.typeOf(call));
  if (want === null) L.badType(call, L.typeOf(call));
  if (typeEquals(want, out.type)) return out;
  if (!givesAll(L, out.type, want) && !readsNoObject(L, call)) {
    L.unsupported("SC1090", call, `a generic interface member's result read as a '${L.fmt(want)}', where its one function gives a '${L.fmt(out.type)}'`);
  }
  return L.coerceInto(call, out, want);
}
