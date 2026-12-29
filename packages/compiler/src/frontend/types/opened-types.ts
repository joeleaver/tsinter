/* Opened types: an interface whose values are also of narrower record types
 * that code casts or narrows back to is the union of its own plain record and
 * those types (GH #1055 part 3, #1173).
 *
 * As a record of its own the interface has no room for the narrower object, so
 * a value that goes out through it and comes back is a stop. As the union the
 * slot holds the object itself, and both ways are the step from one union to
 * another, which keeps it.
 *
 * A lowering notes the pairs where such a stop is made; the next one is given
 * the types they open (lowering/opened-choice.ts says when). Shape ids are
 * numbered per lowering, so the wide type goes by its structure (ShapeNames):
 * every type with that structure is opened. The narrow ones are kept as checker
 * types, the same in every lowering, and mapped afresh in each. */
import { accessorSlotProp, type IrModule, type IrRecordShape, type IrType, type SrcLoc, typeKey } from "../../ir/nodes.js";
import * as ts from "../ts7/adapter.js";
import { type CompleteTypes, ShapeNames } from "./known-optional.js";
import { ordersShown, type UnionTables } from "./opened-order.js";
import type { GivenIds, GivenUnionIds } from "./registries.js";

/** What a lowering's registries say of its record types. */
export interface NotedShapes {
  readonly types: CompleteTypes;
  /** The checker type a shape was first mapped from. */
  readonly typeOf: ReadonlyMap<string, ts.Type>;
}

/** A plain record: no tuple, no index signature, no accessor. */
const isPlain = (s: IrRecordShape): boolean =>
  s.tuple !== true && s.indexValue === undefined && s.fields.length > 0 && s.fields.every((f) => f.internal !== true && accessorSlotProp(f.name) === null);

/** Does `t` hold only data that is no object of the program: scalars, alone or
 * in a union? */
function isScalar(t: IrType, types: CompleteTypes): boolean {
  if (t.kind === "union") return types.arms(t.unionId)?.every((a) => isScalar(a, types)) === true;
  return ["f64", "string", "bool", "bigint", "nullT", "undefinedT"].includes(t.kind);
}

/** The types that hold `field`, by name, whatever the ids of a lowering. */
const fieldName = (names: ShapeNames, f: IrRecordShape["fields"][number]): string | null => names.ofFields([f]);

/** May the record type `narrow` be a member of `wide` opened? It has all of its
 * fields, with the same types and the same `?`, and one more that is required:
 * where only `?` differs, the two are a record family (S179). */
function fits(wide: IrRecordShape, narrow: IrRecordShape, types: CompleteTypes, names: ShapeNames): boolean {
  if (!isPlain(wide) || !isPlain(narrow) || !wide.fields.every((f) => isScalar(f.type, types))) return false;
  const own = new Map(narrow.fields.map((f) => [f.name, f]));
  const shared = wide.fields.every((f) => {
    const n = own.get(f.name);
    const name = fieldName(names, f);
    return n !== undefined && name !== null && (n.optional === true) === (f.optional === true) && fieldName(names, n) === name;
  });
  const holdsUndefined = (t: IrType): boolean => t.kind === "union" && types.arms(t.unionId)?.some((a) => a.kind === "undefinedT") === true;
  return shared && narrow.fields.some((f) => !wide.fields.some((w) => w.name === f.name) && f.optional !== true && !holdsUndefined(f.type));
}

/** Can a value of type `t` hold the shape `id`? */
function holds(t: IrType, id: string, types: CompleteTypes, seen = new Set<string>()): boolean {
  const key = typeKey(t);
  if (seen.has(key)) return false;
  seen.add(key);
  if (t.kind === "record" && t.shapeId === id) return true;
  const inner = t.kind === "union" ? types.arms(t.unionId) : t.kind === "record" ? types.shape(t.shapeId)?.fields.map((f) => f.type) : null;
  if (inner) return inner.some((x) => holds(x, id, types, seen));
  // (Any other type that names the shape: an array, a function, a map.)
  return new RegExp(`\\brecord:${id}\\b`).test(key);
}

export const placeKey = (loc: SrcLoc): string => `${loc.file}\0${loc.start}`;

/** The ids of a pass's record types and unions. */
export interface PassIds {
  readonly shapes: GivenIds;
  readonly unions: GivenUnionIds;
}

const tablesOf = ({ shapes, unions }: PassIds): UnionTables => ({ types: { shape: shapes.shape, arms: unions.arms }, unions: unions.unions });

