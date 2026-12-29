/* The own-view exit of an ambient global's heap-typed use (SEMANTICS.md
 * S115, ambient-global note; ambient-globals.ts header).
 *
 * A use of an ambient global whose value lands in a record, an array, an
 * instance of a viewable class, or a union of one such value with
 * `undefined`/`null` (`pw.ray(…): PwHit | null`) or with strings, numbers
 * and booleans (`socket(…): Found | number`) never copies: the global
 * object still holds the value, and a value the program put there is its
 * own live view (S115: a typed composite handed to dynamic code). So the
 * crossing unwraps the program's own view of exactly the slot's type by
 * reference (`jsUnview`), takes `undefined`/`null` and the scalars the union
 * lists as their arms, and ends the program at S115's named fence for
 * anything else, except a call's answer that was parsed for that call and
 * that nothing else holds (island-views/new-results.ts). */
import type { Lowerer } from "./lowerer.js";
import type { IrExpr, IrType, SrcLoc } from "../../ir/nodes.js";
import { isUnitType, typeKey } from "../../ir/nodes.js";
import { classUnionExitHelper, classUnview, viewableClass } from "./class-views.js";
import { fmtS } from "./island-views/shared.js";
import { unviewWhat } from "./island-views/exits.js";
import { exitsAsThenable, thenableExit } from "./thenables/island.js";
import { isScalarArm, soleValueArm, unitArmsExitHelper } from "./unit-arm-exit.js";

/** A heap type the own-view exit takes as itself. */
function isViewArm(L: Lowerer, t: IrType): boolean {
  return t.kind === "record" || t.kind === "array" || viewableClass(L, t) !== null;
}

/** The one record/array arm of a union whose other arms are `undefined`
 * and `null` only, or null. */
function soleViewArm(L: Lowerer, unionId: string): IrType | null {
  const arm = soleValueArm(L, unionId);
  return arm !== null && (arm.kind === "record" || arm.kind === "array") ? arm : null;
}

/** The one record/array arm of a union that also has a string, number or
 * boolean arm, and otherwise only `undefined`/`null`; else null. (A class
 * arm beside scalars is classUnionExitHelper's.) */
function viewArmBesideScalars(L: Lowerer, unionId: string): IrType | null {
  const arms = L.unions.get(unionId)?.arms ?? [];
  const values = arms.filter((a) => !isUnitType(a) && !isScalarArm(a));
  const arm = values.length === 1 ? values[0]! : null;
  return arm !== null && (arm.kind === "record" || arm.kind === "array") && arms.some(isScalarArm) ? arm : null;
}

/** Is `t` a union of one record or array with scalars (and perhaps
 * `undefined`/`null`)? */
export function isObjectBesideScalars(L: Lowerer, t: IrType): boolean {
  return L.sharedDynamic && t.kind === "union" && viewArmBesideScalars(L, t.unionId) !== null;
}

/** Is `t` such a union, in a lowering where those cross
 * (ambient-union-rounds.ts)? ownViewExit takes it, but crossesAsOwnView does not
 * answer for it: a receiver of such a type keeps its live reads
 * (`f().length` on a `string | number[]` result: ambient-globals.ts
 * endsAtResult), and the exits outside the ambient globals keep theirs. */
export function crossesBesideScalars(L: Lowerer, t: IrType): boolean {
  return L.ambientUnions.on && isObjectBesideScalars(L, t);
}

/** Does a use landing in `t` cross through the own-view exit? Only on the
 * lanes whose typed composites are shared with dynamic code as views. */
export function crossesAsOwnView(L: Lowerer, t: IrType): boolean {
  if (!L.sharedDynamic) return false;
  if (isViewArm(L, t)) return true;
  if (t.kind !== "union") return false;
  if (soleViewArm(L, t.unionId) !== null || exitsAsThenable(L, t)) return true;
  // classUnionExitHelper's union: a class arm, beside unit and scalar arms only.
  const arms = L.unions.get(t.unionId)?.arms ?? [];
  return arms.some((a) => viewableClass(L, a) !== null) &&
    arms.every((a) => viewableClass(L, a) !== null || a.kind === "undefinedT" || a.kind === "nullT" || a.kind === "string" || a.kind === "f64" || a.kind === "bool");
}

/** The own-view unwrap of a record, an array (`jsUnview`) or a class
 * instance (`classUnview`): its own view of exactly `t`, else the fence.
 * `takesNew`: a call's answer parsed for it is built as `t` instead
 * (island-views/new-results.ts); no other value ever is, so an exit of
 * something else than a call may say so too. */
function unview(L: Lowerer, value: IrExpr, t: IrType, loc: SrcLoc, takesNew: boolean): IrExpr {
  if (t.kind === "object") return classUnview(L, value, t, loc);
  return { kind: "jsUnview", value, typeKey: typeKey(t), what: unviewWhat(L, t), type: t, loc, ...(takesNew ? { takesNew: `a '${fmtS(L, t)}' slot` } : {}) };
}

/** The crossing of `value` (a jsval) into `t`, which crossesAsOwnView or
 * crossesBesideScalars accepted. */
export function ownViewExit(L: Lowerer, value: IrExpr, t: IrType): IrExpr {
  const loc = value.loc;
  if (t.kind !== "union") return unview(L, value, t, loc, t.kind === "record" || t.kind === "array");
  // A `PromiseLike<void>`: its promise, or its thenable's view.
  const thenable = thenableExit(L, value, t);
  if (thenable !== null) return thenable;
  const sole = soleViewArm(L, t.unionId);
  const arm = sole ?? viewArmBesideScalars(L, t.unionId);
  // A record/array arm with `undefined`/`null` or scalars (unit-arm-exit.ts):
  // those values take their arms, anything else the arm's own-view exit.
  const helper = arm !== null
    ? unitArmsExitHelper(L, t.unionId, arm, "aexit", (v) => unview(L, v, arm, loc, sole !== null), loc)
    : classUnionExitHelper(L, t.unionId, loc);
  if (helper === null) throw new Error("lowerer bug: an own-view union exit crossesAsOwnView accepted has no helper");
  return { kind: "call", callee: helper, args: [value], type: t, loc };
}
