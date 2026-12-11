/* The KEYED representation of an index-signature shape with named members
 * (Playweft's `PwHeard`: `readonly name: string; readonly seat: number;
 * readonly [field: string]: string | number | boolean | PwObject`, and the
 * `asserts o is R & { readonly name: V }` narrowing of a `Record`).
 *
 * TypeScript requires every named property of a type with a string index
 * signature to be assignable to the signature's value type, so such a
 * shape is, as a value, a plain string-keyed object whose named members
 * are keys like any other. Mapped as a pure index-signature record (no
 * struct slots, every key in the overflow map), it keeps Node's insertion
 * order for its named members too (`{ hp: 3, who: 'x', name: 'hit', seat:
 * 2 }`: the fields defined first, then `name` and `seat`), and it shares
 * one representation with the `Record` it was built as, so the value flows
 * between the two types without a copy.
 *
 * The rule applies when the shape has a string index signature and every
 * named property is a data property (not a method or accessor) whose own
 * mapped type FITS the index value type: equal to it, or a union of (or a
 * single) arm of the index value's union. A named member is then read and
 * written as its key (field-target.ts's overflow path: the same test,
 * keyedMemberFits); its declared type is narrower than the slot's, and a
 * read converts to it with a check. A shape any of whose members does not
 * fit keeps its struct-plus-overflow (hybrid) layout.
 *
 * Only where the program needs it (Joe's ruling 4 of the Playweft getters
 * design): the rule applies to the index value types some
 * Object.defineProperty onto an index-signature record names
 * (TypeMapperCtx.keyedLive, found by a previous lowering pass:
 * lowering/record-attrs/live.ts). Every other shape keeps the layout it
 * had, so a program that defines no property lowers exactly as before. */
import * as ts from "../ts7/adapter.js";
import { typeEquals, typeKey, type IrType } from "../../ir/nodes.js";
import { mapType } from "./map-type.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";

const NON_DATA = ts.SymbolFlags.Method | ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor;

/** The registries a stable key reads. */
export interface KeyLookup {
  unions: { get(id: string): { arms: readonly IrType[] } | undefined };
  shapes: { get(id: string): { fields: readonly { name: string }[]; indexValue?: IrType } | undefined };
}

/** A key of the IR type `t` that is the same in every lowering pass of a
 * program (union and shape ids are numbered in the order a pass meets
 * them, so typeKey is not): unions by their arms, records by their member
 * names, arrays by their element. Two types with one key share the keyed
 * rule's decision, which is only ever a choice of layout. */
export function stableTypeKey(t: IrType, look: KeyLookup, depth = 0): string {
  if (depth > 3) return "...";
  switch (t.kind) {
    case "union": {
      const arms = look.unions.get(t.unionId)?.arms ?? [];
      return `U(${arms.map((a) => stableTypeKey(a, look, depth + 1)).join("|")})`;
    }
    case "record": {
      const shape = look.shapes.get(t.shapeId);
      if (shape === undefined) return "R?";
      const iv = shape.indexValue === undefined ? "" : `[${stableTypeKey(shape.indexValue, look, depth + 1)}]`;
      return `R{${shape.fields.map((f) => f.name).join(",")}${iv}}`;
    }
    case "array":
      return `A<${stableTypeKey(t.elem, look, depth + 1)}>`;
    default:
      return typeKey(t);
  }
}

/** Does the IR type `declared` fit in the index value `iv`: equal to it, or
 * every arm of it an arm of `iv`'s union? */
export function fitsIndexValue(declared: IrType, iv: IrType, unionArms: (unionId: string) => readonly IrType[] | undefined): boolean {
  if (typeEquals(declared, iv)) return true;
  if (iv.kind !== "union") return false;
  const ivArms = unionArms(iv.unionId);
  if (ivArms === undefined) return false;
  const arms = declared.kind === "union" ? (unionArms(declared.unionId) ?? [declared]) : [declared];
  return arms.every((a) => ivArms.some((b) => typeEquals(a, b)));
}

/** Is `p` a named DATA property (a property signature, a class-less
 * literal member, or a mapped type's synthetic member), not a method or
 * accessor? */
export function isDataProperty(p: ts.Symbol): boolean {
  return (p.flags & ts.SymbolFlags.Property) !== 0 && (p.flags & NON_DATA) === 0;
}

/** The pure index-signature record a shape with a string index signature
 * whose named members all fit `indexValue` maps to, or null when the
 * shape keeps its hybrid layout (no string signature, no named member, or
 * a member that is not a fitting data property). */
export function keyedIndexShape(widened: ts.Type, indexValue: IrType | undefined, ctx: TypeMapperCtx): IrType | null {
  if (indexValue === undefined || ctx.keyedLive === undefined || ctx.keyedLive.size === 0) return null;
  if (!ctx.keyedLive.has(stableTypeKey(indexValue, ctx))) return null;
  const { checker } = ctx;
  if (checker.getIndexInfosOfType(widened).every((info) => (info.keyType.flags & ts.TypeFlags.Number) !== 0)) return null;
  const props = checker.getPropertiesOfType(widened);
  if (props.length === 0) return null;
  const arms = (id: string): readonly IrType[] | undefined => ctx.unions.get(id)?.arms;
  for (const p of props) {
    // A symbol-keyed member has no string key to live under.
    if (!isDataProperty(p) || p.name.startsWith("__@")) return null;
    const t = mapType(checker.getTypeOfSymbol(p), ctx);
    if (t === null || !fitsIndexValue(t, indexValue, arms)) return null;
  }
  return { kind: "record", shapeId: ctx.shapes.intern([], false, indexValue, []) };
}
