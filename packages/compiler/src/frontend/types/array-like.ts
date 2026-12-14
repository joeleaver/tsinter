/* The standard library's `ArrayLike<T>` on the one-world lanes (Playweft's
 * `PwMeshParts`, whose members are `ArrayLike<number>`).
 *
 * `ArrayLike<T>` is `{ readonly length: number; readonly [n: number]: T }`:
 * arrays, typed arrays, strings and `{ length }` objects all fit, and the
 * callee holds the caller's own object (Node shares it). No static shape
 * holds all of those, so the type is the dynamic value: an array or typed
 * array enters as its live view (SEMANTICS.md S115 (a)), `.length` and
 * `[i]` are dynamic reads whose results cross into the declared types at
 * the use, and `x as ArrayLike<T>` is the same value. A parameter, local
 * or result maps to jsval (map-type-stdlib.ts); a record field, index
 * value or array element keeps the dyn slot an `unknown` member keeps
 * (node-options.ts slotOfMember), so the record around it stays a static
 * shape. A user's own `interface ArrayLike` maps as itself. */
import * as ts from "../ts7/adapter.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";

/** Is `t` the standard library's own `ArrayLike<T>` (an alias of it
 * included: the type's symbol is the lib interface either way)? */
export function isLibArrayLikeType(t: ts.Type, ctx: TypeMapperCtx): boolean {
  const sym = t.getSymbol();
  if (sym === undefined || sym.name !== "ArrayLike") return false;
  return ctx.checker.declarationsOf(sym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()));
}

/** Is a member type `ArrayLike<T>`, alone or with `undefined`/`null` arms
 * (an optional member's `ArrayLike<number> | undefined`)? The dyn slot
 * holds those values too. */
export function isArrayLikeMemberType(t: ts.Type, ctx: TypeMapperCtx): boolean {
  if (!t.isUnionType()) return isLibArrayLikeType(t, ctx);
  let some = false;
  for (const arm of t.getTypes()) {
    if ((arm.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0) continue;
    if (!isLibArrayLikeType(arm, ctx)) return false;
    some = true;
  }
  return some;
}
