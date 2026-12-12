/* GH #122: whether a tuple callback's array parameter is only read while it
 * still equals the tuple (the tuple walks pass a fresh array of the
 * positions in its place; tuple-hofs.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";

/** GH #122: a tuple walk's callback `(v, i, arr) => ...` (`(acc, v, i,
 * arr) => ...` for reduce, so `arrIndex` names the parameter) receives a
 * fresh array of the tuple's positions in place of the tuple. That is exact while
 * the callback can only READ `arr`, and only while the reads still equal
 * the tuple:
 *   - `arr.length` anywhere (a tuple's length is fixed);
 *   - `arr[e]` (not a write target) only when nothing in the callback can
 *     write the tuple: no calls, `new`, tagged templates, await/yield,
 *     delete, `this`, nested functions, and every other identifier the
 *     body reads is a primitive, every element read is a primitive, and
 *     no member is read or written on anything else (so no object — the
 *     tuple, an element holding it, a getter or setter — is in reach, and
 *     no conversion runs program code).
 * Any other use of `arr` (passing it, storing it, comparing it, writing
 * through it, a closure over it) keeps the refusal. */
export function tupleArrayParamReadOnly(L: Lowerer, fn: ts.Expression, arrIndex: number): boolean {
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
  if (fn.parameters.length !== arrIndex + 1) return false;
  const p = fn.parameters[arrIndex]!;
  if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken) return false;
  const sym = L.checker.getSymbolAtLocation(p.name);
  if (!sym) return false;
  const isArr = (n: ts.Node): boolean => ts.isIdentifier(n) && n !== p.name && L.checker.getSymbolAtLocation(n) === sym;
  const K = ts.SyntaxKind;
  const ASSIGN_OPS = new Set<ts.SyntaxKind>([
    K.EqualsToken, K.PlusEqualsToken, K.MinusEqualsToken, K.AsteriskEqualsToken, K.AsteriskAsteriskEqualsToken,
    K.SlashEqualsToken, K.PercentEqualsToken, K.LessThanLessThanEqualsToken, K.GreaterThanGreaterThanEqualsToken,
    K.GreaterThanGreaterThanGreaterThanEqualsToken, K.AmpersandEqualsToken, K.BarEqualsToken, K.CaretEqualsToken,
    K.AmpersandAmpersandEqualsToken, K.BarBarEqualsToken, K.QuestionQuestionEqualsToken,
  ]);
  /** A write position: an assignment's left side (through a destructuring
   * pattern's literals), an increment, a delete operand, a for-in/of head. */
  const writeTarget = (n: ts.Node): boolean => {
    let top: ts.Node = n;
    for (;;) {
      const q = top.parent;
      if (ts.isParenthesizedExpression(q) || ts.isNonNullExpression(q) || ts.isArrayLiteralExpression(q) ||
        ts.isObjectLiteralExpression(q) || ts.isPropertyAssignment(q) || ts.isShorthandPropertyAssignment(q) ||
        ts.isSpreadElement(q) || ts.isSpreadAssignment(q)) {
        top = q;
        continue;
      }
      break;
    }
    const q = top.parent;
    if (ts.isBinaryExpression(q) && q.left === top && ASSIGN_OPS.has(q.operatorToken.kind)) return true;
    if ((ts.isPrefixUnaryExpression(q) || ts.isPostfixUnaryExpression(q)) &&
      (q.operator === K.PlusPlusToken || q.operator === K.MinusMinusToken)) return true;
    if (ts.isDeleteExpression(q)) return true;
    if ((ts.isForOfStatement(q) || ts.isForInStatement(q)) && q.initializer === top) return true;
    return false;
  };
  let elementReads = false;
  let ok = true;
  const primitive = (n: ts.Node): boolean => {
    const t = L.checker.getTypeAtLocation(n);
    const flags = ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void;
    if (t.isUnionType()) return t.getTypes().every((m) => (m.flags & flags) !== 0);
    return (t.flags & flags) !== 0;
  };
  let effectful = false;
  const visit = (n: ts.Node, nested: boolean): void => {
    if (!ok) return;
    if (n !== fn && ts.isFunctionLike(n)) {
      effectful = true;
      ts.forEachChild(n, (c) => visit(c, true));
      return;
    }
    if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n) || ts.isAwaitExpression(n) ||
      ts.isYieldExpression(n) || ts.isDeleteExpression(n) || n.kind === ts.SyntaxKind.ThisKeyword) {
      effectful = true;
    }
    if (isArr(n)) {
      const q = n.parent;
      if (ts.isPropertyAccessExpression(q) && q.expression === n && q.name.text === "length" && !writeTarget(q)) return;
      if (ts.isElementAccessExpression(q) && q.expression === n && !writeTarget(q) && !nested) {
        elementReads = true;
        // An element that is an object can reach the tuple (a field
        // holding it, a getter or setter): only primitive elements read.
        if (!primitive(q)) effectful = true;
        visit(q.argumentExpression, nested);
        return;
      }
      ok = false;
      return;
    }
    // A member access or write on anything but a primitive may run a
    // getter or setter, or write an object that reaches the tuple.
    if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && !isArr(n.expression) && !primitive(n.expression)) {
      effectful = true;
    }
    if (ts.isIdentifier(n) && n !== p.name) {
      const q = n.parent;
      const nameOnly = (ts.isPropertyAccessExpression(q) && q.name === n) || (ts.isPropertyAssignment(q) && q.name === n) ||
        ts.isParameter(q) || (ts.isVariableDeclaration(q) && q.name === n) || ts.isLabeledStatement(q) ||
        ts.isBreakStatement(q) || ts.isContinueStatement(q);
      if (!nameOnly && !primitive(n)) effectful = true;
    }
    ts.forEachChild(n, (c) => visit(c, nested));
  };
  for (const prm of fn.parameters.slice(0, arrIndex)) {
    if (prm.initializer) visit(prm.initializer, false);
  }
  visit(fn.body, false);
  return ok && (!elementReads || !effectful);
}
