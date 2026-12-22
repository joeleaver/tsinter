/* The operands of a child_process call whose options are a literal, in
 * Node's order. The runtime call takes them in an order of its own, reads
 * some twice, and leaves out an option the type decides (`encoding`) or
 * POSIX ignores (`windowsHide`). Node evaluates every one once, as the
 * source spells them, and reads what the `env` object holds only then, in
 * the call: a later operand may still change it (process.env's record too:
 * env-mark.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { programSpellsGetter } from "../exprs/operands.js";
import { unusedOperand, unusedValue } from "../exprs/unused-operand.js";
import { mayWriteBindings } from "../stmts/expr-statement-helpers.js";
import { isCopyHelper } from "../width-copy-tables.js";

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
  /** The pairs of an `env` option: the object is evaluated now, and what
   * it holds is read where the answer stands, which is the call (after
   * the last operand). `when`: only where that condition, a value already
   * held, has this truth. */
  env(node: ts.Expression, when?: { cond: IrExpr; is: boolean }): IrExpr;
  /** An operand the call does not take: only its effects run. */
  unused(e: IrExpr): void;
  /** An option its type decides, not lowered so far: only its effects. */
  typed(node: ts.Expression): void;
}

/** The order of `call`'s operands: each goes through value, env, unused or
 * typed at its place in the source. */
export function operandOrder(L: Lowerer, call: ts.CallExpression, loc: SrcLoc): OperandOrder {
  const pre: IrStmt[] = [];
  const inOrder = programSpellsGetter() || call.arguments.some(mayWriteBindings);
  const holdIn = (e: IrExpr, stmts: IrStmt[]): IrExpr => {
    if (e.kind === "strLit" || e.kind === "numLit" || e.kind === "boolLit") return e;
    const t = L.declareHiddenLocal("%execopt", e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  };
  const hold = (e: IrExpr): IrExpr => holdIn(e, pre);
  /** The object `e` gives, held. A record of another type made of it is a
   * copy (SEMANTICS.md S125): that waits for the read, in the call. */
  const holdObject = (e: IrExpr, stmts: IrStmt[]): IrExpr => {
    if (e.kind === "call" && isCopyHelper(e.callee)) return { ...e, args: [holdObject(e.args[0]!, stmts)] };
    if (e.kind === "dynCheck" || e.kind === "jsExit") return { ...e, value: holdIn(e.value, stmts) };
    return holdIn(e, stmts);
  };
  return {
    pre,
    inOrder,
    hold,
    value: (e) => (inOrder ? hold(e) : e),
    env: (node, when) => {
      const { record, pairsOf } = L.envRecord(node);
      if (!inOrder) return pairsOf(record);
      if (when === undefined) return pairsOf(holdObject(record, pre));
      const arm: IrStmt[] = [];
      const pairs = pairsOf(holdObject(record, arm));
      if (arm.length > 0) pre.push({ kind: "if", cond: when.cond, then: when.is ? arm : [], else_: when.is ? null : arm, loc });
      return pairs;
    },
    unused: (e) => {
      if (inOrder) pre.push(...unusedValue(e));
    },
    typed: (node) => {
      pre.push(...unusedOperand(L, node));
    },
  };
}