/** The pairs a lowering noted, and the types it has opened. */
export class OpenedTypes {
  /** By the name of the wide type: the narrow ones, by theirs. */
  private readonly pairs = new Map<string, Map<string, ts.Type>>();
  private readonly shown = new Set<string>();
  /** Where a pair was noted: file and start. */
  readonly places = new Set<string>();
  /** The nodes a refused lowering was refused at. */
  readonly refusedAt: ts.Node[] = [];
  /** By place: two names of types that a refusal there is about. */
  private readonly uses = new Map<string, (readonly [string, string])[]>();
  private readonly open: ReadonlyMap<string, ReadonlyMap<string, ts.Type>>;
  /** Why the lowering cannot be kept, if it cannot. */
  unsafe: string | null = null;
  /** The modules of passes with opened types whose unions were all shown to
   * have the order they have without (opened-order.ts). */
  readonly ordered = new WeakSet<IrModule>();
  /** The ids of each pass that noted a pair: by its module, and the last's. */
  private readonly ids = new WeakMap<IrModule, PassIds>();
  private lastIds: PassIds | null = null;
  /** The ids that a lowering with opened types gives again, so that every union
   * keeps the order of its members. */
  keptIds: PassIds | null = null;

  /** `from`: the notes whose types are opened; null: none are. */
  constructor(from: OpenedTypes | null) {
    this.open = from?.pairs ?? new Map();
    if (from !== null) this.absorb(from);
  }

  get on(): boolean {
    return this.open.size > 0;
  }

  get found(): boolean {
    return this.pairs.size > 0;
  }

  /** What this lowering noted, as plain data (lowering/pass-check.ts). Every
   * pass notes a place anew: the names there count once, as `lifts` asks. */
  get noted(): unknown {
    const pairs = [...this.pairs].map(([wide, narrow]) => [wide, [...narrow.keys()]]);
    const uses = [...this.uses].map(([at, names]) => [at, new Set(names.map((two) => two.join("\0")))]);
    return [pairs, this.places, uses, this.unsafe];
  }

  /** The wide types noted, for a message. */
  get wide(): readonly string[] {
    return [...this.shown];
  }

  /** A pass is over. */
  noteIds(m: IrModule | null, ids: PassIds): void {
    this.lastIds = ids;
    if (m !== null) this.ids.set(m, ids);
  }

  /** The ids in the module `m` of this lowering, or in its last pass. */
  idsIn(m: IrModule | null): PassIds | null {
    return (m === null ? undefined : this.ids.get(m)) ?? this.lastIds;
  }

  /** A pass with opened types gave `m`: are its unions in the order of the
   * lowering whose ids it was given? */
  noteOrder(m: IrModule, ids: PassIds, openings: ShapeOpenings): void {
    if (this.keptIds === null) return;
    const base = tablesOf(this.keptIds);
    const names = new ShapeNames(base.types);
    const wasNarrower = (wide: string, narrow: string): boolean => {
      const [w, n] = [names.of(wide), names.of(narrow)];
      return w !== null && n !== null && this.isPair(w, n);
    };
    if (ordersShown(tablesOf(ids), (wide, narrow) => openings.isNarrower(wide, narrow), base, wasNarrower)) this.ordered.add(m);
  }

  /** Is `narrow` one of the types that `wide` holds where it is opened? */
  isPair(wide: string, narrow: string): boolean {
    return this.open.get(wide)?.has(narrow) === true;
  }

  /** Is `name` a type opened here, or one that an opened type holds? */
  isPart(name: string): boolean {
    return this.open.has(name) || [...this.open.values()].some((narrow) => narrow.has(name));
  }

  /** The narrow types of the wide type `name`, in the order they were met. */
  of(name: string): readonly ts.Type[] | null {
    const narrow = this.open.get(name);
    return narrow === undefined ? null : [...narrow.values()];
  }

  absorb(other: OpenedTypes): void {
    for (const [wide, narrow] of other.pairs) {
      const known = this.pairs.get(wide) ?? new Map<string, ts.Type>();
      for (const [name, t] of narrow) if (!known.has(name)) known.set(name, t);
      this.pairs.set(wide, known);
    }
    for (const at of other.places) this.places.add(at);
    for (const w of other.shown) this.shown.add(w);
    for (const [at, pairs] of other.uses) this.uses.set(at, [...(this.uses.get(at) ?? []), ...pairs]);
  }

  /** The record types `a` and `b` meet in a refusal at `loc`. */
  noteUse(a: readonly string[], b: readonly string[], loc: SrcLoc, types: CompleteTypes): void {
    const names = new ShapeNames(types);
    const at = placeKey(loc);
    const found = a.flatMap((x) => b.map((y) => [names.of(x), names.of(y)] as const));
    const pairs = found.filter((p): p is readonly [string, string] => p[0] !== null && p[1] !== null);
    if (pairs.length > 0) this.uses.set(at, [...(this.uses.get(at) ?? []), ...pairs]);
  }

