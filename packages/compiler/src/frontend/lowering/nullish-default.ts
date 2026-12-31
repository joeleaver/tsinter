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
 * The default is code that was never compiled, and can be refused. So the first
 * lowering drops it, as before there was this file, and notes where. Where it
 * found a place that can keep its default, the round is lowered once more with
 * all of these kept (correct-lowering.ts, which says when that one is used).
 *
 * WHICH PLACES CAN is settled by the place alone, before the second lowering:
 *  - the `??` enters a slot whose type is known, a union or a dynamic one
 *    (keep-default.ts keepDefault). The left enters it by the very conversion
 *    it had, and the default by its own, so a value that is there goes the way
 *    it went;
 *  - or it is only looked at (isObserved): printed, made text, asked for its
 *    typeof, compared with null, a condition.
 * Everywhere else the wider type would meet code that was compiled for the
 * left's, and be refused, or stop the program at run time: under a cast or a
 * `!`, a unary operator, `&&`, `==`, a spread, a member read, a `%d` or a format
 * that is only known at run time. There the default stays dropped. So it does
 * where the default itself is refused, or has a type the place does not take.
 * That is still a silent wrong answer where the left is missing;
 * LowerResult.droppedDefaults names each such place, and why. */
import * as ts from "../ts7/adapter.js";
import { type IrExpr, type IrType, isUnitType, typeEquals } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { bindOnce, pureReemittable } from "./exprs/operands.js";
import { probeLower } from "./exprs/probes.js";
import { isUndefExpr, mayHoldSlotUndef } from "./exprs/undef-values.js";
import { inspectSupport } from "./inspect/support.js";
import { entersUnconverted } from "./keep-default.js";
import type { Lowerer } from "./lowerer.js";

/** A `??` that lost its default though its left may be missing. */
export interface DroppedDefault {
  /** File and offset. */
  readonly place: string;
  readonly why: string;
  /** Would another lowering keep it? */
  readonly curable: boolean;
}

/** The dropped defaults of one pass, by the value that stands for the `??`. */
export type DroppedDefaults = Map<IrExpr, DroppedDefault>;

