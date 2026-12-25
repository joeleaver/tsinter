/* Which TypeScript types the compiler's void stands for, and which types
 * hold one. `undefined` and `never` are void to the type mapping too
 * (types/map-type-primitive.ts), so the void check asks about all three. */
import * as ts from "../../ts7/adapter.js";

const UNITS = ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
const partsOf = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() || t.isIntersectionType() ? t.getTypes() : [t]);

/** Whether `t` becomes void: nothing but undefined, void or never. */
export const isVoidish = (t: ts.Type): boolean => partsOf(t).every((p) => (p.flags & UNITS) !== 0);

/** Whether `at` answers yes for `t` or a type inside it: a type argument, or
 * a property a program's own declaration (or a literal) gives it. `at` sees
 * a union whole and then its members, told apart by `member`. A function's
 * parameters and result are not inside it. */
export function within(checker: ts.TypeChecker, t: ts.Type, at: (t: ts.Type, member: boolean) => boolean): boolean {
  const seen = new Set<ts.Type>();
  const go = (type: ts.Type, member: boolean): boolean => {
    if (at(type, member)) return true;
    if (seen.has(type)) return false;
    seen.add(type);
    const parts = partsOf(type);
    if (parts.length > 1) return parts.some((p) => go(p, true));
    if ((type.flags & ts.TypeFlags.Object) === 0) return false;
    if (checker.getTypeArguments(type as ts.TypeReference).some((a) => go(a, false))) return true;
    if (checker.isArrayLikeType(type)) return false;
    if (checker.getIndexInfosOfType(type).some((i) => go(i.valueType, false))) return true;
    return checker.getPropertiesOfType(type).some((p) => {
      const decl = checker.valueDeclarationOf(p);
      return (decl === undefined || !decl.getSourceFile().isDeclarationFile) && go(checker.getTypeOfSymbol(p), false);
    });
  };
  return go(t, false);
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

export const holdsOpen = (checker: ts.TypeChecker, t: ts.Type): boolean => within(checker, t, isOpen);

/** Whether `at` answers yes for a pair of types that meet where a value of
 * type `from` is used as a `to`: the two themselves, their members, type
 * arguments and properties, and, unlike `within`, what their functions
 * give and take (a parameter's value goes the other way; `argument` says
 * that the pair is such a one). */
export function meets(checker: ts.TypeChecker, from: ts.Type, to: ts.Type, at: (from: ts.Type, to: ts.Type, argument: boolean) => boolean): boolean {
  const seen = new Map<ts.Type, Set<ts.Type>>();
  const paramsOf = (s: ts.Signature): ts.Type[] => s.getParameters().map((p) => checker.getTypeOfSymbol(p));
  const go = (a: ts.Type, b: ts.Type, argument = false): boolean => {
    if (at(a, b, argument)) return true;
    const had = seen.get(a) ?? new Set<ts.Type>();
    if (had.has(b)) return false;
    seen.set(a, had.add(b));
    // `T` is all of `number | undefined`, not each member of it.
    if (((a.flags | b.flags) & (ts.TypeFlags.Any | ts.TypeFlags.TypeParameter)) !== 0) return false;
    const as = partsOf(a), bs = partsOf(b);
    if (as.length > 1 || bs.length > 1) return as.some((x) => bs.some((y) => go(x, y)));
    if ((a.flags & b.flags & ts.TypeFlags.Object) === 0) return false;
    for (const s of checker.getCallSignatures(a)) {
      for (const t of checker.getCallSignatures(b)) {
        if (go(checker.getReturnTypeOfSignature(s), checker.getReturnTypeOfSignature(t))) return true;
        const given = paramsOf(t);
        if (paramsOf(s).some((p, i) => given[i] !== undefined && go(given[i], p, true))) return true;
      }
    }
    const args = checker.getTypeArguments(b as ts.TypeReference);
    if (checker.getTypeArguments(a as ts.TypeReference).some((x, i) => args[i] !== undefined && go(x, args[i]))) return true;
    if (checker.isArrayLikeType(b)) return false;
    const values = checker.getIndexInfosOfType(b).map((i) => i.valueType);
    if (checker.getIndexInfosOfType(a).some((i) => values.some((v) => go(i.valueType, v)))) return true;
    return checker.getPropertiesOfType(b).some((p) => {
      const decl = checker.valueDeclarationOf(p);
      if (decl !== undefined && decl.getSourceFile().isDeclarationFile) return false;
      const own = checker.getPropertyOfType(a, p.name);
      return own !== undefined && go(checker.getTypeOfSymbol(own), checker.getTypeOfSymbol(p));
    });
  };
  return go(from, to);
}
