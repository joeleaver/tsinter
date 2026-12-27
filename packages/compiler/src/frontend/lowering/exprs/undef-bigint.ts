/* GH #974 (SEMANTICS.md S119): the bigint operators over a value that may be
 * missing (its slot's undefined). Beside a present bigint Node throws its
 * TypeError for mixed types. Where the answer is a number (`-x`, `x++`, both
 * sides missing) no bigint slot can hold it, and the program stops by name. */
import type { Lowerer } from "../lowerer.js";
import { BIGINT_T, BOOL, STRING, type IrExpr, type IrLibFn, type SrcLoc } from "../../../ir/nodes.js";
import { holdOperands } from "./operand-hold.js";
import { undefFenceGuard, undefThrowGuard } from "./undef-guards.js";
import { isUndefExpr, knownDefined, mayHoldSlotUndef, undefElse } from "./undef-values.js";

const MIXED = "Cannot mix BigInt and other types, use explicit conversions";
const NUMBER_RESULT =
  "a bigint operator over a value holding undefined (Node answers a number, which this bigint-typed result cannot hold — SEMANTICS.md S119) [SC1090 at a bigint operator]";

const call = (fn: IrLibFn, args: IrExpr[], loc: SrcLoc): IrExpr => ({ kind: "libCall", fn, args, type: BIGINT_T, loc });

const missing = (loc: SrcLoc): IrExpr => ({ kind: "slotUndef", type: BIGINT_T, loc });

/** The number answer's stop, in place of a bigint. */
const numberStop = (L: Lowerer, loc: SrcLoc): IrExpr => undefFenceGuard(L, missing(loc), NUMBER_RESULT, loc);

/** `fn(left, right)`, an arithmetic or bitwise operator. Both operands run,
 * then the test, then the operator's own checks (a zero divisor). */
export function bigBinaryOp(L: Lowerer, fn: IrLibFn, left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr {
  const may = [mayHoldSlotUndef(left), mayHoldSlotUndef(right)] as const;
  if (!may[0] && !may[1]) return call(fn, [left, right], loc);
  const { stmts, values } = holdOperands(L, [left, right], "%big", loc);
  const test = (i: 0 | 1): IrExpr => isUndefExpr(values[i]!, false, loc);
  const mixed = undefThrowGuard(L, missing(loc), MIXED, loc);
  const either = (a: IrExpr, b: IrExpr): IrExpr => ({ kind: "logical", op: "||", left: a, right: b, type: BOOL, loc });
  const cond = may[0] && may[1] ? either(test(0), test(1)) : test(may[0] ? 0 : 1);
  const fail: IrExpr = may[0] && may[1]
    ? {
        kind: "ternary",
        cond: { kind: "logical", op: "&&", left: test(0), right: test(1), type: BOOL, loc },
        then: numberStop(L, loc),
        else_: mixed,
        type: BIGINT_T,
        loc,
      }
    : mixed;
  const result = knownDefined({ kind: "ternary", cond, then: fail, else_: call(fn, values, loc), type: BIGINT_T, loc });
  return stmts.length === 0 ? result : knownDefined({ kind: "seqExpr", stmts, result, type: BIGINT_T, loc });
}

/** `fn(x, ...rest)` where Node answers a number for a missing `x`: `-x`,
 * `~x`, and `x++`/`--x` as `x ± 1n`. */
export function bigUnaryOp(L: Lowerer, fn: IrLibFn, x: IrExpr, rest: IrExpr[], loc: SrcLoc): IrExpr {
  return knownDefined(undefElse(L, x, loc, () => numberStop(L, loc), (read) => call(fn, [read, ...rest], loc)));
}

/** `a == b` of a bigint and a number, by `equal`: two missing values are
 * equal, which the number alone does not tell from NaN. */
export function bigLooseEq(L: Lowerer, left: IrExpr, right: IrExpr, loc: SrcLoc, equal: (l: IrExpr, r: IrExpr) => IrExpr): IrExpr {
  const { stmts, values } = holdOperands(L, [left, right], "%bigEq", loc);
  const [l, r] = [values[0]!, values[1]!];
  let result = equal(l, r);
  if (mayHoldSlotUndef(left) && mayHoldSlotUndef(right)) {
    const both: IrExpr = { kind: "logical", op: "&&", left: isUndefExpr(l, false, loc), right: isUndefExpr(r, false, loc), type: BOOL, loc };
    result = { kind: "logical", op: "||", left: both, right: result, type: BOOL, loc };
  }
  return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: BOOL, loc };
}

/** ToString of a bigint: "undefined" for a missing one. */
export const bigText = (e: IrExpr): IrExpr =>
  mayHoldSlotUndef(e)
    ? { kind: "toString", operand: e, type: STRING, loc: e.loc }
    : { kind: "libCall", fn: "big.toStr", args: [e], type: STRING, loc: e.loc };
