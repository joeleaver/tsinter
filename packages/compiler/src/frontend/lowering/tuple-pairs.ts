/* A tuple that also serves as an array is one object under two types
 * (tuple-open-pass.ts, the shape's `opens`). Whatever an analysis learns of
 * a value of one type it has learned of the other: a write, a freeze, an
 * identity test, a print, an escape. The analyses key what they learn by
 * type, so they learn it through the pairs here.
 *
 * One array type may pair with tuples of several arities. Such tuples are
 * never each other while an array only ever comes from the tuple: a value two
 * of them share does not exist, and a pairing goes one step. Once a slot of
 * one of them also takes a plain array (`opens: "either"`), it takes one
 * another of them opened as, and all of them pair with each other. */
import { type IrRecordShape, type IrType, typeEquals, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";

export interface TuplePairs {
  /** Per typeKey, of a tuple or an array: its partners' typeKeys. */
  readonly keys: ReadonlyMap<string, readonly string[]>;
  /** Per opening tuple shape's id: its array type's typeKey. */
  readonly arrayOf: ReadonlyMap<string, string>;
  /** Per array typeKey: the shapes it pairs with. */
  readonly shapesOf: ReadonlyMap<string, readonly string[]>;
  /** Per opening tuple shape's id: the other shapes that can be the same
   * object as it (`opens: "either"`), when there are any. */
  readonly siblings: ReadonlyMap<string, readonly string[]>;
}

/** A tuple type that can be laid out as an array: its shape and the one type
 * of its elements (no `any`: a dynamic array is another storage), or null. */
export function tupleOverArray(L: Lowerer, t: IrType): { shape: IrRecordShape; elem: IrType } | null {
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  const elem = shape?.tuple === true ? shape.fields[0]?.type : undefined;
  return shape !== undefined && elem !== undefined && elem.kind !== "jsval" && shape.fields.every((f) => typeEquals(f.type, elem)) ? { shape, elem } : null;
}

/** The array type an opening tuple shape also is, or null. */
export function openedAs(shape: IrRecordShape | undefined): (IrType & { kind: "array" }) | null {
  return shape?.opens === undefined ? null : { kind: "array", elem: shape.fields[0]!.type };
}

export function tuplePairs(shapes: readonly IrRecordShape[]): TuplePairs {
  const keys = new Map<string, string[]>();
  const arrayOf = new Map<string, string>();
  const shapesOf = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, k: string, v: string): void => {
    const at = m.get(k);
    if (at === undefined) m.set(k, [v]);
    else at.push(v);
  };
  const either = new Set<string>();
  for (const shape of shapes) {
    const array = openedAs(shape);
    if (array === null) continue;
    const a = typeKey(array);
    const t = typeKey({ kind: "record", shapeId: shape.id });
    add(keys, a, t);
    add(keys, t, a);
    arrayOf.set(shape.id, a);
    add(shapesOf, a, shape.id);
    if (shape.opens === "either") either.add(a);
  }
  const siblings = new Map<string, readonly string[]>();
  for (const a of either) {
    const ids = shapesOf.get(a)!;
    for (const id of ids) {
      const others = ids.filter((x) => x !== id);
      siblings.set(id, others);
      for (const x of others) add(keys, typeKey({ kind: "record", shapeId: id }), typeKey({ kind: "record", shapeId: x }));
    }
  }
  return { keys, arrayOf, shapesOf, siblings };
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