const SCALARS: ReadonlySet<IrType["kind"]> = new Set(["f64", "bool", "string", "bigint"]);
const PRINTS: ReadonlySet<string> = new Set(["log", "info", "debug", "error", "warn"]);
const isDynamic = (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval";

/** `node`, a `??`, is lowered to its `left` alone. */
export function noteDropped(L: Lowerer, node: ts.BinaryExpression, left: IrExpr, why = "its place does not take the wider type", curable = false): void {
  if (!mayHoldSlotUndef(left)) return;
  const { file, start } = locOf(node);
  L.droppedDefaults.set(left, { place: `${file}:${start}`, why, curable });
}

/** The default of `lost`, a `??` that lowered to its left `expr`, kept as that
 * enters `slot`. Null where it isn't: `expr` enters alone. */
export function defaultInSlot(L: Lowerer, node: ts.Node, expr: IrExpr, slot: IrType, lost: ts.BinaryExpression): IrExpr | null {
  if (!mayHoldSlotUndef(expr) || (slot.kind !== "union" && !isDynamic(slot))) return null;
  // (Held in a local, a list or record can be converted another way.)
  if (!SCALARS.has(expr.type.kind) && !pureReemittable(expr) && !entersUnconverted(L, expr.type, slot)) return null;
  if (!mayKeep(L, lost, expr)) return null;
  // Its read can be `expr` itself, which must not come here again.
  L.lostDefaults.delete(expr);
  try {
    return withDefault(L, lost, expr, slot, (read) => L.coerceInto(node, read, slot));
  } finally {
    L.lostDefaults.set(expr, lost);
  }
}

/** `left ?? default` of the type `mapped`, where it is only looked at; else
 * null. A type parameter bound to a union has no wider type (`mapped` is null):
 * the default can be one of its arms. */
export function observedDefault(L: Lowerer, expr: ts.BinaryExpression, left: IrExpr, mapped: IrType | null): IrExpr | null {
  const whole = mapped ?? left.type;
  if (L.tupleArms.share || !mayHoldSlotUndef(left) || !isObserved(L, expr, left.type)) return null;
  if (isDynamic(whole) ? !SCALARS.has(left.type.kind) : whole.kind !== "union" || !entersUnconverted(L, left.type, whole)) return null;
  if (!mayKeep(L, expr, left)) return null;
  if (!isPlainlyPrinted(L, expr, whole)) return null;
  return withDefault(L, expr, left, whole, (read) => L.coerceToExpected(read, whole));
}

/** Does this lowering keep such defaults? One that does not notes that another
 * would. */
function mayKeep(L: Lowerer, node: ts.BinaryExpression, left: IrExpr): boolean {
  if (!L.wideDefaults) noteDropped(L, node, left, "no lowering that keeps it was tried", true);
  return L.wideDefaults;
}

/** The kept form of `node`, of the type `type`; null where that takes no
 * default like this one. */
function withDefault(L: Lowerer, node: ts.BinaryExpression, left: IrExpr, type: IrType, there: (read: IrExpr) => IrExpr): IrExpr | null {
  const loc = locOf(node);
  const then = probeLower(L, node.right, () => {
    const value = L.lowerExprExpecting(node.right, type);
    return isDynamic(type) || entersUnconverted(L, value.type, type) ? L.coerceInto(node.right, value, type) : value;
  });
  if (then === null || !typeEquals(then.type, type)) {
    noteDropped(L, node, left, then === null ? "the default is refused" : "its place does not take the default");
    return null;
  }
  const kept = bindOnce(L, left, loc, (read) => ({ kind: "ternary", cond: isUndefExpr(read, false, loc), then, else_: there(read), type, loc }));
  L.droppedDefaults.delete(left);
  return kept;
}

/** Where `node` stands: the outermost expression that has its value, and what
 * that is a part of. */
function standsIn(node: ts.Expression): { x: ts.Node; at: ts.Node } {
  let x: ts.Node = node;
  for (;;) {
    const at = x.parent;
    const last = ts.isBinaryExpression(at) && at.right === x && at.operatorToken.kind === ts.SyntaxKind.CommaToken;
    if (!ts.isParenthesizedExpression(at) && !last) return { x, at };
    x = at;
  }
}

/** Is `node` printed, made text, asked for its typeof, compared with null, or
 * a condition? Told by the syntax and the checker only. */
function isObserved(L: Lowerer, node: ts.Expression, left: IrType): boolean {
  const { x, at } = standsIn(node);
  if (ts.isTypeOfExpression(at)) return true;
  if (printedBy(L, x, at) !== null) return true;
  const scalar = SCALARS.has(left.kind);
  if (ts.isBinaryExpression(at)) {
    const op = at.operatorToken.kind;
    if (op === ts.SyntaxKind.PlusToken) return scalar && isText(L, at.left === x ? at.right : at.left);
    return at.left === x && at.right.kind === ts.SyntaxKind.NullKeyword && (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken);
  }
  if (ts.isTemplateSpan(at)) return scalar && !ts.isTaggedTemplateExpression(at.parent.parent);
  if (ts.isCallExpression(at)) {
    const to = at.expression;
    return scalar && at.arguments.length === 1 && at.arguments[0] === x &&
      (L.isStdlibGlobal(to, "String") || (ts.isPropertyAccessExpression(to) && L.stdlibGlobalMember(to, "JSON") === "stringify"));
  }
  if (!scalar && left.kind !== "array" && left.kind !== "record" && left.kind !== "object") return false;
  if (ts.isPrefixUnaryExpression(at)) return at.operator === ts.SyntaxKind.ExclamationToken;
  return (ts.isIfStatement(at) && at.expression === x) || (ts.isConditionalExpression(at) && at.condition === x);
}

const isText = (L: Lowerer, e: ts.Expression): boolean => (L.typeOf(e).flags & ts.TypeFlags.StringLike) !== 0;

/** The call at `at` of a console method that prints its argument `x`, or null. */
function printedBy(L: Lowerer, x: ts.Node, at: ts.Node): ts.CallExpression | null {
  if (!ts.isCallExpression(at) || !ts.isPropertyAccessExpression(at.expression) || at.expression === x) return null;
  if (L.stdlibGlobalMember(at.expression, "console") === null || !PRINTS.has(at.expression.name.text)) return null;
  return at.arguments.some(ts.isSpreadElement) ? null : at;
}

/** Where `node` is printed: does it print as it stands, with no format before
 * it that could have a `%d` for it, and can a value of `whole` be printed? */
function isPlainlyPrinted(L: Lowerer, node: ts.Expression, whole: IrType): boolean {
  const { x, at } = standsIn(node);
  const call = printedBy(L, x, at);
  if (call === null) return true;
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
