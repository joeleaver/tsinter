/* A dynamic value leaving into a union of ONE value arm with `undefined`
 * and/or `null` (`Slot | undefined`, `((n: number) => void) | undefined`).
 *
 * The value's own kind picks the arm, as Node holds it: `undefined` and
 * `null` take their unit arms (`undefined` tested by typeof, `null` by
 * strict equality, so the two are never confused), and anything else takes
 * the value arm's own exit, which checks the value and ends the program by
 * name on a mismatch. The exit is a lifted helper per union and exit kind,
 * `%<kind>.union.<n>(v: jsval): U`.
 *
 * Two exits use it: the checked function exit (`dynCheck`, the
 * checked-dynamic function boundary's OUT direction) a bare function slot
 * takes, for a function arm (funcUnionExit below: an ambient global or
 * `globalThis.k` typed `((n: number) => void) | undefined`), and the
 * own-view exit of an ambient global's record or array arm
 * (ambient-own-view.ts, SEMANTICS.md S115's ambient-global note). */
import type { Lowerer } from "./lowerer.js";
import { BOOL, DYN, JSVAL, STRING, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { canAdaptDynFuncTo } from "../../ir/nodes/dyn.js";

/** The one arm of union `unionId` that is neither `undefined` nor `null`,
 * when every other arm is one of those two (and there is at least one);
 * else null. */
export function soleValueArm(L: Lowerer, unionId: string): IrType | null {
  const arms = L.unions.get(unionId)?.arms;
  if (arms === undefined) return null;
  const values = arms.filter((a) => a.kind !== "undefinedT" && a.kind !== "nullT");
  return values.length === 1 && arms.length > 1 ? values[0]! : null;
}

/** The lifted exit helper for `unionId` (whose value arm is `arm`): unit
 * values take their arms, anything else `armExit(v)`. `kind` names the
 * exit, so one union can have one helper per exit kind. */
export function unitArmsExitHelper(
  L: Lowerer,
  unionId: string,
  arm: IrType,
  kind: string,
  armExit: (v: IrExpr) => IrExpr,
  loc: SrcLoc,
): string {
  const key = `${kind}:${unionId}`;
  const hit = L.jsinHelpers.get(key);
  if (hit) return hit;
  const name = `%${kind}.union.${L.jsinHelpers.size}`;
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
  body.push(wrap(arms.indexOf(arm), armExit(v())));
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

/** A dynamic value (`value`, a jsval) leaving into a union of one function
 * arm with `undefined`/`null`, on the one-world lanes without the engine:
 * unit values take their arms, anything else the checked function exit
 * the bare function slot takes (lowerer.ts coerceToExpected: check
 * callable, then unwrap or adapt). Null for any other union. */
export function funcUnionExit(L: Lowerer, value: IrExpr, unionId: string, loc: SrcLoc): IrExpr | null {
  if (!L.sharedDynamic || L.engine) return null;
  const arm = soleValueArm(L, unionId);
  if (arm === null || arm.kind !== "func") return null;
  if (!canAdaptDynFuncTo(arm, (id) => L.shapes.get(id), (id) => L.unions.get(id), L.sharedDynamic)) return null;
  const exit = (v: IrExpr): IrExpr => ({ kind: "dynCheck", value: { kind: "dynFromJsval", value: v, type: DYN, loc }, type: arm, loc });
  const helper = unitArmsExitHelper(L, unionId, arm, "fexit", exit, loc);
  return { kind: "call", callee: helper, args: [value], type: { kind: "union", unionId }, loc };
}
