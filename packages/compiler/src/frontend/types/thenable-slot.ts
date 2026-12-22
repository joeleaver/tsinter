/* What a `PromiseLike<T>` slot holds.
 *
 * Two kinds of value reach one: a real promise, and an object written with
 * a `then` of its own. The slot is the union of the two,
 *
 *   PromiseLike<T> = Promise<T> | { then: (done?, failed?) => PromiseLike<void> }
 *
 * so a value keeps its identity, and nothing calls `then` before an await
 * or a resolution does. `then` is declared generic in what the callbacks
 * give (`then<A, B>(...): PromiseLike<A | B>`), and a record field holds
 * ONE function: the instance with A and B void. Its callbacks may still
 * give a promise or a thenable (`A | PromiseLike<A>`), which the result
 * adopts. A use of the result at another type is refused by name where it
 * is written (lowering/thenables/then-call.ts). */
import * as ts from "../ts7/adapter.js";
import { DYN, type IrType, JSVAL, NULL_T, typeEquals, typeKey, UNDEFINED_T, VOID } from "../../ir/nodes.js";
import type { ShapeRegistry, UnionRegistry } from "./registries.js";
import { unitOnlyUnion } from "./type-queries.js";
import { voidSlotType } from "./void-slot.js";

type FuncT = IrType & { kind: "func" };
type UnionT = IrType & { kind: "union" };
type RecordT = IrType & { kind: "record" };

export interface ThenableSlot {
  /** T: what the thenable is fulfilled with. */
  readonly inner: IrType;
  /** The whole slot: `promise` or `record`. */
  readonly union: UnionT;
  readonly promise: IrType & { kind: "promise" };
  readonly record: RecordT;
  /** The record's `then`. */
  readonly then: FuncT;
  /** `then`'s parameters: the callback, null or undefined. */
  readonly done: UnionT;
  readonly failed: UnionT;
  /** A rejection's reason: `unknown` as the type mapper maps it. */
  readonly reason: IrType;
}

interface Registries {
  readonly shapes: ShapeRegistry;
  readonly unions: UnionRegistry;
  readonly sharedDynamic?: boolean | undefined;
}

/** The recursive knot (a void thenable's `then` gives a void thenable) is
 * keyed like a checker type's, by this one object per registry. */
const VOID_THENABLE = { thenable: "void" } as unknown as ts.Type;

const slots = new WeakMap<ShapeRegistry, Map<string, ThenableSlot>>();

function slotsOf(shapes: ShapeRegistry): Map<string, ThenableSlot> {
  let m = slots.get(shapes);
  if (m === undefined) slots.set(shapes, (m = new Map()));
  return m;
}

function unionOf(ctx: Registries, arms: IrType[]): UnionT {
  return { kind: "union", unionId: ctx.unions.intern([...arms].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1))) };
}

/** The slot of `PromiseLike<inner>`. */
export function thenableSlot(ctx: Registries, inner: IrType): ThenableSlot {
  const known = slotsOf(ctx.shapes).get(typeKey(inner));
  if (known !== undefined) return known;
  const isVoid = inner.kind === "void";
  const voidRecord: RecordT = { kind: "record", shapeId: isVoid ? ctx.shapes.recursiveRef(VOID_THENABLE) : thenableSlot(ctx, VOID).record.shapeId };
  const voidPromise: IrType = { kind: "promise", inner: VOID };
  const given = unionOf(ctx, [UNDEFINED_T, voidPromise, voidRecord]);
  const callback = (params: IrType[]): UnionT => unionOf(ctx, [{ kind: "func", params, ret: given }, NULL_T, UNDEFINED_T]);
  const done = callback(isVoid ? [] : [inner]);
  const reason = ctx.sharedDynamic === true ? JSVAL : DYN;
  const failed = callback([reason]);
  const then: FuncT = { kind: "func", params: [done, failed], ret: unionOf(ctx, [voidPromise, voidRecord]) };
  const fields = [{ name: "then", type: then }];
  const record: RecordT = {
    kind: "record",
    shapeId: isVoid ? ctx.shapes.finalizeRecursive(VOID_THENABLE, fields) : ctx.shapes.intern(fields),
  };
  const promise: ThenableSlot["promise"] = { kind: "promise", inner };
  const slot: ThenableSlot = { inner, union: unionOf(ctx, [promise, record]), promise, record, then, done, failed, reason };
  slotsOf(ctx.shapes).set(typeKey(inner), slot);
  return slot;
}

