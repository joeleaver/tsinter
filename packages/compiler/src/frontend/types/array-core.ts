/* The ARRAY CORES of type mapping: `T[]` and fixed tuples (mapType's
 * array and tuple branches), and the array-extending interfaces that
 * share them.
 *
 * An array-extending interface is an interface that extends
 * `Array<E>`/`ReadonlyArray<E>` and adds named members (Playweft's
 * `PwContacts extends ReadonlyArray<PwContactPair> { first; second;
 * began }`), or an array or tuple intersected with object members
 * (`T[] & { first: S }`, `[A, B] & { readonly impulse: number }`, what
 * `Object.assign` and an `asserts o is T & {…}` helper produce). Its IR
 * type is its CORE: a tuple record when it is fixed-arity (numeric
 * members `0..n-1` and `length: n`, as `PwContactPair` has, or a tuple
 * part), else the array of its element type. The named members are not
 * part of the IR type: a value keeps them in its extras table
 * (frontend/lowering/array-extras/), so the core's operations (length,
 * index reads, iteration, the array methods) are the core's own, and
 * upcasting to the plain array type is the identity. */
import * as ts from "../ts7/adapter.js";
import { arrayOf, DYN, JSVAL, type IrType } from "../../ir/nodes.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { mapType } from "./map-type.js";
import { slotOfMember } from "./node-options.js";
import { arrayIfaceOf } from "./array-iface.js";
import { isUnitOnlyTsType } from "./type-queries.js";
import { unitSlotType } from "./thenable-slot.js";

/** `E[]` for an element type, or null when the element does not map. */
export function arrayCoreOf(elemTs: ts.Type, ctx: TypeMapperCtx): IrType | null {
  let elem = mapType(elemTs, ctx);
  // `undefined[]` (sparse literals — `[,]` — and explicit annotations):
  // the element rides the unit-only union like a record field would; the
  // VOID mapping is a return-position artifact, not a value.
  if (elem?.kind === "void" && isUnitOnlyTsType(elemTs)) elem = unitSlotType(ctx, elemTs, "element");
  // A jsval element ABSORBS the array: `any[]` (and every array whose
  // element is an island value — `GeneratedFile[]`, `ModelMessage[]`,
  // `any[][]`) IS the island array, one engine value, every operation on
  // it an engine op. Unit H (board #259, Joe's ruling D2) retired the old
  // literal-`any[]` carve-out — a static array of handles — because that
  // representation made every crossing between `any[]` and `any` a COPY
  // (a push through one side was lost, `===` was false) on every lane;
  // with no second representation there is nothing to copy
  // (SEMANTICS.md S014's unit-H amendment).
  if (elem?.kind === "jsval") return JSVAL;
  // RegExp elements ride REF (scr_regex_retain_v/release_v, no trace —
  // a regex holds only its bytecode and source): the derived-pattern
  // idiom `[bases].map(ps => new RegExp(...))` builds real regex
  // arrays, elements flow into the regex intrinsics unchanged, and
  // indexOf/includes/=== are the REF kind's pointer identity — exactly
  // JS object identity for RegExp values.
  // Set and Map elements ride REF too, behind a refusal lift (GH #1176).
  if (
    !elem ||
    elem.kind === "void" ||
    ((elem.kind === "map" || elem.kind === "set") && ctx.listOfCollections?.() !== true) ||
    elem.kind === "url" ||
    elem.kind === "searchParams" ||
    elem.kind === "stats" ||
    elem.kind === "spawnRes" ||
    elem.kind === "netSocket" ||
    elem.kind === "dgramSocket" ||
    elem.kind === "testCtx" ||
    elem.kind === "httpReq" ||
    elem.kind === "httpRes" ||
    elem.kind === "httpClientReq" ||
    elem.kind === "secureCtx" ||
    elem.kind === "fsWatcher" || elem.kind === "fileHandle" ||
    elem.kind === "childStream" ||
    elem.kind === "procStream" ||
    elem.kind === "generator"
  ) {
    return null; // ScrArr has no element kind for these yet
  }
  // A dyn ELEMENT makes the WHOLE array the checked-dynamic value:
  // `unknown[]`, `object[]`, and the collapsed `(string | object)[]`
  // (the plugins-slot shape) — the checked-dynamic tree has real arrays, so length/
  // index/push/iteration ride the keyed-dyn paths, while a dyn-element
  // STATIC array has no backend representation (ScrArr has no dyn
  // element kind). This is dynFallbackType's JS stance promoted into
  // the mapping itself; construction sites build dynArrLit (the checked-dynamic tree
  // array literal) and typed sources convert per element at the slot.
  if (elem.kind === "dyn") return DYN;
  // ChildProcess[] (the running-apps list) and Server[] (the [...set]
  // drain of the auxiliary-server registries): handles are ordinary
  // refcounted REF elements (their `_v` adapters, no trace — both drop
  // their closures at their terminal event).
  return arrayOf(elem);
}

/** A fixed tuple `[A, B, …]` (n >= 1 required elements): an interned
 * RECORD shape flagged `tuple`, one field per position named by its index. */
export function tupleCoreOf(args: readonly ts.Type[], ctx: TypeMapperCtx): IrType | null {
  const fields: { name: string; type: IrType }[] = [];
  for (let i = 0; i < args.length; i++) {
    let et = slotOfMember(args[i]!, mapType(args[i]!, ctx), ctx);
    // A unit-only element (`[number, undefined]`) rides the unit-only
    // union, the record-field rule.
    if (et?.kind === "void" && isUnitOnlyTsType(args[i]!)) et = unitSlotType(ctx, args[i]!, { tuple: String(i) });
    // dyn ELEMENTS map now — `[string, unknown]`, the Object.entries
    // tuple over an `unknown`-valued index signature (the pricing-table
    // normalizer shape): the slot has the overflow map's RC/JSON/dyn
    // plumbing, values arrive dyn or convert via dynFrom.
    if (!et || et.kind === "void") return null;
    // A jsval MEMBER absorbs the tuple (bare jsval fields have no shape
    // slot — the record-field rule), exactly like record fields below.
    if (et.kind === "jsval") return JSVAL;
    fields.push({ name: String(i), type: et });
  }
  fields.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { kind: "record", shapeId: ctx.shapes.intern(fields, true) };
}

/** The core of an array-extending interface (array-iface.ts): undefined
 * when `t` is not one, null when it is one this tier refuses or whose
 * element types do not map. */
export function arrayIfaceCoreOf(t: ts.Type, ctx: TypeMapperCtx): IrType | null | undefined {
  const a = arrayIfaceOf(t, ctx);
  if (a === undefined) return undefined;
  if ("refuse" in a) return null;
  return a.core.kind === "array" ? arrayCoreOf(a.core.elem, ctx) : tupleCoreOf(a.core.elems, ctx);
}
