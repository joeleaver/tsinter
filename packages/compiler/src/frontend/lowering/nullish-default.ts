/* `left ?? d` where the left's own type has no undefined, but the value may be
 * missing (SEMANTICS.md S119), and `d` has another type:
 *
 *   const g = <X,>(b: X[]) => { const v = b[0]; console.log(v ?? "none"); };
 *   g<number>([]);
 *
 * The body is compiled with X as number, so `v` is a plain number, and
 * `number | string` holds what the whole can be. (Without the type parameter
 * the checker gives the whole the type number, and the program is refused.)
 *
 * The default is kept where that changes nothing but the answer of a missing
 * left. So it is a literal, or a scalar variable of the same function: any
 * other expression would bring in code that was never compiled, and that can
 * be refused. And the `??` stands where its wider type is no matter: it enters
 * a slot, whose type is known (keep-default.ts keepDefault, for a left that is
 * no tuple), or it is only looked at (observedDefault). Everywhere else the
 * default is dropped as before. */
import * as ts from "../ts7/adapter.js";
import { type IrExpr, type IrType, isUnitType, typeEquals } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { bindOnce, droppableStatic, pureReemittable } from "./exprs/operands.js";
import { isUndefExpr, mayHoldSlotUndef } from "./exprs/undef-values.js";
import { inspectSupport } from "./inspect/support.js";
import { entersUnconverted } from "./keep-default.js";
import type { Lowerer } from "./lowerer.js";

const SCALARS: ReadonlySet<IrType["kind"]> = new Set(["f64", "bool", "string", "bigint"]);
const PRINTS: ReadonlySet<string> = new Set(["log", "info", "debug", "error", "warn"]);

/** `e` as a value of the union `t` it is an arm of; any other as it is. */
export const intoArm = (L: Lowerer, e: IrExpr, t: IrType): IrExpr =>
  !L.tupleArms.share && t.kind === "union" && !typeEquals(e.type, t) && entersUnconverted(L, e.type, t) ? L.coerceToExpected(e, t) : e;

/** The default of `lost`, a `??` that lowered to its left `expr`, kept as that
 * enters `slot`. Null where it can't be: `expr` enters alone. */
export function literalDefault(L: Lowerer, node: ts.Node, expr: IrExpr, slot: IrType, lost: ts.BinaryExpression): IrExpr | null {
  if (!mayHoldSlotUndef(expr)) return null;
  const dynamic = slot.kind === "dyn" || slot.kind === "jsval";
  // (Held in a local, a list or record can be converted another way.)
  if (!SCALARS.has(expr.type.kind) && !pureReemittable(expr) && !entersUnconverted(L, expr.type, slot)) return null;
  const value = plainScalar(L, lost.right);
  if (value === null || !(dynamic || entersUnconverted(L, value.type, slot))) return null;
  // Its read can be `expr` itself, which must not come here again.
  L.lostDefaults.delete(expr);
  try {
    return withDefault(lost, L, expr, slot, L.coerceInto(lost.right, value, slot), (read) => L.coerceInto(node, read, slot));
  } finally {
    L.lostDefaults.set(expr, lost);
  }
}

/** `left ?? default` of the type `mapped`, where it is only looked at and that
 * answers as well for the wider type as for the left's; else null. A type
 * parameter bound to a union has no wider type (`mapped` is null): the default
 * can be one of its arms. */
export function observedDefault(L: Lowerer, expr: ts.BinaryExpression, left: IrExpr, mapped: IrType | null): IrExpr | null {
  const whole = mapped ?? left.type;
  if (whole.kind !== "union" || L.tupleArms.share || !mayHoldSlotUndef(left) || !entersUnconverted(L, left.type, whole)) return null;
  if (!isObserved(L, expr, left.type, whole)) return null;
  const value = plainScalar(L, expr.right);
  if (value === null || !entersUnconverted(L, value.type, whole)) return null;
  return withDefault(expr, L, left, whole, L.coerceToExpected(value, whole), (read) => L.coerceToExpected(read, whole));
}

function withDefault(node: ts.Node, L: Lowerer, left: IrExpr, type: IrType, then: IrExpr, there: (read: IrExpr) => IrExpr): IrExpr {
  const loc = locOf(node);
  return bindOnce(L, left, loc, (read) => ({ kind: "ternary", cond: isUndefExpr(read, false, loc), then, else_: there(read), type, loc }));
}

