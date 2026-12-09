/* `as const` assertions: the type node, whether a node sits under one, and
 * const-asserted empty-array properties. */
import * as ts from "../ts7/adapter.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";

/** `Partial<T>` / `Readonly<T>` where T is a STILL-GENERIC type parameter —
 * the one mapped-type spelling a monomorphized body can contain that the
 * checker cannot resolve for us (`keyof T` is unknown inside the body, so
 * getPropertiesOfType returns nothing). The lowerer's binding can: Readonly
 * maps exactly like T (writes are tsc errors, trusted), and Partial arms
 * every field of T's record with undefined — precisely what the longhand
 * optional spelling produces, so the result interns to the same shape as
 * the concrete `Partial<Config>` at the call boundary. Other utility
 * aliases (Pick, Omit, Record, Required) need literal KEYS or the
 * optional/required distinction, which IR types deliberately do not carry
 * (`{a?: string}` and `{a: string | undefined}` are ONE shape) — those stay
 * unmapped inside generic bodies; their concrete uses resolve structurally
 * through mapRecordType. */
/** `Awaited<T>` where T is a STILL-GENERIC type parameter, resolved against
 * the lowerer's binding: promise kinds unwrap recursively (the alias's own
 * recursion), everything else is already its awaited self — including
 * jsval (the engine's await handles thenables natively). Null off the
 * shape (not the lib's Awaited over a bound parameter). */
/** True for a TypeNode spelling the `const` assertion (`e as const`). */
export function isConstAssertionTypeNode(t: ts.TypeNode): boolean {
  return (
    t.kind === ts.SyntaxKind.TypeReference &&
    ts.isIdentifier((t as ts.TypeReferenceNode).typeName) &&
    ((t as ts.TypeReferenceNode).typeName as ts.Identifier).text === "const"
  );
}

/** True when `n` sits inside a const assertion with only literal
 * structure between (object/array literals, property assignments,
 * parens) — the positions `as const` makes deeply readonly. */
export function underConstAssertion(n: ts.Node): boolean {
  for (let cur: ts.Node = n; cur !== undefined && !ts.isSourceFile(cur); cur = cur.parent) {
    if (ts.isAsExpression(cur)) return isConstAssertionTypeNode(cur.type);
    if (
      !ts.isPropertyAssignment(cur) &&
      !ts.isObjectLiteralExpression(cur) &&
      !ts.isArrayLiteralExpression(cur) &&
      !ts.isParenthesizedExpression(cur)
    ) {
      return false;
    }
  }
  return false;
}

/** The `aliases: []`-under-`as const` shape (see the member walk's tsgo
 * panic repair): a property symbol declared by a property assignment whose
 * initializer is an EMPTY array literal inside a const assertion — its
 * type is provably `readonly []`, whatever the panicked query answered. */
export function constAssertedEmptyArrayProp(p: ts.Symbol, ctx: TypeMapperCtx): boolean {
  const d = ctx.checker.valueDeclarationOf(p);
  if (d === undefined || !ts.isPropertyAssignment(d)) return false;
  const init = d.initializer;
  // `a: [] as const` pins the field type by itself, wherever the literal sits.
  if (ts.isAsExpression(init) && isConstAssertionTypeNode(init.type)) {
    return ts.isArrayLiteralExpression(init.expression) && init.expression.elements.length === 0;
  }
  if (!ts.isArrayLiteralExpression(init) || init.elements.length > 0) return false;
  return underConstAssertion(d);
}
