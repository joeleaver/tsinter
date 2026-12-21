/* The literal V8's parser makes of an expression, as its CallPrinter then
 * prints it in "<x> is not iterable" / "Cannot destructure … of '<x>'" /
 * "<x> is not a function" (call-printer.ts). V8 folds before printing, so
 * `o[1 + 2]` reads `o[3]` and `o["a" + "b"]` reads `o["ab"]` (all measured
 * on Node 24):
 *   - Parser::BuildUnaryExpression: `!` on ANY literal is the boolean of
 *     its negated truthiness (`!"a"` → false, `!1n` → false, `!null` →
 *     true); `+`, `-`, `~` fold on a number literal only (`-"1"` and
 *     `-true` stay operations).
 *   - Parser::ShortcutLiteralBinaryExpression: two number literals under
 *     an arithmetic, bitwise or shift operator (`+ - * / % ** | & ^ << >>
 *     >>>`) fold to the number JavaScript computes; comparisons and
 *     logical operators never fold. `+` of a string literal (or one folded
 *     before) and a plain string literal concatenates: an empty side
 *     answers the other side unchanged, anything else a "cons" literal,
 *     which prints quoted even as a key (`o["a" + "b"]` reads `o["ab"]`,
 *     but `o["" + "a"]` reads `o.a`). A folded right operand is not
 *     concatenated again (`"a" + ("b" + "c")` reads `("a" + "bc")`).
 * Parentheses and the wrappers type stripping erases are invisible to the
 * parser (`(1 + 2) * 3` reads `9`). */
import * as ts from "../../ts7/adapter.js";

/** A literal of V8's AST. `cons`: a string the parser concatenated. */
export type V8Literal =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string; cons: boolean }
  | { kind: "boolean"; value: boolean }
  | { kind: "null" }
  | { kind: "bigint"; zero: boolean };

/** `e` with the parentheses and the wrappers type stripping erases removed. */
export function stripErased(e: ts.Expression): ts.Expression {
  let n = e;
  while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertion(n)) n = n.expression;
  return n;
}

/** The literal V8's parser makes of `e`, or null where it makes none. */
export function v8Literal(e: ts.Expression): V8Literal | null {
  const n = stripErased(e);
  if (ts.isNumericLiteral(n)) {
    const v = Number(n.text.replace(/_/g, ""));
    return Number.isNaN(v) ? null : { kind: "number", value: v };
  }
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return { kind: "string", value: n.text, cons: false };
  if (n.kind === ts.SyntaxKind.TrueKeyword) return { kind: "boolean", value: true };
  if (n.kind === ts.SyntaxKind.FalseKeyword) return { kind: "boolean", value: false };
  if (n.kind === ts.SyntaxKind.NullKeyword) return { kind: "null" };
  if (ts.isBigIntLiteral(n)) {
    let zero: boolean;
    try {
      zero = BigInt(n.text.slice(0, -1).replace(/_/g, "")) === 0n;
    } catch {
      return null;
    }
    return { kind: "bigint", zero };
  }
  if (ts.isPrefixUnaryExpression(n)) return foldUnary(n.operator, v8Literal(n.operand));
  if (ts.isBinaryExpression(n)) {
    const x = v8Literal(n.left);
    if (x === null) return null;
    const y = v8Literal(n.right);
    return y === null ? null : foldBinary(n.operatorToken.kind, x, y);
  }
  return null;
}

function truthy(l: V8Literal): boolean {
  switch (l.kind) {
    case "number": return l.value !== 0 && !Number.isNaN(l.value);
    case "string": return l.value !== "";
    case "boolean": return l.value;
    case "null": return false;
    case "bigint": return !l.zero;
  }
}

function foldUnary(op: ts.PrefixUnaryOperator, l: V8Literal | null): V8Literal | null {
  if (l === null) return null;
  if (op === ts.SyntaxKind.ExclamationToken) return { kind: "boolean", value: !truthy(l) };
  if (l.kind !== "number") return null;
  if (op === ts.SyntaxKind.PlusToken) return l;
  if (op === ts.SyntaxKind.MinusToken) return { kind: "number", value: -l.value };
  if (op === ts.SyntaxKind.TildeToken) return { kind: "number", value: ~l.value };
  return null;
}

const NUMERIC_FOLDS = new Map<ts.SyntaxKind, (x: number, y: number) => number>([
  [ts.SyntaxKind.PlusToken, (x, y) => x + y],
  [ts.SyntaxKind.MinusToken, (x, y) => x - y],
  [ts.SyntaxKind.AsteriskToken, (x, y) => x * y],
  [ts.SyntaxKind.SlashToken, (x, y) => x / y],
  [ts.SyntaxKind.PercentToken, (x, y) => x % y],
  [ts.SyntaxKind.AsteriskAsteriskToken, (x, y) => x ** y],
  [ts.SyntaxKind.BarToken, (x, y) => x | y],
  [ts.SyntaxKind.AmpersandToken, (x, y) => x & y],
  [ts.SyntaxKind.CaretToken, (x, y) => x ^ y],
  [ts.SyntaxKind.LessThanLessThanToken, (x, y) => x << y],
  [ts.SyntaxKind.GreaterThanGreaterThanToken, (x, y) => x >> y],
  [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken, (x, y) => x >>> y],
]);

function foldBinary(op: ts.SyntaxKind, x: V8Literal, y: V8Literal): V8Literal | null {
  const f = NUMERIC_FOLDS.get(op);
  if (f !== undefined && x.kind === "number" && y.kind === "number") return { kind: "number", value: f(x.value, y.value) };
  if (op === ts.SyntaxKind.PlusToken && x.kind === "string" && y.kind === "string" && !y.cons) {
    if (y.value === "") return x;
    if (x.value === "") return y;
    return { kind: "string", value: x.value + y.value, cons: true };
  }
  return null;
}

/** Whether `s` holds a lone surrogate, which the printer does not render. */
export function hasLoneSurrogate(s: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
}

/** A literal as CallPrinter prints it in a value's place: a string quoted
 * with its characters as they are (`("a"b" + i)`), a BigInt as nothing
 * ("(intermediate value)"); null for a string holding a lone surrogate. */
export function v8LiteralText(l: V8Literal): string | null {
  switch (l.kind) {
    case "number": return String(l.value);
    case "string": return hasLoneSurrogate(l.value) ? null : `"${l.value}"`;
    case "boolean": return String(l.value);
    case "null": return "null";
    case "bigint": return "(intermediate value)";
  }
}
