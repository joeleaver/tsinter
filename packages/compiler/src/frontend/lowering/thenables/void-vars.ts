/* A variable of type void (`const r = f()`). It holds undefined as far as
 * the types say, and takes the unit-only union, unless a promise may adopt
 * it (`await r`, `return r`): then it holds what the void function really
 * gave (void-results.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrType } from "../../../ir/nodes.js";
import { isUnitOnlyTsType, unitOnlyUnion } from "../../types/type-queries.js";
import { givenType } from "./given-value.js";

/** The slot of the unit-only binding `name`, whose type is `type`; any other
 * type is itself. */
export function voidVarType(L: Lowerer, name: ts.Node, type: IrType): IrType {
  const own = L.typeOf(name);
  if (type.kind !== "void" || !isUnitOnlyTsType(own)) return type;
  return (own.flags & ts.TypeFlags.Void) !== 0 && ts.isIdentifier(name) && isAdopted(L, name) ? givenType(L) : unitOnlyUnion(L.unions);
}

/** Whether a promise may adopt what `name` holds, or a variable it is
 * copied to. */
function isAdopted(L: Lowerer, name: ts.Identifier, seen = new Set<ts.Symbol>()): boolean {
  const sym = L.checker.getSymbolAtLocation(name);
  if (sym === undefined || seen.has(sym)) return false;
  seen.add(sym);
  const copiedOn = (p: ts.Node, at: ts.Node): boolean => {
    const to = ts.isVariableDeclaration(p) && p.initializer === at ? p.name
      : ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === at ? p.left : undefined;
    return to !== undefined && ts.isIdentifier(to) && isAdopted(L, to, seen);
  };
  const visit = (n: ts.Node): boolean => {
    if (ts.isIdentifier(n) && n.text === name.text && n !== name) {
      let at: ts.Node = n;
      while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
      const p = at.parent;
      if ((ts.isAwaitExpression(p) || ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === at) || copiedOn(p, at)) && L.checker.getSymbolAtLocation(n) === sym) return true;
    }
    return ts.forEachChild(n, (c) => visit(c) || undefined) === true;
  };
  return visit(name.getSourceFile());
}
