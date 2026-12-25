/* The own-key order Node gives an object literal with spread members, when
 * it is known at compile time (spreadLiteralKeyOrder).
 *
 * The field-by-field desugar (object-literal-spread.ts) lists a spread's
 * fields in its source shape's CANONICAL (name-sorted) order and an
 * override where it is written, so a static record literal's field list is
 * evaluation order, not key order. A static record never needed more: it
 * renders its shape's key order (record-order/). A literal that crosses
 * into an `any` slot as a fresh object (island-views/view-of.ts) builds
 * Node's object member by member, so it needs the order Node creates the
 * keys in. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { esOwnKeyOrder } from "../../types/type-queries.js";
import { locOf } from "../../program.js";
import { orderedShape } from "../record-order/shape.js";
import { noteUndecided } from "../record-order/undecided.js";
import { literalComputedKey, propNameText } from "./object-literal-keys.js";
import { conditionalSpreadOf } from "./object-literal-members.js";

/** Node's own-key order for `expr`, a literal with at least one spread
 * member, or null when it is a runtime fact: each spread copies its
 * source's own keys in the source's order, and each key keeps the position
 * where it was first created (a later contributor overwrites the value
 * only). Known only when every spread's source is a plain record whose
 * keys are its shape's order with all of them present (no optional field,
 * no stored order: orderedShape is null), and every other member has a
 * static name. */
export function spreadLiteralKeyOrder(L: Lowerer, expr: ts.ObjectLiteralExpression): string[] | null {
  const order: string[] = [];
  const add = (n: string): void => {
    if (!order.includes(n)) order.push(n);
  };
  for (const p of expr.properties) {
    if (ts.isSpreadAssignment(p)) {
      if (conditionalSpreadOf(p.expression)) return null;
      const t = L.mapTypeOf(L.typeOf(p.expression));
      if (t?.kind !== "record") return null;
      const shape = L.shapes.get(t.shapeId);
      if (!shape || shape.tuple === true || shape.indexValue !== undefined || t.shapeId.startsWith("%")) return null;
      if (shape.fields.some((f) => f.optional === true) || orderedShape(L, t.shapeId) !== null) return null;
      noteUndecided(L, t.shapeId, null, locOf(expr));
      for (const n of shape.declaredOrder ?? shape.fields.filter((f) => f.internal !== true).map((f) => f.name)) add(n);
      continue;
    }
    if (ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) return null;
    const name = p.name;
    if (
      name === undefined ||
      !(ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) ||
        (ts.isComputedPropertyName(name) && literalComputedKey(L, name) !== null))
    ) {
      return null;
    }
    add(propNameText(L, name));
  }
  return esOwnKeyOrder(order);
}
