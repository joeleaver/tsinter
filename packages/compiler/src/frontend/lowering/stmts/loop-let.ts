/* A `let` with no initializer that runs more than once in one call of its
 * function (GH #937). JavaScript starts it as `undefined` every time; a
 * wasm local keeps what the last pass stored. */
import * as ts from "../../ts7/adapter.js";
import { hasSuppression } from "../../ts-directives.js";
import { isJsSourceFile } from "../../program.js";
import type { IrType } from "../../../ir/nodes.js";

/** Must this declaration reset its slot? Only when it can run again AND a
 * read can come before the assignment: otherwise TypeScript has proved
 * every read follows a write, and the old value is never seen. Not a
 * promise: `await` of an empty promise slot traps, so it keeps the old
 * one. */
export function needsUndefinedEachRun(decl: ts.VariableDeclaration, type: IrType): boolean {
  return type.kind !== "promise" && runsRepeatedly(decl) && mayBeReadUnassigned(decl);
}

/** In a loop body, or in a callback written at a call: the backend inlines
 * array callbacks into its own loop (inline-hof.ts). A `for` initializer
 * runs once, so it counts only through an outer loop. */
function runsRepeatedly(node: ts.Node): boolean {
  for (let child = node, p = node.parent; p !== undefined; child = p, p = p.parent) {
    if (
      (ts.isForStatement(p) || ts.isForOfStatement(p) || ts.isForInStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) &&
      p.statement === child
    ) return true;
    if (ts.isFunctionLike(p)) return isCallArgument(p);
  }
  return false;
}

function isCallArgument(fn: ts.Node): boolean {
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
  let at: ts.Node = fn;
  while (at.parent !== undefined && ts.isParenthesizedExpression(at.parent)) at = at.parent;
  return at.parent !== undefined && ts.isCallExpression(at.parent) && at.parent.expression !== at;
}

/** TypeScript rejects a read before assignment (TS2454) unless the
 * declaration or the read says `!`, the error is suppressed, or the file is
 * JavaScript. The `!` search goes by name over the declaring scope. */
function mayBeReadUnassigned(decl: ts.VariableDeclaration): boolean {
  if (decl.exclamationToken !== undefined) return true;
  const sf = decl.getSourceFile();
  if (hasSuppression(sf) || isJsSourceFile(sf)) return true;
  const name = (decl.name as ts.Identifier).text;
  let scope: ts.Node = decl;
  while (scope.parent !== undefined && !ts.isBlock(scope) && !ts.isCaseBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
  let asserted = false;
  const visit = (n: ts.Node): void => {
    if (asserted) return;
    if (ts.isNonNullExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) asserted = true;
    else ts.forEachChild(n, visit);
  };
  visit(scope);
  return asserted;
}
