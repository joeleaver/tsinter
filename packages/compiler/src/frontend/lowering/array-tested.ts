/* Has `Array.isArray` answered true for the value a name holds here?
 *
 * The checker's narrowing is no proof of that. A user predicate may lie, and a
 * field, or a variable that is written again, may hold something else by the
 * time it is read. So this asks for more: the name is a parameter or variable
 * that holds one value for as long as it lives, and the global `Array.isArray`
 * of that very name lies on every way from its declaration to the read, around
 * it (`if`, `?:`, `&&`, `||`) or in an earlier statement that leaves where the
 * test fails. */
import * as ts from "../ts7/adapter.js";
import { keepsValue } from "./exprs/operand-hold.js";
import type { Lowerer } from "./lowerer.js";

const bare = (n: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(n) ? bare(n.expression) : n);

/** Does it prove the test of `sym` that `cond` came out as `holds`? */
function proves(L: Lowerer, cond: ts.Expression, sym: ts.Symbol, holds: boolean): boolean {
  const c = bare(cond);
  if (ts.isPrefixUnaryExpression(c)) return c.operator === ts.SyntaxKind.ExclamationToken && proves(L, c.operand, sym, !holds);
  if (ts.isBinaryExpression(c)) {
    const both = holds ? ts.SyntaxKind.AmpersandAmpersandToken : ts.SyntaxKind.BarBarToken;
    return c.operatorToken.kind === both && (proves(L, c.left, sym, holds) || proves(L, c.right, sym, holds));
  }
  if (!holds || !ts.isCallExpression(c) || c.questionDotToken !== undefined || c.arguments.length !== 1) return false;
  const callee = c.expression;
  const arg = bare(c.arguments[0]!);
  return ts.isPropertyAccessExpression(callee) && callee.questionDotToken === undefined && L.stdlibGlobalMember(callee, "Array") === "isArray" &&
    ts.isIdentifier(arg) && L.checker.getSymbolAtLocation(arg) === sym;
}

/** Does nothing after `s` in its block run once `s` has? */
function leaves(s: ts.Statement): boolean {
  if (ts.isBlock(s)) return s.statements.length > 0 && leaves(s.statements[s.statements.length - 1]!);
  return ts.isThrowStatement(s) || ts.isReturnStatement(s) || ts.isContinueStatement(s);
}

/** The parameter or variable `name` reads, if what a test finds in it is there
 * at every later read, whatever runs in between: a closure, a callback, other
 * code across an `await` or a `yield`, the next pass of a loop. That is so of a
 * parameter, `const` or `let` that nothing writes after its declaration
 * (keepsValue): each call, and each pass of a loop, makes a new one, and a
 * closure keeps the one it was made with. It is not so of a `var`, which its
 * one declaration writes again in every pass (GH #1245). A destructured or an
 * imported name is left out only to keep this to what is needed. In sloppy code
 * `arguments[0] = v` writes a parameter too, but a function with parameters
 * that names `arguments` is refused, or stops where it is called. */
function heldForLife(L: Lowerer, name: ts.Identifier): { sym: ts.Symbol; decl: ts.Node } | null {
  const sym = L.checker.getSymbolAtLocation(name);
  const decl = sym === undefined ? undefined : L.checker.declarationsOf(sym)[0];
  if (sym === undefined || decl === undefined || !(ts.isParameter(decl) || ts.isVariableDeclaration(decl))) return null;
  return keepsValue(L, sym) ? { sym, decl } : null;
}

export function arrayTested(L: Lowerer, node: ts.Expression): boolean {
  const name = bare(node);
  const held = ts.isIdentifier(name) ? heldForLife(L, name) : null;
  if (held === null) return false;
  const { sym, decl } = held;
  for (let at: ts.Node = name, up = at.parent; up !== undefined && up !== decl.parent; at = up, up = up.parent) {
    if (ts.isIfStatement(up) && at !== up.expression && proves(L, up.expression, sym, at === up.thenStatement)) return true;
    if (ts.isConditionalExpression(up) && at !== up.condition && proves(L, up.condition, sym, at === up.whenTrue)) return true;
    if (ts.isBinaryExpression(up) && at === up.right) {
      const op = up.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken && proves(L, up.left, sym, true)) return true;
      if (op === ts.SyntaxKind.BarBarToken && proves(L, up.left, sym, false)) return true;
    }
    // A function declaration is hoisted: it may run before the test.
    if ((ts.isBlock(up) || ts.isSourceFile(up)) && !ts.isFunctionDeclaration(at)) {
      for (const s of up.statements) {
        if (s === at) break;
        if (ts.isIfStatement(s) && s.elseStatement === undefined && leaves(s.thenStatement) && proves(L, s.expression, sym, false)) return true;
      }
    }
  }
  return false;
}
