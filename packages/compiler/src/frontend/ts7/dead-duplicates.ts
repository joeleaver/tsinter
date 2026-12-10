/* GH #111, for CheckerFacade's declaration surface and call signatures
 * (checker.ts): a function declared more than once in one scope, whose
 * earlier bodied declarations are dead. */
import type { Node } from "typescript/unstable/ast";
import { SyntaxKind } from "./enums.js";

export function isBodiedFunctionDeclaration(n: Node): boolean {
  return n.kind === SyntaxKind.FunctionDeclaration && (n as unknown as { body?: Node }).body !== undefined;
}

/** The statement list a function declaration is declared in, as a scope:
 * its parent, or a switch's case block for a declaration in a clause (one
 * scope for every clause). Declarations of one symbol in DIFFERENT scopes
 * (two script files' globals) are never duplicates of each other. */
export function declScopeOf(n: Node): Node | undefined {
  const p = n.parent;
  if (p !== undefined && (p.kind === SyntaxKind.CaseClause || p.kind === SyntaxKind.DefaultClause)) return p.parent;
  return p;
}

/** GH #111: the declarations of `decls` that are DEAD — a bodied function
 * declaration followed by another of the same symbol in the same scope. */
export function deadDuplicates(decls: readonly Node[]): Set<Node> {
  const dead = new Set<Node>();
  const bodied = decls.filter(isBodiedFunctionDeclaration);
  if (bodied.length < 2) return dead;
  for (const d of bodied) {
    if (bodied.some((o) => o !== d && declScopeOf(o) === declScopeOf(d) && o.pos > d.pos)) dead.add(d);
  }
  return dead;
}
