/* Operands the lowering leaves out though Node evaluates them (SEMANTICS.md
 * S168): one the runtime call has no use for, one its type decides. What
 * such an operand would have done is lost, a push onto an array included.
 * An array that is also a tuple (S164) shows that in `t.length` and in
 * whether the tuple can still be read as a whole, so a program with one of
 * these keeps its tuples and arrays apart: tuple-open-pass.ts opens no
 * tuple there, and S125 judges the copy.
 *
 * Code can run without a call in the source: an iterator under a spread, a
 * `toString` under a template, a class's static block. So an operand counts
 * as having effects unless it is one of the few forms below that run none. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { programSpellsGetter } from "./operands.js";

/** Notes that `node`, an operand or a member of an options literal, is not
 * evaluated. */
export function notEvaluated(L: Lowerer, node: ts.Node | undefined): void {
  if (node !== undefined && !runsNoCode(L, node)) L.losesEffects = true;
}

/** Is it proven that evaluating `n` runs no code of the program's? */
function runsNoCode(L: Lowerer, n: ts.Node): boolean {
  const all = (...parts: ts.Node[]): boolean => parts.every((p) => runsNoCode(L, p));
  // Converted to a string or a number: an object's own methods would run.
  const converted = (...parts: ts.Expression[]): boolean => parts.every((p) => isPrimitive(L, p) && runsNoCode(L, p));

  if (ts.isParenthesizedExpression(n) || isTypeOnly(n)) return all(n.expression);
  if (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isNumericLiteral(n) || ts.isBigIntLiteral(n)) return true;
  if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isOmittedExpression(n)) return true;
  switch (n.kind) {
    case ts.SyntaxKind.TrueKeyword:
    case ts.SyntaxKind.FalseKeyword:
    case ts.SyntaxKind.NullKeyword:
    case ts.SyntaxKind.ThisKeyword:
    case ts.SyntaxKind.RegularExpressionLiteral:
      return true;
  }
  if (ts.isTypeOfExpression(n) || ts.isVoidExpression(n)) return all(n.expression);
  if (ts.isPrefixUnaryExpression(n)) {
    if (n.operator === ts.SyntaxKind.ExclamationToken) return all(n.operand);
    return (n.operator === ts.SyntaxKind.PlusToken || n.operator === ts.SyntaxKind.MinusToken || n.operator === ts.SyntaxKind.TildeToken) &&
      converted(n.operand);
  }
  if (ts.isConditionalExpression(n)) return all(n.condition, n.whenTrue, n.whenFalse);
  if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.kind;
    if (WITHOUT_CONVERSION.has(op)) return all(n.left, n.right);
    return CONVERTING.has(op) && converted(n.left, n.right);
  }
  if (ts.isTemplateExpression(n)) return n.templateSpans.every((s) => converted(s.expression));
  // (A getter, or a proxy's trap: where the program spells neither, a read
  // runs nothing.)
  if (ts.isPropertyAccessExpression(n)) return !programSpellsGetter() && all(n.expression);
  if (ts.isElementAccessExpression(n)) return !programSpellsGetter() && all(n.expression) && converted(n.argumentExpression);
  if (ts.isArrayLiteralExpression(n)) return all(...n.elements);
  if (ts.isObjectLiteralExpression(n)) return all(...n.properties);
  if (ts.isShorthandPropertyAssignment(n)) return true;
  if (ts.isPropertyAssignment(n)) return !ts.isComputedPropertyName(n.name) && all(n.initializer);
  if (ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n)) return !ts.isComputedPropertyName(n.name);
  // `...(c ? { env } : {})` writes the members out, reading a getter among
  // them; any other spread reads an object, or runs an iterator.
  if (ts.isSpreadAssignment(n)) return !programSpellsGetter() && isObjectLiteral(n.expression) && all(n.expression);
  return false;
}

const WITHOUT_CONVERSION: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.CommaToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** Operators that convert an operand that is an object. */
const CONVERTING: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken, ts.SyntaxKind.AsteriskAsteriskToken, ts.SyntaxKind.AmpersandToken, ts.SyntaxKind.BarToken,
  ts.SyntaxKind.CaretToken, ts.SyntaxKind.LessThanLessThanToken, ts.SyntaxKind.GreaterThanGreaterThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

type TypeOnly = ts.AsExpression | ts.TypeAssertion | ts.NonNullExpression | ts.SatisfiesExpression;

/** Syntax that only the checker reads. */
function isTypeOnly(n: ts.Node): n is TypeOnly {
  return ts.isAsExpression(n) || ts.isTypeAssertion(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n);
}

/** Is `e` a primitive by its own type, whatever a cast around it says? For a
 * variable or a member that is the declared type: a call may have stored an
 * object since the test that narrowed it. */
function isPrimitive(L: Lowerer, e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e) || isTypeOnly(e)) e = e.expression;
  if (ts.isConditionalExpression(e)) return isPrimitive(L, e.whenTrue) && isPrimitive(L, e.whenFalse);
  if (ts.isBinaryExpression(e) && WITHOUT_CONVERSION.has(e.operatorToken.kind) && !isComparison(e.operatorToken.kind)) {
    return (e.operatorToken.kind === ts.SyntaxKind.CommaToken || isPrimitive(L, e.left)) && isPrimitive(L, e.right);
  }
  const PRIMITIVE = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike |
    ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void;
  const primitive = (t: ts.Type): boolean => (t.flags & PRIMITIVE) !== 0 || (t.isUnionType() && t.getTypes().every(primitive));
  if (!primitive(L.typeOf(e))) return false;
  if (ts.isElementAccessExpression(e)) return false; // (an element has no declaration to ask)
  if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return true;
  const declared = L.checker.getSymbolAtLocation(e);
  return declared !== undefined && primitive(L.checker.getTypeOfSymbol(declared));
}

const isComparison = (op: ts.SyntaxKind): boolean =>
  op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken;

/** An object literal, or a choice between some and nothing. */
function isObjectLiteral(e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e) || isTypeOnly(e)) e = e.expression;
  if (ts.isConditionalExpression(e)) return isObjectLiteral(e.whenTrue) && isObjectLiteral(e.whenFalse);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return isObjectLiteral(e.right);
  return ts.isObjectLiteralExpression(e);
}
