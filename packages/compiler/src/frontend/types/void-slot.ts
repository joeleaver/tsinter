/* The places of a program in void mode that hold what a `() => void` call
 * gave (SEMANTICS.md S083, lowering/thenables/void-mode.ts).
 *
 * TypeScript lets a cast turn `{ r: void }` into `{ r: undefined }`, so in
 * void mode a field or element of either type is the one union
 *
 *   undefinedT | voidValue
 *
 * and such a cast changes nothing. A union with a `void` part has the
 * voidValue arm beside its own. One of `undefined` and other types
 * (`string | undefined`, every optional field) has none: a kept value stops
 * by name where it would go into one. */
import { type IrType, UNDEFINED_T, VOID_VALUE } from "../../ir/nodes.js";
import type { UnionRegistry } from "./registries.js";

/** A `void` or `undefined` field or element, in void mode. */
export function voidSlotType(ctx: { readonly unions: UnionRegistry }): IrType & { kind: "union" } {
  return { kind: "union", unionId: ctx.unions.intern([UNDEFINED_T, VOID_VALUE]) };
}

/** `t`, or in void mode the type of a place (a Map value, a class field, a
 * type argument) whose type maps to void. */
export function voidHeld<T extends IrType | null>(ctx: { readonly unions: UnionRegistry; readonly voidMode?: boolean | undefined }, t: T): T | IrType {
  return t?.kind === "void" && ctx.voidMode === true ? voidSlotType(ctx) : t;
}
