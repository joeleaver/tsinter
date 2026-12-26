/* Which parameters that hold an Error the program reads (GH #1051,
 * SEMANTICS.md S175). Asked of the source, not of the lowered body: a
 * `typeof e` answered from the type leaves nothing of `e` behind there. */
import * as ts from "../../ts7/adapter.js";
import { RUNTIME_ERROR_CLASSES, type IrType } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";

function holdsError(L: Lowerer, type: IrType): boolean {
  if (type.kind === "union") return (L.unions.get(type.unionId)?.arms ?? []).some((arm) => holdsError(L, arm));
  return type.kind === "object" && RUNTIME_ERROR_CLASSES.has(type.className);
}

/** Does the function of `decl`, a parameter named by an identifier and
 * holding a `type`, do anything with an Error in it but `throw` it? */
export function readsErrorParam(L: Lowerer, decl: ts.ParameterDeclaration, type: IrType): boolean {
  if (!holdsError(L, type)) return false;
  const name = (decl.name as ts.Identifier).text;
  const symbol = L.checker.getSymbolAtLocation(decl.name);
  const reads = (node: ts.Node): boolean => {
    if (node === decl.name) return false;
    if (ts.isThrowStatement(node) && node.expression !== undefined && ts.isIdentifier(node.expression)) return false;
    // `{ e }` names the property first: asked by its name alone.
    if (ts.isIdentifier(node)) return node.text === name && (ts.isShorthandPropertyAssignment(node.parent) || L.checker.getSymbolAtLocation(node) === symbol);
    return ts.forEachChild(node, (child) => reads(child) || undefined) === true;
  };
  return reads(decl.parent);
}
