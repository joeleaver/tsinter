/* One binding-pattern level of a destructuring declaration
 * (lowerBindingPattern): dispatches to the array-pattern arm
 * (binding-pattern-array.ts) or the object-pattern arm
 * (binding-pattern-object.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, IrType } from "../../../ir/nodes.js";
import { lowerArrayBindingPattern } from "./binding-pattern-array.js";
import { lowerObjectBindingPattern } from "./binding-pattern-object.js";

/** One pattern level: emits a declaration (or global assignment) per
 * bound name, recursing through hidden temps for nested patterns.
 * `dynSpell` is the source's compile-time spelling for V8's
 * destructuring TypeError (array patterns only). */
export function lowerBindingPattern(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern | ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType,
  isLet: boolean,
  out: IrStmt[],
  dynSpell?: string,
): void {
  if (ts.isArrayBindingPattern(pattern)) {
    lowerArrayBindingPattern(L, pattern, srcRef, srcType, isLet, out, dynSpell);
    return;
  }
  lowerObjectBindingPattern(L, pattern, srcRef, srcType, isLet, out);
}
