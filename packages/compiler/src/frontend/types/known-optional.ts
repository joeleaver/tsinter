/* The record fields a pass knows as optional before it lowers any code.
 *
 * `{ first: X | undefined }` and `{ first?: X }` are one shape, and the `?`
 * joins it when the second type is first mapped. Code lowered before that
 * has taken `first` for a key of every record (record-order/undecided.ts).
 * lower-entry.ts then lowers again with the fields that got their `?` late
 * (LowererMode.optionalLive), and this gives them it as soon as their shape
 * is complete.
 *
 * Ids are numbered in the order a pass meets the types, so a field is named
 * by its shape's structure (optionalFieldKey). A shape inside a type that is
 * still being mapped has no such name yet: it waits until that type is
 * complete, before which no code of it is lowered. */
import { createHash } from "node:crypto";
import { accessorSlotProp, typeKey, type IrRecordShape, type IrType } from "../../ir/nodes.js";

/** How the names read the registries: null for a shape or a union that is
 * not complete. */
export interface CompleteTypes {
  shape(id: string): IrRecordShape | null;
  arms(unionId: string): readonly IrType[] | null;
}

/** The complete types of a pass's registries. */
export function completeTypes(L: {
  shapes: { settled(id: string): IrRecordShape | undefined };
  unions: { settled(id: string): { arms: readonly IrType[] } | undefined };
}): CompleteTypes {
  return { shape: (id) => L.shapes.settled(id) ?? null, arms: (id) => L.unions.settled(id)?.arms ?? null };
}

/** Levels of nesting a name tells apart; recursive types go on for ever. */
const DEPTH = 6;

const digest = (s: string): string => createHash("sha256").update(s).digest("base64").slice(0, 22);

/** Names, the same in every pass over a program, of complete shapes. */
export class ShapeNames {
  private readonly known = new Map<string, string>();

  /** `membersOf`: the members a union is named by, where not all of them; one
   * alone is the type itself (opened-order.ts). */
  constructor(private readonly types: CompleteTypes, private readonly membersOf: (arms: readonly IrType[]) => readonly IrType[] = (arms) => arms) {}

  /** The name of a shape; null while a type it holds is not complete. */
  of(shapeId: string): string | null {
    return this.record(shapeId, DEPTH);
  }

  /** The name of any type, by the same rule. */
  ofType(t: IrType): string | null {
    return this.type(t, DEPTH);
  }

  private memo(key: string, build: () => string | null): string | null {
    const hit = this.known.get(key);
    if (hit !== undefined) return hit;
    const text = build();
    if (text === null) return null;
    const name = digest(text);
    this.known.set(key, name);
    return name;
  }

  private record(id: string, depth: number): string | null {
    if (depth === 0) return "";
    return this.memo(`${id} ${depth}`, () => {
      const shape = this.types.shape(id);
      if (shape === null) return null;
      return this.spelled(shape, depth);
    });
  }

  /** The name a plain record with these fields has once it is a shape. */
  ofFields(fields: IrRecordShape["fields"]): string | null {
    const text = this.spelled({ fields }, DEPTH);
    return text === null ? null : digest(text);
  }

  private spelled(shape: Pick<IrRecordShape, "fields" | "tuple" | "indexValue">, depth: number): string | null {
    const parts: unknown[] = [shape.tuple === true, shape.indexValue === undefined ? null : this.type(shape.indexValue, depth - 1)];
    if (shape.indexValue !== undefined && parts[1] === null) return null;
    for (const f of shape.fields) {
      const t = this.type(f.type, depth - 1);
      if (t === null) return null;
      parts.push([f.name, f.internal === true, t]);
    }
    return JSON.stringify(parts);
  }

  private union(id: string, depth: number): string | null {
    if (depth === 0) return "";
    return this.memo(`${id} ${depth}`, () => {
      const all = this.types.arms(id);
      const arms = (all && this.membersOf(all))?.map((a) => this.type(a, depth - 1)) ?? null;
      // (the arms are sorted by names that hold ids)
      return arms === null || arms.includes(null) ? null : JSON.stringify(arms.sort());
    });
  }

  /** The one member that the union `id` is named by, if it is one. */
  private onlyMember(id: string): IrType | null {
    const all = this.types.arms(id);
    const named = all === null || all.length < 2 ? [] : this.membersOf(all);
    return named.length === 1 ? named[0]! : null;
  }

  /** typeKey, with structure in place of ids. */
  private type(t: IrType, depth: number): string | null {
    let complete = true;
    const name = typeKey(t).replace(/\b(record|union):([ru]\d+)\b/g, (_, kind: string, id: string) => {
      const only = kind === "union" ? this.onlyMember(id) : null;
      if (only !== null) {
        const own = this.type(only, depth);
        complete &&= own !== null;
        return own ?? "";
      }
      const inner = kind === "record" ? this.record(id, depth) : this.union(id, depth);
      complete &&= inner !== null;
      return `${kind}:${inner}`;
    });
    return complete ? name : null;
  }
}

/** The name of a field, the same in every pass. */
export const optionalFieldKey = (shapeName: string, field: string): string => `${shapeName}\0${field}`;

/** Can a record of this shape keep a key that holds undefined once the field
 * is optional: no tuple, no accessor (record-order/shape.ts orderedShape)? */
export function keepsUndefinedKeys(shape: IrRecordShape): boolean {
  return shape.tuple !== true && shape.fields.every((f) => accessorSlotProp(f.name) === null);
}

/** Gives the fields of `live` their `?` (ShapeRegistry). */
export class KnownOptional {
  private readonly names: ShapeNames;
  private readonly fieldNames: ReadonlySet<string>;
  private waiting: IrRecordShape[] = [];
  /** The fields made optional so far, by the id of their shape. */
  readonly given = new Map<string, Set<string>>();

  constructor(private readonly live: ReadonlySet<string>, types: CompleteTypes) {
    this.names = new ShapeNames(types);
    this.fieldNames = new Set([...live].map((k) => k.slice(k.indexOf("\0") + 1)));
  }

  /** `shape` has its fields. */
  add(shape: IrRecordShape): void {
    if (!shape.fields.some((f) => this.fieldNames.has(f.name)) || !keepsUndefinedKeys(shape)) return;
    if (!this.mark(shape)) this.waiting.push(shape);
  }

  /** A recursive type is complete. */
  completed(): void {
    if (this.waiting.length > 0) this.waiting = this.waiting.filter((s) => !this.mark(s));
  }

  /** False while the shape has no name. */
  private mark(shape: IrRecordShape): boolean {
    const name = this.names.of(shape.id);
    if (name === null) return false;
    for (const f of shape.fields) {
      if (!this.live.has(optionalFieldKey(name, f.name))) continue;
      f.optional = true;
      if (!this.given.has(shape.id)) this.given.set(shape.id, new Set());
      this.given.get(shape.id)!.add(f.name);
      // A dynamic value checked into the record keeps its keys too, those
      // that hold undefined included (backend dyn/check-order.ts).
      if (shape.indexValue === undefined) shape.literalKeys = true;
    }
    return true;
  }
}
