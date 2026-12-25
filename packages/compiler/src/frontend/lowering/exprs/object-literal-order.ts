/* The own-key order of a lowered object literal (withLiteralOrder): which
 * literals answer their shape's order, which store their own, and which
 * shapes must first gain the slot to store one (record-order/live.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrRecordShape, shapeHasAccessorSlots } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { esOwnKeyOrder } from "../../types/type-queries.js";
import { accessorMemberOrder } from "../accessor-members.js";
import { spreadSnapshots } from "../record-order/copies.js";
import { canKeepOrder, noteContestedOrder, noteNeedsOrder, noteOrderFlow, noteSpreadRead, orderShapeKey } from "../record-order/live.js";
import { orderNoteLiteral, orderNoteSpread, type SpreadPart, withoutSnapshots } from "../record-order/literals.js";
import { orderFields, orderedShape } from "../record-order/shape.js";
import { noteUndecided, typeMayBeUndef, valueMayBeUndef } from "../record-order/undecided.js";
import { storesKeys } from "../record-order/makers.js";
import { conditionalSpreadOf } from "./object-literal-members.js";
import { isIteratorLiteralMember } from "./object-literal-iterator.js";
import { propNameText } from "./object-literal-keys.js";
import { provenComputedKey } from "./computed-member.js";
import { mayHoldSlotUndef } from "./undef-values.js";
import { refuseAddedKeys } from "../rest-keys.js";

/** One contributor of keys, in literal order. `maybe`: it may bring none
 * (a conditional spread, a source that may be null or undefined). */
type Contributor =
  | { name: string; when?: IrExpr | null; maybe: boolean }
  | { source: IrRecordShape; snap: IrExpr | null; maybe: boolean };

/** Past this many contributors that may bring nothing, the literal's order
 * is left to the run. */
const MAX_MAYBE = 4;

/** Are the literal's own keys, in Node's order, the ones `keys` (the
 * shape's, in the shape's order) lists, on every run? */
function inShapeOrder(L: Lowerer, contributors: Contributor[], keys: string[]): boolean {
  const maybes = contributors.filter((c) => c.maybe);
  if (maybes.length > MAX_MAYBE) return false;
  for (const c of contributors) {
    // a source whose records keep their own order: the run's to say
    if ("source" in c && orderFields(c.source).length > 1 && orderedShape(L, c.source.id) !== null) return false;
  }
  for (let without = 0; without < 1 << maybes.length; without++) {
    const order = new Set<string>();
    for (const c of contributors) {
      if (c.maybe && (without & (1 << maybes.indexOf(c))) !== 0) continue;
      for (const n of "name" in c ? [c.name] : orderFields(c.source).map((f) => f.name)) if (keys.includes(n)) order.add(n);
    }
    const js = esOwnKeyOrder([...order]);
    const shapes = keys.filter((n) => order.has(n));
    if (js.some((n, i) => n !== shapes[i])) return false;
  }
  return true;
}

/** Does the fast path (the shape's order, an optional field a key while it
 * does not hold undefined) also name exactly the literal's keys? Not when a
 * key may hold undefined in an optional field, or an optional dynamic field
 * may have no key. */
function namesItsKeys(L: Lowerer, shape: IrRecordShape, contributors: Contributor[], maybeUndef: string[]): boolean {
  if (maybeUndef.length > 0) return false;
  return shape.fields.every((f) => {
    if (f.internal === true || f.optional !== true) return true;
    const dynamic = f.type.kind === "dyn" || f.type.kind === "jsval";
    let sure = false;
    for (const c of contributors) {
      if ("name" in c) {
        if (c.name === f.name && !c.maybe) sure = true;
        continue;
      }
      const sf = c.source.fields.find((x) => x.name === f.name);
      if (sf === undefined) continue;
      if (sf.optional === true || typeMayBeUndef(L, sf.type)) return false;
      if (!c.maybe) sure = true;
    }
    return sure || !dynamic;
  });
}

/** The static name of a literal's non-spread member, or null. A computed
 * key the program does not prove holds the name its type spells has none:
 * it may set another field (computed-member.ts, SEMANTICS.md S162). */
