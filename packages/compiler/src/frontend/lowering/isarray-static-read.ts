/* Two reads of a readonly list after `Array.isArray` that need no dynamic view
 * of it (isarray-narrowing.ts has why the others do):
 *
 *   const e: Crop | "weeds" | null | undefined = xs[i];
 *   i < xs.length
 *
 * The checker calls the element `any`, but it goes straight into a constant
 * whose type the program wrote. The constant gets the element itself where all
 * of this holds; where not, or where that is not sure, the read stays the
 * dynamic one, which answers as Node does:
 *
 *  - The constant's type has every kind of value the list's elements have, and
 *    `undefined`, which a read past the end gives. No conversion is needed.
 *  - The elements are primitives and records of ONE type. A checked cast tells
 *    two record types apart by their fields, not by a literal, so
 *    `JSON.parse('{"kind":"c","n":1}') as U` is a value of `U = { kind: "a";
 *    n: number } | { kind: "b"; m: number }`, and where the program has ruled
 *    out "a" it reads that value as the other: a stop (SEMANTICS.md S122,
 *    GH #126), or, as both are laid out alike here, the number in `n` for
 *    `e.m`. Node reads `undefined`.
 *  - Every use of the constant is one that takes it typed (isarray-uses.ts).
 *
 * `xs.length` is read off the list where a number is all that is asked for.
 *
 * On only in the rounds of the new forms (refusal-lifts.ts). */
import * as ts from "../ts7/adapter.js";
import { F64, typeEquals, type IrExpr, type IrType } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { arrayTested } from "./array-tested.js";
import { undefRecvGuardFor } from "./exprs/undef-guards.js";
import { isArrayKind, isArrayNarrowed } from "./isarray-narrowing.js";
import { countedWith, onlyKnownUses } from "./isarray-uses.js";
import type { Lowerer } from "./lowerer.js";

type ListExpr = IrExpr & { type: IrType & { kind: "array" } };
const isList = (e: IrExpr): e is ListExpr => e.type.kind === "array";
const inChain = (n: ts.Node): boolean => (n.flags & ts.NodeFlags.OptionalChain) !== 0;

const testsLists = (L: Lowerer): boolean => L.sharedDynamic && L.refusalLifts.offers("read of a tested list");

/** The typed list that the narrowed name `node` holds. Null where it holds
 * none, or a union that no test proves to hold its list here: the value may
 * then be another arm's, which the dynamic read answers as Node does. */
function testedList(L: Lowerer, node: ts.Expression): ListExpr | null {
  // (Only here is the lift noted as used.)
  if (!isArrayNarrowed(L, node) || !L.refusalLifts.lifted("read of a tested list")) return null;
  const e = L.lowerExpr(node);
  if (isList(e)) return e;
  if (e.type.kind !== "union") return null;
  // `Array.isArray` tests for the arms that are arrays (calls/type-tests.ts):
  // with one, its answer is that arm.
  const arms = L.unions.get(e.type.unionId)?.arms ?? [];
  const tag = arms.findIndex((a) => isArrayKind(L, a));
  const arm = arms[tag];
  if (arm?.kind !== "array" || arms.some((a, i) => i !== tag && isArrayKind(L, a)) || !arrayTested(L, node)) return null;
  return { kind: "unionNarrow", unionId: e.type.unionId, tag, value: e, type: arm, loc: e.loc };
}

/** Kinds of value that a check tells from every other kind. */
const PRIMITIVE: ReadonlySet<IrType["kind"]> = new Set(["f64", "bool", "string", "bigint", "undefinedT", "nullT"]);

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? [t]) : [t]);

/** Are the elements primitives and records of at most one type? */
function primitivesAndOneRecord(L: Lowerer, elem: IrType): boolean {
  const others = armsOf(L, elem).filter((a) => !PRIMITIVE.has(a.kind));
  return others.length <= 1 && others.every((a) => a.kind === "record" && !isArrayKind(L, a));
}

/** The initializer of `const e: T = xs[i]`, read off the list; null where it is
 * no such read (the header). To be asked BEFORE the initializer is lowered: the
 * dynamic read makes functions that turn the list and its elements into dynamic
 * values, and they stay in the module though nothing calls them. So
 * lowerVarDecl in lowererb/statements.ts asks before its handle rescue too. */
export function testedInitializer(L: Lowerer, decl: ts.VariableDeclaration): IrExpr | null {
  let read = decl.initializer;
  if (decl.type === undefined || read === undefined || !testsLists(L)) return null;
  while (ts.isParenthesizedExpression(read)) read = read.expression;
  if (!ts.isElementAccessExpression(read) || inChain(read)) return null;
  const slot = L.mapTypeOf(L.typeOf(decl.name));
  const list = slot === null ? null : testedList(L, read.expression);
  if (slot === null || list === null || L.mapTypeOf(L.typeOf(read.argumentExpression))?.kind !== "f64") return null;
  const taken = armsOf(L, slot);
  const elem = list.type.elem;
  if (!armsOf(L, elem).every((a) => taken.some((s) => typeEquals(a, s))) || !taken.some((s) => s.kind === "undefinedT")) return null;
  if (!primitivesAndOneRecord(L, elem) || !onlyKnownUses(L, decl)) return null;
  const loc = locOf(read);
  const index = L.lowerExpr(read.argumentExpression);
  // The index read itself tests for a list that is undefined.
  return index.type.kind === "f64" ? { kind: "arrayGet", arr: list, index, type: elem, loc } : null;
}

/** `access`, the `.length` of such a list; else null. */
export function testedLength(L: Lowerer, access: ts.PropertyAccessExpression): IrExpr | null {
  if (inChain(access) || !testsLists(L) || !countedWith(L, access)) return null;
  const list = testedList(L, access.expression);
  return list === null ? null : { kind: "arrIntrinsic", method: "length", receiver: undefRecvGuardFor(L, access, list), args: [], type: F64, loc: locOf(access) };
}