/** Is `node` printed, made text, asked for its typeof, compared with null, or
 * a condition? */
function isObserved(L: Lowerer, node: ts.Expression, left: IrType, whole: IrType): boolean {
  let x: ts.Node = node;
  while (ts.isParenthesizedExpression(x.parent)) x = x.parent;
  const at = x.parent;
  if (ts.isTypeOfExpression(at)) return true;
  if (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression) && L.stdlibGlobalMember(at.expression, "console") !== null) {
    return isPrinted(L, at, x, at.expression.name.text, whole);
  }
  if (ts.isBinaryExpression(at)) {
    const op = at.operatorToken.kind;
    return at.left === x && at.right.kind === ts.SyntaxKind.NullKeyword && (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken);
  }
  const scalar = SCALARS.has(left.kind);
  if (ts.isTemplateSpan(at)) return scalar && !ts.isTaggedTemplateExpression(at.parent.parent);
  if (ts.isCallExpression(at)) {
    const to = at.expression;
    return scalar && at.arguments.length === 1 && (L.isStdlibGlobal(to, "String") || (ts.isPropertyAccessExpression(to) && L.stdlibGlobalMember(to, "JSON") === "stringify"));
  }
  if (!scalar && left.kind !== "array" && left.kind !== "record" && left.kind !== "object") return false;
  if (ts.isPrefixUnaryExpression(at)) return at.operator === ts.SyntaxKind.ExclamationToken;
  return (ts.isIfStatement(at) && at.expression === x) || (ts.isConditionalExpression(at) && at.condition === x);
}

/** Does the console's `method` print its argument `x` as it stands? For a
 * `%d` in a format before it, the type of `x` matters. */
function isPrinted(L: Lowerer, call: ts.CallExpression, x: ts.Node, method: string, whole: IrType): boolean {
  if (!PRINTS.has(method) || call.arguments.some(ts.isSpreadElement)) return false;
  return (call.arguments[0] === x || isNoFormat(L, call.arguments[0]!)) && inspectSupport(L, whole, new Set(), { recursive: false }) === null;
}

/** Is `e`, whatever its value, no string with a `%` in it? */
function isNoFormat(L: Lowerer, e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e)) return isNoFormat(L, e.expression);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return !e.text.includes("%");
  if (ts.isTemplateExpression(e)) return !e.head.text.includes("%") && e.templateSpans.every((s) => !s.literal.text.includes("%") && isNoFormat(L, s.expression));
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return isNoFormat(L, e.left) && isNoFormat(L, e.right);
  const t = ts.isTypeOfExpression(e) ? null : L.mapTypeOf(L.typeOf(e));
  return ts.isTypeOfExpression(e) || (t !== null && (t.kind === "f64" || t.kind === "bool" || t.kind === "bigint" || isUnitType(t)));
}

/** The default `e`, lowered, where it is a literal, or a scalar variable of
 * the function it stands in, declared before it; else null. */
function plainScalar(L: Lowerer, e: ts.Expression): IrExpr | null {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x)) x = x.expression;
  const digits = ts.isPrefixUnaryExpression(x) && x.operator === ts.SyntaxKind.MinusToken ? x.operand : x;
  const literal = ts.isNumericLiteral(digits) || ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x) ||
    x.kind === ts.SyntaxKind.NullKeyword || x.kind === ts.SyntaxKind.TrueKeyword || x.kind === ts.SyntaxKind.FalseKeyword;
  if (!literal && !(ts.isIdentifier(x) && isOwnVariable(L, x))) return null;
  const value = L.lowerExpr(x);
  return (literal || value.kind === "varRef") && droppableStatic(value) && (isUnitType(value.type) || SCALARS.has(value.type.kind)) ? value : null;
}

function isOwnVariable(L: Lowerer, x: ts.Identifier): boolean {
  const symbol = L.peekValueSymbol(x);
  const [decl, ...others] = symbol === null ? [] : L.checker.declarationsOf(symbol);
  if (decl === undefined || others.length > 0 || !(ts.isVariableDeclaration(decl) || ts.isParameter(decl)) || !ts.isIdentifier(decl.name)) return false;
  const home = functionOf(x);
  return home !== null && functionOf(decl) === home && decl.end <= x.pos;
}

function functionOf(node: ts.Node): ts.Node | null {
  let at: ts.Node | undefined = node.parent;
  while (at !== undefined && !ts.isFunctionLike(at)) at = at.parent;
  return at ?? null;
}
