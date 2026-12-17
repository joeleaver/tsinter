/* Is a union value one of the members a narrowed type keeps?
 *
 * A union's tag records the layout of the static type the value had when it
 * was stored, not the member TypeScript would say it is. Members that share
 * a layout share a tag (or are one plain record, with no tag at all), and a
 * value whose type fits a member with fields to spare, or without its
 * optional ones, or that came from a checked dynamic value, carries the tag
 * of whatever arm its layout matched. So the tag says how to read the
 * value, and this file what has to hold besides.
 *
 * Both types come from the caller: `declared` is the type of the variable's
 * or member's own declaration, `wanted` the type the code goes on to assume.
 * Types are compared by identity, never by their text (two modules, or two
 * scopes, can each have an `R`).
 *
 * The value is some member of `declared`; that much the program's own writes
 * keep true. So `wanted` holds once every member it leaves out is dealt
 * with: its values fit a kept member's type anyway; or the arm's layout
 * cannot hold them; or a field's literal types in that member and in the
 * kept ones have no value in common; or everything the one kept member says
 * is said by the layout or by literals a test can compare, so a value that
 * passes is as good as that member. A member none of these answers makes
 * the whole question undecidable. */
import { accessorSlotProp, BOOL, type IrExpr, type IrType } from "../../ir/nodes.js";
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";

type Types = Pick<Lowerer, "checker" | "mapTypeOf" | "unions" | "shapes">;

/** The value of a unit literal type. */
export type LiteralValue = string | number | boolean | null | undefined;

/** Every field named (`["k"]`; `["head", "k"]` inside a record the value
 * holds) has one of its values. No field: the layout decides. A field is a
 * plain data slot, so reading it runs no code of the program. */
export interface MemberTest {
  fields: { path: string[]; values: LiteralValue[] }[];
}

/** How deep a discriminant is looked for. */
const MAX_DEPTH = 4;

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

export const leaves = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);

/** The test that decides whether a value of a `declared` variable that is
 * held as `arm` is a `wanted`; null when no test of ours can. */
export function memberTest(L: Types, declared: ts.Type, wanted: ts.Type, arm: IrType): MemberTest | null {
  const kept = leaves(wanted).filter((t) => (t.flags & UNIT) === 0);
  const test: MemberTest = { fields: [] };
  if (kept.length === 0) return null;
  for (const d of leaves(declared)) {
    if (kept.includes(d) || ruledOutByLayout(d, arm) || kept.some((k) => L.checker.isTypeAssignableTo(d, k))) continue;
    if (test.fields.some((f) => disjoint(valuesAt(L, d, f.path), f.values))) continue;
    const apart = fieldApart(L, kept, d, arm, []);
    if (apart !== null) {
      test.fields.push(apart);
      continue;
    }
    const fits = kept.map((k) => conformance(L, k, d, arm, [], new Set())).find((r) => r !== null && (kept.length === 1 || r.length === 0));
    if (fits === undefined || fits === null) return null;
    for (const f of fits) if (!test.fields.some((g) => g.path.join(".") === f.path.join("."))) test.fields.push(f);
  }
  return test;
}

/** The run-time half: `test` over `value`, a variable's read of type `arm`
 * (it is read more than once). A slot's undefined passes, as it passes the
 * tag test (SEMANTICS.md S119). */
export function memberTestExpr(L: Types, test: MemberTest, value: IrExpr): IrExpr | null {
  const all = test.fields.map((f) => fieldTest(L, f, value));
  return all.length === 0 ? null : either(isUndef(value), all.reduce(both));
}

const either = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc: left.loc });
const both = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc: left.loc });
const isUndef = (operand: IrExpr): IrExpr => ({ kind: "isUndef", operand, type: BOOL, loc: operand.loc });

function fieldTest(L: Types, field: MemberTest["fields"][number], root: IrExpr): IrExpr {
  let at = root;
  let reached: IrExpr | null = null;
  for (const name of field.path) {
    if (at.type.kind !== "record") throw new Error(`member test of "${field.path.join(".")}" on ${at.type.kind}`);
    if (at !== root) {
      const there: IrExpr = { kind: "unary", op: "!", operand: isUndef(at), type: BOOL, loc: root.loc };
      reached = reached === null ? there : both(reached, there);
    }
    const { shapeId } = at.type;
    const slot = L.shapes.get(shapeId)?.fields.find((f) => f.name === name);
    if (slot === undefined) throw new Error(`member test field "${name}" is not on its shape`);
    at = { kind: "recordGet", obj: at, shapeId, field: name, type: slot.type, loc: root.loc };
  }
  const one = field.values.map((v) => slotIs(L, at, v)).reduce(either);
  return reached === null ? one : both(reached, one);
}

