/* A dynamic value leaving into a class slot, or a union slot carrying
 * class arms (SEMANTICS.md S115's class amendment): the instance a
 * class-instance view holds, subclasses included, or a stop by name. One
 * rule for every exit — the implicit coercion into a typed slot
 * (coerceInto), an explicit cast `v as C` (lowerDynCastTo) and the
 * instance a private member access checked the brand of
 * (exprs/private-guard.ts) — so they cannot drift. */
import type { Lowerer } from "./lowerer.js";
import { JSVAL, isUnitType, type IrExpr, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { classUnionExitHelper, classUnview, viewableClass } from "./class-views.js";

/** `v` (dyn or jsval) as a value of `t`, or null when `t` is no class slot
 * this exit serves (or the lane has no shared dynamic world). */
export function dynExitToClassSlot(L: Lowerer, v: IrExpr, t: IrType, loc: SrcLoc): IrExpr | null {
  if (!L.sharedDynamic || (v.type.kind !== "dyn" && v.type.kind !== "jsval")) return null;
  const js = (): IrExpr => (v.type.kind === "jsval" ? v : { kind: "jsMarshal", value: v, type: JSVAL, loc });
  if (t.kind === "object" && viewableClass(L, t)) return classUnview(L, js(), t, loc);
  if (t.kind === "union") {
    const helper = classUnionExitHelper(L, t.unionId, loc);
    if (helper !== null) return { kind: "call", callee: helper, args: [js()], type: t, loc };
  }
  return null;
}

/** Does a typed value of type `t` enter the dynamic world as class-instance
 * views — a viewable class instance, or a union carrying some beside unit
 * and scalar arms only (each arm lifting as itself)? The entrance mirror
 * of dynExitToClassSlot. */
export function entersAsClassView(L: Lowerer, t: IrType): boolean {
  if (!L.sharedDynamic) return false;
  if (viewableClass(L, t) !== null) return true;
  if (t.kind !== "union") return false;
  const arms = L.unions.get(t.unionId)?.arms ?? [];
  return arms.some((a) => viewableClass(L, a) !== null) &&
    arms.every((a) => viewableClass(L, a) !== null || isUnitType(a) || a.kind === "string" || a.kind === "f64" || a.kind === "bool");
}
