/* Are the library's arrays as the library declares them, or does the program
 * add to what a comparison of two of them reads (`declare global`)?
 *
 * The checker calls a type like an array when it is assignable to `readonly
 * any[]`. For the library's own `Array<X>` that holds for every X. Not so with
 * additions, and not only to the arrays: their members name other library
 * types, each with X in it. After
 *
 *     interface ArrayIterator<T> { other?: (x: T) => void }
 *
 * `Array<never>` is no `readonly any[]`, for `any` is not assignable to
 * `never`. And it is not only `never`: after
 *
 *     interface ArrayIterator<T> { other?: { [K in keyof T]-?: T[K] } }
 *
 * neither is `Array<number>`. So what X is does not tell, the additions do.
 *
 * What a comparison can read is found in the library's declarations: the arrays
 * themselves, and every type that is named with type arguments, or extended, in
 * a declaration already found. A name without type arguments, in any other
 * place, is the same type for every X, so nothing in it can differ. */
import * as ts from "../../ts7/adapter.js";
import { overridesDtsPath } from "../../shared.js";

/** Kept for a program, by its checker. */
const untouched = new WeakMap<ts.TypeChecker, boolean>();

export function arraysAreTheLibrarys(checker: ts.TypeChecker): boolean {
  let answer = untouched.get(checker);
  if (answer === undefined) untouched.set(checker, (answer = nothingIsAdded(checker)));
  return answer;
}

/** Anything not understood counts as an addition: then the checker is asked. */
function nothingIsAdded(checker: ts.TypeChecker): boolean {
  // `T[]`, `readonly T[]` and tuples name these two without their names.
  const names = new Set(["Array", "ReadonlyArray"]);
  let understood = true;
  const visit = (node: ts.Node): void => {
    if (ts.isExpressionWithTypeArguments(node) || (ts.isTypeReferenceNode(node) && node.typeArguments !== undefined)) {
      const name = ts.isTypeReferenceNode(node) ? node.typeName : node.expression;
      // (No `globalThis.X<T>` or `import("…").X<T>` in what the library has there.)
      if (ts.isIdentifier(name)) names.add(name.text);
      else understood = false;
    } else if (ts.isImportTypeNode(node)) understood = false;
    ts.forEachChild(node, visit);
  };
  // (A set's walk also comes to the names added on the way.)
  for (const name of names) {
    // Without a place, only the global one is found.
    const symbol = checker.raw.resolveName(name, ts.SymbolFlags.Type);
    if (symbol === undefined) return false;
    const declarations = checker.rawDeclarationsOf(symbol);
    if (declarations.length !== symbol.declarations?.length) return false;
    for (const d of declarations) {
      if (checker.isDefaultLibraryFile(d.getSourceFile())) visit(d);
      else if (!addsNothing(checker, name, symbol, d)) return false;
    }
    if (!understood) return false;
  }
  return true;
}

/** `declaration` of the library's type `name` is not the library's. Our own
 * gives arrays `pop(): T`, which holds for every X as the library's does.
 * @types/node has empty ones, and gives the arrays a base with the `at` that
 * they declare themselves: a base's member that the type has too is not seen. */
function addsNothing(checker: ts.TypeChecker, name: string, symbol: ts.Symbol, declaration: ts.Node): boolean {
  if (declaration.getSourceFile().fileName === overridesDtsPath()) return true;
  if (!ts.isInterfaceDeclaration(declaration) || declaration.members.length > 0) return false;
  if (declaration.heritageClauses === undefined) return true;
  const type = checker.getDeclaredTypeOfSymbol(symbol);
  if (!type.isClassOrInterface()) return false;
  const bases = checker.raw.getBaseTypes(type);
  return bases.every((b) => checker.getIndexInfosOfType(b).length === 0 && checker.getCallSignatures(b).length === 0 && checker.getConstructSignatures(b).length === 0)
    && checker.getPropertiesOfType(type).every((p) => checker.rawDeclarationsOf(p).every((d) => ts.isInterfaceDeclaration(d.parent) && d.parent.name.text === name));
}
