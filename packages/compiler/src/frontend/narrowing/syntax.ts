/* Syntactic questions the program sweep and the effects share: where an
 * expression stands (called, read as a value, written), what a property
 * name spells, which operators assign. */
import * as ts from "../ts7/adapter.js";
import { isAwaitUsing, isClassLike, isCodeFunction, skipOuter } from "./context.js";
import { literalKey } from "./refs.js";

export function propertyNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isNumericLiteral(name)) return String(Number(name.text));
  if (ts.isComputedPropertyName(name)) return literalKey(name.expression);
  return null;
}

/** An array index's name (`0`, `12`): an element, which holds whatever
 * value was put there, by a path that need not spell the name. */
export function isIndexName(name: string): boolean {
  return /^(?:0|[1-9][0-9]*)$/.test(name);
}

/** The expression's position once parentheses and type assertions around
 * it are left: the outermost wrapper and its parent. */
export function climb(n: ts.Node): { node: ts.Node; parent: ts.Node } {
  let child = n;
  let p = n.parent;
  while (
    p !== undefined &&
    (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isNonNullExpression(p) || ts.isTypeAssertion(p))
  ) {
    child = p;
    p = p.parent;
  }
  return { node: child, parent: p };
}

export function isCalleePosition(n: ts.Node): boolean {
  const { node, parent } = climb(n);
  return (
    ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node) ||
    (ts.isTaggedTemplateExpression(parent) && parent.tag === node)
  );
}

/** Is the node's value used as a value (not called, not a receiver, not a
 * `typeof` operand, not a declaration)? */
export function isValueUse(n: ts.Node): boolean {
  const { node, parent } = climb(n);
  if (isCalleePosition(n)) return false;
  if (isReceiver(n)) return false;
  if (ts.isTypeOfExpression(parent)) return false;
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === node) return false;
  if (ts.isExpressionWithTypeArguments(parent) || ts.isHeritageClause(parent)) return false;
  if (ts.isExportSpecifier(parent)) return false;
  return true;
}

/** Is the node the object of a member access (`n.x`, `n[k]`)? */
export function isReceiver(n: ts.Node): boolean {
  const { node, parent } = climb(n);
  return (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node;
}

export function isWriteTarget(n: ts.Node): boolean {
  const { node, parent } = climb(n);
  if (ts.isBinaryExpression(parent) && isAssignmentOperator(parent.operatorToken.kind) && parent.left === node) return true;
  if ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) && isUpdate(parent.operator)) return true;
  if (ts.isDeleteExpression(parent)) return true;
  return false;
}

export function rootIdentifier(e: ts.Node): ts.Identifier | null {
  let n = skipOuter(e);
  while (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) n = skipOuter(n.expression);
  return ts.isIdentifier(n) ? n : null;
}

export function isDeclarationName(id: ts.Identifier): boolean {
  const p = id.parent;
  if (p === undefined) return true;
  if ((p as { name?: ts.Node }).name === id) {
    // `{ x }` names a property and reads x.
    return !ts.isShorthandPropertyAssignment(p);
  }
  if (ts.isBindingElement(p) && p.propertyName === id) return true;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return true;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return true;
  if (ts.isQualifiedName(p)) return true;
  return false;
}

/** The symbol an identifier's value has: `{ x }`'s name is also the
 * property's, whose symbol the checker answers at the name. */
export function valueSymbolAt(checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
  const p = node.parent;
  return p !== undefined && ts.isShorthandPropertyAssignment(p) && p.name === node
    ? checker.getShorthandAssignmentValueSymbol(p)
    : checker.getSymbolAtLocation(node);
}

export function isPropertyName(id: ts.Identifier): boolean {
  return ts.isPropertyAccessExpression(id.parent) && id.parent.name === id;
}

export function isAmbient(n: ts.Node): boolean {
  return (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Ambient) !== 0;
}

export function hasTopLevelAwait(sf: ts.SourceFile): boolean {
  let found = false;
  ts.walkPreorder(sf, (n) => {
    if (isCodeFunction(n) || isClassLike(n)) return "skip";
    if (ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier !== undefined)) {
      found = true;
      return "stop";
    }
    if (ts.isVariableDeclarationList(n) && isAwaitUsing(n)) {
      found = true;
      return "stop";
    }
    return undefined;
  });
  return found;
}

export function isAssignmentOperator(k: ts.SyntaxKind): boolean {
  return k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
}

/** `||=`, `&&=`, `??=`: an assignment of the right side's value. */
export function isLogicalAssignment(op: ts.SyntaxKind): boolean {
  return op === ts.SyntaxKind.AmpersandAmpersandEqualsToken || op === ts.SyntaxKind.BarBarEqualsToken || op === ts.SyntaxKind.QuestionQuestionEqualsToken;
}

export function isUpdate(op: ts.SyntaxKind): boolean {
  return op === ts.SyntaxKind.PlusPlusToken || op === ts.SyntaxKind.MinusMinusToken;
}
