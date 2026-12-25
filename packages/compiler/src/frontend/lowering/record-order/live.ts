/* Which record shapes keep each record's own key order because of what the
 * program builds (GH #633).
 *
 * A shape lists its keys in one order (SEMANTICS.md S041). A literal with
 * spreads whose keys Node creates in another order, or in one only the run
 * knows, needs the per-record order slot (record-order/shape.ts), and the
 * slot is part of the layout every reader of the shape is lowered against.
 * So the literal notes its shape here, and lower-entry.ts lowers again with
 * the larger set (LowererMode.orderLive, read by the shape registry), as
 * record-attrs/live.ts does for keyed shapes. A program whose literals all
 * agree with their shapes notes nothing and lowers once.
 *
 * Shapes are named by their fields' names and kinds, which are the same in
 * every pass (ids are not). Two shapes with one name share the decision,
 * which is only ever a choice of layout. */
import { accessorSlotProp, type IrRecordShape, type IrType } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";

/** The pass-independent name of a shape with these fields. */
export function orderShapeKey(fields: readonly { name: string; type: { kind: string } }[]): string {
  return JSON.stringify(fields.map((f) => [f.name, f.type.kind]));
}

/** Can a mark give this shape the order slot: a plain record (no tuple, no
 * index signature, no accessor) of two keys or more? */
export function canKeepOrder(shape: Pick<IrRecordShape, "fields" | "tuple" | "indexValue">): boolean {
  return shape.tuple !== true && shape.indexValue === undefined &&
    shape.fields.filter((f) => f.internal !== true).length > 1 &&
    shape.fields.every((f) => accessorSlotProp(f.name) === null);
}

interface Notes {
  /** shapes a spread literal needs the slot on */
  needed: Set<string>;
  /** shapes some other record is built for in another order than theirs:
   * S041's stance, unless a spread copies such a record's keys */
  contested: Set<string>;
  /** shapes a spread reads its keys from */
  spreadFrom: Set<string>;
  /** shapes whose records dynamic code sees through a view */
  viewed: Set<string>;
  /** does a spread read a dynamic value (so, maybe, a view)? */
  dynamicSpread: boolean;
  /** shape → the shapes that take its records' order (spreads, copies) */
  flows: Map<string, Set<string>>;
}

const notes = new WeakMap<object, Notes>();

function notesOf(L: object): Notes {
  let n = notes.get(L);
  if (n === undefined) notes.set(L, (n = { needed: new Set(), contested: new Set(), spreadFrom: new Set(), viewed: new Set(), dynamicSpread: false, flows: new Map() }));
  return n;
}

/** A spread literal of `shape` has an order the shape cannot answer. */
export function noteNeedsOrder(L: object, shape: IrRecordShape): void {
  notesOf(L).needed.add(orderShapeKey(shape.fields));
}

/** A record of `shape` is built in another order than the shape's, by
 * something other than a spread literal. When the shape's one order is a
 * spread literal's (ShapeRegistry.spreadOrdered), that order is that
 * literal's alone: the record needs its own, as Node keeps every literal's.
 * Otherwise S041's stance holds, unless a spread reads the shape. */
export function noteContestedOrder(L: Lowerer, shape: IrRecordShape): void {
  const n = notesOf(L);
  const key = orderShapeKey(shape.fields);
  if (L.shapes.spreadOrdered.has(shape.id)) n.needed.add(key);
  else n.contested.add(key);
}

/** A record of `to` takes the key order of one of `from`: by a spread, or
 * by a copy into another record type. */
export function noteOrderFlow(L: object, from: IrRecordShape, to: IrRecordShape, by: "spread" | "copy"): void {
  const n = notesOf(L);
  const key = orderShapeKey(from.fields);
  if (by === "spread") n.spreadFrom.add(key);
  if (!canKeepOrder(to)) return;
  let s = n.flows.get(key);
  if (s === undefined) n.flows.set(key, (s = new Set()));
  s.add(orderShapeKey(to.fields));
}

/** A spread whose literal builds no static record (an index-signature
 * record, an `any` or `unknown` slot, a JavaScript dynamic object) reads the
 * keys of a source of type `t`: a record, or a union's record arms. A
 * dynamic source may be the view of any record that has one. */
export function noteSpreadRead(L: Lowerer, t: IrType): void {
  L.wholeReads.push(t);
  const n = notesOf(L);
  if (t.kind === "dyn" || t.kind === "jsval") n.dynamicSpread = true;
  for (const a of t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]) {
    const shape = a.kind === "record" ? L.shapes.get(a.shapeId) : undefined;
    if (shape !== undefined) n.spreadFrom.add(orderShapeKey(shape.fields));
  }
}

/** Runs `build` leaving the notes as they were: for a copy whose order is
 * known to be kept as things stand (adapter-copy-judge.ts), which so asks
 * nothing of another lowering. */
export function withoutOrderNotes<T>(L: object, build: () => T): T {
  const n = notesOf(L);
  const had: Notes = {
    needed: new Set(n.needed),
    contested: new Set(n.contested),
    spreadFrom: new Set(n.spreadFrom),
    viewed: new Set(n.viewed),
    dynamicSpread: n.dynamicSpread,
    flows: new Map([...n.flows].map(([k, to]) => [k, new Set(to)])),
  };
  try {
    return build();
  } finally {
    notes.set(L, had);
  }
}

/** Records of `shape` are seen by dynamic code, which may spread them. */
export function noteViewed(L: object, shape: IrRecordShape): void {
  notesOf(L).viewed.add(orderShapeKey(shape.fields));
}

/** The shapes the pass `L`, lowered with `live`, found to need the slot,
 * with every shape their records' order flows into: the set to lower again
 * with, or null when `live` answers them all. A found shape of `shapes` that
 * has the slot already (for an optional field: `hasSlot`) needs no new
 * lowering, only the mark, which makes a dynamic value checked into it
 * (`structuredClone`'s result) keep its own order too. */
export function grownOrderShapes(L: object, live: ReadonlySet<string>, shapes: readonly IrRecordShape[], hasSlot: (shape: IrRecordShape) => boolean): ReadonlySet<string> | null {
  const n = notes.get(L);
  if (n === undefined) return null;
  const found = new Set([...live, ...n.needed, ...[...n.contested].filter((k) => n.spreadFrom.has(k) || (n.dynamicSpread && n.viewed.has(k)))]);
  for (const k of found) for (const to of n.flows.get(k) ?? []) found.add(to); // (a Set visits what it gains)
  let grew = false;
  for (const shape of shapes) {
    if (!canKeepOrder(shape)) continue;
    const key = orderShapeKey(shape.fields);
    if (!found.has(key) || live.has(key)) continue;
    if (hasSlot(shape)) shape.literalKeys = true;
    else grew = true;
  }
  return grew ? found : null;
}
