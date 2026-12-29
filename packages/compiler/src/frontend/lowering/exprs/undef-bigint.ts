/* The bigint answers over a value that may be missing (its slot's undefined;
 * GH #974, SEMANTICS.md S119) that need both operands or a type of their
 * own. The checks are present.ts's and backend/shared/missing/'s. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, STRING, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";
import { holdOperands } from "./operand-hold.js";
import { mayBeMissing } from "./present.js";
import { isUndefExpr, mayHoldSlotUndef } from "./undef-values.js";

/** `a == b` of a bigint and a number, by `equal`, which takes the bigint
 * first and runs it first: a number on the left runs before it. Two missing
 * values are equal, which the number alone does not tell from NaN. */
export function bigLooseEq(L: Lowerer, left: IrExpr, right: IrExpr, loc: SrcLoc, equal: (big: IrExpr, num: IrExpr) => IrExpr): IrExpr {
  const bigLeft = left.type.kind === "bigint";
  const [big, num] = bigLeft ? [left, right] : [right, left];
  if (mayBeMissing(L, big) && mayHoldSlotUndef(num)) {
    const { stmts, values } = holdOperands(L, [left, right], "%bigEq", loc);
    const [l, r] = [values[0]!, values[1]!];
    const both: IrExpr = { kind: "logical", op: "&&", left: isUndefExpr(l, false, loc), right: isUndefExpr(r, false, loc), type: BOOL, loc };
    const result: IrExpr = { kind: "logical", op: "||", left: both, right: bigLeft ? equal(l, r) : equal(r, l), type: BOOL, loc };
    return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: BOOL, loc };
  }
  if (bigLeft) return equal(big, num);
  const tmp = L.declareHiddenLocal("%bigEqN", F64);
  return {
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: tmp.id, init: num, loc }],
    result: equal(big, { kind: "varRef", localId: tmp.id, type: F64, loc }),
    type: BOOL,
    loc,
  };
}

/** ToString of a bigint: "undefined" for a missing one. */
export const bigText = (L: Lowerer, e: IrExpr): IrExpr =>
  mayBeMissing(L, e)
    ? { kind: "toString", operand: e, type: STRING, loc: e.loc }
    : { kind: "libCall", fn: "big.toStr", args: [e], type: STRING, loc: e.loc };
