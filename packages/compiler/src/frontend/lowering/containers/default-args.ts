/* Omitted and undefined arguments of container methods: an argument that is
 * statically undefined, and an optional argument lowered with its default. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrType } from "../../../ir/nodes.js";
import { droppableStatic } from "../exprs/operands.js";
import { type LibArgument, voidArgument } from "../thenables/void-argument.js";

/** `value` behind its parentheses and type assertions. */
function peelErasableWrappers(value: ts.Expression): ts.Expression {
  let expr = value;
  while (
    ts.isParenthesizedExpression(expr) ||
    ts.isAsExpression(expr) ||
    ts.isTypeAssertion(expr) ||
    ts.isSatisfiesExpression(expr)
  ) {
    expr = expr.expression;
  }
  return expr;
}

/** Lower an expression whose checker type is statically `undefined`/`void`.
 * Optional builtin arguments use this before their ordinary expected-type
 * coercion so every equivalent spelling (`undefined`, `void 0`, a typed
 * binding, or an effectful call returning undefined) selects the default.
 * An effectful `void e` is exact in this context: evaluate e, then produce
 * undefined, instead of hitting value-position void's general fence. */
export function lowerStaticallyUndefinedArg(L: Lowerer, node: ts.Expression): IrExpr | null {
  let expr = node;
  while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
  if (
    (L.typeOf(expr).flags &
      (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) ===
    0
  ) {
    return null;
  }
  // TypeScript erases `as`, angle-bracket assertions, and `satisfies`.
  // Peel them only for the void recognition: a non-void assertion still
  // lowers through the ordinary path below, preserving the checked-dynamic
  // cast discipline. Nested voids add no effects of their own, so the one
  // innermost operand carries the complete runtime evaluation.
  expr = peelErasableWrappers(expr);
  let sawVoid = false;
  while (ts.isVoidExpression(expr)) {
    sawVoid = true;
    expr = peelErasableWrappers(expr.expression);
  }
  if (sawVoid) {
    // The caller discards this token before producing the parameter
    // default, so the operand itself carries exactly the required effects;
    // no bare undefined value needs to enter the IR.
    return L.lowerExpr(expr);
  }
  return L.lowerExpr(node);
}

/** Preserve a statically-undefined argument's effects, then answer the
 * optional parameter's already-lowered default value. */
function defaultAfterUndefined(value: IrExpr, defaultValue: IrExpr): IrExpr {
  if (droppableStatic(value)) return defaultValue;
  return {
    kind: "seqExpr",
    stmts: [{ kind: "exprStmt", expr: value, loc: value.loc }],
    result: defaultValue,
    type: defaultValue.type,
    loc: value.loc,
  };
}

/** An optional argument of type `expected`, or `defaultValue` where it is
 * undefined. A void call's value is what the function returned, which the
 * method converts once every argument is evaluated (withArguments), unless a
 * `void` operator drops it. */
export function lowerOptionalDefaultArg(
  L: Lowerer,
  node: ts.Expression,
  expected: IrType,
  defaultValue: IrExpr,
): LibArgument {
  const undefinedArg = lowerStaticallyUndefinedArg(L, node);
  if (undefinedArg?.type.kind === "voidResult" && !ts.isVoidExpression(peelErasableWrappers(node))) {
    return voidArgument(L, undefinedArg, node, expected, defaultValue);
  }
  return { value: undefinedArg ? defaultAfterUndefined(undefinedArg, defaultValue) : L.lowerExprExpecting(node, expected) };
}
