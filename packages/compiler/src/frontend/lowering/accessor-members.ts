/* The enumeration surfaces of a record carrying get/set accessors
 * (accessorSlotProp), dual members (types/dual-members.ts) included: its
 * own keys are its members in member order, every one always present (an
 * accessor is an own property whatever it holds; a dual member's data
 * field is never optional). */
import { type IrRecordShape, accessorSlotProp } from "../../ir/nodes.js";

/** The own keys of an accessor-carrying shape, in member order
 * (SEMANTICS.md S041's declared-order stance). */
export function accessorMemberOrder(shape: IrRecordShape): string[] {
  const order = shape.memberOrder ?? shape.declaredOrder ?? shape.fields.map((f) => f.name);
  const internal = new Set(shape.fields.filter((f) => f.internal === true).map((f) => f.name));
  return order.filter((name) => accessorSlotProp(name) === null && !internal.has(name));
}

/** Why the key surfaces (keys, for-in, JSON, inspect) of an
 * accessor-carrying shape have no lowering, or null. */
export function accessorEnumBlocker(shape: IrRecordShape): string | null {
  if (shape.indexValue !== undefined) return "records carrying both get/set accessors and an index signature";
  if (shape.fields.some((f) => f.optional === true && accessorSlotProp(f.name) === null)) {
    return "records carrying get/set accessors and an optional member";
  }
  return null;
}
