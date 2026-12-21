/* `for (const v of x)` where `x` is a union of arrays (exprs/
 * array-union.ts): a live walk (live-walk.ts) of the array `x` held at loop
 * entry. A body that replaces `x` does not change what is walked; one that
 * grows or shrinks that array does, as in Node. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { arrayUnionGet, arrayUnionLength, arrayUnionOf, nullishGuards } from "../exprs/array-union.js";
import { notIterableThrow } from "./for-of.js";
import { liveWalkPlaceholder } from "./live-walk.js";

/** The placeholder iterable for `iterable`, or null when it is no union
 * of arrays. */
export function arrayUnionIterable(L: Lowerer, stmt: ts.ForOfStatement, iterable: IrExpr): IrExpr | null {
  const au = arrayUnionOf(L, iterable.type);
  if (au === null) return null;
  const loc = locOf(stmt.expression);
  return liveWalkPlaceholder({
    source: iterable,
    // A head V8 names reads the same for null and undefined; one it
    // describes says which ("object null is not iterable …").
    check: (u): IrStmt[] => nullishGuards(L, u, au.type.unionId, loc, (unit) => notIterableThrow(stmt.expression, loc, unit)),
    length: (u) => arrayUnionLength(L, au, u, loc),
    readAt: (u, i) => arrayUnionGet(L, au, u, i, loc),
  }, au.elem, loc);
}
