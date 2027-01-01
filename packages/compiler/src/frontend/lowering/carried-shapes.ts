/* The record shapes a value of a type can hold (GH #1428, carried-keys.ts). */
import type { IrRecordShape, IrType } from "../../ir/nodes.js";

export type Shapes = { get(id: string): IrRecordShape | undefined };

/** Adds to `out` the shapes a value of type `t` can hold. A function takes
 * its arguments the other way than it goes itself: theirs go to `back` (as in
 * backend/wasm/missing-key-shapes.ts). */
export function shapesIn(t: IrType, shapes: Shapes, armsOf: (unionId: string) => readonly IrType[], out: Set<string>, back: Set<string>, seen = new Set<string>()): void {
  const into = (x: IrType): void => shapesIn(x, shapes, armsOf, out, back, seen);
  if (t.kind === "record") {
    if (out.has(t.shapeId)) return;
    out.add(t.shapeId);
    const s = shapes.get(t.shapeId);
    s?.fields.forEach((f) => into(f.type));
    if (s?.indexValue !== undefined) into(s.indexValue);
  } else if (t.kind === "union") {
    if (seen.has(t.unionId)) return;
    seen.add(t.unionId);
    armsOf(t.unionId).forEach(into);
  } else if (t.kind === "func") {
    for (const p of t.params) shapesIn(p, shapes, armsOf, back, out);
    into(t.ret);
  } else {
    // An array, a map, a promise: the types it is made of.
    for (const v of Object.values(t)) {
      if (Array.isArray(v)) v.forEach((x) => isType(x) && into(x));
      else if (isType(v)) into(v);
    }
  }
}

function isType(v: unknown): v is IrType {
  return v !== null && typeof v === "object" && typeof (v as { kind?: unknown }).kind === "string";
}
