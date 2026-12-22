/* The operands of a child_process call whose options are a literal, in
 * Node's order. The runtime call takes them in an order of its own, reads
 * some twice, and leaves out an option the type decides (`encoding`) or
 * POSIX ignores (`windowsHide`). Node evaluates every one once, as the
 * source spells them. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { droppableStatic, programSpellsGetter } from "../exprs/operands.js";
import { mayWriteBindings } from "../stmts/expr-statement-helpers.js";

export interface OperandOrder {
  /** What runs before the call: the held values and the effects. */
  readonly pre: IrStmt[];
  /** Whether `value` holds: false where no operand of the call can run
   * code, so that the order cannot be seen. */
  readonly inOrder: boolean;
  /** Evaluates `e` now, into a local; the result reads it. */
  hold(e: IrExpr): IrExpr;
  /** `e` held, where the call must keep the order (inOrder). */
  value(e: IrExpr): IrExpr;
  /** An operand the call does not take: only its effects run. */
  unused(e: IrExpr): void;
  /** An option its type decides, not lowered so far: only its effects. */
  typed(node: ts.Expression): void;
}

/** The order of `call`'s operands: each goes through value, unused or
 * typed at its place in the source. */
export function operandOrder(L: Lowerer, call: ts.CallExpression, loc: SrcLoc): OperandOrder {
  const pre: IrStmt[] = [];
  const inOrder = programSpellsGetter() || call.arguments.some(mayWriteBindings);
  const hold = (e: IrExpr): IrExpr => {
    if (e.kind === "strLit" || e.kind === "numLit" || e.kind === "boolLit") return e;
    const t = L.declareHiddenLocal("%execopt", e.type);
    pre.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  };
  const unused = (e: IrExpr): void => {
    if (inOrder && !droppableStatic(e)) pre.push({ kind: "exprStmt", expr: e, loc });
  };
  return {
    pre,
    inOrder,
    hold,
    value: (e) => (inOrder ? hold(e) : e),
    unused,
    typed: (node) => {
      const read = ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
      if (mayWriteBindings(node) || (programSpellsGetter() && read)) unused(L.lowerExpr(node));
    },
  };
}
