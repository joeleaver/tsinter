/* Record families: record types of scalars and arrays of scalars that differ
 * only in optional fields and that flow into one another get ONE shape
 * (GH #993, #994).
 *
 * `{ w: number }` where `{ w: number; s?: string }` is expected is a copy, and
 * a program that could tell the copy from the object is refused (SEMANTICS.md
 * S125). Such a program is lowered again with the two types as one shape, so
 * that nothing is copied (lowering/last-step.ts). A lowering that is refused
 * notes the pairs here; the next one is given the families they make.
 *
 * Ids are numbered per lowering, so members are named by their structure
 * (ShapeNames), and a field's type is kept as its arms, which hold no id. */
import { accessorSlotProp, isArrayIndexKey, isUnitType, typeEquals, typeKey, UNDEFINED_T, type IrRecordShape, type IrType, type SrcLoc } from "../../ir/nodes.js";
import type * as ts from "../ts7/adapter.js";
import { type CompleteTypes, ShapeNames } from "./known-optional.js";

type Fields = IrRecordShape["fields"];

/** A field, the same in every lowering. */
interface FamilyField {
  readonly name: string;
  /** Its type without undefined: one arm, or null beside it. */
  readonly arms: readonly IrType[];
  readonly optional: boolean;
}

interface Member {
  readonly name: string;
  readonly fields: readonly FamilyField[];
}

/** A number, a string, a boolean, a bigint, or an array of such, to any depth.
 * It holds no id, so its name is complete at once and the same in every
 * lowering. Two types share an array only where its elements are of one type:
 * the array is one object, and each may write to it. */
const isFieldData = (t: IrType): boolean =>
  t.kind === "array" ? isFieldData(t.elem) : ["f64", "string", "bool", "bigint"].includes(t.kind);

/** The type of a record's field as its arms, without undefined, or null
 * where a field of a family may not have it. The one place that says which
 * types may: a scalar or an array of them, alone or beside null. */
function fieldArms(t: IrType, types: CompleteTypes): readonly IrType[] | null {
  const arms = t.kind === "union" ? types.arms(t.unionId) : [t];
  const data = arms?.filter((a) => !isUnitType(a)) ?? [];
  if (data.length !== 1 || !isFieldData(data[0]!)) return null;
  return arms!.filter((a) => a.kind !== "undefinedT");
}

const holdsUndefined = (t: IrType, types: CompleteTypes): boolean =>
  t.kind === "union" && types.arms(t.unionId)?.some((a) => a.kind === "undefinedT") === true;

/** The shape as a member, or null where it cannot be one. */
function memberOf(shape: IrRecordShape | null, types: CompleteTypes, names: ShapeNames): Member | null {
  if (shape === null || shape.tuple === true || shape.indexValue !== undefined || shape.fields.length === 0) return null;
  const name = names.of(shape.id);
  if (name === null) return null;
  const fields: FamilyField[] = [];
  for (const f of shape.fields) {
    const arms = fieldArms(f.type, types);
    // (A name Object.prototype has is found on a record without the key.)
    if (arms === null || f.internal === true || f.added === true || f.name.startsWith("%") || accessorSlotProp(f.name) !== null || f.name in Object.prototype) return null;
    // Node lists an integer key before all others, whenever it was made; a copy
    // or a family's shape would list one it adds last (GH #1165).
    if (isArrayIndexKey(f.name)) return null;
    // A field that must be there and may hold undefined has its key always.
    if (f.optional !== true && holdsUndefined(f.type, types)) return null;
    fields.push({ name: f.name, arms, optional: f.optional === true });
  }
  return { name, fields };
}

const sameArms = (a: readonly IrType[], b: readonly IrType[]): boolean =>
  a.length === b.length && a.every((x) => b.some((y) => typeEquals(x, y)));

/** The fields of the family these members make, in the order of a shape's;
 * null where they make none. A field some member requires and a record of
 * another may lack is read as required there, so it has one type beside
 * undefined. */
