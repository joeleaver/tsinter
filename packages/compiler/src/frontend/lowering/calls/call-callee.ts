/* The callee shapes lowerCallInner (calls/call-inner.ts) dispatches on: the
 * narrowed calls its per-form lowerers take. Each predicate is the
 * dispatcher's guard expression for that form. */
import * as ts from "../../ts7/adapter.js";

/** `f(...)`: the callee is a plain identifier. */
export type CallOfIdentifier = ts.CallExpression & { readonly expression: ts.Identifier };

/** `recv.m(...)`: the callee is a property access. */
export type CallThroughMember = ts.CallExpression & { readonly expression: ts.PropertyAccessExpression };

export function isCallOfIdentifier(expr: ts.CallExpression): expr is CallOfIdentifier {
  return ts.isIdentifier(expr.expression);
}

export function isCallThroughMember(expr: ts.CallExpression): expr is CallThroughMember {
  return ts.isPropertyAccessExpression(expr.expression);
}
