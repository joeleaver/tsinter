/* A checked program: void mode without kept values (SEMANTICS.md S083).
 *
 * In void mode a used void call's value is a kind of its own, voidResult,
 * and a consumer that was never taught to read one refuses the program.
 * Such a program may have had a build, and the right answer, before void
 * mode existed: `xs.slice(f())` where `f` returns nothing. So lowerToIr
 * (lower-entry.ts) lowers a refused void-mode program once more, with
 * `LowererMode.voidChecked`:
 *
 *   a used void call   is checked where it is called: undefined goes on as
 *                      the plain void value every consumer knew before, and
 *                      anything else stops the program by name
 *                      (void-narrow.ts checkedSource)
 *   a void variable    has the type it had then (void-vars.ts), given type
 *                      included, so what a promise adopts from it is kept
 *
 * Nothing is a voidResult there, so no consumer can be untaught, and no
 * value is lost in silence. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { typeEquals, VOID } from "../../../ir/nodes.js";
import { givenType } from "./given-value.js";
import { storedInGiven } from "./void-places.js";
import { voidVarType } from "./void-vars.js";

/** Whether the value of `call` goes straight into a place of the given type,
 * which a promise adopts from: a field, element or union the program maps
 * so, or a variable that is awaited or returned. */
export function intoAdoptedPlace(L: Lowerer, call: ts.Expression): boolean {
  if (storedInGiven(L.checker, L.typeCtx.voidPlaces, call)) return true;
  let at: ts.Node = call;
  while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
  const p = at.parent;
  const to = ts.isVariableDeclaration(p) && p.initializer === at ? p.name
    : ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === at ? p.left : undefined;
  if (to === undefined || !ts.isIdentifier(to)) return false;
  const name = declaredName(L, to);
  return typeEquals(voidVarType(L, name, L.mapTypeOf(L.typeOf(name)) ?? VOID), givenType(L));
}

/** The name in the declaration of the variable `to` names: what its type
 * was decided from. */
function declaredName(L: Lowerer, to: ts.Identifier): ts.Identifier {
  const sym = L.checker.getSymbolAtLocation(to);
  const decl = sym === undefined ? undefined : L.checker.declarationsOf(sym).find(ts.isVariableDeclaration);
  return decl !== undefined && ts.isIdentifier(decl.name) ? decl.name : to;
}