function familyOf(members: readonly Member[]): FamilyField[] | null {
  const out: FamilyField[] = [];
  for (const name of new Set(members.flatMap((m) => m.fields.map((f) => f.name)))) {
    const held = members.flatMap((m) => m.fields.filter((f) => f.name === name));
    const { arms } = held[0]!;
    const some = held.some((f) => f.optional);
    if (!held.every((f) => sameArms(f.arms, arms)) || (held.length < members.length && !some)) return null;
    if (some && arms.length > 1 && held.some((f) => !f.optional)) return null;
    out.push({ name, arms, optional: some });
  }
  return out.sort((p, q) => (p.name < q.name ? -1 : p.name > q.name ? 1 : 0));
}

/** Do the two differ only in fields that are optional where they are not in
 * both? Types without a common field are none of one another's. */
const isPair = (a: Member, b: Member): boolean =>
  a.fields.some((f) => b.fields.some((g) => g.name === f.name)) && familyOf([a, b]) !== null;

/** The families of one lowering, and the pairs it finds. */
export class RecordFamilies {
  /** Members by name: the fields of the family each belongs to. */
  private readonly families = new Map<string, readonly FamilyField[]>();
  /** The refused places (tuple-arms.ts atKey), each with the names of the
   * members that must be one shape there, two by two, or null where something
   * else is refused there too. */
  private readonly places = new Map<string, readonly (readonly [string, string])[] | null>();
  private readonly pairs: [Member, Member][];
  /** Did this lowering find a pair that the ones before it did not? */
  grew = false;
  /** Why this lowering may not be the program, once it is over: something
   * may read or make a record of a family without what it owes it. */
  unsafe: string | null = null;

  /** `from`: the lowering whose pairs, with those it was given, are this
   * one's families; null for none. */
  constructor(from: RecordFamilies | null) {
    this.pairs = [...(from?.pairs ?? [])];
    for (const group of groups(this.pairs)) {
      const fields = familyOf(group);
      if (fields !== null) for (const m of group) this.families.set(m.name, fields);
    }
  }

  get on(): boolean {
    return this.families.size > 0;
  }

  /** What this lowering found, as plain data (lowering/pass-check.ts). Every
   * pass notes a place anew: the names there count once, as `lifts` asks. */
  get found(): unknown {
    const places = [...this.places].map(([at, names]) => [at, names && new Set(names.map((two) => two.join("\0")))]);
    return [this.pairs, places, this.grew, this.unsafe];
  }

  /** Notes that the program is refused at `loc` for values of the one shape
   * where the other is meant, for each of `shapes`; null where what is
   * refused there is not only that. Two that are no pair may still be of one
   * family, by a third type (`{ w }`, `{ w; s }` and `{ w; s? }`). */
  note(shapes: readonly (readonly [string, string])[] | null, loc: SrcLoc, types: CompleteTypes): void {
    const names = new ShapeNames(types);
    const both = shapes?.map(([a, b]) => [memberOf(types.shape(a), types, names), memberOf(types.shape(b), types, names)]) ?? [];
    const pairs = both.filter((p): p is [Member, Member] => p[0] !== null && p[1] !== null);
    const at = `${loc.file}\0${loc.start}`;
    const known = this.places.get(at);
    if (known === null || pairs.length === 0 || pairs.length < both.length) {
      this.places.set(at, null);
      return;
    }
    this.places.set(at, [...(known ?? []), ...pairs.map(([a, b]) => [a.name, b.name] as const)]);
    for (const [a, b] of pairs) if (isPair(a, b)) this.addPair(a, b);
  }

  /** Takes in what another lowering without families noted, as if this one had
   * met it next. */
  absorb(other: RecordFamilies): void {
    for (const [at, names] of other.places) {
      const known = this.places.get(at);
      this.places.set(at, known === null || names === null ? null : [...(known ?? []), ...names]);
    }
    for (const [a, b] of other.pairs) this.addPair(a, b);
  }

