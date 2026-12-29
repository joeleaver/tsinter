/* Where a lowering notes the pairs of record types that types/opened-types.ts
 * can open: each at the stop, or the refusal, that opening may remove. */
import type { IrType, SrcLoc } from "../../ir/nodes.js";
import { completeTypes } from "../types/known-optional.js";
import type { Lowerer } from "./lowerer.js";

/** Notes that a value of type `a` does not convert to `b` at `loc`, where one
 * of the two is a record type and the other holds narrower ones. */
export function noteOpening(L: Lowerer, a: IrType, b: IrType, loc: SrcLoc): void {
  const records = (t: IrType): string[] =>
    (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]).flatMap((x) => (x.kind === "record" ? [x.shapeId] : []));
  const [from, to] = [records(a), records(b)];
  const shapes = { types: completeTypes(L), typeOf: L.shapes.typeOf };
  if (to.length === 1 && from.length > 0 && L.openedTypes.note(to[0]!, from, loc, shapes)) return;
  if (from.length === 1 && to.length > 0) L.openedTypes.note(from[0]!, to, loc, shapes);
}