/** `slot === v`, for a slot testableSlot admits. */
function slotIs(L: Types, slot: IrExpr, v: LiteralValue): IrExpr {
  const loc = slot.loc;
  if (slot.type.kind === "union") {
    const { unionId } = slot.type;
    const arms = L.unions.get(unionId)!.arms;
    const tag = arms.findIndex((a) => a.kind === literalKind(v));
    if (tag < 0) return { kind: "boolLit", value: false, type: BOOL, loc };
    const is: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: slot, type: BOOL, loc };
    return v === undefined || v === null ? is : both(is, slotIs(L, { kind: "unionNarrow", unionId, tag, value: slot, type: arms[tag]!, loc }, v));
  }
  if (v === undefined) return isUndef(slot);
  if (v === null) return { kind: "boolLit", value: false, type: BOOL, loc };
  if (typeof v === "string") return { kind: "strEq", negated: false, left: slot, right: { kind: "strLit", value: v, type: slot.type, loc }, type: BOOL, loc };
  if (typeof v === "number") return { kind: "bin", op: "===", left: slot, right: { kind: "numLit", value: v, type: slot.type, loc }, type: BOOL, loc };
  return v ? slot : { kind: "unary", op: "!", operand: slot, type: BOOL, loc };
}

const literalKind = (v: LiteralValue): IrType["kind"] =>
  v === undefined ? "undefinedT" : v === null ? "nullT" : typeof v === "string" ? "string" : typeof v === "number" ? "f64" : "bool";

/** The type of the plain data slot `name` of the record `arm`; null when it
 * has none (an accessor's reads run code). */
function slotOf(L: Types, arm: IrType, name: string): IrType | null {
  const f = arm.kind === "record" ? L.shapes.get(arm.shapeId)?.fields.find((x) => x.name === name) : undefined;
  return f === undefined || f.internal === true || accessorSlotProp(name) !== null ? null : f.type;
}

/** Can a test compare a slot of this type with `values`? */
function testable(L: Types, slot: IrType, values: readonly LiteralValue[]): boolean {
  const kinds = slot.kind === "union" ? (L.unions.get(slot.unionId)?.arms ?? []).map((a) => a.kind) : [slot.kind];
  return values.every((v) => v === undefined || kinds.includes(literalKind(v)));
}

const disjoint = (a: readonly LiteralValue[] | null, b: readonly LiteralValue[]): boolean => a !== null && a.every((v) => !b.includes(v));

/** The type of the property `name` in `t`; null when it may have none. */
function propertyOf(L: Types, t: ts.Type, name: string): ts.Type | null {
  if ((t.flags & (F.Object | F.Intersection)) === 0) return null;
  const p = L.checker.getPropertyOfType(t, name);
  return p === undefined ? null : L.checker.getTypeOfSymbol(p);
}

function valuesAt(L: Types, t: ts.Type, path: readonly string[]): LiteralValue[] | null {
  let at: ts.Type | null = t;
  for (const name of path) at = at === null ? null : propertyOf(L, at, name);
  return at === null ? null : literalsOf([at]);
}

/** A field whose literals no value of `d` shares with the `kept` members. */
function fieldApart(L: Types, kept: readonly ts.Type[], d: ts.Type, arm: IrType, path: string[]): MemberTest["fields"][number] | null {
  if (arm.kind !== "record" || path.length >= MAX_DEPTH) return null;
  const nested: { name: string; slot: IrType; of: ts.Type[]; out: ts.Type }[] = [];
  for (const p of L.checker.getPropertiesOfType(kept[0]!)) {
    const slot = slotOf(L, arm, p.name);
    const of = kept.map((k) => propertyOf(L, k, p.name));
    const out = propertyOf(L, d, p.name);
    if (slot === null || out === null || of.some((t) => t === null)) continue;
    const values = literalsOf(of as ts.Type[]);
    if (values !== null && testable(L, slot, values) && disjoint(literalsOf([out]), values)) return { path: [...path, p.name], values };
    if (slot.kind === "record") nested.push({ name: p.name, slot, of: of as ts.Type[], out });
  }
  for (const n of nested) {
    const found = fieldApart(L, n.of, n.out, n.slot, [...path, n.name]);
    if (found !== null) return found;
  }
  return null;
}

