/* Fields the code of a pass took for keys every record of the shape has,
 * where that is only so while the field is not optional.
 *
 * `{ first: X | undefined }` and `{ first?: X }` are one shape, and the `?`
 * joins it when the second type is first mapped (ShapeRegistry.mergeOptional).
 * From then on a field holding undefined has no key, unless its record stores
 * its keys (shape.ts), and a record built in another order than its shape's
 * stores that. Code lowered before that did not store them, and does not look
 * for them. So whatever makes, writes or walks a record notes the field here
 * where the `?` would have changed what it does, and lateFields says, once the
 * pass is over, which of them got one.
 *
 * Notes belong to one pass (one Lowerer) and change nothing in it. A
 * program with closed slots is lowered again with those fields known, to see
 * whether that changes anything (late-rounds.ts). A lowering with closed slots
 * that still has one is not taken (closed-slot-choice.ts, SEMANTICS.md S173). */
import { UNDEFINED_T, isUnitType, type IrExpr, type IrModule, type IrRecordShape, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { completeTypes, keepsUndefinedKeys, optionalFieldKey, ShapeNames } from "../../types/known-optional.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import type { Lowerer } from "../lowerer.js";
import { unnotedShapes } from "./makers.js";
import { testable } from "./shape.js";

/** A noted field that is optional now, and the first place that noted it. */
export interface LateField {
  shape: IrRecordShape;
  field: string;
  loc: SrcLoc;
}

const notes = new WeakMap<Lowerer, Map<string, { shapeId: string; field: string; loc: SrcLoc }>>();

/** May a value of this type be undefined at run time? */
export function typeMayBeUndef(L: Lowerer, t: IrType): boolean {
  if (isUnitType(t) || t.kind === "dyn" || t.kind === "jsval") return true;
  return t.kind === "union" && L.armTag(t.unionId, UNDEFINED_T) >= 0;
}

/** May `v` be undefined at run time? Sees through the arm a value is put
 * into a union by. */
export function valueMayBeUndef(L: Lowerer, v: IrExpr): boolean {
  if (v.kind === "unionWrap") return valueMayBeUndef(L, v.value);
  if (v.kind === "unitLit") return v.unit === "undefined";
  if (v.kind === "ternary") return valueMayBeUndef(L, v.then) || valueMayBeUndef(L, v.else_);
  return typeMayBeUndef(L, v.type) || mayHoldSlotUndef(v);
}

/** The code at `loc` takes field `name` for a key each record of the shape
 * has, though it may hold undefined. Without a name: every field that may. */
export function noteUndecided(L: Lowerer, shapeId: string, name: string | null, loc: SrcLoc): void {
  let n = notes.get(L);
  if (n === undefined) notes.set(L, (n = new Map()));
  for (const f of L.shapes.get(shapeId)?.fields ?? []) {
    if (f.optional === true || (name !== null && f.name !== name) || !typeMayBeUndef(L, f.type)) continue;
    const key = `${shapeId}\0${f.name}`;
    if (!n.has(key)) n.set(key, { shapeId, field: f.name, loc });
  }
}

/** The noted fields that are optional by now. */
export function lateFields(L: Lowerer): LateField[] {
  return [...(notes.get(L)?.values() ?? [])].flatMap(({ shapeId, field, loc }) => {
    const shape = L.shapes.get(shapeId)!;
    return shape.fields.some((f) => f.name === field && f.optional === true) ? [{ shape, field, loc }] : [];
  });
}

/** The late fields a further pass can know as optional from the start, by
 * their names in every pass (optionalFieldKey). None of a shape whose records
 * could not keep a key holding undefined all the same, and none of one that
 * something in `mod`, the pass's module, may make without noting its keys
 * (makers.ts). */
export function lateFieldKeys(L: Lowerer, mod: IrModule): string[] {
  const names = new ShapeNames(completeTypes(L));
  const late = lateFields(L).filter(({ shape }) =>
    keepsUndefinedKeys(shape) && !shape.fields.some((f) => f.optional === true && !testable(f.type)));
  const byShape = new Map<string, Set<string>>();
  for (const { shape, field } of late) byShape.set(shape.id, (byShape.get(shape.id) ?? new Set()).add(field));
  const unnoted = unnotedShapes(L, mod, byShape);
  return late.flatMap(({ shape, field }) => {
    if (unnoted.has(shape.id)) return [];
    const name = names.of(shape.id);
    return name === null ? [] : [optionalFieldKey(name, field)];
  });
}
