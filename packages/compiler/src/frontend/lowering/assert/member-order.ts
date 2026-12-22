/* The order a deep comparison, and an inspection of its operands, reads a
 * record's members in, where a read can run a getter (GH #884).
 *
 * Node reads in the object's own key order: `expected`'s for a comparison,
 * the operand's for an inspection. A record here doesn't carry its key order
 * (SEMANTICS.md S041), so the order is taken from the program: when every
 * record of a shape comes from object literals that spell the same keys in
 * the same order, that is the order of every value of it. Where any of that
 * is open (literals that disagree, a copy, a spread, an optional member, a
 * value from JSON), there is no such order: a comparison then reads in the
 * stored one, an inspection in the declared one. */
import { UNDEFINED_T, accessorSlotProp, type IrExpr, type IrFunction, type IrRecordShape, type IrStmt } from "../../../ir/nodes.js";
import { RecordSources } from "../across-records.js";
import type { Lowerer } from "../lowerer.js";
import { eachNode } from "../thenables/settle-points.js";

/** The key order of every record of a shape, by shape id. */
export type KeyOrders = ReadonlyMap<string, readonly string[]>;

/** Whether every record of the shape has the same keys for life: none that
 * can be left out, deleted or added. */
function keysAreFixed(L: Lowerer, shape: IrRecordShape): boolean {
  return shape.tuple !== true && shape.indexValue === undefined && !L.keysLeftOut.has(shape.id) && shape.fields.every((f) =>
    f.optional !== true && f.internal !== true && f.type.kind !== "dyn" && f.type.kind !== "jsval" &&
    !(f.type.kind === "union" && L.armTag(f.type.unionId, UNDEFINED_T) >= 0));
}

/** The key order the program's literals of the shape agree on, or null.
 * (Whether they are the only source of its records is RecordSources'.) */
function spelledOrder(L: Lowerer, shape: IrRecordShape, literals: readonly IrExpr[]): readonly string[] | null {
  const members = new Set(shape.fields.map((f) => accessorSlotProp(f.name)?.prop ?? f.name));
  const orders = literals.map((lit) => L.writtenRecords.get(lit) ?? null);
  const first = orders[0] ?? null;
  if (first === null || first.length !== members.size || !first.every((k) => members.has(k))) return null;
  return orders.every((o) => o !== null && o.length === first.length && o.every((k, i) => k === first[i])) ? first : null;
}

/** The order of each of the shapes whose order the program shows. */
export function keyOrders(L: Lowerer, functions: readonly IrFunction[], shapeIds: ReadonlySet<string>): KeyOrders {
  const literals = new Map<string, IrExpr[]>([...shapeIds].map((id) => [id, []]));
  const keyDeleted = new Set<string>();
  for (const f of functions) {
    eachNode(f.body, (n) => {
      const node = n as unknown as IrExpr | IrStmt;
      if (node.kind === "recordLit" && node.type.kind === "record") literals.get(node.type.shapeId)?.push(node);
      else if (node.kind === "recordKeyDelete" && node.obj.type.kind === "record") keyDeleted.add(node.obj.type.shapeId);
    });
  }
  const orders = new Map<string, readonly string[]>();
  let sources: RecordSources | null = null;
  for (const [shapeId, lits] of literals) {
    const shape = L.shapes.get(shapeId);
    if (shape === undefined || keyDeleted.has(shapeId) || !keysAreFixed(L, shape)) continue;
    const order = spelledOrder(L, shape, lits);
    if (order === null) continue;
    sources ??= new RecordSources(L, functions);
    if (sources.keepReferences(shapeId)) orders.set(shapeId, order);
  }
  return orders;
}
