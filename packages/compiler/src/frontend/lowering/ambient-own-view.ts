/* The own-view exit of an ambient global's heap-typed use (SEMANTICS.md
 * S115, ambient-global note; ambient-globals.ts header).
 *
 * A use of an ambient global whose value lands in a record, an array, an
 * instance of a viewable class, or a union of one such value with
 * `undefined`/`null` (`pw.ray(…): PwHit | null`) never copies: the global
 * object still holds the value, and a value the program put there is its
 * own live view (S115: a typed composite handed to dynamic code). So the
 * crossing unwraps the program's own view of exactly the slot's type by
 * reference (`jsUnview`), takes `undefined`/`null` as their arms, and ends
 * the program at S115's named fence for anything else. */
import type { Lowerer } from "./lowerer.js";
import { BOOL, JSVAL, STRING, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { typeKey } from "../../ir/nodes/type-rules.js";
import { classUnionExitHelper, classUnview, viewableClass } from "./class-views.js";
import { unviewWhat } from "./island-views.js";

/** A heap type the own-view exit takes as itself. */
function isViewArm(L: Lowerer, t: IrType): boolean {
  return t.kind === "record" || t.kind === "array" || viewableClass(L, t) !== null;
}

/** The one record/array arm of a union whose other arms are `undefined`
 * and `null` only, or null. */
function soleViewArm(L: Lowerer, unionId: string): IrType | null {
  const arms = L.unions.get(unionId)?.arms;
  if (arms === undefined) return null;
  const heap = arms.filter((a) => a.kind === "record" || a.kind === "array");
  if (heap.length !== 1) return null;
  return arms.every((a) => a === heap[0] || a.kind === "undefinedT" || a.kind === "nullT") ? heap[0]! : null;
}

/** Does a use landing in `t` cross through the own-view exit? Only on the
 * lanes whose typed composites are shared with dynamic code as views. */
export function crossesAsOwnView(L: Lowerer, t: IrType): boolean {
  if (!L.sharedDynamic) return false;
  if (isViewArm(L, t)) return true;
  if (t.kind !== "union") return false;
  if (soleViewArm(L, t.unionId) !== null) return true;
  // classUnionExitHelper's union: a class arm, beside unit and scalar arms only.
  const arms = L.unions.get(t.unionId)?.arms ?? [];
  return arms.some((a) => viewableClass(L, a) !== null) &&
    arms.every((a) => viewableClass(L, a) !== null || a.kind === "undefinedT" || a.kind === "nullT" || a.kind === "string" || a.kind === "f64" || a.kind === "bool");
}

/** The own-view unwrap of a record, an array (`jsUnview`) or a class
 * instance (`classUnview`): its own view of exactly `t`, else the fence. */
function unview(L: Lowerer, value: IrExpr, t: IrType, loc: SrcLoc): IrExpr {
  if (t.kind === "object") return classUnview(L, value, t, loc);
  return { kind: "jsUnview", value, typeKey: typeKey(t), what: unviewWhat(L, t), type: t, loc };
}

/** The crossing of `value` (a jsval) into `t`, which crossesAsOwnView accepted. */
export function ownViewExit(L: Lowerer, value: IrExpr, t: IrType): IrExpr {
  const loc = value.loc;
  if (t.kind !== "union") return unview(L, value, t, loc);
  const arm = soleViewArm(L, t.unionId);
  const helper = arm !== null ? soleArmExitHelper(L, t.unionId, arm, loc) : classUnionExitHelper(L, t.unionId, loc);
  if (helper === null) throw new Error("lowerer bug: an own-view union exit crossesAsOwnView accepted has no helper");
  return { kind: "call", callee: helper, args: [value], type: t, loc };
}

/** `%aexit.union.<n>(v: jsval): U` for a union of one record/array arm with
 * `undefined`/`null`: those values take their arms, anything else the
 * record/array arm's own-view exit (which fences on a mismatch). */
function soleArmExitHelper(L: Lowerer, unionId: string, arm: IrType, loc: SrcLoc): string {
  const key = `aexit:${unionId}`;
  const hit = L.jsinHelpers.get(key);
  if (hit) return hit;
  const name = `%aexit.union.${L.jsinHelpers.size}`;
  L.jsinHelpers.set(key, name);
  const ut: IrType = { kind: "union", unionId };
  const arms = L.unions.get(unionId)!.arms;
  const v = (): IrExpr => ({ kind: "varRef", localId: "v.0", type: JSVAL, loc });
  const wrap = (tag: number, value: IrExpr): IrStmt => ({ kind: "return", value: { kind: "unionWrap", unionId, tag, value, type: ut, loc }, loc });
  const body: IrStmt[] = [];
  arms.forEach((a, tag) => {
    if (a.kind === "undefinedT") {
      const isUndef: IrExpr = { kind: "strEq", negated: false, left: { kind: "jsOp", op: "typeof", args: [v()], type: STRING, loc }, right: { kind: "strLit", value: "undefined", type: STRING, loc }, type: BOOL, loc };
      body.push({ kind: "if", cond: isUndef, then: [wrap(tag, { kind: "unitLit", unit: "undefined", type: a, loc } as IrExpr)], else_: null, loc });
    } else if (a.kind === "nullT") {
      const isNull: IrExpr = { kind: "jsOp", op: "eq", args: [v(), { kind: "jsOp", op: "nullLit", args: [], type: JSVAL, loc }], type: BOOL, loc };
      body.push({ kind: "if", cond: isNull, then: [wrap(tag, { kind: "unitLit", unit: "null", type: a, loc } as IrExpr)], else_: null, loc });
    }
  });
  body.push(wrap(arms.indexOf(arm), unview(L, v(), arm, loc)));
  L.liftedFns.push({
    name,
    params: [{ localId: "v.0", name: "v", type: JSVAL }],
    returnType: ut,
    locals: [{ id: "v.0", name: "v", type: JSVAL, mutable: true }],
    body,
    loc,
  });
  return name;
}
