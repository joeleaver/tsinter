/* The values of the generic functions an `any` slot and a typed slot both
 * hold (GH #870, calls/generic-any-value.ts sameFunctionValue): for each,
 * the closure every typed one is an adapter of. A box over a typed function
 * asks whether it holds one (class-func-box.ts). */
import type { IrExpr } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";

/** The twins' values a pass has made, by instance, and who asks for them. */
export interface GenericTwinValues {
  readonly values: Map<string, IrExpr>;
  readonly readers: ((value: IrExpr) => void)[];
}

/** `value`, the closure over instance `name`, is a twin's. */
export function noteGenericTwinValue(L: Lowerer, name: string, value: IrExpr): void {
  const { values, readers } = L.genericTwinValues;
  if (values.has(name)) return;
  values.set(name, value);
  for (const read of readers) read(value);
}

/** Runs `read` over every twin's value: those made, and each one made later
 * in this pass (a box is often built before the typed slot is lowered). */
export function onGenericTwinValue(L: Lowerer, read: (value: IrExpr) => void): void {
  L.genericTwinValues.readers.push(read);
  for (const value of L.genericTwinValues.values.values()) read(value);
}
