/* An empty object literal whose own type does not fit its slot (#1313).
 *
 * `names(m ?? {})`, where `names` takes a `Record<string, unknown>` and `m` is
 * a `Record<string, string>`: the checker's contextual type of the literal is
 * the parameter's, but the value of the whole `??` has the left's type, which
 * a map of unknown values cannot enter. The literal has no member, and nothing
 * else holds it, so it is built as the map its slot wants instead. The whole
 * expression then enters the outer slot as `names(m)` does, judged by S125 as
 * any other such value.
 *
 * Maps only (an index signature and no declared member). A record with
 * optional members enters a map with its keys in its type's order (S041),
 * which is not always the object's, so such a program stays refused.
 *
 * TypeScript sources only. In JavaScript a refused statement is a stop where
 * it runs (stmts/dispatch.ts), but S125 refuses the whole build, so a program
 * that never reaches the statement would be lost. */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { orderNotedValue } from "../fresh-literal-keys.js";
import { unwrapTs } from "../island-views/freshness.js";
import type { Lowerer } from "../lowerer.js";

/** `value`, lowered from `node`, built anew as the map type `slot` (or as the
 * one map in a union `slot`), when it is an empty object literal. Null when it
 * is none, or when `slot` has no such map. */
export function emptyLiteralAs(L: Lowerer, node: ts.Node, value: IrExpr, slot: IrType): IrExpr | null {
  // (a literal that leaves out an optional `unknown` member has its key order noted)
  if (!L.writtenRecords.has(orderNotedValue(value) ?? value) || !ts.isExpression(node)) return null;
  const literal = unwrapTs(node);
  if (!ts.isObjectLiteralExpression(literal) || literal.properties.length > 0) return null;
  if (isJsSourceFile(literal.getSourceFile())) return null;
  // `value` is this literal's own, not one made from a part of `node`.
  const loc = locOf(literal);
  if (value.loc.start !== loc.start || value.loc.end !== loc.end) return null;
  const arms = slot.kind === "union" ? (L.unions.get(slot.unionId)?.arms ?? []) : [slot];
  const maps = arms.filter((arm) => isMap(L, arm));
  if (maps.length !== 1) return null;
  const written: IrExpr = { kind: "recordLit", fields: [], type: maps[0]!, loc: value.loc };
  L.writtenRecords.add(written);
  return L.coerceToExpected(written, slot);
}

/** Is `t` a record with an index signature and no declared member? */
function isMap(L: Lowerer, t: IrType): t is IrType & { kind: "record" } {
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  return shape !== undefined && !shape.tuple && shape.indexValue !== undefined && shape.fields.length === 0;
}
