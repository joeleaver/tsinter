/* A record's own-key order carried into another record: the snapshots a
 * spread takes at its own position (one map per lowering pass), and a
 * width copy's order note. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrRecordShape, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { NUMS, emptyOrder, num, ref, isUndef, not, bin, at, ifThen, decl, ret, ordOf } from "./ir.js";
import { canKeepOrder, noteContestedOrder, noteOrderFlow } from "./live.js";
import { orderNoteSpread } from "./literals.js";
import { testable, orderedShape, orderFields, fastPresent, lift } from "./shape.js";
import { storesKeys } from "./makers.js";
import { noteUndecided, typeMayBeUndef } from "./undecided.js";
import { materializeHelper } from "./writes.js";

/** The order snapshots spreads take at their own position (the spread's
 * AST node → the hidden local holding it), read by the literal's order note
 * (exprs/object-literal-order.ts withLiteralOrder): Node reads a spread source's own keys
 * where the spread stands, so a later property that deletes, adds or clears
 * one of them must not change the result. A snapshot names its own pass's
 * hidden local and shape, so each pass (one Lowerer) keeps its own map, and
 * a literal forgets its spreads' entries before it lowers (forgetSpreadSnapshots):
 * a function lowered again in the same pass (a width instance) must not read
 * the other instance's local. */
const snapshotsByPass = new WeakMap<Lowerer, WeakMap<object, SpreadNote>>();

/** What a lowered spread left for its literal's order note: the source's
 * shape and the snapshot of its keys (null when the result keeps no order;
 * `maybe`: the source may be null or undefined, which spreads nothing), or
 * a conditional spread's test (a pure read; null when the result keeps no
 * order). */
export type SpreadNote = { shapeId: string; snap: IrExpr | null; maybe?: true } | { when: IrExpr | null };

export function spreadSnapshots(L: Lowerer): WeakMap<object, SpreadNote> {
  let m = snapshotsByPass.get(L);
  if (m === undefined) snapshotsByPass.set(L, (m = new WeakMap()));
  return m;
}

export function forgetSpreadSnapshots(L: Lowerer, lit: ts.ObjectLiteralExpression): void {
  for (const p of lit.properties) if (ts.isSpreadAssignment(p)) spreadSnapshots(L).delete(p);
}

/** `%ord.<n>(o) -> number[]`: a copy of `o`'s own keys as an order vector —
 * its stored order, or the fast path's materialized (any record shape). A
 * missing source has no keys. */
function snapshotHelper(L: Lowerer, shape: IrRecordShape, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  const none = (o: IrExpr): IrStmt => ifThen(isUndef(o, loc), [ret(emptyOrder(orderFields(shape).length, loc), loc)], loc);
  return lift(L, `ord.snap:${shape.id}`, [{ id: "o.0", type: recT }], [{ id: "a.0", type: NUMS }], NUMS, loc, () => {
    const o = ref("o.0", recT, loc);
    const a = ref("a.0", NUMS, loc);
    const mat: IrExpr = { kind: "call", callee: materializeHelper(L, shape, loc), args: [o], type: NUMS, loc };
    if (orderedShape(L, shape.id) === null) return [none(o), ret(mat, loc)];
    return [
      none(o),
      decl("a.0", ordOf(o, shape.id, loc), loc),
      ifThen(not(isUndef(a, loc), loc), [ret({ kind: "arrIntrinsic", method: "slice", receiver: a, args: [num(0, loc)], type: NUMS, loc }, loc)], loc),
      ret(mat, loc),
    ];
  });
}

/** Records spread `node` of a source of shape `srcShapeId` for its
 * literal's order note, and answers the recordLit entry that snapshots the
 * source's keys at the spread's own position, for a literal of ordered shape
 * `resultShapeId`: a dropped entry assigning the snapshot to a hidden local.
 * `src` is a pure read of the source; `present`, for a source that may be
 * null or undefined, a pure test that it holds the record. Null when the
 * result keeps no order. */
export function spreadSnapshotEntry(L: Lowerer, node: object, src: IrExpr, srcShapeId: string, resultShapeId: string, loc: SrcLoc, present: IrExpr | null = null): { name: string; value: IrExpr; drop: true } | null {
  const srcShape = L.shapes.get(srcShapeId);
  if (!srcShape || srcShape.tuple === true || srcShape.indexValue !== undefined) return null;
  const maybe = present === null ? {} : { maybe: true as const };
  if (orderedShape(L, resultShapeId) === null) {
    spreadSnapshots(L).set(node, { snap: null, shapeId: srcShapeId, ...maybe });
    return null;
  }
  const t = L.declareHiddenLocal("%ordsnap", NUMS);
  t.mutable = true; // assigned by the dropped entry, in place
  const keys: IrExpr = { kind: "call", callee: snapshotHelper(L, srcShape, loc), args: [src], type: NUMS, loc };
  const snap: IrExpr = present === null
    ? keys
    : { kind: "ternary", cond: present, then: keys, else_: emptyOrder(orderFields(srcShape).length, loc), type: NUMS, loc };
  spreadSnapshots(L).set(node, { snap: ref(t.id, NUMS, loc), shapeId: srcShapeId, ...maybe });
  return { name: `%ordsnap.${t.id}`, value: { kind: "assignExpr", localId: t.id, value: snap, type: NUMS, loc } as IrExpr, drop: true };
}

