/* The bigint answers over a value that may be missing (its slot's undefined;
 * GH #974, SEMANTICS.md S119) that need both operands or a type of their
 * own. The checks are present.ts's and backend/shared/missing/'s. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, STRING, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";
import { holdOperands } from "./operand-hold.js";
import { mayBeMissing } from "./present.js";
import { isUndefExpr, mayHoldSlotUndef } from "./undef-values.js";

/** `a == b` of a bigint and a number, by `equal`: two missing values are
 * equal, which the number alone does not tell from NaN. */
export function bigLooseEq(L: Lowerer, left: IrExpr, right: IrExpr, loc: SrcLoc, equal: (l: IrExpr, r: IrExpr) => IrExpr): IrExpr {
  if (!mayBeUndefined(left) || !mayBeUndefined(right)) return equal(left, right);
  const { stmts, values } = holdOperands(L, [left, right], "%bigEq", loc);
  const [l, r] = [values[0]!, values[1]!];
  const both: IrExpr = { kind: "logical", op: "&&", left: isUndefExpr(l, false, loc), right: isUndefExpr(r, false, loc), type: BOOL, loc };
  const result: IrExpr = { kind: "logical", op: "||", left: both, right: equal(l, r), type: BOOL, loc };
  return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: BOOL, loc };
}

const mayBeUndefined = (e: IrExpr): boolean => (e.type.kind === "bigint" ? mayBeMissing(e) : mayHoldSlotUndef(e));

/** ToString of a bigint: "undefined" for a missing one. */
export const bigText = (e: IrExpr): IrExpr =>
  mayBeMissing(e)
    ? { kind: "toString", operand: e, type: STRING, loc: e.loc }
    : { kind: "libCall", fn: "big.toStr", args: [e], type: STRING, loc: e.loc };