/** What a `() => void` function gave: undefined | Promise<void> | a void
 * thenable (lowering/thenables/given-value.ts). */
export function givenUnion(ctx: Registries): UnionT {
  const slot = thenableSlot(ctx, VOID);
  return unionOf(ctx, [UNDEFINED_T, slot.promise, slot.record]);
}

/** Where a program keeps what a `() => void` function gave for a promise to
 * adopt (lowering/thenables/void-places.ts): `void | Promise<void>` unions,
 * and the void fields (by name), tuple elements (by position, "*" for any)
 * and array elements a promise may adopt a value from. */
export interface VoidPlaces {
  readonly unions: boolean;
  readonly fields: ReadonlySet<string>;
  readonly tupleElements: ReadonlySet<string>;
  readonly elements: boolean;
}

/** A void field, tuple element or array element. */
export type VoidSlot = { readonly field: string } | { readonly tuple: string } | "element";

/** Whether the void `slot` holds the given type. */
export function slotHoldsGiven(places: VoidPlaces | undefined, slot: VoidSlot): boolean {
  if (places === undefined) return false;
  if (slot === "element") return places.elements;
  if ("field" in slot) return places.fields.has(slot.field);
  return places.tupleElements.has(slot.tuple) || places.tupleElements.has("*");
}

/** A unit-only field or element's type (type-queries.ts unitOnlyUnion), or
 * the given type for a void one a promise may adopt a value from. In void
 * mode a `void` or `undefined` one holds any value a void call gave. */
export function unitSlotType(ctx: Registries & { voidPlaces?: VoidPlaces | undefined; voidMode?: boolean | undefined }, t: ts.Type, slot: VoidSlot): IrType {
  if (ctx.voidMode === true && (t.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0) return voidSlotType(ctx);
  return (t.flags & ts.TypeFlags.Void) !== 0 && slotHoldsGiven(ctx.voidPlaces, slot) ? givenUnion(ctx) : unitOnlyUnion(ctx.unions);
}

/** Whether `PromiseLike<t>` has a slot: the dynamic values keep theirs (a
 * dynamic thenable is the runtime's to call), and no promise is fulfilled
 * with a promise or a thenable. */
export function canFulfilThenable(t: IrType): boolean {
  return t.kind !== "dyn" && t.kind !== "jsval" && t.kind !== "promise" && t.kind !== "union";
}

function slotOfArms(ctx: Registries, arms: readonly IrType[]): ThenableSlot | null {
  for (const slot of slots.get(ctx.shapes)?.values() ?? []) {
    if (!arms.some((a) => typeEquals(a, slot.record))) continue;
    return arms.every((a) => a.kind === "undefinedT" || typeEquals(a, slot.record) || typeEquals(a, slot.promise)) ? slot : null;
  }
  return null;
}

/** The slot whose record `t` is, or whose arms the union `t` holds (beside
 * undefined at most: `void | PromiseLike<void>`). Null for any other type, a
 * plain promise included. */
export function thenableSlotOf(ctx: Registries, t: IrType): ThenableSlot | null {
  if (t.kind === "record") return slotOfArms(ctx, [t]);
  return t.kind === "union" ? slotOfArms(ctx, ctx.unions.get(t.unionId)?.arms ?? []) : null;
}

/** The union mapper's question about its mapped parts. Undefined when no
 * thenable is among them (the mapper's own rules decide); null when one is
 * and the union has no home; else the union's arms in order, a type
 * parameter bound to void (`A | PromiseLike<A>`) being undefined there. */
export function thenableUnionArms(ctx: Registries, arms: readonly IrType[]): IrType[] | null | undefined {
  if (!arms.some((a) => a.kind === "promise") || !arms.some((a) => a.kind === "record")) return undefined;
  const given = new Map(arms.map((a) => (a.kind === "void" ? UNDEFINED_T : a)).map((a) => [typeKey(a), a] as const));
  const out = [...given.values()].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
  return slotOfArms(ctx, out) === null ? null : out;
}
