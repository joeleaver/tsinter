/* GH #132: a record's own-key ORDER, as V8 keeps it.
 *
 * Node orders an object's own keys by when each was created (integer-index
 * keys ascending first); a record here renders its shape's declared order
 * (SEMANTICS.md S041). The two agree for every record whose keys are
 * created in declared order — the FAST PATH, which costs nothing: such a
 * record carries no order (its order slot holds the array slot's undefined,
 * IR `recordOrder`), and every key surface walks the declared order under
 * the S091 key rule (an optional field is an own key while it does not hold
 * undefined). A second slot, the HIGH-WATER MARK (`recordOrder` with `hi`),
 * remembers the highest field number holding a key, so "does a later field
 * already have its key?" is one compare (computed by one scan the first
 * time it is asked, kept up to date by every fast-path write after).
 *
 * A record leaves the fast path the first time Node's order and the fast
 * path's part: an optional field gaining its key while a later field (in
 * the order-field numbering, ir/nodes.ts recordOrderFields) has one, an
 * explicit `undefined` stored into an optional field (Node keeps that key;
 * the S091 rule would drop it), a `delete`, an object literal whose spelling
 * is not the declared order (or that holds undefined in a field it spells,
 * or leaves out an optional dynamic field whose absence the slot cannot
 * hold), and every object spread. The record then stores its own keys as a
 * number[]: one presence flag per field, then the field numbers of its own
 * keys in creation order. Presence is one read, appending is one push.
 *
 * Every key surface asks `orderedFieldStmts` for its per-field walk: the
 * fast walk it always had, or — when the record carries an order — the same
 * per-field bodies driven by the stored field numbers through a balanced
 * dispatch (log n compares per key). All the code in this directory is per
 * SHAPE, never per field: one write helper (writes.ts) takes the field
 * number.
 *
 * Scope: plain declared records (no tuples, no index signatures — S031 keeps
 * those), the backend's `recordOrderSlot` rule.
 *
 * This module holds the ordered-shape rule (orderedShape), the
 * order-field numbering, the fast path's presence test and the interning
 * of the per-shape `%ord.<n>` helpers (lift). */
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  isUnitType,
  recordOrderFields,
  type IrExpr,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { plainFieldListed, plainFieldPresent } from "../exprs/holes.js";
import { type Field, isUndef, not, getF } from "./ir.js";

/** Can this field type be asked "do you hold undefined"? */
export const testable = (t: IrType): boolean => !isUnitType(t) && t.kind !== "void" && t.kind !== "caught";

/** `read` (of a testable type) holds undefined. */
export function undefTest(read: IrExpr, loc: SrcLoc): IrExpr {
  if (read.type.kind === "dyn") return { kind: "dynTest", test: "undefined", value: read, type: BOOL, loc };
  if (read.type.kind === "jsval") return { kind: "dynTest", test: "undefined", value: { kind: "dynFromJsval", value: read, type: DYN, loc }, type: BOOL, loc };
  return isUndef(read, loc);
}

/** The shape when its records may carry an order: the backend's slot rule
 * (a plain declared record with an optional field), on the WasmGC lanes,
 * every optional field testable for undefined. */
export function orderedShape(L: Lowerer, shapeId: string): IrRecordShape | null {
  const shape = L.shapes.get(shapeId);
  if (!shape || shape.tuple === true || shapeId.startsWith("%")) return null;
  const visible = shape.fields.filter((f) => f.internal !== true);
  // GH #227: a hybrid (declared fields AND an index signature) keeps an order
  // whether or not a field is optional — a literal spelling an added key
  // first, or a capture, already reorders it. Its markers stand for the
  // added keys.
  if (shape.indexValue !== undefined) {
    if (visible.length === 0) return null;
  } else if (!visible.some((f) => f.optional === true) && shape.literalKeys !== true) return null;
  if (visible.some((f) => f.name.startsWith("%get:") || f.name.startsWith("%set:"))) return null;
  if (visible.some((f) => f.optional === true && !testable(f.type))) return null;
  return shape;
}

/** The order-field numbering (ir/nodes.ts recordOrderFields). */
export function orderFields(shape: IrRecordShape): Field[] {
  return recordOrderFields(shape);
}

/** Back-compat name for the readers: the own-key fields, numbered. */
export const declaredFields = orderFields;

/** The fast path's presence of `f` on `o` (the S091 key rule), or null for
 * an always-present field. A required field may lack its key only where a
 * checked dynamic value did (SEMANTICS.md S119 (i)), which the record itself
 * answers. */
export function fastPresent(f: Field, o: IrExpr, shapeId: string, loc: SrcLoc): IrExpr | null {
  return fastTest(f, o, shapeId, loc, plainFieldPresent);
}

/** The same for a list of the keys in the fast path's order. */
export function fastListed(f: Field, o: IrExpr, shapeId: string, loc: SrcLoc): IrExpr | null {
  return fastTest(f, o, shapeId, loc, plainFieldListed);
}

function fastTest(f: Field, o: IrExpr, shapeId: string, loc: SrcLoc, required: typeof plainFieldListed): IrExpr | null {
  if (f.optional !== true) return required(getF(o, shapeId, f, loc), loc);
  if (!testable(f.type)) return { kind: "boolLit", value: false, type: BOOL, loc };
  return not(undefTest(getF(o, shapeId, f, loc), loc), loc);
}

/** The interned helper `key` names, built once: `%ord.<n>`, or
 * `<family>.<n>` for one the copy judgements must tell from those. */
export function lift(L: Lowerer, key: string, params: { id: string; type: IrType }[], locals: { id: string; type: IrType }[], retT: IrType, loc: SrcLoc, build: () => IrStmt[], family = "%ord"): string {
  const hit = L.retagHelpers.get(key);
  if (hit !== undefined) return hit;
  const name = `${family}.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  L.liftedFns.push({
    name,
    params: params.map((p) => ({ localId: p.id, name: p.id.split(".")[0]!, type: p.type })),
    returnType: retT,
    locals: [...params, ...locals].map((p) => ({ id: p.id, name: p.id.split(".")[0]!, type: p.type, mutable: true })),
    body: build(),
    loc,
  });
  return name;
}
