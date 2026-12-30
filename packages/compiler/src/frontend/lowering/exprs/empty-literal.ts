/* An empty object literal whose own type does not fit its slot (#1313).
 *
 * `names(m ?? {})`, where `names` takes a `Record<string, unknown>` and `m` is
 * a `Record<string, string>`: the checker's contextual type of the literal is
 * the parameter's, but the value of the whole `??` has the left's type, which
 * a map of unknown values cannot enter. The literal has no member, and nothing
 * else holds it, so it is built as the type its slot wants instead. The whole
 * expression then enters the outer slot as `names(m)` does, judged by S125 as
 * any other such value.
 *
 * TypeScript sources only. In JavaScript a refused statement is a stop where
 * it runs (stmts/dispatch.ts), but S125 refuses the whole build, so a program
 * that never reaches the statement would be lost. */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { unwrapTs } from "../island-views/freshness.js";
import type { Lowerer } from "../lowerer.js";

/** `value`, lowered from `node`, built anew as a record of type `slot` (or as
 * the one record arm of a union `slot` it can be), when it is an empty object
 * literal. Null when it is none, or when `slot` has a member that may not be
 * left out. */
export function emptyLiteralAs(L: Lowerer, node: ts.Node, value: IrExpr, slot: IrType): IrExpr | null {
  if (value.kind !== "recordLit" || !L.writtenRecords.has(value) || !ts.isExpression(node)) return null;
  const literal = unwrapTs(node);
  if (!ts.isObjectLiteralExpression(literal) || literal.properties.length > 0) return null;
  if (isJsSourceFile(literal.getSourceFile())) return null;
  // `value` is this literal's own, not one made from a part of `node`.
  const loc = locOf(literal);
  if (value.loc.start !== loc.start || value.loc.end !== loc.end) return null;
  const arms = slot.kind === "union" ? (L.unions.get(slot.unionId)?.arms ?? []) : [slot];
  const built = arms.map((arm) => emptyRecord(L, arm, value.loc)).filter((e) => e !== null);
  return built.length === 1 ? L.coerceToExpected(built[0]!, slot) : null;
}

/** `{}` as a record of type `t`: every declared member is one that may be
 * undefined, and holds that. */
function emptyRecord(L: Lowerer, t: IrType, loc: IrExpr["loc"]): IrExpr | null {
  if (t.kind !== "record") return null;
  const shape = L.shapes.get(t.shapeId);
  if (shape === undefined || shape.tuple) return null;
  const fields: { name: string; value: IrExpr }[] = [];
  for (const f of shape.fields) {
    const absent = L.wrappedUndefined(f.type, loc);
    if (absent === null) return null;
    fields.push({ name: f.name, value: absent });
  }
  const written: IrExpr = { kind: "recordLit", fields, type: t, loc };
  L.writtenRecords.add(written);
  return written;
}
