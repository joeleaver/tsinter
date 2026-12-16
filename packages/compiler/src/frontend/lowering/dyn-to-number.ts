/* ECMA-262 ToNumber of a checked-dynamic value, as unary `+` computes it on
 * the one-world lanes: the island's `plus` over the value, which runs the
 * shared %w.dyn.toNumber (an object's own valueOf/toString is called and
 * its throw propagates; a BigInt is V8's "Cannot convert a BigInt value to
 * a number" TypeError) and then checks for a pending exception.
 *
 * The `dyn.numberCall` libCall is NOT this conversion: it is the Number
 * constructor's, which takes a BigInt to its nearest double (Number(5n) is
 * 5). A spec step that says ToNumber (ToLength, a Date's time value) lowers
 * through here. */
import type * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { DYN, F64, JSVAL, type IrExpr, type SrcLoc } from "../../ir/nodes.js";

/** ToNumber of the dyn `ref` (`node` is the source expression it came
 * from, for the island crossing), as an f64. */
export function dynToNumber(L: Lowerer, ref: IrExpr, node: ts.Node, loc: SrcLoc): IrExpr {
  const plus: IrExpr = { kind: "jsOp", op: "plus", args: [L.jsvalIn(ref, node)], type: JSVAL, loc };
  return { kind: "dynCheck", value: { kind: "dynFromJsval", value: plus, type: DYN, loc }, type: F64, loc };
}
