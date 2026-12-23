/* `x.toString(radix)` on a number (Step 2B): lowerNumberToStringRadix. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, STRING, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";
import { bindOnce } from "../exprs/operands.js";
import { withArguments } from "../thenables/void-argument.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { num, bin, or, isNaNOf, truncOf, ternary, optionalNumber } from "./shared.js";

/* ── numbers ─────────────────────────────────────────────────────────── */

/** `x.toString(radix)` on a number (already lowered, receiver checked):
 * radix = ToIntegerOrInfinity(radix), 10 when undefined; outside [2, 36]
 * V8's `RangeError: toString() radix argument must be between 2 and 36`; 10 is the
 * ordinary ToString; anything else V8's DoubleToRadixCString
 * (num.toRadix). Null when the radix argument is not a number. */
export function lowerNumberToStringRadix(L: Lowerer, operand: IrExpr, radixNode: ts.Expression, loc: SrcLoc): IrExpr | null {
  const radix = optionalNumber(L, radixNode, num(10, loc));
  if (!radix) return null;
  return withArguments(L, [{ value: operand }, radix], loc, ([operand, radix]) => bindOnce(L, operand!, loc, (x) =>
    bindOnce(L, radix!, loc, (r0) =>
      bindOnce(L, ternary(isNaNOf(r0, loc), num(0, loc), truncOf(r0, loc), F64, loc), loc, (r) =>
        ternary(
          or(bin("<", r, num(2, loc), loc), bin(">", r, num(36, loc), loc), loc),
          nodeThrowExpr(2, "", "toString() radix argument must be between 2 and 36", STRING, loc),
          ternary(
            // radix 10, and NaN, the infinities and zero (whose radix
            // texts are the decimal ones), take the ordinary ToString
            or(or(bin("===", r, num(10, loc), loc), bin("===", x, num(0, loc), loc), loc), { kind: "unary", op: "!", operand: { kind: "libCall", fn: "number.isFinite", args: [x], type: BOOL, loc }, type: BOOL, loc } as IrExpr, loc),
            { kind: "toString", operand: x, type: STRING, loc },
            { kind: "libCall", fn: "num.toRadix", args: [x, r], type: STRING, loc },
            STRING,
            loc,
          ),
          STRING,
          loc,
        ),
      ),
    ),
  ));
}
