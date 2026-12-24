/* Operands the lowering leaves out though Node evaluates them (SEMANTICS.md
 * S168): one the runtime call has no use for, one its type decides. What
 * such an operand would have done is lost, a push onto an array included.
 * An array that is also a tuple (S164) shows that in `t.length` and in
 * whether the tuple can still be read as a whole, so a program with one of
 * these keeps its tuples and arrays apart: tuple-open-pass.ts opens no
 * tuple there, and S125 judges the copy. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { mayWriteBindings } from "../stmts/expr-statement-helpers.js";
import { programSpellsGetter } from "./operands.js";

/** Notes that `node` is not evaluated. */
export function notEvaluated(L: Lowerer, node: ts.Node | undefined): void {
  if (node !== undefined && (mayWriteBindings(node) || (programSpellsGetter() && readsMember(node)))) L.losesEffects = true;
}

function readsMember(n: ts.Node): boolean {
  if (ts.isFunctionLike(n)) return false;
  return ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.forEachChild(n, (c) => readsMember(c) || undefined) === true;
}
