/* An operand a lowering decides not to use: one its literal type decides
 * (an encoding typed "utf8"), one Node ignores (`windowsHide` on POSIX), or
 * one behind a throw the types already prove. Node evaluates it all the
 * same, once, at its place: `r.push(chunk, enc())` calls `enc`. So a
 * lowering never leaves one out by itself. It asks here for what the
 * operand still does, and puts that where the operand stood. An operand
 * that cannot do anything answers nothing, and costs nothing. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { mayWriteBindings } from "../stmts/expr-statement-helpers.js";
import { evaluatedAround } from "./literal-arg.js";
import { droppableStatic, programSpellsGetter } from "./operands.js";

/** What is left of the lowered operand `e` when its value is not used: its
 * evaluation, or nothing where that cannot be observed. */
export function unusedValue(e: IrExpr): IrStmt[] {
  return droppableStatic(e) ? [] : [{ kind: "exprStmt", expr: e, loc: e.loc }];
}

/** The same of an operand not lowered so far. One whose text can run no
 * code is not lowered at all, so it may be a value this tier has no
 * lowering for. */
export function unusedOperand(L: Lowerer, node: ts.Expression | undefined): IrStmt[] {
  if (node === undefined) return [];
  if (ts.isParenthesizedExpression(node) || ts.isVoidExpression(node)) return unusedOperand(L, node.expression);
  const mayRead = programSpellsGetter() && readsMember(node);
  return mayWriteBindings(node) || mayRead ? unusedValue(L.lowerExpr(node)) : [];
}

/** Does evaluating `node` read a member, which a getter may answer? */
function readsMember(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return true;
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, (c) => readsMember(c) || undefined) === true;
}

/** `build` over the operands of one call, some of which it does not use:
 * `before` those, then what `unused` (this module's answers) still does,
 * then `after`. Each runs at its place; where nothing is unused, `build`
 * takes the operands as they are. */
export function aroundUnused(L: Lowerer, before: readonly IrExpr[], unused: readonly IrStmt[], after: readonly IrExpr[],
  build: (before: IrExpr[], after: IrExpr[]) => IrExpr, loc: SrcLoc): IrExpr {
  if (unused.length === 0) return build([...before], [...after]);
  const held = evaluatedAround(L, before, unused, after, loc);
  const result = build(held.before, held.after);
  return { kind: "seqExpr", stmts: held.stmts, result, type: result.type, loc };
}

/** `result`, which takes none of the operands `unused` came from, after
 * what they still do. */
export function afterUnused(unused: readonly IrStmt[], result: IrExpr, loc: SrcLoc): IrExpr {
  return unused.length === 0 ? result : { kind: "seqExpr", stmts: [...unused], result, type: result.type, loc };
}
