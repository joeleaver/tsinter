/* Which variables surely hold a value where the program reads them, as only
 * its source tells (GH #1199, SEMANTICS.md S119). Such a read is marked
 * `known`, once, where it is lowered. All that asks whether a value may be
 * missing follows the mark: the lowering (present.ts mayBeMissing) and the
 * pass that puts the other tests in (backend/shared/missing/proof.ts).
 *
 * Only a `const` is judged, whose value is the same at every read, whatever
 * runs in between. A read before its declaration ran gets no value at all: it
 * throws Node's ReferenceError first (module-tdz.ts; a local's own box). */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";

/** The read `e` of the variable `node`, marked where it surely holds a value. */
export function markThere(L: Lowerer, node: ts.Identifier, e: IrExpr): IrExpr {
  if (e.kind !== "varRef" && !(e.kind === "unionNarrow" && e.value.kind === "varRef")) return e;
  if (e.known === true || (e.type.kind !== "record" && e.type.kind !== "array")) return e;
  const symbol = L.peekValueSymbol(node);
  const decl = symbol === null ? null : constDeclaration(L, symbol);
  if (decl === null || !(holdsLiteral(decl) || isChecked(L, node, symbol!))) return e;
  return { ...e, known: true };
}

/** Is `e` a read known to hold a value? */
export const isThere = (e: IrExpr): boolean => (e.kind === "varRef" || e.kind === "unionNarrow") && e.known === true;

function constDeclaration(L: Lowerer, symbol: ts.Symbol): ts.VariableDeclaration | ts.BindingElement | null {
  const [decl, ...others] = L.checker.declarationsOf(symbol);
  if (decl === undefined || others.length > 0 || !(ts.isVariableDeclaration(decl) || ts.isBindingElement(decl))) return null;
  return (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) !== 0 && !decl.getSourceFile().isDeclarationFile ? decl : null;
}

const bare = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) ? bare(e.expression) : e;

/** Is it initialized by an array or object literal? (Not in a `case`, which
 * another one can jump past.) */
function holdsLiteral(decl: ts.VariableDeclaration | ts.BindingElement): boolean {
  if (!ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || decl.initializer === undefined) return false;
  const init = bare(decl.initializer);
  if (!ts.isArrayLiteralExpression(init) && !ts.isObjectLiteralExpression(init)) return false;
  const block = decl.parent.parent.parent;
  return block === undefined || !(ts.isCaseClause(block) || ts.isDefaultClause(block));
}

/** Is `node` read only after the program itself found the variable to hold a
 * value: in the branch, or behind the `&&`, of a condition that tests it when
 * it runs? A cast, a `!` and a `typeof` test of another kind say nothing. */
function isChecked(L: Lowerer, node: ts.Identifier, symbol: ts.Symbol): boolean {
  const same = (e: ts.Expression): boolean => ts.isIdentifier(e) && e.text === node.text && L.peekValueSymbol(e) === symbol;
  const tests = (cond: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(cond)) return tests(cond.expression);
    if (!ts.isBinaryExpression(cond)) return same(cond);
    const op = cond.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return tests(cond.left) || tests(cond.right);
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken) return same(cond.left) && isUndefined(cond.right);
    if (op === ts.SyntaxKind.ExclamationEqualsToken) return same(cond.left) && (isUndefined(cond.right) || cond.right.kind === ts.SyntaxKind.NullKeyword);
    return false;
  };
  for (let at: ts.Node = node; at.parent !== undefined; at = at.parent) {
    const p = at.parent;
    if (ts.isIfStatement(p) && p.thenStatement === at && tests(p.expression)) return true;
    if (ts.isConditionalExpression(p) && p.whenTrue === at && tests(p.condition)) return true;
    if (ts.isBinaryExpression(p) && p.right === at && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && tests(p.left)) return true;
  }
  return false;
}

const isUndefined = (e: ts.Expression): boolean => ts.isIdentifier(e) && e.text === "undefined";