  /** Is what is refused at the place `at` about a pair noted here? */
  lifts(at: string): boolean {
    const isPair = (wide: string, narrow: string): boolean => this.pairs.get(wide)?.has(narrow) === true;
    return this.places.has(at) || this.uses.get(at)?.some(([x, y]) => isPair(x, y) || isPair(y, x)) === true;
  }

  /** A value goes between the record type `wide` and `narrow`, one or several
   * record types, at `loc`, and stops there. All of them have to fit. */
  note(wide: string, narrow: readonly string[], loc: SrcLoc, { types, typeOf }: NotedShapes): boolean {
    const names = new ShapeNames(types);
    const shape = types.shape(wide);
    const name = names.of(wide);
    if (shape === null || name === null) return false;
    const found: [string, ts.Type][] = [];
    for (const id of narrow) {
      if (id === wide) continue;
      const n = types.shape(id);
      const own = names.of(id);
      const t = typeOf.get(id);
      if (n === null || own === null || t === undefined || !fits(shape, n, types, names) || holds({ kind: "record", shapeId: id }, wide, types)) return false;
      found.push([own, t]);
    }
    if (found.length === 0) return false;
    const known = this.pairs.get(name) ?? new Map<string, ts.Type>();
    for (const [own, t] of found) if (!known.has(own)) known.set(own, t);
    this.pairs.set(name, known);
    this.shown.add(`{ ${shape.fields.map((f) => f.name).join(", ")} }`);
    this.places.add(placeKey(loc));
    return true;
  }
}

/** The opened types of one pass (ShapeRegistry.opened). */
export class ShapeOpenings {
  private readonly names: ShapeNames;
  private readonly mapping = new Set<string>();

  /** The shapes of each type opened here, by the id of its plain record. */
  private readonly narrower = new Map<string, ReadonlySet<string>>();

  constructor(private readonly table: OpenedTypes, private readonly types: CompleteTypes) {
    this.names = new ShapeNames(types);
  }

  /** The openings of the pass before, whose shape ids hold here. */
  adopt(from: ShapeOpenings): void {
    for (const [wide, narrow] of from.narrower) this.narrower.set(wide, narrow);
  }

  isNarrower(wide: string, narrow: string): boolean {
    return this.narrower.get(wide)?.has(narrow) === true;
  }

  /** Is one of `arms` an opened type, or one that an opened type holds? */
  isIn(arms: readonly IrType[]): boolean {
    return arms.some((a) => {
      const name = a.kind === "record" ? this.names.of(a.shapeId) : null;
      return name !== null && this.table.isPart(name);
    });
  }

  /** Do `arms` hold an opened type and one of its narrower ones? */
  holdPair(arms: readonly IrType[]): boolean {
    const names = arms.flatMap((a) => (a.kind === "record" ? [this.names.of(a.shapeId)] : [])).filter((n) => n !== null);
    return names.some((wide) => names.some((narrow) => this.table.isPair(wide, narrow)));
  }

  /** The arms of the record type `shapeId` where it is opened, else null.
   * `map` maps a checker type. */
  arms(shapeId: string, map: (t: ts.Type) => IrType | null): IrType[] | null {
    const name = this.names.of(shapeId);
    const narrow = name === null ? null : this.table.of(name);
    if (name === null || narrow === null) return null;
    if (this.mapping.has(name)) {
      this.table.unsafe ??= "an opened type holds itself";
      return null;
    }
    this.mapping.add(name);
    try {
      const arms = new Map<string, IrType>();
      for (const t of [{ kind: "record" as const, shapeId }, ...narrow.map(map)]) {
        if (t === null || t.kind !== "record") {
          this.table.unsafe ??= "a narrower type has another form here";
          return null;
        }
        arms.set(typeKey(t), t);
      }
      const others = [...arms.values()].flatMap((a) => (a.kind === "record" && a.shapeId !== shapeId ? [a.shapeId] : []));
      const plain = this.types.shape(shapeId);
      if (others.length > 0 && plain !== null) {
        this.narrower.set(shapeId, new Set(others));
        plain.openedPlain = true;
      }
      return [...arms.values()].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    } finally {
      this.mapping.delete(name);
    }
  }
}

/** The type of an object literal: its value is the plain record, whatever type
 * it goes to. */
export const isLiteralType = (t: ts.Type): boolean => (((t as ts.ObjectType).objectFlags ?? 0) & ts.ObjectFlags.ObjectLiteral) !== 0;
