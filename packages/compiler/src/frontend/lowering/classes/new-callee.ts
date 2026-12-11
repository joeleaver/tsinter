/* The callee shapes lowerNew (classes/new.ts) dispatches on: the narrowed
 * `new` expressions its per-form lowerers take. Each predicate is the
 * dispatcher's guard expression for that form. */
import * as ts from "../../ts7/adapter.js";

/** `new X(...)`: the callee is a plain identifier. */
export type NewOfIdentifier = ts.NewExpression & { readonly expression: ts.Identifier };

/** `new a.B(...)`: the callee is a property access with an identifier name. */
export type NewThroughMember = ts.NewExpression & {
  readonly expression: ts.PropertyAccessExpression & { readonly name: ts.Identifier };
};

export function isNewOfIdentifier(expr: ts.NewExpression): expr is NewOfIdentifier {
  return ts.isIdentifier(expr.expression);
}

export function isNewThroughMember(expr: ts.NewExpression): expr is NewThroughMember {
  return ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.name);
}
