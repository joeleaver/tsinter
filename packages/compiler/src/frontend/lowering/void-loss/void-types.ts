/* Which TypeScript types the compiler's void stands for, and which types
 * hold one. `undefined` and `never` are void to the type mapping too
 * (types/map-type-primitive.ts), so the void check asks about all three. */
import * as ts from "../../ts7/adapter.js";
import { search, Seen } from "./type-walk.js";

const UNITS = ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
const partsOf = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() || t.isIntersectionType() ? t.getTypes() : [t]);

/** Whether `t` becomes void: nothing but undefined, void or never. */
export const isVoidish = (t: ts.Type): boolean => partsOf(t).every((p) => (p.flags & UNITS) !== 0);

/** Whether `at` answers yes for `t` or a type inside it: a type argument, a
 * property a program's own declaration (or a literal) gives it. `at` sees
 * a union whole and then its members, told apart by `member`. A function's
 * parameters and result are not inside it. With `more`, what that gives for a
 * type is inside it too, and so is a property that a type literal in a
 * declaration file gives it: `type Cell<T> = { v: T }` keeps no type argument
 * that would show `T`, as an interface does. `from`: the types to start at, in
 * place of `t`. Throws GaveUp (type-walk.ts) on a type with too many types in
 * it, as `meets` does. */
export function within(checker: ts.TypeChecker, t: ts.Type, at: (t: ts.Type, member: boolean) => boolean, more?: (t: ts.Type) => readonly ts.Type[], from: readonly ts.Type[] = [t]): boolean {
  const seen = new Seen(checker, [t]);
  type Item = readonly [type: ts.Type, member: boolean];
  const inside = function* ([type]: Item): Generator<Item> {
    if (!seen.isNew(type)) return;
    const parts = partsOf(type);
    if (parts.length > 1) for (const p of parts) yield [p, true];
    if (parts.length > 1 || (type.flags & ts.TypeFlags.Object) === 0) return;
    for (const a of more?.(type) ?? []) yield [a, false];
    for (const a of checker.getTypeArguments(type as ts.TypeReference)) yield [a, false];
    if (seen.isArrayLike(type)) return;
    for (const i of checker.getIndexInfosOfType(type)) yield [i.valueType, false];
    for (const p of checker.getPropertiesOfType(type)) {
      const decl = checker.valueDeclarationOf(p);
      if (decl === undefined || !decl.getSourceFile().isDeclarationFile || (more !== undefined && ts.isTypeLiteralNode(decl.parent))) yield [checker.getTypeOfSymbol(p), false];
    }
  };
  return from.some((first) => search<Item>(seen, [first, false], ([type, member]) => at(type, member), inside));
}

/** Whether `t` has a void in it. `undefined` beside other members (`x?: T`)
 * keeps its own arm in the union and is none; `void` there counts. */
export const holdsVoid = (checker: ts.TypeChecker, t: ts.Type): boolean =>
  within(checker, t, (p, member) => (member ? (p.flags & ts.TypeFlags.Void) !== 0 : isVoidish(p)));

export const holdsAny = (checker: ts.TypeChecker, t: ts.Type): boolean =>
  within(checker, t, (p) => (p.flags & ts.TypeFlags.Any) !== 0);

/** Is `t` a type parameter, or a type computed from one (`Partial<T>`,
 * `T[K]`)? What it stands for, only a use of the generic says. */
export const isOpen = (t: ts.Type): boolean =>
  (t.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.IndexedAccess | ts.TypeFlags.Conditional | ts.TypeFlags.Substitution)) !== 0 ||
  ((t.flags & ts.TypeFlags.Object) !== 0 && ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Mapped) !== 0);

/** May `t` hold an open type? Every mapped type counts, whatever is in it, so
 * a yes may be wrong and a no is not: holdsOpen decides. This one is asked of
 * every place an `any` goes into, and goes through no more than holdsVoid. */
export const mayHoldOpen = (checker: ts.TypeChecker, t: ts.Type): boolean => within(checker, t, isOpen);

/** isOpen, or a name or text computed from an open type: `keyof T`, `${T}`,
 * `Uppercase<T>`. (`keyof` of a type that is known is no such type, but the
 * names themselves; `${string}` stays one.) */
const isOpenOrText = (t: ts.Type): boolean =>
  isOpen(t) || t.isIndexType() ||
  (t.isStringMappingType() && partsOf(t.getTarget()).some(isOpenOrText)) ||
  (t.isTemplateLiteralType() && t.getTypes().flatMap(partsOf).some(isOpenOrText));

/** The type arguments of the top-level alias that names the mapped type `t`;
 * null for any other type. Such a mapped type has no type parameter but those
 * in these arguments: an alias inside a function, class or namespace may use
 * one from around it, and a mapped type without a name may use any. */
