/* Where closed slots (SEMANTICS.md S173; types/sole-literal.ts) change what
 * is lowered, so that a refused program is lowered again with them only if
 * it is refused there (closed-slot-choice.ts). */
import * as ts from "../ts7/adapter.js";
import { walkPreorder } from "../ts7/ast.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { IsStdlibFile } from "../types/fresh-literal-slot.js";
import { buildSoleLiteralIndex } from "../types/sole-literal.js";

/** "uses of 'x' inherit the blocker on its declaration": says nothing of its
 * own. */
export const INHERITED = "SC2004";

export interface ClosedSlotSites {
  /** Does `d` lie in code whose lowering the rule changes: the one function
   * of a covered member, or an access to the member, with its arguments? */
  holds(d: ScrDiagnostic): boolean;
  /** Is `d` of such an access itself, which nothing but the rule lowers? */
  refuses(d: ScrDiagnostic): boolean;
}

export function closedSlotSites(checker: ts.TypeChecker, isStdlib: IsStdlibFile, files: readonly ts.SourceFile[]): ClosedSlotSites {
  const index = buildSoleLiteralIndex(checker, isStdlib, files);
  const functions: ts.Node[] = [...index.members.values()].map((fn) => (ts.isMethodDeclaration(fn) ? fn : fn.parent));
  const accesses: ts.Node[] = [];
  if (index.members.size > 0) {
    for (const sf of files) {
      walkPreorder(sf, (n) => {
        if (!ts.isPropertyAccessExpression(n)) return;
        const member = checker.getPropertyOfType(checker.getNonNullableType(checker.getTypeAtLocation(n.expression)), n.name.text);
        if (member === undefined || index.implementationOf(member) === null) return;
        accesses.push(ts.isCallExpression(n.parent) && n.parent.expression === n ? n.parent : n);
      });
    }
  }
  return {
    holds: (d) => [...functions, ...accesses].some((s) => liesIn(d, s)),
    refuses: (d) => accesses.some((s) => liesIn(d, s) && s.getStart() === d.loc.start),
  };
}

function liesIn(d: ScrDiagnostic, site: ts.Node): boolean {
  return site.getSourceFile().fileName === d.loc.file && site.getStart() <= d.loc.start && d.loc.start < site.end;
}
