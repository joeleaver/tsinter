/* What a rest over a copied record carries (rest-over-copy.ts), by type: the
 * fields its original can have beyond the copy's, and what kinds of value
 * are in them, at any depth. rest-uses.ts asks it of every use. */
import { accessorSlotProp, type IrType, typeKey } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { isScalar } from "../width-copy-tables.js";
import type { Copies } from "./detect.js";
import type { Slots } from "./slots.js";

/** What one rest can carry: the fields by name, and the values under the
 * keys only the run knows (an index signature's). */
export interface Carried {
  readonly fields: Map<string, IrType[]>;
  readonly keyed: IrType[];
}

/** How dynamic code can handle a value. `other`: a value some operation on
 * it stops for by name (an instance, a Date, a dynamic value), or one that
 * can have lost fields itself (GH #313): it shows less than Node's. */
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
export type Shapes = { readonly L: Lowerer; readonly slots: Pick<Slots, "mayLack" | "mayHole">; readonly copies: Pick<Copies, "lose"> };

/** The kind of a value of type `t`, which is no union. */
export function kindOf({ L, slots, copies }: Shapes, t: IrType): Kind {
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
      if (copies.lose(t, new Set(shape.fields.map((f) => f.name)))) return "other";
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

/** The types in what the rests carry, at any depth, and what is asked of them:
 * each answer is found once for all of them. */
export class CarriedTypes {
  /** By key, each type with the keys of those it holds directly. */
  private readonly all = new Map<string, { type: IrType; holds: readonly string[] }>();
  private readonly kinds = new Map<string, Kind>();
  private readonly unfit = new Map<readonly Kind[], ReadonlySet<string>>();
  private readonly withText = new Map<string, boolean>();

  constructor(private readonly shapes: Shapes, types: Iterable<IrType>) {
    const { L } = shapes;
    for (const type of allIn(L, types)) this.all.set(typeKey(type), { type, holds: partsOf(L, type).flatMap((t) => armsOf(L, t)).map(typeKey) });
  }

  list(): IrType[] {
    return [...this.all.values()].map(({ type }) => type);
  }

  kind(t: IrType): Kind {
    const key = typeKey(t);
    let kind = this.kinds.get(key);
    if (kind === undefined) this.kinds.set(key, (kind = kindOf(this.shapes, t)));
    return kind;
  }

  /** Are all values in one of type `t`, that one included, of `kinds` (a list
   * asked again is the same object)? */
  fit(t: IrType, kinds: readonly Kind[]): boolean {
    let unfit = this.unfit.get(kinds);
    if (unfit === undefined) this.unfit.set(kinds, (unfit = this.holdersOf((x) => !kinds.includes(this.kind(x)))));
    return armsOf(this.shapes.L, t).every((a) => {
      const key = typeKey(a);
      return this.all.has(key) ? !unfit.has(key) : allIn(this.shapes.L, [a]).every((x) => kinds.includes(this.kind(x)));
    });
  }

  /** Those `is` holds for, and those that hold one, at any depth. */
  private holdersOf(is: (t: IrType) => boolean): ReadonlySet<string> {
    const heldBy = new Map<string, string[]>();
    const found = new Set<string>();
    for (const [key, { type, holds }] of this.all) {
      if (is(type)) found.add(key);
      for (const held of holds) {
        const had = heldBy.get(held);
        if (had === undefined) heldBy.set(held, [key]);
        else had.push(key);
      }
    }
    // (What is added on the way is gone through too.)
    for (const key of found) for (const holder of heldBy.get(key) ?? []) found.add(holder);
    return found;
  }

  /** Can a value of one of them hold itself? (Take away, again and again, the
   * ones nothing left holds: a circle stays.) */
  mayBeCircular(): boolean {
    const holders = new Map<string, number>();
    for (const { holds } of this.all.values()) for (const held of holds) holders.set(held, (holders.get(held) ?? 0) + 1);
    const free = [...this.all.keys()].filter((key) => !holders.has(key));
    let taken = 0;
    for (let key = free.pop(); key !== undefined; key = free.pop()) {
      taken++;
      for (const held of this.all.get(key)!.holds) {
        const left = holders.get(held)! - 1;
        holders.set(held, left);
        if (left === 0) free.push(held);
      }
    }
    return taken < this.all.size;
  }

  /** Is there a string in a value of type `t` (any type)? */
  hasText(t: IrType): boolean {
    const key = typeKey(t);
    let has = this.withText.get(key);
    if (has === undefined) this.withText.set(key, (has = allIn(this.shapes.L, [t]).some((x) => x.kind === "string")));
    return has;
  }
}

/** Does it carry only immutable primitives? */
export const holdsScalars = (L: Lowerer, { fields, keyed }: Carried): boolean =>
  allIn(L, [...keyed, ...[...fields.values()].flat()]).every(isScalar);
