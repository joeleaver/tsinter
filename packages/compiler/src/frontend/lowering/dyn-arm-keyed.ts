/* Unit U2 (dyn-arm.ts): a typed array or tuple read with a key on the
 * dynamic arm (`now.scope[f.comp]`, `scope: boolean[]`, the key `any`).
 *
 * Node reads `a[k]` with ToPropertyKey(k): a key naming an index reads the
 * element (undefined past the end), and any other key reads that property
 * off the array (`length`, an expando). Which one a dynamic key names is
 * known only at run time, so the read is the dynamic one: the array enters
 * dynamic code as its live view (SEMANTICS.md S115 (a)) and the keyed read
 * runs there (exprs/element-access.ts islandElementRead). The result is
 * the dynamic value — whatever the key named — so the read itself is on
 * the arm (dyn-arm-rooted.ts armRooted: `typeOf` answers `any`), and a
 * typed use of it is the ordinary checked exit at that leaf. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { PoisonError } from "./lower-errors.js";
import { armRooted } from "./dyn-arm-rooted.js";

/** Is `node` a read of a typed array or tuple (a receiver not itself on
 * the arm) whose key is on the dynamic arm? */
export function armKeyedRead(L: Lowerer, node: ts.ElementAccessExpression): boolean {
  if (!L.dynArmActive || !armRooted(L, node.argumentExpression) || armRooted(L, node.expression)) return false;
  try {
    const t = L.mapTypeOf(L.typeOf(node.expression));
    if (t === null) return false;
    return t.kind === "array" || (t.kind === "record" && L.shapes.get(t.shapeId)?.tuple === true);
  } catch (e) {
    if (e instanceof PoisonError) return false;
    throw e;
  }
}
