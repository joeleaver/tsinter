/* S125 amendment (M) (A): an array literal at the head of a `for…of` on the
 * dynamic arm (census item 8, Playweft bridge.ts:60).
 *
 *   for (const sec of [reads, writes, [], contacts ?? []]) { … }
 *
 * `reads` and `writes` are dynamic values (the typed parameters of a
 * function dynamic code calls, already on the arm). The literal's elements
 * are typed `number[]` slots, and an element never holds a dynamic value
 * (decision J4), so each element's copy was S125 (c)'s judged copy and was
 * refused. But the literal is a temporary only the loop reads: nothing else
 * ever holds it. So the WHOLE literal is the arm site, the array analogue of
 * S125-L's options bag (dyn-arm-bag.ts): the next pass builds it as the
 * island array Node builds, every element entering as itself, and the loop
 * binding takes the dynamic element through its own `forof:` slot
 * (dyn-arm.ts forOfConstBinding). Every element is then the very object the
 * caller passed, so a write through the loop binding reaches it, as in
 * Node, and an identity test answers Node's answer.
 *
 * The literal is the arm site only when every element enters as itself
 * with nothing to tell it from the original (dyn-arm-exits.ts
 * passiveOperand): a dynamic value (one the checker types `any`/`unknown`,
 * a statically compiled package's result, or one rooted at a dynamic-arm
 * value), a literal made only of literals (fresh, so its island form cannot
 * be told from it), or a `?:`, `??`, `||` or `&&` of those. Left typed, the
 * element's copy keeping its refusal by name:
 *   - a literal with a spread or a hole;
 *   - a literal holding a typed value that is not a fresh literal (a typed
 *     array binding beside the dynamic ones, also as an operand of a `?:`
 *     or logical element): it would enter as its live view (S115 (a)), a
 *     crossing this part does not claim — the census site holds none;
 *   - a literal nested in another literal, or anywhere but the head of the
 *     loop (a held literal: J4);
 *   - a loop whose binding is not `const`, or a `for await`.
 * Fresh literals nested in an armed head (`[]`) are built as island arrays
 * too (dyn-arm-bag.ts bagPart). */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { isDynArmSite } from "./dyn-arm.js";
import { passiveOperand } from "./dyn-arm-exits.js";

/** Parentheses, `satisfies` and `!` never change a literal's value. */
function isNeutral(n: ts.Node): n is ts.ParenthesizedExpression | ts.SatisfiesExpression | ts.NonNullExpression {
  return ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n);
}

/** The array literal `n` is an element of (past neutral wrappers), or null. */
function elementLiteralOf(n: ts.Node): ts.ArrayLiteralExpression | null {
  let child = n;
  let up = n.parent;
  while (up !== undefined && isNeutral(up)) {
    child = up;
    up = up.parent;
  }
  return up !== undefined && ts.isArrayLiteralExpression(up) && up.elements.includes(child as ts.Expression) ? up : null;
}

/** The literal is the iterated expression of a non-await `for…of` whose
 * binding is a `const` declaration (past neutral wrappers). */
function forOfHead(lit: ts.ArrayLiteralExpression): boolean {
  let child: ts.Node = lit;
  let up = lit.parent;
  while (up !== undefined && isNeutral(up)) {
    child = up;
    up = up.parent;
  }
  if (up === undefined || !ts.isForOfStatement(up) || up.expression !== child || up.awaitModifier !== undefined) return false;
  const list = up.initializer;
  return ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.Const) !== 0 && list.declarations.length === 1;
}

/** Every element enters the island array as itself, with nothing to tell
 * it from the original (no spread, no hole, no typed value that is not a
 * fresh literal). */
function headForm(L: Lowerer, lit: ts.ArrayLiteralExpression): boolean {
  return lit.elements.every((el) => !ts.isSpreadElement(el) && !ts.isOmittedExpression(el) && entersAsItself(L, el));
}

/** An element value that is itself passive (passiveOperand), or a `?:`
 * (either branch), `??`, `||` or `&&` (the right operand; the left is the
 * value only when falsy, never an object) every value operand of which
 * is. A conditional or logical expression with one dynamic operand is
 * `any` to the arm (armRooted), so passiveOperand alone would admit a
 * typed operand beside it. */
function entersAsItself(L: Lowerer, e: ts.Expression): boolean {
  let x = e;
  while (isNeutral(x)) x = x.expression;
  if (ts.isConditionalExpression(x)) return entersAsItself(L, x.whenTrue) && entersAsItself(L, x.whenFalse);
  if (ts.isBinaryExpression(x)) {
    const k = x.operatorToken.kind;
    if (k === ts.SyntaxKind.AmpersandAmpersandToken) return entersAsItself(L, x.right);
    if (k === ts.SyntaxKind.QuestionQuestionToken || k === ts.SyntaxKind.BarBarToken) return entersAsItself(L, x.left) && entersAsItself(L, x.right);
  }
  return passiveOperand(L, x);
}

/** (M) (A): the for-of head literal a judged exit at `n` (one of its
 * elements) lands in, when that literal can be the arm site; null
 * otherwise. */
export function forOfLiteralOf(L: Lowerer, n: ts.Node): ts.ArrayLiteralExpression | null {
  const lit = elementLiteralOf(n);
  if (lit === null || !forOfHead(lit) || !headForm(L, lit)) return null;
  return lit;
}

/** (M) (A): is this array literal a for-of head on the dynamic arm this
 * pass (built as the island array)? */
export function armForOfLiteral(L: Lowerer, lit: ts.ArrayLiteralExpression): boolean {
  return isDynArmSite(L, lit) && forOfHead(lit) && headForm(L, lit);
}