function aliasArguments(checker: ts.TypeChecker, t: ts.Type): readonly ts.Type[] | null {
  if ((t.flags & ts.TypeFlags.Object) === 0 || ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Mapped) === 0) return null;
  const alias = t.getAliasSymbol();
  const topLevel = alias !== undefined && checker.declarationsOf(alias).every((d) => ts.isTypeAliasDeclaration(d) && ts.isSourceFile(d.parent));
  return topLevel ? t.getAliasTypeArguments() : null;
}

/** Does `t` hold an open type? A mapped type with a top-level name does where
 * an argument of the name does, in what a function there gives or takes too:
 * `Record<string, () => T>`.
 *
 * A `T` that only a function outside the arguments has gets a no: `{ m:
 * Readonly<Record<string, number>>; get: () => T }`. That is safe only because
 * an `any` can't become a record that holds a function (SC1090). Once it can,
 * this has to look into functions everywhere ('function-beside-name' in
 * wasm-closed-slot-checks.test.ts is the row that then builds).
 *
 * Only for a type that mayHoldOpen says yes to, in a program that uses a
 * generic with void: a no then lets the program build. Functions lead to far
 * more types than holdsVoid sees, also to ones that never end (`chunk():
 * List<T[]>`), so this may take long or give up where the other questions had
 * an answer. All arguments are one walk: each type is looked at once. */
export function holdsOpen(checker: ts.TypeChecker, t: ts.Type): boolean {
  const open = (p: ts.Type): boolean => aliasArguments(checker, p) === null && isOpenOrText(p);
  const named: ts.Type[] = [];
  const collect = (p: ts.Type): readonly ts.Type[] => {
    named.push(...(aliasArguments(checker, p) ?? []));
    return [];
  };
  const argumentsAndSignatures = (p: ts.Type): readonly ts.Type[] => [
    ...(aliasArguments(checker, p) ?? []),
    ...[...checker.getCallSignatures(p), ...checker.getConstructSignatures(p)].flatMap((s) => [
      checker.getReturnTypeOfSignature(s),
      ...s.getParameters().map((a) => checker.getTypeOfSymbol(a)),
    ]),
  ];
  return within(checker, t, open, collect) || within(checker, t, open, argumentsAndSignatures, named);
}

/** Whether `at` answers yes for a pair of types that meet where a value of
 * type `from` is used as a `to`: the two themselves, their members, type
 * arguments and properties, and, unlike `within`, what their functions
 * give and take (a parameter's value goes the other way). */
export function meets(checker: ts.TypeChecker, from: ts.Type, to: ts.Type, at: (from: ts.Type, to: ts.Type) => boolean): boolean {
  const seen = new Seen(checker, [from, to]);
  const paramsOf = (s: ts.Signature): ts.Type[] => s.getParameters().map((p) => checker.getTypeOfSymbol(p));
  type Pair = readonly [from: ts.Type, to: ts.Type];
  return search<Pair>(seen, [from, to], ([a, b]) => at(a, b), function* ([a, b]) {
    if (!seen.isNewPair(a, b)) return;
    // `T` is all of `number | undefined`, not each member of it.
    if (((a.flags | b.flags) & (ts.TypeFlags.Any | ts.TypeFlags.TypeParameter)) !== 0) return;
    const as = partsOf(a), bs = partsOf(b);
    if (as.length > 1 || bs.length > 1) {
      for (const x of as) for (const y of bs) yield [x, y];
      return;
    }
    if ((a.flags & b.flags & ts.TypeFlags.Object) === 0) return;
    for (const s of checker.getCallSignatures(a)) {
      for (const t of checker.getCallSignatures(b)) {
        yield [checker.getReturnTypeOfSignature(s), checker.getReturnTypeOfSignature(t)];
        const given = paramsOf(t);
        for (const [i, p] of paramsOf(s).entries()) if (given[i] !== undefined) yield [given[i], p];
      }
    }
    const args = checker.getTypeArguments(b as ts.TypeReference);
    for (const [i, x] of checker.getTypeArguments(a as ts.TypeReference).entries()) if (args[i] !== undefined) yield [x, args[i]];
    if (seen.isArrayLike(b)) return;
    const values = checker.getIndexInfosOfType(b).map((i) => i.valueType);
    for (const i of checker.getIndexInfosOfType(a)) for (const v of values) yield [i.valueType, v];
    for (const p of checker.getPropertiesOfType(b)) {
      const decl = checker.valueDeclarationOf(p);
      if (decl !== undefined && decl.getSourceFile().isDeclarationFile) continue;
      const own = checker.getPropertyOfType(a, p.name);
      if (own !== undefined) yield [checker.getTypeOfSymbol(own), checker.getTypeOfSymbol(p)];
    }
  });
}