/** Records conditional spread `node` (`...(c ? { k: v } : {})`, or its
 * mirror) for its literal's order note. Answers the test to lower in `cond`'s
 * place: one that keeps its answer in a hidden local when the result shape
 * keeps an order. */
export function conditionalSpreadTest(L: Lowerer, node: object, cond: IrExpr, whenTrue: boolean, resultShapeId: string, loc: SrcLoc): IrExpr {
  if (orderedShape(L, resultShapeId) === null) {
    spreadSnapshots(L).set(node, { when: null });
    return cond;
  }
  const t = L.declareHiddenLocal("%ordcond", BOOL);
  t.mutable = true; // assigned where the test stands
  const held = ref(t.id, BOOL, loc);
  spreadSnapshots(L).set(node, { when: whenTrue ? held : not(held, loc) });
  return { kind: "assignExpr", localId: t.id, value: cond, type: BOOL, loc };
}

/** Does the record `o` have the own key `f` (which may hold undefined)? Its
 * order says so, else the fast path's rule; a missing record has none. Null
 * for a key every record of the shape has. */
export function hasOwnField(L: Lowerer, o: IrExpr, shapeId: string, name: string, loc: SrcLoc): IrExpr | null {
  const shape = L.shapes.get(shapeId)!;
  const fields = orderFields(shape);
  const i = fields.findIndex((f) => f.name === name);
  const recT: IrType = { kind: "record", shapeId };
  const r = ref("o.0", recT, loc);
  const fast = fastPresent(L, fields[i]!, r, shapeId, loc);
  if (fast === null) return null;
  const a = ref("a.0", NUMS, loc);
  const none = ifThen(isUndef(r, loc), [ret({ kind: "boolLit", value: false, type: BOOL, loc }, loc)], loc);
  const helper = lift(L, `ord.has:${shapeId}:${i}`, [{ id: "o.0", type: recT }], [{ id: "a.0", type: NUMS }], BOOL, loc, () => (orderedShape(L, shapeId) === null
    ? [none, ret(fast, loc)]
    : [
        none,
        decl("a.0", ordOf(r, shapeId, loc), loc),
        ifThen(isUndef(a, loc), [ret(fast, loc)], loc),
        ret(bin("===", at(a, num(i, loc), loc), num(1, loc), loc), loc),
      ]));
  return { kind: "call", callee: helper, args: [o], type: BOOL, loc };
}

/** A width copy (`%rec.width`) of a record of shape `fromId` (`src`, a
 * pure read) into a fresh record of shape `toId` (`copy`): Node shares the
 * object, so the copy must answer the source's own keys in the source's
 * order. The copy's fast path already does that when the source is on its
 * fast path and the shared fields number in the same relative order (and
 * no optional dynamic field of the target is left out); otherwise the copy
 * takes the source's keys as its order. An object rest is such a copy
 * without the keys `taken` by the pattern: the rest's shape may have a slot
 * of that name all the same (GH #307's added keys), which stays absent. */
export function orderNoteCopy(L: Lowerer, copy: IrExpr, toId: string, src: IrExpr, fromId: string, loc: SrcLoc, taken?: ReadonlySet<string>): IrExpr {
  const to = L.shapes.get(toId);
  const from = L.shapes.get(fromId);
  if (!to || !from) return copy;
  const tf = orderFields(to);
  const sf = orderFields(from);
  noteOrderFlow(L, from, to, "copy");
  const left = sf.filter((f) => taken?.has(f.name) !== true);
  const shared = left.map((f) => tf.findIndex((g) => g.name === f.name)).filter((i) => i >= 0);
  const sameOrder = shared.every((v, k) => k === 0 || v > shared[k - 1]!);
  storesKeys(copy, toId);
  noteUndecided(L, fromId, null, loc);
  for (const f of left) if (f.optional === true || typeMayBeUndef(L, f.type)) noteUndecided(L, toId, f.name, loc);
  if (orderedShape(L, toId) === null) {
    // the copy answers in its own shape's order (SEMANTICS.md S041), unless
    // a spread's keys reach it (live.ts)
    if (canKeepOrder(to) && (!sameOrder || orderedShape(L, fromId) !== null)) noteContestedOrder(L, to, loc);
    return copy;
  }
  const leftOutDyn = tf.some((f) => f.optional === true && (f.type.kind === "dyn" || f.type.kind === "jsval") && !left.some((g) => g.name === f.name));
  // A source field the source always has as a key (required) but whose
  // value may be undefined, landing in a field the copy makes optional: the
  // copy's fast path would drop that key.
  const risky = left.filter((f) => f.optional !== true && testable(f.type) && tf.find((g) => g.name === f.name)?.optional === true).map((f) => f.name);
  const compatible = sameOrder && !leftOutDyn;
  if (compatible && orderedShape(L, fromId) === null && risky.length === 0) return copy;
  return orderNoteSpread(L, copy, toId, [{ spread: src, shapeId: fromId, ...(left.length < sf.length ? { without: sf.filter((f) => !left.includes(f)).map((f) => f.name).filter((n) => tf.some((g) => g.name === n)) } : {}) }], loc, compatible, risky);
}