/** What has to be tested for a value held as `ir`, if it is a `d` (null:
 * nothing is known of it), to have everything the type `k` says; null when
 * a test cannot tell. `seen` are the types being asked about: one that
 * holds itself says nothing new. */
function conformance(L: Types, k: ts.Type, d: ts.Type | null, ir: IrType, path: string[], seen: ReadonlySet<ts.Type>): MemberTest["fields"] | null {
  if ((k.flags & (F.Any | F.Unknown)) !== 0 || seen.has(k)) return [];
  if (d !== null && L.checker.isTypeAssignableTo(d, k)) return [];
  if (coversArm(L, leaves(k), ir)) return [];
  const values = literalsOf([k]);
  if (values !== null) return path.length > 0 && testable(L, ir, values) ? [{ path, values }] : null;
  const inside = new Set(seen).add(k);
  /** Nothing to test may be left of a part a path does not reach. */
  const untested = (of: ts.Type, arm: IrType): boolean => conformance(L, of, null, arm, [], inside)?.length === 0;
  if (ir.kind === "union") {
    const arms = L.unions.get(ir.unionId)?.arms ?? [];
    return arms.every((arm) => leaves(k).some((t) => (literalsOf([t]) ?? [false]).some((v) => v == null && arm.kind === literalKind(v)) || untested(t, arm))) ? [] : null;
  }
  if (ir.kind === "array") {
    const of = L.checker.isArrayType(k) && k.isTypeReference() ? L.checker.getTypeArguments(k)[0] : undefined;
    return of !== undefined && untested(of, ir.elem) ? [] : null;
  }
  if (ir.kind !== "record" || (k.flags & (F.Object | F.Intersection)) === 0 || path.length >= MAX_DEPTH) return null;
  const fields: MemberTest["fields"] = [];
  for (const p of L.checker.getPropertiesOfType(k)) {
    const slot = slotOf(L, ir, p.name);
    const own = L.checker.getTypeOfSymbol(p);
    const theirs = d === null ? null : propertyOf(L, d, p.name);
    const rest = theirs !== null && L.checker.isTypeAssignableTo(theirs, own) ? [] : slot === null ? null : conformance(L, own, theirs, slot, [...path, p.name], inside);
    if (rest === null) return null;
    fields.push(...rest);
  }
  return fields;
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

/** Is everything the arm can hold one of `kept`, whatever else the
 * variable's type admits? */
function coversArm(L: Types, kept: readonly ts.Type[], arm: IrType): boolean {
  if (arm.kind === "object") return kept.some((k) => isPlainClass(L.checker, k));
  return coversPrimitive(kept, arm);
}

/** Do `types` together make up the whole primitive type `arm` holds? */
function coversPrimitive(types: readonly ts.Type[], arm: IrType): boolean {
  const f = FAMILIES.find((x) => x.kind === arm.kind);
  if (f === undefined) return false;
  if (types.some((t) => (t.flags & f.whole) !== 0)) return true;
  // `boolean` is the union of its two literals.
  return f.kind === "bool" && new Set(types.map((t) => literalOf(t)?.value).filter((v) => typeof v === "boolean")).size === 2;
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

/** Every value `types` can have, when literal types give them all. */
function literalsOf(types: readonly ts.Type[]): LiteralValue[] | null {
  const values: LiteralValue[] = [];
  for (const leaf of types.flatMap(leaves)) {
    const v = literalOf(leaf);
    if (v === null) return null;
    if (!values.includes(v.value)) values.push(v.value);
  }
  return values.length === 0 ? null : values;
}

/** The value of a unit literal type (an enum member's included). */
function literalOf(t: ts.Type): { value: LiteralValue } | null {
  if ((t.flags & (F.Undefined | F.Void)) !== 0) return { value: undefined };
  if ((t.flags & F.Null) !== 0) return { value: null };
  if (t.isBooleanLiteralType()) return typeof t.value === "boolean" ? { value: t.value } : null;
  if (t.isNumberLiteralType()) return Number.isNaN(t.value) ? null : { value: t.value };
  return t.isStringLiteralType() ? { value: t.value } : null;
}