function memberName(L: Lowerer, p: Exclude<ts.ObjectLiteralElementLike, ts.SpreadAssignment>): string | null {
  const n = p.name;
  if (n === undefined) return null;
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) return propNameText(L, n);
  return ts.isComputedPropertyName(n) && provenComputedKey(L, n) ? propNameText(L, n) : null;
}

/** GH #132, GH #633: `lowered`, the record of literal `expr`, with Node's
 * own-key order. Node gives every spelled key its place in spelling order and
 * every spread its source's keys in the source's order, at the spread's
 * place; a key keeps the first place it took, an undefined value included.
 *
 * A literal whose keys are its shape's, in the shape's order, is left as it
 * is. Otherwise the record stores its order, when its shape has the slot. A
 * spread literal of a shape without one notes the shape, and the program
 * lowers again with the slot; a literal without spreads keeps S041's stance
 * (its shape's order) unless a spread reads its keys. A spread literal whose
 * shape can have no slot (an accessor member, a field that only ever holds
 * undefined) is refused by name. */
export function withLiteralOrder(L: Lowerer, expr: ts.ObjectLiteralExpression, lowered: IrExpr): IrExpr {
  if (lowered.type.kind !== "record") return lowered;
  const shapeId = lowered.type.shapeId;
  const shape = L.shapes.get(shapeId);
  if (shape === undefined || shape.tuple === true || orderFields(shape).length === 0) return lowered;
  const spreads = expr.properties.some((p) => ts.isSpreadAssignment(p));
  const contributors: Contributor[] = [];
  const maybeUndef: string[] = [];
  const values = lowered.kind === "recordLit" ? new Map(lowered.fields.map((f) => [f.name, f.value] as const)) : null;
  // May this spelled value be undefined at run time? (Fresh values cannot.)
  const mayBeUndef = (name: string): boolean => {
    const v = values?.get(name);
    return v === undefined || typeMayBeUndef(L, v.type) || mayHoldSlotUndef(v);
  };
  const spell = (name: string, undef: boolean): void => {
    if (undef && shape.fields.find((f) => f.name === name)?.optional === true) maybeUndef.push(name);
    const v = values?.get(name);
    if (undef && (v === undefined || valueMayBeUndef(L, v))) noteUndecided(L, shapeId, name, lowered.loc);
  };
  // A literal whose keys this cannot order: an added key (GH #307) sorts
  // last there, which is not always its place.
  const unordered = (): IrExpr => {
    if (spreads && shape.fields.some((f) => f.added === true)) {
      refuseAddedKeys(L, expr, "beside members whose place in the key order is not followed");
    }
    noteUndecided(L, shapeId, null, lowered.loc);
    return lowered;
  };
  for (const p of expr.properties) {
    if (ts.isSpreadAssignment(p)) {
      const note = spreadSnapshots(L).get(p);
      // A merge helper built the record and ordered it itself
      // (declared-spread-merge.ts, object-literal-index-merge.ts), or the
      // source is a dynamic value.
      if (note === undefined) return unordered();
      if ("when" in note) {
        const name = conditionalName(p);
        if (name === null) return unordered();
        contributors.push({ name, when: note.when, maybe: true });
        // its field's value is the whole conditional: the taken arm decides
        const v = values?.get(name);
        const arm = v?.kind === "ternary" ? [v.then, v.else_].find((x) => !isUndefArm(x)) : undefined;
        spell(name, arm === undefined || mayHoldSlotUndef(arm) || (arm.kind === "unionWrap" ? typeMayBeUndef(L, arm.value.type) : typeMayBeUndef(L, arm.type)));
        continue;
      }
      const source = L.shapes.get(note.shapeId)!;
      noteOrderFlow(L, source, shape, "spread");
      noteUndecided(L, source.id, null, lowered.loc);
      for (const f of source.fields) if (f.optional === true || typeMayBeUndef(L, f.type)) noteUndecided(L, shapeId, f.name, lowered.loc);
      contributors.push({ source, snap: note.snap, maybe: note.maybe === true });
      continue;
    }
    // (a symbol key is no string key's neighbour)
    if (isIteratorLiteralMember(L, p)) continue;
    const name = memberName(L, p);
    if (name === null) return unordered();
    contributors.push({ name, maybe: false });
    spell(name, mayBeUndef(name));
  }
  // (every member and every source is noted above)
  storesKeys(lowered, shapeId);
  const accessors = shapeHasAccessorSlots(shape);
  // JavaScript's accessor literals keep no record storage (SEMANTICS.md), and
  // an accessor record without spreads answers its shape's order (S041).
  if (accessors && (!spreads || isJsSourceFile(expr.getSourceFile()))) return lowered;
  const keys = accessors ? accessorMemberOrder(shape) : orderFields(shape).map((f) => f.name);
  const exact = shape.indexValue === undefined && inShapeOrder(L, contributors, keys);

  if (orderedShape(L, shapeId) === null) {
    if (exact) return lowered;
    if (!spreads) {
      if (canKeepOrder(shape)) noteContestedOrder(L, shape, lowered.loc);
      return lowered;
    }
    if (!canKeepOrder(shape) || shape.fields.some((f) => f.optional === true)) {
      L.unsupported(
        "SC1090",
        expr,
        `an object literal whose spreads create its keys in another order than its type '${L.fmt(lowered.type)}' lists them, where the type has ${accessors ? "a get/set accessor" : "an optional field that only holds undefined"} (its records keep no key order of their own)`,
      );
    }
    if (L.orderLive.has(orderShapeKey(shape.fields))) throw new Error(`lowerer bug: shape ${shapeId} was marked to keep its records' key order and has no slot for it`);
    noteNeedsOrder(L, shape);
    return lowered;
  }
  if (!spreads) {
    const names = contributors.flatMap((c) => ("name" in c ? [c.name] : []));
    return orderNoteLiteral(L, lowered, shapeId, names, maybeUndef, lowered.loc);
  }
  if (exact && namesItsKeys(L, shape, contributors, maybeUndef)) return withoutSnapshots(lowered);
  noteNeedsOrder(L, shape);
  const parts = contributors.map((c): SpreadPart => {
    if ("name" in c) return { name: c.name, ...(c.when != null ? { when: c.when } : {}) };
    if (c.snap === null) throw new Error(`lowerer bug: no key snapshot for a spread into ordered shape ${shapeId} at ${locOf(expr).start}`);
    return { spread: c.snap, shapeId: c.source.id, snap: true };
  });
  return orderNoteSpread(L, lowered, shapeId, parts, lowered.loc);
}

