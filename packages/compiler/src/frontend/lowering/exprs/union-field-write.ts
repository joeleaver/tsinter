/* A write to a member every arm of a RECORD union has at one type: `x.n =
 * v`, `x.n += v`, `x.n++` on `R1 | R2` (the read twin is field-read.ts's
 * unionDisc). The receiver is evaluated once, into a hidden local; then
 * the value (for a compound write, from the member's current value); then
 * the arm the receiver holds, by its tag, gets the write. JS's order:
 * receiver, read, right operand, write. Unit N4 of
 * docs/design/narrowing-after-calls.md: a narrowed read the overlay widens
 * back to its declared record union meets these. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrStmt, type IrType, type SrcLoc, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";

/** The member's one type over the record arms of the union the checker
 * gives `access`'s receiver, and the arms, or null when the shape does not
 * apply (a non-record arm, an arm without the member as a plain field, two
 * types). */
function sharedRecordField(L: Lowerer, access: ts.PropertyAccessExpression): { unionId: string; type: IrType } | null {
  if (access.questionDotToken !== undefined) return null;
  const recvT = L.mapTypeOf(L.typeOf(access.expression));
  return recvT?.kind === "union" ? sharedFieldOf(L, recvT.unionId, access.name.text) : null;
}

/** The same for the member `field` of the union `unionId`. */
function sharedFieldOf(L: Lowerer, unionId: string, field: string): { unionId: string; type: IrType } | null {
  const def = L.unions.get(unionId);
  if (def === undefined || def.arms.length < 2) return null;
  let common: IrType | null = null;
  for (const arm of def.arms) {
    if (arm.kind !== "record") return null;
    const shape = L.shapes.get(arm.shapeId);
    const f = shape?.fields.find((x) => x.name === field);
    if (f === undefined || f.type.kind === "void" || isUnitType(f.type)) return null;
    if (common !== null && !typeEquals(common, f.type)) return null;
    common = f.type;
  }
  return common === null ? null : { unionId, type: common };
}

/** The write of `access` (a member of a record union, sharedRecordField),
 * the value made by `valueOf` from a read of the member's current value
 * (which it may ignore) and the member's type; null when the shape does
 * not apply, before anything is lowered. A receiver the checker types as
 * the record union but that lowers to another type is refused by name:
 * it is lowered already, and lowering it again for another path could
 * run its lowering's effects (a closure's lifting) twice. */
export function lowerUnionFieldWrite(
  L: Lowerer,
  access: ts.PropertyAccessExpression,
  valueOf: (current: () => IrExpr, fieldType: IrType) => IrExpr,
  loc: SrcLoc,
): IrStmt | null {
  let shared = sharedRecordField(L, access);
  if (shared === null) return null;
  const recv = L.lowerExpr(access.expression);
  if (L.shapes.opened !== null && recv.type.kind === "union" && recv.type.unionId !== shared.unionId) {
    // An opened type the checker narrowed: its own union, the plain record
    // with it, is written, as every arm has the member (types/opened-types.ts).
    const own = sharedFieldOf(L, recv.type.unionId, access.name.text);
    if (own !== null && typeEquals(own.type, shared.type)) shared = own;
  }
  if (recv.type.kind !== "union" || recv.type.unionId !== shared.unionId) {
    L.unsupported("SC1090", access, "writes to a record union's member through a receiver that is not that union at run time");
  }
  const { unionId, type: fieldType } = shared;
  const field = access.name.text;
  const unionT = recv.type;
  const t = L.declareHiddenLocal("%uw.recv", unionT);
  const recvRead = (): IrExpr => ({ kind: "varRef", localId: t.id, type: unionT, loc });
  const current = (): IrExpr => ({ kind: "unionDisc", unionId, field, value: recvRead(), type: fieldType, loc: locOf(access) });
  const value = valueOf(current, fieldType);
  const v = L.declareHiddenLocal("%uw.value", fieldType);
  const valueRead: IrExpr = { kind: "varRef", localId: v.id, type: fieldType, loc };
  const arms = L.unions.get(unionId)!.arms;
  const writeArm = (i: number): IrStmt => {
    const arm = arms[i]!;
    if (arm.kind !== "record") throw new Error("lowerer bug: a record union's write met a non-record arm");
    const obj: IrExpr = { kind: "unionNarrow", unionId, tag: i, value: recvRead(), type: arm, loc };
    return L.fieldSetStmt({ container: "record", obj, shapeId: arm.shapeId, field, fieldType }, valueRead, loc, access);
  };
  // The last arm is the fall-through: a receiver of no other arm is it.
  let chain: IrStmt = writeArm(arms.length - 1);
  for (let i = arms.length - 2; i >= 0; i--) {
    chain = {
      kind: "if",
      cond: { kind: "unionIsTag", unionId, tag: i, negated: false, value: recvRead(), type: BOOL, loc },
      then: [writeArm(i)],
      else_: [chain],
      loc,
    };
  }
  return {
    kind: "block",
    body: [
      { kind: "varDecl", localId: t.id, init: recv, loc },
      { kind: "varDecl", localId: v.id, init: value, loc },
      chain,
    ],
    loc,
  };
}
