/* The property writes of a program, for the options a `const` holds: the
 * construction follows the binding to its literal, so a write to the object
 * after the literal must be known. Built once, lazily (the emitterEvents
 * pre-pass precedent); the scan is diagnostic-free. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";

export interface PropWrites {
  /** The symbols a write goes through (`opts.read = f`, `opts["x"] op= v`,
   * `delete opts.y`): a const-initialized options record whose symbol
   * appears here cannot be followed to its literal -- the runtime record
   * and the compile-time walk would split-brain. */
  symbols: Set<ts.Symbol>;
  /** The names written on any object: an alias (`change(opts)`, where
   * `change` writes `p.highWaterMark`) writes a member the literal gives a
   * constant, so such a member is read off the binding. */
  names: Set<string>;
}

export function propWrites(L: Lowerer): PropWrites {
  const holder = L as unknown as { streamPropWrites?: PropWrites };
  if (holder.streamPropWrites) return holder.streamPropWrites;
  const out: PropWrites = { symbols: new Set(), names: new Set() };
  const noteTarget = (target: ts.Expression): void => {
    if (ts.isPropertyAccessExpression(target)) out.names.add(target.name.text);
    else if (ts.isElementAccessExpression(target) && ts.isStringLiteralLike(target.argumentExpression)) out.names.add(target.argumentExpression.text);
    let base = target;
    while (ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base)) base = base.expression;
    if (!ts.isIdentifier(base)) return;
    try {
      const sym = L.resolveValueSymbol(base);
      if (sym) out.symbols.add(sym);
    } catch {
      /* not a candidate */
    }
  };
  const isMember = (e: ts.Node): e is ts.PropertyAccessExpression | ts.ElementAccessExpression =>
    ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e);
  const walk = (node: ts.Node): void => {
    ts.forEachChild(node, walk);
    if (ts.isBinaryExpression(node)
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      && isMember(node.left)) {
      noteTarget(node.left);
    } else if (ts.isDeleteExpression(node)) {
      noteTarget(node.expression);
    } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && isMember(node.operand)
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      noteTarget(node.operand);
    }
  };
  for (const sf of L.program.getSourceFiles()) if (!sf.isDeclarationFile) walk(sf);
  holder.streamPropWrites = out;
  return out;
}