/** `Object.assign(target, ...sources)` copied as dynamic objects: the result
 * lists the target's keys, then each source's in its own order. Checked into
 * the call's own record type it keeps that order in the order slot, which the
 * type's shape gains here unless its one order is sure to be it. */
export function noteAssignedOrder(L: Lowerer, call: ts.CallExpression): void {
  let sure = true;
  const contributors: Contributor[] = [];
  for (const a of call.arguments) {
    const t = ts.isSpreadElement(a) ? null : L.mapTypeOf(L.typeOf(a));
    if (t !== null) noteSpreadRead(L, t);
    const source = t?.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
    if (source === undefined || source.tuple === true || source.indexValue !== undefined || source.fields.some((f) => f.optional === true)) sure = false;
    else contributors.push({ source, snap: null, maybe: false });
  }
  const t = L.mapTypeOf(L.typeOf(call));
  const shape = t?.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  if (shape === undefined || !canKeepOrder(shape)) return;
  if (!sure || !inShapeOrder(L, contributors, orderFields(shape).map((f) => f.name))) noteNeedsOrder(L, shape);
}

/** The one property a conditional spread may bring, by name. */
function conditionalName(p: ts.SpreadAssignment): string | null {
  const cs = conditionalSpreadOf(p.expression);
  return cs === null || cs === "unsupported" || cs.props.length !== 1 ? null : cs.props[0]!.name.text;
}

const isUndefArm = (e: IrExpr): boolean => e.kind === "slotUndef" || (e.kind === "unionWrap" && e.value.kind === "unitLit" && e.value.unit === "undefined");