  private addPair(a: Member, b: Member): void {
    if (this.pairs.some((pair) => pair.every((m) => m.name === a.name || m.name === b.name))) return;
    this.pairs.push([a, b]);
    this.grew = true;
  }

  /** Is the refusal at `loc`, which `found` noted, one that these families
   * lift? */
  lifts(loc: { file: string; start: number }, found: RecordFamilies): boolean {
    return found.places.get(`${loc.file}\0${loc.start}`)?.every(([a, b]) => this.families.has(a) && this.families.get(a) === this.families.get(b)) === true;
  }

  /** The fields every member with these fields has in this lowering. */
  get(name: string): readonly FamilyField[] | undefined {
    return this.families.get(name);
  }
}

/** The families as the registries of one pass see them. */
export class ShapeFamilies {
  private readonly names: ShapeNames;
  /** By the id of a family's shape: the fields that a record may lack and
   * some member requires. */
  private readonly loose = new Map<string, Set<string>>();
  /** Reads of a field a record may lack that need no check: the program tests
   * the field, or calls it optional. */
  readonly tested = new WeakSet<object>();
  /** Did this pass lower a copy of a record that has no slot for one of the
   * record's fields? (lowering/record-families.ts copyFamilyKeys) */
  lost = false;
  private readonly numbers = new Map<ts.Type, number>();

  /** `union` interns the arms of a union. */
  constructor(private readonly table: RecordFamilies, private readonly types: CompleteTypes, private readonly union: (arms: IrType[]) => string) {
    this.names = new ShapeNames(types);
  }

  /** The fields of the family that a record with `fields` is in, or null. */
  of(fields: Fields): Fields | null {
    const name = this.names.ofFields(fields);
    return (name === null ? undefined : this.table.get(name))?.map((f) => {
      const arms = f.optional ? [...f.arms, UNDEFINED_T] : [...f.arms];
      const type: IrType = arms.length === 1 ? arms[0]! : { kind: "union", unionId: this.union(arms.sort((x, y) => (typeKey(x) < typeKey(y) ? -1 : 1))) };
      return { name: f.name, type, ...(f.optional ? { optional: true as const } : {}) };
    }) ?? null;
  }

  /** The shape `id` stands for a member with `fields`. */
  made(id: string, fields: Fields): void {
    const loose = this.loose.get(id) ?? new Set();
    for (const f of fields) if (f.optional !== true && !holdsUndefined(f.type, this.types)) loose.add(f.name);
    this.loose.set(id, loose);
  }

  /** A number for a type of the program, the same each time. */
  numberOf(t: ts.Type): number {
    const n = this.numbers.get(t) ?? this.numbers.size;
    this.numbers.set(t, n);
    return n;
  }

  /** Takes over what a pass whose shapes this one adopts found. */
  adopt(from: ShapeFamilies): void {
    for (const [id, fields] of from.loose) this.loose.set(id, new Set(fields));
  }

  /** The families' shapes. */
  get shapes(): Iterable<string> {
    return this.loose.keys();
  }

  /** Is the field one that a member requires, and that is optional in the
   * family's shape? */
  isLoose(shape: IrRecordShape | undefined, field: string): boolean {
    return shape !== undefined && this.loose.get(shape.id)?.has(field) === true && shape.fields.some((f) => f.name === field && f.optional === true);
  }
}

/** The members that pairs connect. */
function groups(pairs: readonly [Member, Member][]): Member[][] {
  const out: Map<string, Member>[] = [];
  for (const pair of pairs) {
    const met = out.filter((g) => pair.some((m) => g.has(m.name)));
    const all = new Map([...met.flatMap((g) => [...g]), ...pair.map((m) => [m.name, m] as const)]);
    for (const g of met) out.splice(out.indexOf(g), 1);
    out.push(all);
  }
  return out.map((g) => [...g.values()]);
}
