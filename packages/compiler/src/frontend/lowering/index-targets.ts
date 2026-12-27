/* Which shapes with fixed fields take the layout of an index record (GH #1135,
 * types/index-target-shape.ts): those of the slots that an index record was
 * refused for.
 *
 * A type is mapped before the slot that needs it is met, so the refusal notes
 * the shape here, and lower-entry.ts lowers again with the larger set
 * (LowererMode.indexTargets) while a pass notes a new one. Only a lowering that
 * has the lift does (refusal-lifts.ts); elsewhere the refusal stands as it is.
 *
 * TO TAKE IT OUT: this file, index-target-shape.ts, `indexTargets` wherever it
 * is named, and the lift's name. */
import { type IrType, typeEquals, typeKey } from "../../ir/nodes.js";
import { indexTargetKey, oneFieldType } from "../types/index-target-shape.js";
import type { Lowerer } from "./lowerer.js";

const noted = new WeakMap<Lowerer, Set<string>>();

/** The shapes the pass `L` noted. */
export function notedIndexTargets(L: Lowerer): ReadonlySet<string> {
  return noted.get(L) ?? new Set();
}

/** A value of type `actual` is about to be refused in a slot of type
 * `expected`: notes the shapes that would let it in. */
export function noteIndexTargets(L: Lowerer, actual: IrType, expected: IrType): void {
  const found = new Set<string>();
  collect(L, actual, expected, found, new Set());
  if (found.size === 0 || !L.refusalLifts.takes("index record as fixed fields")) return;
  noted.set(L, new Set([...notedIndexTargets(L), ...found]));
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
