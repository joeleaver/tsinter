/* Has a binding's initialiser certainly run where the binding is read? A
 * question about the source alone, asked before a call through the binding
 * is lowered as a call of what it was initialised with (GH #961): a read
 * that runs too early is undefined, or Node's ReferenceError, and the call
 * must keep failing there.
 *
 * The rule. The declaration is a statement of a block B, and the read is
 * inside B. Code of B written after the declaration runs after it, and so
 * does every function, arrow and class made there. Only a function
 * DECLARATION of B can run sooner, because it exists from B's start: it
 * counts as late when no code of B before the declaration can reach it,
 * directly or through the other declarations. */
import * as ts from "../../ts7/adapter.js";
import { strip } from "../objmodel/shared.js";

interface CheckerCx {
  readonly checker: ts.TypeChecker;
}

/** The statements of a block whose code runs in order, or null. */
function statementsOf(n: ts.Node): readonly ts.Statement[] | null {
  return ts.isSourceFile(n) || ts.isBlock(n) || ts.isCaseClause(n) || ts.isDefaultClause(n) ? n.statements : null;
}

/** `require("x")`, Node's own: the required module cannot call back into
 * this one (a cycle of CommonJS modules is refused, SC1016). */
function isRequire(cx: CheckerCx, n: ts.CallExpression): boolean {
  const f = n.expression;
  if (!ts.isIdentifier(f) || f.text !== "require" || n.arguments.length !== 1 || !ts.isStringLiteralLike(n.arguments[0]!)) return false;
  const sym = cx.checker.getSymbolAtLocation(f);
  return sym === undefined || cx.checker.declarationsOf(sym).every((d) => d.getSourceFile() !== n.getSourceFile());
}

/** Can evaluating `n` itself call a function? */
function calls(cx: CheckerCx, n: ts.Node): boolean {
  return (ts.isCallExpression(n) && !isRequire(cx, n)) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n) ||
    ts.isAwaitExpression(n) || ts.isYieldExpression(n) || ts.isForOfStatement(n) || ts.isSpreadElement(n);
}

/** Is `id` only stored in a property (`module.exports = f`)? Not as a
 * `toString` or `valueOf`, which run without a call being written. */
function isStored(id: ts.Identifier): boolean {
  let n: ts.Expression = id;
  for (;;) {
    const p: ts.Node = n.parent;
    if (ts.isParenthesizedExpression(p)) n = p;
    else if (ts.isBinaryExpression(p) && p.right === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const to = strip(p.left);
      if (!ts.isPropertyAccessExpression(to) || to.name.text === "toString" || to.name.text === "valueOf") return false;
      if (ts.isExpressionStatement(p.parent)) return true;
      n = p;
    } else return false;
  }
}

/** Can code of the block before the declaration run `fn`, one of the
 * block's function declarations? */
function reachedBefore(
  cx: CheckerCx,
  statements: readonly ts.Statement[],
  decl: ts.VariableDeclaration,
  fn: ts.FunctionDeclaration,
): boolean {
  const hoisted = new Map<string, ts.FunctionDeclaration>();
  const code: ts.Node[] = [];
  for (const s of statements) {
    if (ts.isFunctionDeclaration(s)) {
      if (s.name !== undefined) hoisted.set(s.name.text, s);
    } else if (s.pos < decl.pos) code.push(s);
  }
  if (fn.name === undefined) return false;
  /** Does `id` name a function declaration of the block, not a parameter
   * or a property that is spelled alike? (A shorthand property does.) */
  const names = (id: ts.Identifier): boolean => {
    const f = hoisted.get(id.text);
    if (f === undefined) return false;
    if (ts.isShorthandPropertyAssignment(id.parent)) return true;
    const s = cx.checker.getSymbolAtLocation(id);
    return s === undefined || s === cx.checker.getSymbolAtLocation(f.name!);
  };
  const own = code.length;
  const named = new Set<string>();
  // A function that is only stored runs when something called later finds it;
  // with nothing stored, `firstStored` stays past every call.
  let firstStored = Infinity;
  let lastCall = -1;
  // `code` grows by the body of each function declaration it names.
  for (let i = 0; i < code.length; i++) {
    ts.walkPreorder(code[i]!, (n) => {
      if (i < own && n.pos >= decl.pos) return "skip";
      // (A call in a declaration's body can run after every statement here.)
      if (calls(cx, n)) lastCall = Math.max(lastCall, Math.min(i, own));
      // (An exported name is the module's, whose cycles module-tdz.ts guards.)
      if (!ts.isIdentifier(n) || ts.isExportSpecifier(n.parent) || !names(n)) return undefined;
      if (isStored(n)) firstStored = Math.min(firstStored, i < own ? i : 0);
      else if (!named.has(n.text)) {
        named.add(n.text);
        code.push(hoisted.get(n.text)!);
      }
      return undefined;
    });
  }
  return named.has(fn.name.text) || firstStored <= lastCall;
}

/** Does every evaluation of `use`, a read of the binding `decl` declares in
 * the same file, come after `decl`'s initialiser? False when unsure. */
export function runsAfterDeclaration(cx: CheckerCx, use: ts.Identifier, decl: ts.VariableDeclaration): boolean {
  const list = decl.parent;
  if (!ts.isVariableDeclarationList(list) || !ts.isVariableStatement(list.parent)) return false;
  const block = list.parent.parent;
  const statements = statementsOf(block);
  if (statements === null) return false;
  let at: ts.Node = use;
  while (at.parent !== undefined && at.parent !== block) at = at.parent;
  if (at.parent !== block) return false;
  if (ts.isFunctionDeclaration(at)) return !reachedBefore(cx, statements, decl, at);
  return use.pos >= decl.end;
}
