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

const K = ts.SyntaxKind;

/** The operators that take both operands' values as they are. */
const OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  K.PlusToken, K.MinusToken, K.AsteriskToken, K.SlashToken, K.PercentToken, K.AsteriskAsteriskToken,
  K.LessThanToken, K.LessThanEqualsToken, K.GreaterThanToken, K.GreaterThanEqualsToken,
  K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.EqualsEqualsToken, K.ExclamationEqualsToken,
]);

/** Is the value of `node` only evaluated where it stands? Each place below is
 * one of the LOWERING, which builds an operation, a slot or a call around the
 * value there; a place that hands the literal itself on is judged by where it
 * stands in its turn (parentheses, a template of nothing but the value). */
export function onlyEvaluated(L: Lowerer, node: ts.Node): boolean {
  let inside = false; // an array or object literal the value is part of
  for (let at = node; ; ) {
    const p = at.parent;
    if (ts.isParenthesizedExpression(p) || (ts.isConditionalExpression(p) && p.condition !== at)) at = p;
    else if (ts.isTemplateSpan(p)) {
      if (ts.isTaggedTemplateExpression(p.parent.parent)) return false;
      if (!isAlone(p)) return true;
      at = p.parent;
    } else if (ts.isArrayLiteralExpression(p)) [at, inside] = [p, true];
    else if (ts.isPropertyAssignment(p) && p.initializer === at) [at, inside] = [p.parent, true];
    else if (ts.isSwitchStatement(p)) return p.expression === at;
    else if (ts.isBinaryExpression(p) && OPERATORS.has(p.operatorToken.kind)) return !inside;
    else if (ts.isPropertyAccessExpression(p)) return inside && p.name.text === "join";
    else if (ts.isCallExpression(p) && calls(L, p, "Math")) return !inside;
    // (A first argument with more behind it is a format.)
    else if (ts.isCallExpression(p) && calls(L, p, "console", ["log", "error", "warn", "info", "debug"])) return inside || p.arguments[0] !== at || p.arguments.length === 1;
    else return slotFor(L, p, at) && !takesAnything(L, node);
  }
}

/** Is `span` all its template has? Then the template is that value's text. */
function isAlone(span: ts.TemplateSpan): boolean {
  const template = span.parent as ts.TemplateExpression;
  return template.head.text === "" && template.templateSpans.length === 1 && span.literal.text === "";
}

/** Is `call` one of a method of the global `on` (of `methods`)? */
const calls = (L: Lowerer, call: ts.CallExpression, on: string, methods?: readonly string[]): boolean => {
  const f = call.expression;
  return ts.isPropertyAccessExpression(f) && methods?.includes(f.name.text) !== false && L.isStdlibGlobal(f.expression, on);
};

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
  return callee !== undefined && isOwnBody(callee);
}

/** Is `callee` a function the program wrote, called as such? A signature with
 * no body (an interface's, a function type's) can stand for a built-in, and a
 * method of a class that extends another for a built-in class's: an `emit`
 * override is built once for each event name (events/emit-overrides.ts). */
function isOwnBody(callee: ts.Node): boolean {
  if (ts.isFunctionDeclaration(callee) || ts.isFunctionExpression(callee) || ts.isArrowFunction(callee)) return callee.body !== undefined;
  if (!ts.isMethodDeclaration(callee) || callee.body === undefined) return false;
  const owner = callee.parent;
  return !(ts.isClassDeclaration(owner) || ts.isClassExpression(owner)) || !owner.heritageClauses?.some((h) => h.token === K.ExtendsKeyword);
}

/** Does the slot around `node` take any value (`any`, `unknown`)? It is
 * converted there. */
function takesAnything(L: Lowerer, node: ts.Node): boolean {
  const t = L.checker.getContextualType(node as ts.Expression);
  return t !== undefined && (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
}
