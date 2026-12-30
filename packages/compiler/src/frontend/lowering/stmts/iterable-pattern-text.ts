/* What V8 says of an array pattern's source that is missing (SEMANTICS.md
 * S119 (a); Node v24.18.1, measured). The text depends on where the pattern
 * stands, so it is read off the program's own syntax. */
import * as ts from "../../ts7/adapter.js";
import { DEFAULTED_PARAM_SOURCE, PARAM_SOURCE, renderDestrSource } from "./destructure-nullish.js";

const NO_ITERATOR = "undefined is not iterable (cannot read property Symbol(Symbol.iterator))";
/** V8's name for the value a `for (… of …)` takes at each step. */
const LOOP_VALUE = ".for";

const inForOfHead = (decl: ts.VariableDeclaration): boolean =>
  ts.isVariableDeclarationList(decl.parent) && ts.isForOfStatement(decl.parent.parent);

/** `const [a] = <source>`. Parentheses the program wrote count, the types
 * Node erases do not. */
function declared(source: ts.Expression): string {
  let e = source;
  while (ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  if (ts.isIdentifier(e)) return `${e.text} is not iterable`;
  if (ts.isCallExpression(e) && !e.questionDotToken && ts.isIdentifier(e.expression)) {
    return `${e.expression.text} is not a function or its return value is not iterable`;
  }
  return ts.isConditionalExpression(e) ? `${DEFAULTED_PARAM_SOURCE.undefined} is not iterable` : NO_ITERATOR;
}

/** The array pattern is the first thing an object pattern over `source` (as
 * V8 spells it) takes apart: V8 blames the object. */
const ofObject = (source: string | null): string =>
  source === null ? NO_ITERATOR : `Cannot destructure property 'Symbol(Symbol.iterator)' of '${source}' as it is undefined.`;

/** The text for a declared array pattern (a parameter's included). */
export function arrayBindingMessage(pattern: ts.ArrayBindingPattern): string {
  const at = pattern.parent;
  if (ts.isVariableDeclaration(at)) {
    if (inForOfHead(at)) return `${LOOP_VALUE} is not iterable`;
    return at.initializer === undefined ? NO_ITERATOR : declared(at.initializer);
  }
  if (!ts.isBindingElement(at)) return NO_ITERATOR;
  if (at.initializer !== undefined) return "undefined is not iterable";
  if (!ts.isObjectBindingPattern(at.parent)) return NO_ITERATOR;
  const owner = at.parent.parent;
  if (ts.isVariableDeclaration(owner)) {
    if (inForOfHead(owner)) return ofObject(LOOP_VALUE);
    return owner.initializer === undefined ? NO_ITERATOR : ofObject(renderDestrSource(owner.initializer));
  }
  if (!ts.isParameter(owner)) return NO_ITERATOR;
  return ofObject(owner.initializer === undefined ? PARAM_SOURCE.undefined : DEFAULTED_PARAM_SOURCE.undefined);
}

/** The text for an assigned array pattern. */
export function arrayAssignMessage(pattern: ts.ArrayLiteralExpression): string {
  let at: ts.Node = pattern.parent;
  if (ts.isBinaryExpression(at) && at.left === pattern && !ts.isExpressionStatement(at.parent) && isPatternPart(at.parent)) {
    return "undefined is not iterable";
  }
  if (!ts.isPropertyAssignment(at)) return NO_ITERATOR;
  at = at.parent.parent;
  return ts.isBinaryExpression(at) && !isPatternPart(at.parent) ? ofObject(renderDestrSource(at.right)) : NO_ITERATOR;
}

/** Is `n`, which holds `<pattern> = <value>`, itself part of a pattern, which
 * makes the value a default? */
function isPatternPart(n: ts.Node): boolean {
  if (ts.isPropertyAssignment(n)) return isTarget(n.parent);
  return ts.isArrayLiteralExpression(n) && isTarget(n);
}

function isTarget(n: ts.Node): boolean {
  const at = n.parent;
  if (ts.isBinaryExpression(at)) return at.left === n && at.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  if (ts.isForOfStatement(at)) return at.initializer === n;
  return isPatternPart(at);
}
