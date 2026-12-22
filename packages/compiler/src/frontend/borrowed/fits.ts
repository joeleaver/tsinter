/* Does a place's static type hold any value a borrowed slice's list can hand
 * it (GH #961)? The list is an `any[]` and its elements are `any`; a place
 * the checker types more narrowly (a `number[]` variable, a parameter with a
 * default) is stored natively, and a value that does not fit it stops the
 * program without a JavaScript error (SEMANTICS.md S125). */
import * as ts from "../ts7/adapter.js";

/** How deep a type's parts are looked at. */
const DEPTH = 4;

const ANYTHING = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter;

/** Library types that take any object as they are. */
const OPEN_OBJECTS: ReadonlySet<string> = new Set(["Object", "ArrayLike", "Iterable", "AsyncIterable", "Iterator", "PromiseLike"]);

function typeArguments(checker: ts.TypeChecker, t: ts.Type): readonly ts.Type[] {
  return (t.flags & ts.TypeFlags.Object) !== 0 && ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0
    ? checker.getTypeArguments(t as ts.TypeReference) : [];
}

function parts(t: ts.Type): readonly ts.Type[] {
  return (t.flags & ts.TypeFlags.UnionOrIntersection) !== 0 ? (t as ts.UnionOrIntersectionType).getTypes() : [t];
}

/** Can a value of type `t` be, or hold, one the checker types `any`? */
export function holdsAny(checker: ts.TypeChecker, t: ts.Type, depth = DEPTH): boolean {
  if ((t.flags & ts.TypeFlags.Any) !== 0) return true;
  if (depth === 0) return false;
  if ((t.flags & ts.TypeFlags.UnionOrIntersection) !== 0) return parts(t).some((p) => holdsAny(checker, p, depth));
  if ((t.flags & ts.TypeFlags.Object) === 0) return false;
  const args = typeArguments(checker, t);
  if (args.length > 0) return args.some((a) => holdsAny(checker, a, depth - 1));
  if (checker.getCallSignatures(t).length > 0) return false;
  const symbol = t.getSymbol();
  const declared = symbol === undefined ? undefined : checker.valueDeclarationOf(symbol);
  if (declared?.getSourceFile().isDeclarationFile === true) return false;
  return checker.getPropertiesOfType(t).some((p) => holdsAny(checker, checker.getTypeOfSymbol(p), depth - 1));
}

/** Is a value of type `src` stored in a place of type `dest` without a check
 * that could stop the program? */
export function fits(checker: ts.TypeChecker, dest: ts.Type, src: ts.Type, depth = DEPTH): boolean {
  if (dest === src || depth === 0 || (dest.flags & (ANYTHING | ts.TypeFlags.Void)) !== 0) return true;
  if ((src.flags & ts.TypeFlags.Any) !== 0) return parts(dest).some((d) => openObject(checker, d));
  if (!holdsAny(checker, src, depth)) return true;
  if ((src.flags & ts.TypeFlags.UnionOrIntersection) !== 0) return parts(src).every((s) => fits(checker, dest, s, depth));
  if ((dest.flags & ts.TypeFlags.UnionOrIntersection) !== 0) {
    // Which part the value is stored as is decided by its kind alone: every
    // part of the same kind has to hold it.
    const same = parts(dest).filter((d) => (d.flags & ANYTHING) !== 0 || isList(checker, d) === isList(checker, src) && (d.flags & ts.TypeFlags.Object) !== 0);
    return same.length > 0 && same.every((d) => fits(checker, d, src, depth));
  }
  if ((dest.flags & ts.TypeFlags.Object) === 0) return (dest.flags & ts.TypeFlags.NonPrimitive) !== 0;
  const to = typeArguments(checker, dest);
  const from = typeArguments(checker, src);
  if (from.length > 0) {
    if (to.length === 0) return openObject(checker, dest);
    return from.every((f, i) => fits(checker, to[Math.min(i, to.length - 1)]!, f, depth - 1));
  }
  return checker.getPropertiesOfType(src).every((p) => {
    const into = checker.getPropertyOfType(dest, p.name);
    return into === undefined || fits(checker, checker.getTypeOfSymbol(into), checker.getTypeOfSymbol(p), depth - 1);
  });
}

function isList(checker: ts.TypeChecker, t: ts.Type): boolean {
  return checker.isArrayType(t) || checker.isTupleType(t);
}

/** An object type that says nothing about the value: `{}`, `object`, and the
 * library's own names for "anything to walk". */
function openObject(checker: ts.TypeChecker, t: ts.Type): boolean {
  if ((t.flags & (ANYTHING | ts.TypeFlags.NonPrimitive)) !== 0) return true;
  if ((t.flags & ts.TypeFlags.Object) === 0) return false;
  const name = t.getSymbol()?.name;
  if (name !== undefined && OPEN_OBJECTS.has(name)) {
    const args = typeArguments(checker, t);
    return args.length === 0 || (args[0]!.flags & ANYTHING) !== 0;
  }
  return !isList(checker, t) && checker.getCallSignatures(t).length === 0 && checker.getPropertiesOfType(t).length === 0;
}
