/* Which shapes with fixed fields take the layout of an index record (GH #1135,
 * types/index-target-shape.ts): those of the slots that an index record was
 * refused for.
 *
 * A type is mapped before the slot that needs it is met, so the refusal notes
 * the shape here, and lower-entry.ts lowers again with the larger set
 * (LowererMode.indexTargets) while a pass notes a new one. Only a lowering that
 * has the lift does (refusal-lifts.ts); elsewhere the refusal stands as it is.
 *
 * NOT WITH JAVASCRIPT. The layout is the whole program's, and what it can not
 * do (a copy into it, a rest pattern, `in`) is refused. In a JavaScript file a
 * refusal is a stop at run time (stmts/dispatch.ts), so there correct code that
 * never sees the cast value would stop, only because its records have the same
 * fields. Nor can the stops be compared with those of a lowering without the
 * layout: not all are recorded (GH #295). So a program with a JavaScript file
 * is refused as if there were no such lift.
 *
 * TO TAKE IT OUT: this file, index-target-shape.ts, `indexTargets` wherever it
 * is named, and the lift's name. Its callers: lowererb/boundary.ts notes a
 * refusal; containers/index-capture.ts, lowererb/width.ts, fn-adapters.ts and
 * union-retag.ts refuse a copy; stmts/destructuring-assign.ts reads a key,
 * and exprs/field-target.ts refuses a compound assignment to one. */
import { type IrRecordShape, type IrType, typeEquals, typeKey } from "../../ir/nodes.js";
import { programHasJsFile } from "../program.js";
import type * as ts from "../ts7/adapter.js";
import { indexTargetKey, isIndexTargetValue, oneFieldType } from "../types/index-target-shape.js";
import type { Lowerer } from "./lowerer.js";

const noted = new WeakMap<Lowerer, Set<string>>();

/** The shapes the pass `L` noted. */
export function notedIndexTargets(L: Lowerer): ReadonlySet<string> {
  return noted.get(L) ?? new Set();
}

/** The value of `node`, of type `actual`, is about to be refused in a slot of type
 * `expected`: notes the shapes that would let it in. */
export function noteIndexTargets(L: Lowerer, node: ts.Node, actual: IrType, expected: IrType): void {
  const found = new Set<string>();
  collect(L, actual, expected, found, new Set());
  if (found.size === 0 || programHasJsFile(L.program, L.moduleOrder) || !L.refusalLifts.takes("index record as fixed fields", node)) return;
  noted.set(L, new Set([...notedIndexTargets(L), ...found]));
}

/** Is `shape` the index record that types with fixed fields have here (GH
 * #1135)? A plain `Record` of the same values is the same shape.
 *  - No record of another shape is copied into one: the copy would list its
 *    keys in its shape's order, not in the record's own (SEMANTICS.md S041).
 *  - What reads a field by its name finds a key. */
export function isIndexTargetRecord(L: Lowerer, shape: Pick<IrRecordShape, "fields" | "indexValue">): boolean {
  const targets = L.typeCtx.indexTargets;
  return targets !== undefined && targets.size > 0 && shape.fields.length === 0 && shape.indexValue !== undefined && isIndexTargetValue(targets, shape.indexValue, L);
}

/** Does a value of type `t` hold such a record? What can not be converted to or
 * from one is refused: the stop at run time that other types get would be the
 * layout's doing. */
export function holdsIndexTarget(L: Lowerer, t: IrType, seen: Set<string> = new Set()): boolean {
  const targets = L.typeCtx.indexTargets;
  if (targets === undefined || targets.size === 0 || seen.has(typeKey(t))) return false;
  seen.add(typeKey(t));
  const go = (u: IrType): boolean => holdsIndexTarget(L, u, seen);
  switch (t.kind) {
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      if (shape === undefined) return false;
      return isIndexTargetRecord(L, shape) || shape.fields.some((f) => go(f.type)) || (shape.indexValue !== undefined && go(shape.indexValue));
    }
    case "union":
      return (L.unions.get(t.unionId)?.arms ?? []).some(go);
    case "array":
    case "set":
      return go(t.elem);
    case "map":
      return go(t.key) || go(t.value);
    case "promise":
      return go(t.inner);
    case "func":
      return t.params.some(go) || go(t.ret);
    default:
      return false;
  }
}

/** The shapes of `to` where a value flowing there from `from` holds an index
 * record. */
function collect(L: Lowerer, from: IrType, to: IrType, found: Set<string>, seen: Set<string>): void {
  if (typeEquals(from, to)) return;
  const pair = `${typeKey(from)}>${typeKey(to)}`;
  if (seen.has(pair)) return;
  seen.add(pair);
  const go = (a: IrType, b: IrType): void => collect(L, a, b, found, seen);
  if (from.kind === "union" || to.kind === "union") {
    const armsOf = (t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);
    const slots = armsOf(to);
    for (const a of armsOf(from)) {
      if (!slots.some((b) => typeEquals(a, b))) for (const b of slots) go(a, b);
    }
    return;
  }
  if (from.kind === "record" && to.kind === "record") {
    const a = L.shapes.get(from.shapeId);
    const b = L.shapes.get(to.shapeId);
    if (a === undefined || b === undefined) return;
    const value = a.fields.length === 0 ? a.indexValue : undefined;
    if (value !== undefined && b.indexValue === undefined && !b.tuple) {
      const of = oneFieldType(b.fields);
      if (of !== null && typeEquals(of, value)) found.add(indexTargetKey(b.fields, of, L));
      else for (const f of b.fields) go(value, f.type);
      return;
    }
    if (a.indexValue !== undefined && b.indexValue !== undefined) go(a.indexValue, b.indexValue);
    for (const f of b.fields) {
      const own = a.fields.find((x) => x.name === f.name);
      if (own !== undefined) go(own.type, f.type);
    }
    return;
  }
  if (from.kind === "array" && to.kind === "array") go(from.elem, to.elem);
  else if (from.kind === "set" && to.kind === "set") go(from.elem, to.elem);
  else if (from.kind === "promise" && to.kind === "promise") go(from.inner, to.inner);
  else if (from.kind === "map" && to.kind === "map") {
    go(from.key, to.key);
    go(from.value, to.value);
  } else if (from.kind === "func" && to.kind === "func") {
    go(from.ret, to.ret);
    // An argument flows the other way.
    to.params.forEach((p, i) => {
      const own = from.params[i];
      if (own !== undefined) go(p, own);
    });
  }
}
