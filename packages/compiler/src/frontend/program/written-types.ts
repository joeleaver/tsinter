/* Which variables tsc types by what the code writes to them, only under
 * noImplicitAny (SEMANTICS.md S136, GH #1047).
 *
 * This mirrors the checker (getTypeForVariableLikeDeclaration's autoType and
 * autoArrayType, isAutoTypedProperty): a `let` or `var` without a type that
 * starts as null, undefined or nothing, a variable that starts as `[]`, and a
 * class property with neither a type nor a value. An exported variable is
 * `any` either way, and JavaScript files have these types either way. */
import * as ts from "../ts7/adapter.js";
import { isNodeModulesPath } from "../resolve.js";
import { isJsSourceFile } from "./module-forms.js";

function bare(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

function typedByWrites(n: ts.Node): boolean {
  if (ts.isPropertyDeclaration(n)) return n.type === undefined && n.initializer === undefined;
  if (!ts.isVariableDeclaration(n) || !ts.isIdentifier(n.name) || n.type !== undefined) return false;
  // The variable of a catch, a for-of or a for-in gets its type elsewhere.
  if (!ts.isVariableDeclarationList(n.parent) || ts.isForOfStatement(n.parent.parent) || ts.isForInStatement(n.parent.parent)) return false;
  if ((ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Export) !== 0) return false;
  const init = n.initializer === undefined ? null : bare(n.initializer);
  if (init !== null && ts.isArrayLiteralExpression(init)) return init.elements.length === 0;
  if ((ts.getCombinedNodeFlags(n) & ts.NodeFlags.Const) !== 0) return false;
  return init === null || init.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(init) && init.text === "undefined");
}

/** Does the project's own TypeScript have such a variable? Without one, the
 * program with noImplicitAny on gives every node the type it has without. */
export function hasWrittenTypes(program: ts.Program): boolean {
  const found = (n: ts.Node): boolean => typedByWrites(n) || n.forEachChild((c) => found(c) || undefined) === true;
  return program.getSourceFiles().some((sf) => !sf.isDeclarationFile && !isNodeModulesPath(sf.fileName) && !isJsSourceFile(sf) && found(sf));
}
