/* View results on request (GH #713; SEMANTICS.md S115).
 *
 * A compiled function that crossed into dynamic code answers dynamic callers
 * with a plain copy of a typed-composite result the judge found fresh. A
 * call through an ambient global takes the result back into typed storage by
 * reference, which only the result's live view allows, so such a call is
 * marked `viewResult` and the function's thunk lifts the result instead of
 * copying it (backend: dyn/view-request.ts). This module marks the calls
 * and builds the lifts: one per result type a boxed function can answer
 * such a call with. */
import type * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { typeKey, type IrExpr, type IrFunction, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { tupleOverArray } from "../tuple-pairs.js";
import { settledUse } from "./new-results.js";
import { viewFactory } from "./view-factory.js";
import { carriesAccessors, nestsNodeClassShape } from "./view-of.js";

/** The record and array types among `t` and its union arms. */
function compositeArms(L: Lowerer, t: IrType): IrType[] {
  const arms = t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t];
  return arms.filter((a) => a.kind === "record" || a.kind === "array");
}

/** Marks `value`, when it is a dynamic call whose result lands in `t`
 * through the own-view exit; `e` is the call. One that declares `t` itself
 * may also take a value parsed for it (new-results.ts). */
export function askForView(L: Lowerer, value: IrExpr, t: IrType, e: ts.Expression): IrExpr {
  if (value.kind !== "jsOp" || (value.op !== "callFn" && value.op !== "callMethod")) return value;
  const arms = compositeArms(L, t);
  if (arms.length === 0) return value;
  for (const a of arms) L.viewResultTypes.add(typeKey(a));
  if (!settledUse(L, e, t)) return { ...value, viewResult: true };
  L.buildableUses.push(t);
  return { ...value, viewResult: "orNew" };
}

/** The result types a marked call takes: its own, and the array type or the
 * tuple types that are the same object as it (tuple-open-pass.ts). */
function takenBy(L: Lowerer): (t: IrType) => boolean {
  const own = L.viewResultTypes;
  const arrays = new Set<string>();
  for (const shape of L.shapes.shapes) {
    const type: IrType = { kind: "record", shapeId: shape.id };
    const tuple = own.has(typeKey(type)) ? tupleOverArray(L, type) : null;
    if (tuple !== null) arrays.add(typeKey({ kind: "array", elem: tuple.elem }));
  }
  return (t) => {
    const key = typeKey(t);
    if (own.has(key) || arrays.has(key)) return true;
    const tuple = tupleOverArray(L, t);
    return tuple !== null && own.has(typeKey({ kind: "array", elem: tuple.elem }));
  };
}

/** Can a result of type `t` cross as its view (a union: each composite arm
 * as its own), with nothing in it refused? */
function viewable(L: Lowerer, t: IrType): boolean {
  return L.jsvalLiftable(t) && L.viewLeavesLiftable(t) && !carriesAccessors(L, t, new Set()) && !nestsNodeClassShape(L, t, new Set());
}

/** IrModule.viewResults over the finished functions: for each function type
 * boxed into the dynamic world whose result can be a type some marked call
 * takes, the function lifting that result. Runs before the view pass, which
 * finishes the lifts' bodies. Null when there is none. */
export function buildViewResults(L: Lowerer, functions: readonly IrFunction[]): Record<string, string> | null {
  if (L.viewResultTypes.size === 0) return null;
  const taken = takenBy(L);
  const rets = new Map<string, { t: IrType; loc: SrcLoc }>();
  const seen = new WeakSet<object>();
  // Every function value starts as a closure; a conversion that retypes one
  // builds another closure. A boxed binding's own type is read as well.
  const walk = (x: unknown): void => {
    if (x === null || typeof x !== "object" || seen.has(x)) return;
    seen.add(x);
    if (Array.isArray(x)) {
      for (const y of x) walk(y);
      return;
    }
    const n = x as IrExpr;
    const f = n.kind === "closure" ? n.type : n.kind === "dynFrom" || n.kind === "jsMarshal" ? n.value.type : null;
    if (f?.kind === "func" && compositeArms(L, f.ret).some(taken)) {
      rets.set(typeKey(f.ret), { t: f.ret, loc: n.loc });
    }
    for (const [k, v] of Object.entries(x)) if (k !== "type" && k !== "loc") walk(v);
  };
  for (const fn of functions) walk(fn.body);
  const out: Record<string, string> = {};
  for (const [key, { t, loc }] of rets) {
    if (!viewable(L, t)) continue;
    out[key] = t.kind === "union" ? L.unionToJsvalHelper(t.unionId, loc) : viewFactory(L, t, loc);
  }
  return Object.keys(out).length > 0 ? out : null;
}
