/* The operands of a child_process call whose options are a literal, in
 * Node's order. The runtime call takes them in an order of its own, reads
 * some twice, and leaves out an option the type decides (`encoding`) or
 * POSIX ignores (`windowsHide`). Node evaluates every one once, as the
 * source spells them, and reads what the `env` object holds only then, in
 * the call: a later operand may still change it. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { absentTests } from "../exprs/literal-arg.js";
import { programSpellsGetter } from "../exprs/operands.js";
import { unusedOperand, unusedValue } from "../exprs/unused-operand.js";
import { mayWriteBindings } from "../stmts/expr-statement-helpers.js";
import { callsForProcessEnv, isEnvSnapshot } from "../builtins/process-env.js";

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
  /** The object `e` gives, chosen now (on `stmts`) and read later. The
   * object is held, not a copy; but process.env as a value is a copy the
   * lowering takes (envSnapshotHelper), so where `e` chooses it, the copy
   * waits for the read. */
  const chosen = (e: IrExpr, stmts: IrStmt[]): IrExpr => {
    if (isEnvSnapshot(e)) return e;
    if (e.kind === "ternary" && (picksSnapshot(e.then) || picksSnapshot(e.else_))) {
      const cond = holdIn(e.cond, stmts);
      const [whenTrue, whenFalse]: IrStmt[][] = [[], []];
      const then = chosen(e.then, whenTrue!);
      const else_ = chosen(e.else_, whenFalse!);
      if (whenTrue!.length + whenFalse!.length > 0) stmts.push({ kind: "if", cond, then: whenTrue!, else_: whenFalse!, loc });
      return { ...e, cond, then, else_ };
    }
    if (e.kind === "nullish" && picksSnapshot(e.right)) {
      const left = holdIn(e.left, stmts);
      const whenAbsent: IrStmt[] = [];
      const right = chosen(e.right, whenAbsent);
      if (whenAbsent.length > 0) {
        const cond = absentTests(L, left, loc).reduce<IrExpr>((a, b) => ({ kind: "logical", op: "||", left: a, right: b, type: BOOL, loc }),
          { kind: "boolLit", value: false, type: BOOL, loc });
        stmts.push({ kind: "if", cond, then: whenAbsent, else_: null, loc });
      }
      return { ...e, left, right };
    }
    if (e.kind === "seqExpr" && picksSnapshot(e.result)) {
      stmts.push(...e.stmts);
      return chosen(e.result, stmts);
    }
    return holdIn(e, stmts);
  };
  /** `node`'s object `record`, chosen. A call of a function that only
   * returns process.env ran where it stands; its copy waits too. */
  const chosenOf = (node: ts.Expression, record: IrExpr, stmts: IrStmt[]): IrExpr => {
    const callee = record.type.kind === "record" && callsForProcessEnv(L, node) ? L.envSnapshotHelper(record.type.shapeId, loc) : null;
    if (callee === null) return chosen(record, stmts);
    stmts.push(...unusedValue(record));
    return { kind: "call", callee, args: [], type: record.type, loc };
  };
  return {
    pre,
    inOrder,
    hold,
    value: (e) => (inOrder ? hold(e) : e),
    env: (node, when) => {
      const { record, pairsOf } = L.envRecord(node);
      if (!inOrder) return pairsOf(record);
      if (when === undefined) return pairsOf(chosenOf(node, record, pre));
      const arm: IrStmt[] = [];
      const pairs = pairsOf(chosenOf(node, record, arm));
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

/** May `e` answer process.env itself (isEnvSnapshot)? */
function picksSnapshot(e: IrExpr): boolean {
  if (isEnvSnapshot(e)) return true;
  if (e.kind === "ternary") return picksSnapshot(e.then) || picksSnapshot(e.else_);
  if (e.kind === "nullish") return picksSnapshot(e.right);
  return e.kind === "seqExpr" && picksSnapshot(e.result);
}
