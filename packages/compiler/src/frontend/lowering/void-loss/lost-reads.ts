/* The void check for a program that already builds, through shared tuples
 * alone (refused-again.ts). There the check of void-loss.ts would refuse
 * programs that are right: a value lost and never read is no difference
 * from Node. So this one names only a loss the program shows: it calls a
 * constant that holds a function giving a value though its type is
 * `() => void`, and prints or tests what it got.
 *
 *     const g: () => void = () => 5;
 *     const v = g();
 *     console.log(v === undefined);       // Node: false
 *
 * Nothing is refused on a guess: a type can say `number` of a value that is
 * undefined (`m.get(k) as number`, `list[9]`). So the value must be one its
 * own form shows (a literal, `n++`, `a + b`), it must end up printed, and in
 * a statement that no condition stands before.
 *
 * Every other loss stays the silent gap it is in any program that builds
 * (GH #686). */
import * as ts from "../../ts7/adapter.js";
import { walkPreorder } from "../../ts7/ast.js";
import { locOf } from "../../program.js";
import { returnedBy, valuesOf, type VoidLoss } from "./source-losses.js";
import { isVoidish } from "./void-types.js";

export function readsLostResult(files: readonly ts.SourceFile[], checker: ts.TypeChecker): VoidLoss | null {
  let loss: VoidLoss | null = null;
  for (const file of files) {
    walkPreorder(file, (n) => {
      if (loss !== null || !ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return;
      if (!isVoidish(checker.getTypeAtLocation(n))) return;
      const lost = resultOf(checker, n.expression);
      if (lost !== null && isShown(checker, n)) loss = { rule: "L1", loc: locOf(lost), reason: "this function's result would be lost, and the program reads it: its type says it returns nothing" };
    });
  }
  return loss;
}

/** What the function that the constant `name` holds returns, where that is
 * never undefined. */
function resultOf(checker: ts.TypeChecker, name: ts.Identifier): ts.Expression | null {
  const held = constantOf(checker, name)?.initializer;
  if (held === undefined || (!ts.isArrowFunction(held) && !ts.isFunctionExpression(held))) return null;
  if (held.type !== undefined || held.asteriskToken !== undefined || ts.getModifiers(held)?.length) return null;
  const signature = checker.getSignatureFromDeclaration(held);
  if (signature === undefined || mayBeUndefined(checker.getReturnTypeOfSignature(signature))) return null;
  const given = returnedBy(held).flatMap(valuesOf);
  return given.length > 0 && given.every(isValue) ? given[0]! : null;
}

/** Can the function's end be reached without a value? */
function mayBeUndefined(t: ts.Type): boolean {
  return (t.isUnionType() ? t.getTypes() : [t]).some((p) => (p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never)) !== 0);
}

const ARITHMETIC = new Set([ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken, ts.SyntaxKind.PercentToken]);

/** Is `e` a value other than undefined and null, whatever its parts are? */
function isValue(e: ts.Expression): boolean {
  if (ts.isBinaryExpression(e)) return ARITHMETIC.has(e.operatorToken.kind);
  return (
    ts.isNumericLiteral(e) || ts.isStringLiteral(e) || ts.isTemplateExpression(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e) ||
    ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e) || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword
  );
}

function constantOf(checker: ts.TypeChecker, name: ts.Identifier): ts.VariableDeclaration | null {
  const symbol = checker.getSymbolAtLocation(name);
  const decl = symbol === undefined ? undefined : checker.valueDeclarationOf(symbol);
  return decl !== undefined && ts.isVariableDeclaration(decl) && ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0 ? decl : null;
}

const PRINTS = new Set(["log", "info", "debug", "warn", "error"]);
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);

/** Does the program print `e`, or its text or type, or whether it is
 * undefined? */
function isShown(checker: ts.TypeChecker, e: ts.Expression): boolean {
  const up = e.parent;
  if (ts.isCallExpression(up)) {
    const callee = up.expression;
    return callee !== e && ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "console" && PRINTS.has(callee.name.text) && runs(checker, up, new Set());
  }
  if (ts.isVariableDeclaration(up)) {
    if (!ts.isIdentifier(up.name) || constantOf(checker, up.name) !== up) return false;
    const symbol = checker.getSymbolAtLocation(up.name);
    let shown = false;
    walkPreorder(up.getSourceFile(), (n) => {
      if (!shown && ts.isIdentifier(n) && n !== up.name && n.text === (up.name as ts.Identifier).text && checker.getSymbolAtLocation(n) === symbol) shown = isShown(checker, n);
    });
    return shown;
  }
  if (ts.isBinaryExpression(up)) {
    const other = up.left === e ? up.right : up.left;
    return EQUALITY.has(up.operatorToken.kind) && ts.isIdentifier(other) && other.text === "undefined" && isShown(checker, up);
  }
  if (ts.isTemplateSpan(up)) return isShown(checker, up.parent as ts.TemplateExpression);
  if (ts.isParenthesizedExpression(up) || ts.isAsExpression(up) || ts.isNonNullExpression(up) || ts.isSatisfiesExpression(up) || ts.isTypeOfExpression(up)) return isShown(checker, up);
  return false;
}

/** Does every run of the program come to `node`? Said only where no
 * condition, loop, `try` or early end stands before it, and of a function
 * only where its name is called at such a place of the same file. */
function runs(checker: ts.TypeChecker, node: ts.Node, asked: Set<ts.Node>): boolean {
  for (let at = node, up = node.parent; up !== undefined; at = up, up = up.parent) {
    if (ts.isFunctionLike(up)) return isCalled(checker, up, asked);
    if (ts.isSourceFile(up) || ts.isBlock(up)) {
      const before = [...up.statements].slice(0, [...up.statements].findIndex((s) => s === at));
      if (before.some((s) => mayEnd(checker, s))) return false;
    } else if (!ts.isExpressionStatement(up) && !ts.isVariableStatement(up) && !ts.isVariableDeclarationList(up) && !ts.isVariableDeclaration(up) && !ts.isCallExpression(up)) return false;
    if (ts.isSourceFile(up)) return true;
  }
  return false;
}

function isCalled(checker: ts.TypeChecker, fn: ts.Node, asked: Set<ts.Node>): boolean {
  if (asked.has(fn)) return false;
  asked.add(fn);
  const name = ts.isFunctionDeclaration(fn) && fn.asteriskToken === undefined ? fn.name : ts.isArrowFunction(fn) && ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name) ? fn.parent.name : undefined;
  if (name === undefined) return false;
  const symbol = checker.getSymbolAtLocation(name);
  let called = false;
  walkPreorder(fn.getSourceFile(), (n) => {
    if (!called && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name.text && checker.getSymbolAtLocation(n.expression) === symbol) called = runs(checker, n, asked);
  });
  return called;
}

/** May `s` leave its block early (a `return`, a `throw`, an `await`, `process.exit()`)? */
function mayEnd(checker: ts.TypeChecker, s: ts.Node): boolean {
  if (ts.isFunctionLike(s)) return false;
  if (ts.isReturnStatement(s) || ts.isThrowStatement(s) || ts.isBreakStatement(s) || ts.isContinueStatement(s) || ts.isAwaitExpression(s)) return true;
  if (ts.isCallExpression(s) && (checker.getTypeAtLocation(s).flags & ts.TypeFlags.Never) !== 0) return true;
  let ends = false;
  ts.forEachChild(s, (c) => {
    ends ||= mayEnd(checker, c);
  });
  return ends;
}
