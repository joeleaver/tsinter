/* Which types of a module can be one object (SEMANTICS.md S164): a tuple shape
 * marked `opens` and the array type it is laid out as, and the arms of one
 * union that can hold the same object. The frontend's analyses
 * (frontend/lowering/tuple-pairs.ts) and the emitter's comparisons read it.
 *
 * One array type may pair with tuples of several arities. Such tuples are
 * never each other while an array only ever comes from the tuple: a value two
 * of them share does not exist, and a pairing goes one step. Once a slot of
 * one of them also takes a plain array (`opens: "either"`), it takes one
 * another of them opened as, and all of them pair with each other. */
import { type IrRecordShape, type IrType, typeKey } from "./nodes.js";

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

/** The pairs of arms (by index, the lower first) of one union that can hold
 * one object: a tuple and its array, two tuples of one array where
 * `tuplePairs` pairs them, and a class (its instances, or the class value)
 * and one below it. Such an object is under the arm of the type it came in
 * from, so the arm does not tell two of them apart. `below(a, b)`: is class
 * `a` below `b`? */
export function sharedArms(arms: readonly IrType[], pairs: TuplePairs, below: (a: string, b: string) => boolean): [number, number][] {
  const one = (a: IrType, b: IrType): boolean =>
    (a.kind === "object" || a.kind === "classval") && b.kind === a.kind
      ? below(a.className, b.className) || below(b.className, a.className)
      : pairs.keys.get(typeKey(a))?.includes(typeKey(b)) === true;
  return arms.flatMap((a, i) => arms.flatMap((b, j): [number, number][] => (i < j && one(a, b) ? [[i, j]] : [])));
}
