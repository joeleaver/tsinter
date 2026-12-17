/* Assignments and declarations that make a value the known one of a
 * reference (narrowing-kept.ts): the stored value, as converted to the
 * target's type, is remembered before it is written. */
import * as ts from "../ts7/adapter.js";
import type { IrStmt } from "../../ir/nodes.js";
import { skipParens } from "../narrowing/reads.js";
import type { Lowerer } from "./lowerer.js";

/** `stmt`, the lowered statement `expr`. */
export function rememberStored(L: Lowerer, expr: ts.Expression, stmt: IrStmt): IrStmt {
  const e = skipParens(expr);
  const kept = L.memberNarrowings?.kept;
  if (kept === undefined || !ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return stmt;
  if (stmt.kind !== "assign" && stmt.kind !== "fieldSet" && stmt.kind !== "recordSet") return stmt;
  return { ...stmt, value: kept.stored(L, e.left, stmt.value) };
}

/** `let x: T = v`: one statement a declaration, in order. */
export function rememberDeclared(L: Lowerer, list: ts.VariableDeclarationList, stmts: IrStmt[]): IrStmt[] {
  const kept = L.memberNarrowings?.kept;
  if (kept === undefined || list.declarations.length !== stmts.length) return stmts;
  return stmts.map((s, i) => {
    const d = list.declarations[i]!;
    if (!ts.isIdentifier(d.name)) return s;
    if (s.kind === "varDecl" && s.init !== null) return { ...s, init: kept.stored(L, d, s.init) };
    if (s.kind === "assign") return { ...s, value: kept.stored(L, d, s.value) };
    return s;
  });
}
