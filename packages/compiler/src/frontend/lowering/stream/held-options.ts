/* What a stream constructor reads of the options a `const` holds, and how
 * the state constructors convert it: the value option-capture.ts kept
 * where the literal evaluated it. Null where none is kept: the caller
 * evaluates the expression again, as it stands. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, type IrExpr } from "../../../ir/nodes.js";
import { bindOnce } from "../exprs/operands.js";
import { keptOption } from "./option-capture.js";
import { boolLit, f64Lit } from "./shared.js";

/** The highWaterMark `value` writes, as the runtime takes it: undefined
 * and null are Node's default (-1). */
export function heldNumber(L: Lowerer, value: ts.Expression): IrExpr | null {
  const kept = keptOption(L, value);
  if (kept === null) return null;
  const { loc } = kept;
  return bindOnce(L, kept, loc, (d) => ({
    kind: "ternary",
    cond: { kind: "dynTest", test: "nullish", value: d, type: BOOL, loc },
    then: f64Lit(-1, loc),
    else_: { kind: "dynCheck", value: d, type: F64, loc },
    type: F64,
    loc,
  }));
}

/** autoDestroy, emitClose or allowHalfOpen: Node turns each off for
 * `false` itself, and for no other value. */
export function heldSwitch(L: Lowerer, value: ts.Expression): IrExpr | null {
  const kept = keptOption(L, value);
  if (kept === null) return null;
  const { loc } = kept;
  return { kind: "dynScalarEq", negated: true, left: kept, right: boolLit(false, loc), type: BOOL, loc };
}

/** The callback `node` writes, as a dynamic value: a function kept at its
 * own type is boxed here, where the construction needs it so. */
export function heldCallback(L: Lowerer, node: ts.Expression): IrExpr | null {
  const kept = keptOption(L, node);
  return kept?.type.kind === "func" ? { kind: "dynFrom", value: kept, type: DYN, loc: kept.loc } : kept;
}
