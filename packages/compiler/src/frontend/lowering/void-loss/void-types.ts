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
function within(checker: ts.TypeChecker, t: ts.Type, at: (t: ts.Type, member: boolean) => boolean): boolean {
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

export const holdsTypeParameter = (checker: ts.TypeChecker, t: ts.Type): boolean =>
  within(checker, t, (p) => (p.flags & ts.TypeFlags.TypeParameter) !== 0);
