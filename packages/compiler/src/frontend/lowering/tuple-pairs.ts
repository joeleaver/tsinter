/* A tuple that also serves as an array is one object under two types
 * (tuple-open-pass.ts, the shape's `opens`). Whatever an analysis learns of
 * a value of one type it has learned of the other: a write, a freeze, an
 * identity test, a print, an escape. The analyses key what they learn by
 * type, so they learn it through the pairs of ir/tuple-pairs.ts. */
import { type IrRecordShape, type IrType, typeEquals } from "../../ir/nodes.js";
import type { TuplePairs } from "../../ir/tuple-pairs.js";
import type { Lowerer } from "./lowerer.js";

/** A tuple type that can be laid out as an array: its shape and the one type
 * of its elements (no `any`: a dynamic array is another storage), or null. */
export function tupleOverArray(L: Lowerer, t: IrType): { shape: IrRecordShape; elem: IrType } | null {
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  const elem = shape?.tuple === true ? shape.fields[0]?.type : undefined;
  return shape !== undefined && elem !== undefined && elem.kind !== "jsval" && shape.fields.every((f) => typeEquals(f.type, elem)) ? { shape, elem } : null;
}

/** A set of typeKeys in which a type stands with its partners. */
export class PairedKeys extends Set<string> {
  private readonly pairs: ReadonlyMap<string, readonly string[]>;
  constructor(pairs: TuplePairs) {
    super();
    this.pairs = pairs.keys;
  }
  override add(key: string): this {
    super.add(key);
    for (const k of this.pairs.get(key) ?? []) super.add(k);
    return this;
  }
}

/** The write key (width-cx.ts `written`) a write under `key` is also one
 * under, by the other type: a tuple's position is one of its array's
 * elements, an array's element any position of its tuples. */
export function pairedWrites(pairs: TuplePairs, key: string): string[] {
  const shape = /^record:([^:]+):/.exec(key)?.[1];
  if (shape !== undefined) {
    const a = pairs.arrayOf.get(shape);
    return a === undefined ? [] : [a, ...(pairs.siblings.get(shape) ?? []).map((id) => `record:${id}:*`)];
  }
  return (pairs.shapesOf.get(key) ?? []).map((id) => `record:${id}:*`);
}
