/* Is a union value exactly the members a narrowed type keeps? The decision
 * half of ir/member-test.ts, which says why the tag alone is not enough.
 *
 * Both types come from the caller: `declared` is the type of the variable's
 * or member's own declaration, `wanted` the type the code goes on to assume.
 * Types are compared by identity, never by their text (two modules, or two
 * scopes, can each have an `R`).
 *
 * The value is some member of `declared`; that much the program's own writes
 * keep true. So `wanted` holds once every member it leaves out is ruled out:
 * by what the arm's layout can hold, or by a field whose literal types in
 * that member and in the kept ones have no value in common. A member nothing
 * rules out makes the whole question undecidable. */
import { testableSlot, type LiteralValue, type MemberTest } from "../../ir/member-test.js";
import type { IrType } from "../../ir/nodes.js";
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";

type Types = Pick<Lowerer, "checker" | "mapTypeOf" | "armTag" | "unions" | "shapes">;

const F = ts.TypeFlags;
const UNIT = F.Undefined | F.Null | F.Void;
/** The primitive families, and for each the arm that holds it. */
const FAMILIES = [
  { like: F.StringLike, whole: F.String, kind: "string" },
  { like: F.NumberLike, whole: F.Number, kind: "f64" },
  { like: F.BooleanLike, whole: F.Boolean, kind: "bool" },
  { like: F.BigIntLike, whole: F.BigInt, kind: "bigint" },
  { like: F.ESSymbolLike, whole: F.ESSymbol, kind: "symbol" },
] as const;

const leaves = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);

/** The test that decides whether a value of a `declared` variable whose tag
 * is `to.tag` is a `wanted`; null when no test of ours can. */
export function memberTest(L: Types, declared: ts.Type, wanted: ts.Type, to: { unionId: string; tag: number }): MemberTest | null {
  const arm = L.unions.get(to.unionId)?.arms[to.tag];
  if (arm === undefined) return null;
  const all = leaves(declared);
  const kept = leaves(wanted).filter((t) => (t.flags & UNIT) === 0);
  if (kept.length === 0 || !kept.every((t) => armOf(L, t, to.unionId) === to.tag)) return null;
  if (coversArm(L, kept, arm)) return { fields: [] };
  const out = all.filter((d) => !kept.includes(d) && !ruledOutByLayout(d, arm));
  if (out.length === 0) return { fields: [] };
  if (arm.kind !== "record") return null;
  const shape = L.shapes.get(arm.shapeId);
  if (shape === undefined) return null;
  const test: MemberTest = { fields: [] };
  let left = out;
  for (const p of L.checker.getPropertiesOfType(kept[0]!)) {
    if (left.length === 0) break;
    const slot = testableSlot(shape, p.name);
    const values = slot === null ? null : literalsOf(L, kept, p.name);
    if (values === null) continue;
    const apart = (d: ts.Type): boolean => literalsOf(L, [d], p.name)?.every((v) => !values.includes(v)) ?? false;
    const still = left.filter((d) => !apart(d));
    if (still.length === left.length) continue;
    test.fields.push({ name: p.name, values });
    left = still;
  }
  return left.length === 0 ? test : null;
}

/** Is `t` a class of the program without type parameters, its own or an
 * enclosing declaration's? Then being an instance of it is all `t` says,
 * and a run-time class test decides it. */
export function isPlainClass(checker: Types["checker"], t: ts.Type): boolean {
  const s = t.getSymbol();
  if (s === undefined || (s.flags & ts.SymbolFlags.Class) === 0 || checker.getDeclaredTypeOfSymbol(s) !== t) return false;
  const generic = (n: ts.Node): boolean => ((n as { typeParameters?: readonly ts.Node[] }).typeParameters?.length ?? 0) > 0;
  return checker.declarationsOf(s).every((d) => {
    for (let n: ts.Node | undefined = d; n !== undefined; n = n.parent) if (generic(n)) return false;
    return true;
  });
}

function armOf(L: Types, t: ts.Type, unionId: string): number {
  const ir = L.mapTypeOf(t);
  return ir === null ? -1 : L.armTag(unionId, ir);
}

/** Is everything the arm can hold one of `kept`, whatever else the
 * variable's type admits? */
function coversArm(L: Types, kept: readonly ts.Type[], arm: IrType): boolean {
  if (arm.kind === "object") return kept.some((k) => isPlainClass(L.checker, k));
  if (arm.kind === "array") {
    return kept.some((k) => {
      const of = L.checker.isArrayType(k) && k.isTypeReference() ? L.checker.getTypeArguments(k) : [];
      return of.length === 1 && coversPrimitive(leaves(of[0]!), arm.elem);
    });
  }
  return coversPrimitive(kept, arm);
}

/** Do `types` together make up the whole primitive type `arm` holds? */
function coversPrimitive(types: readonly ts.Type[], arm: IrType): boolean {
  const f = FAMILIES.find((x) => x.kind === arm.kind);
  if (f === undefined) return false;
  if (types.some((t) => (t.flags & f.whole) !== 0)) return true;
  // `boolean` is the union of its two literals.
  return f.kind === "bool" && new Set(types.map(literalOf).filter((v) => typeof v === "boolean")).size === 2;
}

/** Can no value of the member `d` be in an arm of type `arm`? An object
 * member never rules itself out: objects of other types fit its type, and
 * so do strings (`{ length: number }`). */
function ruledOutByLayout(d: ts.Type, arm: IrType): boolean {
  if ((d.flags & UNIT) !== 0) return true;
  const f = FAMILIES.find((x) => (d.flags & x.like) !== 0);
  // An `any`-like arm or a nested union can hold a primitive.
  return f !== undefined && f.kind !== arm.kind && arm.kind !== "dyn" && arm.kind !== "jsval" && arm.kind !== "union";
}

/** Every value the property `name` can have in `types`, when literal types
 * give them all (an optional one can be undefined, too, and is none). */
function literalsOf(L: Types, types: readonly ts.Type[], name: string): LiteralValue[] | null {
  const values: LiteralValue[] = [];
  for (const t of types) {
    if ((t.flags & (F.Object | F.Intersection)) === 0) return null;
    const p = L.checker.getPropertyOfType(t, name);
    if (p === undefined) return null;
    for (const leaf of leaves(L.checker.getTypeOfSymbol(p))) {
      const v = literalOf(leaf);
      if (v === undefined) return null;
      if (!values.includes(v)) values.push(v);
    }
  }
  return values.length === 0 ? null : values;
}

/** The value of a unit literal type (an enum member's included). */
function literalOf(t: ts.Type): LiteralValue | undefined {
  if (t.isBooleanLiteralType()) return typeof t.value === "boolean" ? t.value : undefined;
  if (t.isStringLiteralType() || t.isNumberLiteralType()) return t.value;
  return undefined;
}
