/* The order a deep comparison, and an inspection of its operands, reads a
 * record's members in, where a read can run a getter (GH #884).
 *
 * Node reads in the object's own key order: `expected`'s for a comparison,
 * the operand's for an inspection. A record here doesn't carry its key order
 * (SEMANTICS.md S041), so the order is taken from the program: when every
 * record of a shape comes from object literals that spell the same keys in
 * the same order, that is the order of every value of it, and the reads are
 * put in it. Where any of that is open (literals that disagree, a copy, a
 * spread, an optional member, a value from JSON), the helpers keep the order
 * they were built with: the stored one for a comparison, the declared one
 * for an inspection. */
import { UNDEFINED_T, accessorSlotProp, type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { RecordSources } from "../across-records.js";
import type { Lowerer } from "../lowerer.js";
import { eachNode } from "../thenables/settle-points.js";

/** `stmts`, what a helper reads for `member`, as one statement that
 * settleMemberOrders can move. */
export function memberRead(L: Lowerer, member: string, stmts: IrStmt[], loc: SrcLoc): IrStmt {
  const read: IrStmt = { kind: "block", body: stmts, loc };
  L.memberReads.set(read, member);
  return read;
}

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

/** Puts the member reads of the program's comparison and inspection helpers
 * in key order, for each shape whose order the program shows. */
export function settleMemberOrders(L: Lowerer, functions: readonly IrFunction[]): void {
  const helpers = functions.flatMap((f) => {
    const t = f.params[0]?.type;
    return t?.kind === "record" && f.body.some((s) => L.memberReads.has(s)) ? [{ body: f.body, shapeId: t.shapeId }] : [];
  });
  if (helpers.length === 0) return;

  const literals = new Map<string, IrExpr[]>(helpers.map((h) => [h.shapeId, []]));
  const keyDeleted = new Set<string>();
  for (const f of functions) {
    eachNode(f.body, (n) => {
      const node = n as unknown as IrExpr | IrStmt;
      if (node.kind === "recordLit" && node.type.kind === "record") literals.get(node.type.shapeId)?.push(node);
      else if (node.kind === "recordKeyDelete" && node.obj.type.kind === "record") keyDeleted.add(node.obj.type.shapeId);
    });
  }
  let sources: RecordSources | null = null;
  for (const { body, shapeId } of helpers) {
    const shape = L.shapes.get(shapeId)!;
    if (keyDeleted.has(shapeId) || !keysAreFixed(L, shape)) continue;
    const order = spelledOrder(L, shape, literals.get(shapeId)!);
    if (order === null) continue;
    const reads = body.filter((s) => L.memberReads.has(s));
    const rank = (s: IrStmt): number => order.indexOf(L.memberReads.get(s)!);
    const sorted = [...reads].sort((x, y) => rank(x) - rank(y));
    if (sorted.every((s, i) => s === reads[i])) continue;
    sources ??= new RecordSources(L, functions);
    if (!sources.keepReferences(shapeId)) continue;
    // (The reads stand together: nothing in between depends on their order.)
    body.splice(body.indexOf(reads[0]!), reads.length, ...sorted);
  }
}
