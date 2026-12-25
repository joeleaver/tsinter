/* What a rest over a copied record carries (rest-over-copy.ts), by type: the
 * fields its original can have beyond the copy's, and what kinds of value
 * are in them, at any depth. rest-uses.ts asks it of every use. */
import { accessorSlotProp, type IrType, typeKey } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { isScalar } from "../width-copy-tables.js";
import type { Slots } from "./slots.js";

/** What one rest can carry: the fields by name, and the values under the
 * keys only the run knows (an index signature's). */
export interface Carried {
  readonly fields: Map<string, IrType[]>;
  readonly keyed: IrType[];
}

/** How dynamic code can handle a value. `other`: a value some operation on
 * it stops for by name (an instance, a Date, a dynamic value). */
export type Kind = "scalar" | "bigint" | "record" | "array" | "func" | "regex" | "other";

/** Names an operation asks a value for by itself (a conversion, an await, a
 * print), or that a read of any value finds on its prototype. */
const ASKED: ReadonlySet<string> = new Set([
  "then", "toJSON", "constructor", "toString", "valueOf", "toLocaleString", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable",
]);

/** Is `name` a field no operation asks for by itself? */
export const isPlainName = (name: string): boolean => !ASKED.has(name) && !name.startsWith("__") && !/[%@]/.test(name);

/** The types a value of type `t` can have in the end. */
export const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []).flatMap((a) => armsOf(L, a)) : [t]);

/** What kindOf asks of the program (slots.ts). */
export type Shapes = { readonly L: Lowerer; readonly slots: Pick<Slots, "mayLack" | "mayHole"> };

/** The kind of a value of type `t`, which is no union. */
export function kindOf({ L, slots }: Shapes, t: IrType): Kind {
  switch (t.kind) {
    case "f64": case "string": case "bool": case "undefinedT": case "nullT": return "scalar";
    case "bigint": case "func": case "regex": return t.kind;
    // (An array that can hold itself has no text: String() of one here
    // would not end.)
    case "array": return slots.mayHole(t.elem) || holdsItself(L, t) ? "other" : "array";
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      if (shape === undefined || shape.fields.some((f) => f.internal === true && shape.tuple !== true || accessorSlotProp(f.name) !== null)) return "other";
      if (shape.tuple === true) return "array";
      if (!shape.fields.every((f) => isPlainName(f.name)) || slots.mayLack(t.shapeId)) return "other";
      return "record";
    }
    default: return "other";
  }
}

/** Can an array of type `t` be an element of its own, through arrays alone? */
function holdsItself(L: Lowerer, t: IrType): boolean {
  const seen = new Set<string>();
  const open = [t];
  for (let a = open.pop(); a !== undefined; a = open.pop()) {
    if (a.kind !== "array") continue;
    if (seen.has(typeKey(a))) return true;
    seen.add(typeKey(a));
    open.push(...armsOf(L, a.elem));
  }
  return false;
}

/** The types a value of type `t` holds directly. */
function partsOf(L: Lowerer, t: IrType): readonly IrType[] {
  if (t.kind === "array") return [t.elem];
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  return shape === undefined ? [] : [...shape.fields.map((f) => f.type), ...(shape.indexValue === undefined ? [] : [shape.indexValue])];
}

/** Every type in a value of one of `types`, those included, unions as their
 * arms. */
export function allIn(L: Lowerer, types: Iterable<IrType>): IrType[] {
  const found = new Map<string, IrType>();
  const open = [...types];
  for (let t = open.pop(); t !== undefined; t = open.pop()) {
    for (const a of armsOf(L, t)) {
      if (found.has(typeKey(a))) continue;
      found.set(typeKey(a), a);
      open.push(...partsOf(L, a));
    }
  }
  return [...found.values()];
}

/** Can a value of one of `types` hold itself? */
export function mayBeCircular(L: Lowerer, types: Iterable<IrType>): boolean {
  return allIn(L, types).some((t) => (t.kind === "record" || t.kind === "array") && allIn(L, partsOf(L, t)).some((x) => typeKey(x) === typeKey(t)));
}

/** Does it carry only immutable primitives? */
export const holdsScalars = (L: Lowerer, { fields, keyed }: Carried): boolean =>
  allIn(L, [...keyed, ...[...fields.values()].flat()]).every(isScalar);
