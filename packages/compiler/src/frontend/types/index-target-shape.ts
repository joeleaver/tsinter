/* A type with fixed fields that takes the layout of an index record (GH #1135):
 *
 *   type Made<A> = { readonly [K in keyof A]: number };
 *   const set: Record<string, number> = {};
 *   for (const k of Object.keys(anims)) set[k] = 1;
 *   return set as Made<A>;
 *
 * In Node that is one object under two types. A struct with a slot per field
 * could only hold a copy of it: a later write, `===`, a key the type does not
 * name and the order of the keys would all show. Mapped as the pure index
 * record, the object passes as it is, and a field is a key read or written by
 * its name (exprs/field-target.ts, as for keyed-index.ts's named members).
 *
 * Only for shapes a slot was refused for (lowering/index-targets.ts notes them,
 * TypeMapperCtx.indexTargets has them), and only where every field is plain
 * data of one type, which is then the index value's. The choice is the whole
 * program's: every type with those fields has the layout. A record of another
 * shape is not copied into it (lowering/index-targets.ts isIndexTargetRecord);
 * literals, spreads and dynamic values enter as they do a `Record`. */
import * as ts from "../ts7/adapter.js";
import { type IrType, typeEquals, typeKey } from "../../ir/nodes.js";
import { isDataProperty } from "./keyed-index.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";

interface Field {
  readonly name: string;
  readonly type: IrType;
  readonly internal?: true;
}

/** The registries a key reads. */
export interface ShapeLookup {
  unions: { get(id: string): { arms: readonly IrType[] } | undefined };
  shapes: { get(id: string): { fields: readonly Field[]; indexValue?: IrType } | undefined };
}

/** Names JavaScript itself looks up on an object. What does so here looks for
 * a slot of the shape and would not see a key. */
const LOOKED_UP: ReadonlySet<string> = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  "toJSON", "then", "next", "return", "throw", "done",
]);

/** A key of `t` that is the same in every pass over a program: the ids of
 * unions and shapes are not. Cut off at a depth, so there are finitely many;
 * two types with one key share a choice of layout, no more. */
function stableKey(t: IrType, look: ShapeLookup, depth = 0): string {
  if (depth > 3) return "...";
  const key = (u: IrType): string => stableKey(u, look, depth + 1);
  switch (t.kind) {
    case "union":
      return `U(${(look.unions.get(t.unionId)?.arms ?? []).map(key).sort().join("|")})`;
    case "record": {
      const shape = look.shapes.get(t.shapeId);
      if (shape === undefined) return "R?";
      const index = shape.indexValue === undefined ? "" : `[${key(shape.indexValue)}]`;
      return `R{${shape.fields.map((f) => `${JSON.stringify(f.name)}:${key(f.type)}`).join(",")}${index}}`;
    }
    case "array":
    case "set":
      return `${t.kind}<${key(t.elem)}>`;
    case "map":
      return `map<${key(t.key)},${key(t.value)}>`;
    case "promise":
      return `promise<${key(t.inner)}>`;
    case "func":
      return `(${t.params.map(key).join(",")})=>${key(t.ret)}`;
    default:
      return typeKey(t);
  }
}

/** The one type of the fields, or null where the shape can not take the
 * layout. */
export function oneFieldType(fields: readonly Field[]): IrType | null {
  const first = fields[0]?.type;
  if (first === undefined) return null;
  return fields.every((f) => f.internal !== true && !f.name.startsWith("%") && !LOOKED_UP.has(f.name) && typeEquals(f.type, first)) ? first : null;
}

/** The key of a shape with these fields, all of type `of`. */
export function indexTargetKey(fields: readonly Field[], of: IrType, look: ShapeLookup): string {
  return `${JSON.stringify(fields.map((f) => f.name).sort())}:${stableKey(of, look)}`;
}

/** Has one of the shapes `targets` names fields of type `of`? */
export function isIndexTargetValue(targets: ReadonlySet<string>, of: IrType, look: ShapeLookup): boolean {
  const end = `]:${stableKey(of, look)}`;
  return [...targets].some((key) => key.endsWith(end));
}

/** The index record that `widened`, a type of these fields without an index
 * signature, maps to; null where it keeps its slots. */
export function indexTargetShape(widened: ts.Type, fields: readonly Field[], ctx: TypeMapperCtx): IrType | null {
  if (ctx.indexTargets === undefined || ctx.indexTargets.size === 0) return null;
  const of = oneFieldType(fields);
  if (of === null || !ctx.indexTargets.has(indexTargetKey(fields, of, ctx))) return null;
  // A method, an accessor or a symbol's member is no key, a member the shape
  // leaves out would be missed, and a type of the standard library is read and
  // built by its slots.
  const props = ctx.checker.getPropertiesOfType(widened);
  const ofLibrary = (p: ts.Symbol): boolean => ctx.checker.declarationsOf(p).some((d) => ctx.isStdlibFile(d.getSourceFile()));
  if (props.length !== fields.length || !props.every((p) => isDataProperty(p) && !p.name.startsWith("__@") && !ofLibrary(p))) return null;
  return { kind: "record", shapeId: ctx.shapes.intern([], false, of, []) };
}
