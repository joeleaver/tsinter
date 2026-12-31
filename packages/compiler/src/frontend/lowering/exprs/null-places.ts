/* Where a string or a number may be another one for a null (GH #1132).
 *
 * `h === null ? "a" : "b"` is the literal "b" to the lowering where the checker
 * holds `h` to be no null, and `typeof h` is "string". Null's answer goes
 * beside that literal (carried-tests.ts), and whoever reads the literal's
 * value (a key, a format, a radix, an encoding, a unary minus) would decide for
 * "b" and never see the "a".
 *
 * So the answer is given only in a place of the source that evaluates its
 * value and does nothing else with it: the ones below. Anywhere else the
 * literal carries no answer, and the program stops by name on the null. A
 * place missing here costs an answer; it never gives a wrong one.
 *
 * (A boolean needs none of this: the only thing that reads one is a choice
 * between two arms, which hands the test on.) */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr } from "../../../ir/nodes.js";

const K = ts.SyntaxKind;

/** The operators that take both operands' values as they are. */
const OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  K.PlusToken, K.MinusToken, K.AsteriskToken, K.SlashToken, K.PercentToken, K.AsteriskAsteriskToken,
  K.LessThanToken, K.LessThanEqualsToken, K.GreaterThanToken, K.GreaterThanEqualsToken,
  K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.EqualsEqualsToken, K.ExclamationEqualsToken,
]);

/** Is the value of `node` only evaluated where it stands? `answer`: what it
 * may be, for a place where some values mean more than themselves. */
export function onlyEvaluated(L: Lowerer, node: ts.Node, answer?: IrExpr): boolean {
  let inside = false; // an array or object literal the value is part of
  for (let at = node; ; ) {
    const p = at.parent;
    if (ts.isParenthesizedExpression(p) || (ts.isConditionalExpression(p) && p.condition !== at)) at = p;
    else if (ts.isArrayLiteralExpression(p)) [at, inside] = [p, true];
    else if (ts.isPropertyAssignment(p) && p.initializer === at) [at, inside] = [p.parent, true];
    else if (ts.isTemplateSpan(p)) return true;
    else if (ts.isSwitchStatement(p)) return p.expression === at;
    else if (ts.isBinaryExpression(p) && OPERATORS.has(p.operatorToken.kind)) return !inside;
    else if (ts.isPropertyAccessExpression(p)) return inside && p.name.text === "join";
    else if (ts.isCallExpression(p) && calls(p, "Math")) return !inside;
    else if (ts.isCallExpression(p) && calls(p, "console", ["log", "error", "warn", "info", "debug"])) {
      // (A first string with more behind it is a format.)
      return inside || p.arguments[0] !== at || p.arguments.length === 1 || answer === undefined || answer.kind !== "strLit" || !formats(node);
    } else return slotFor(L, p, at) && !takesAnything(L, node);
  }
}

/** Is `call` one of a method of the global `on` (of `methods`)? */
const calls = (call: ts.CallExpression, on: string, methods?: readonly string[]): boolean => {
  const f = call.expression;
  return ts.isPropertyAccessExpression(f) && ts.isIdentifier(f.expression) && f.expression.text === on && methods?.includes(f.name.text) !== false;
};

/** Has an arm of the conditional `node` a `%` a format would read? */
const formats = (node: ts.Node): boolean => node.getText().includes("%");

/** Does `at` go into a variable, a member, a result or a parameter of the
 * program's own by standing in `p`? */
function slotFor(L: Lowerer, p: ts.Node, at: ts.Node): boolean {
  if (ts.isVariableDeclaration(p)) return p.initializer === at && ts.isIdentifier(p.name);
  if (ts.isReturnStatement(p)) return true;
  if (ts.isArrowFunction(p)) return p.body === at;
  if (ts.isBinaryExpression(p)) return p.operatorToken.kind === K.EqualsToken && p.right === at && (ts.isIdentifier(p.left) || ts.isPropertyAccessExpression(p.left));
  if (!ts.isCallExpression(p) || p.expression === at) return false;
  const signature = L.checker.getResolvedSignature(p);
  const callee = signature && L.checker.signatureDeclaration(signature);
  return callee !== undefined && !callee.getSourceFile().isDeclarationFile;
}

/** Does the slot around `node` take any value (`any`, `unknown`)? It is
 * converted there. */
function takesAnything(L: Lowerer, node: ts.Node): boolean {
  const t = L.checker.getContextualType(node as ts.Expression);
  return t !== undefined && (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
}
