/* Every key order a record shape was mapped with (GH #1047).
 *
 * Types with the same members share one shape, whose records list their keys
 * in the order of the type mapped first (SEMANTICS.md S041). Which type that
 * is depends on everything that maps a type, so in a build where a rule adds
 * mappings (stmts/written-lets.ts) no record's keys may follow from it. The
 * registry of such a build keeps, beside the first order, every other one:
 * lowering/record-order/any-order.ts then lets each record of a shape with
 * two answer its own. A shape is entered whenever it is mapped or interned,
 * found in the registry or not, so no order is lost to a type that came
 * before. Any other build has no KeyOrders at all. */
import { type IrRecordShape, isArrayIndexKey } from "../../ir/nodes.js";

/** Who builds the records of a type: the program, each in an order of its
 * own, or the library or the compiler, all in the order of the type. */
export type BuiltBy = "program" | "library";

type OrderParts = Pick<IrRecordShape, "fields"> & { declaredOrder?: string[] | undefined; memberOrder?: string[] | undefined };

/** The keys of a record with these members, in the order it prints them. */
export function keyOrderOf({ fields, declaredOrder, memberOrder }: OrderParts): string[] {
  const hidden = new Set(fields.filter((f) => f.internal === true).map((f) => f.name));
  const names = (memberOrder ?? declaredOrder ?? fields.map((f) => f.name)).filter((n) => !hidden.has(n));
  const ints = names.filter(isArrayIndexKey).sort((a, b) => Number(a) - Number(b));
  return [...ints, ...names.filter((n) => !isArrayIndexKey(n))];
}

export class KeyOrders {
  /** Shape id → its orders (as JSON) → who builds in them. */
  private readonly byShape = new Map<string, Map<string, Set<BuiltBy>>>();
  /** The shapes of mapped types over literal keys (GH #235), whose order is
   * not that of any record. */
  private readonly unordered = new Set<string>();

  note(id: string, parts: OrderParts, by: BuiltBy, literalKeys: boolean): void {
    let orders = this.byShape.get(id);
    if (orders === undefined) this.byShape.set(id, (orders = new Map()));
    const key = JSON.stringify(keyOrderOf(parts));
    const known = orders.get(key);
    if (known === undefined) orders.set(key, new Set([by]));
    else known.add(by);
    if (literalKeys) this.unordered.add(id);
  }

  /** Does which type came first decide the order of the shape's records? */
  contested(id: string): boolean {
    return this.unordered.has(id) || (this.byShape.get(id)?.size ?? 0) > 1;
  }

  /** The orders the library builds records of the shape in. */
  library(id: string): string[][] {
    return [...(this.byShape.get(id) ?? [])].filter(([, by]) => by.has("library")).map(([order]) => JSON.parse(order) as string[]);
  }

  /** ShapeRegistry.adopt: the orders of the shapes adopted. */
  adopt(from: KeyOrders): void {
    for (const [id, orders] of from.byShape) this.byShape.set(id, new Map([...orders].map(([order, by]) => [order, new Set(by)])));
    for (const id of from.unordered) this.unordered.add(id);
  }
}
