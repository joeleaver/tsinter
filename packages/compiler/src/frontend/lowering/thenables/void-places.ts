/* Places that hold what a `() => void` function gave (void-results.ts),
 * found before anything maps a type.
 *
 * A promise that adopts the value asks the object in it for a `then` when
 * it adopts it, so the place has to hold the object until then, and a
 * promise too: it needs the given type's arms (undefined, Promise<void>,
 * a void thenable). Two kinds of place lack them, and get them only in a
 * program that needs them, so no other program changes:
 *
 *   unions   `void | Promise<void>` (and `undefined | Promise<void>`) has
 *            no arm for the object. A program that stores a void value in
 *            one maps every such union to the given type, the slot of
 *            `void | PromiseLike<void>`.
 *   slots    a field or an element of type void (`{ r: f() }`, `[f()]`)
 *            holds the unit-only union. A program where a promise may adopt
 *            one (`await box.r`, `return xs[0]`) maps every void field and
 *            element to the given type.
 *
 * A variable of type void takes the given type on its own (void-vars.ts). */
import * as ts from "../../ts7/adapter.js";
import { walkPreorder } from "../../ts7/ast.js";

export interface VoidPlaces {
  readonly unions: boolean;
  readonly slots: boolean;
}

const parts = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);
const isVoid = (t: ts.Type): boolean => (t.flags & ts.TypeFlags.Void) !== 0;

/** `e` under parentheses, `as`, `!` and `satisfies`. */
function inner(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

/** `void | Promise<void>` or `undefined | Promise<void>`. */
function isVoidPromiseUnion(checker: ts.TypeChecker, t: ts.Type | undefined): boolean {
  if (t === undefined || !t.isUnionType()) return false;
  let promise = false;
  for (const p of t.getTypes()) {
    if ((p.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0) continue;
    if (p.getSymbol()?.name !== "Promise") return false;
    const args = checker.getTypeArguments(p as ts.TypeReference);
    if (args.length !== 1 || !isVoid(args[0]!)) return false;
    promise = true;
  }
  return promise;
}

/** The expressions whose value a promise may adopt, as void-vars.ts counts
 * them: an await's, a return's, a concise arrow body. */
function adoptedValue(n: ts.Node): ts.Expression | undefined {
  if (ts.isAwaitExpression(n) || ts.isReturnStatement(n)) return n.expression;
  if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) return n.body;
  return undefined;
}

/** The value positions a stored value takes its place's type from. */
function storedValue(n: ts.Node): ts.Expression | undefined {
  if (ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n)) return n.initializer;
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) return n.right;
  return undefined;
}

export function buildVoidPlaces(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): VoidPlaces {
  let unions = false;
  let slots = false;
  const typeOf = (e: ts.Expression): ts.Type => checker.getTypeAtLocation(e);
  const stores = (e: ts.Expression | undefined): void => {
    if (unions || e === undefined || !isVoid(typeOf(inner(e)))) return;
    unions = isVoidPromiseUnion(checker, checker.getContextualType(e));
  };
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    walkPreorder(sf, (n) => {
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) n.arguments?.forEach(stores);
      else stores(storedValue(n) ?? adoptedValue(n));
      const adopted = adoptedValue(n);
      if (slots || adopted === undefined) return;
      const read = inner(adopted);
      slots = (ts.isPropertyAccessExpression(read) || ts.isElementAccessExpression(read)) && parts(typeOf(read)).every(isVoid);
    });
  }
  return { unions, slots };
}
