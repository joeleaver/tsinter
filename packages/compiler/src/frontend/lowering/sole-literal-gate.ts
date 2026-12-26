/* Where closed slots (SEMANTICS.md S173; types/sole-literal.ts) change what
 * is lowered, so that a refused program is lowered again with them only if
 * it is refused there (closed-slot-choice.ts). */
import * as ts from "../ts7/adapter.js";
import { walkPreorder } from "../ts7/ast.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { IsStdlibFile } from "../types/fresh-literal-slot.js";
import { buildSoleLiteralIndex, type ClosedLevel } from "../types/sole-literal.js";

/** "uses of 'x' inherit the blocker on its declaration": says nothing of its
 * own. */
export const INHERITED = "SC2004";

export interface ClosedSlotSites {
  /** Does the level cover a member that "generic" does not? */
  readonly more: boolean;
  /** Does `d` lie in code whose lowering the rule changes: the one function
   * of a covered member, or an access to the member, with its arguments? Or
   * is it of a value whose type an overloaded member kept from compiling? */
  holds(d: ScrDiagnostic): boolean;
  /** Is `d` of the access to a generic member itself, or of the type of such
   * a value, which nothing but the rule lowers? */
  refuses(d: ScrDiagnostic): boolean;
}

export function closedSlotSites(checker: ts.TypeChecker, isStdlib: IsStdlibFile, files: readonly ts.SourceFile[], level: ClosedLevel): ClosedSlotSites {
  const index = buildSoleLiteralIndex(checker, isStdlib, files, level);
  const covered = [...index.members.values(), ...[...index.own.members.values()].map((m) => m.fn)];
  const functions: ts.Node[] = covered.map((fn) => (ts.isMethodDeclaration(fn) || ts.isFunctionDeclaration(fn) ? fn : fn.parent));
  const accesses: ts.Node[] = [];
  const generic = new Set<ts.Node>();
  if (covered.length > 0) {
    for (const sf of files) {
      walkPreorder(sf, (n) => {
        if (!ts.isPropertyAccessExpression(n)) return;
        const member = checker.getPropertyOfType(checker.getNonNullableType(checker.getTypeAtLocation(n.expression)), n.name.text);
        const isGeneric = member !== undefined && index.implementationOf(member) !== null;
        if (member === undefined || !(isGeneric || index.own.of(member) !== null)) return;
        const access = ts.isCallExpression(n.parent) && n.parent.expression === n ? n.parent : n;
        accesses.push(access);
        if (isGeneric) generic.add(access);
      });
    }
  }
  const overloaded = [...index.own.members.values()].some((m) => m.form === "overloaded");
  const holdsOne = (t: ts.Type): boolean => checker.getPropertiesOfType(checker.getNonNullableType(t)).some((m) => index.own.of(m)?.form === "overloaded");
  /** Is `d` of a value whose type has an overloaded member, or (`access`) of
   * reading or calling any member of one? */
  const ofOne = (d: ScrDiagnostic, access: boolean): boolean =>
    overloaded && nodesAt(files, d).some((n) => {
      if (holdsOne(checker.getTypeAtLocation(n))) return true;
      const read = ts.isCallExpression(n) ? n.expression : n;
      return access && ts.isPropertyAccessExpression(read) && holdsOne(checker.getTypeAtLocation(read.expression));
    });
  return {
    more: index.own.members.size > 0,
    holds: (d) => [...functions, ...accesses].some((s) => liesIn(d, s)) || ofOne(d, true),
    refuses: (d) => [...generic].some((s) => liesIn(d, s) && s.getStart() === d.loc.start) || (d.code === NO_TYPE && ofOne(d, false)),
  };
}

/** "values of type 'T' cannot be compiled". */
const NO_TYPE = "SC2009";

/** The nodes that `d` is reported at. */
function nodesAt(files: readonly ts.SourceFile[], d: ScrDiagnostic): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (n: ts.Node): void => {
    if (n.pos > d.loc.start || n.end < d.loc.end) return;
    if (n.end === d.loc.end && n.getStart() === d.loc.start) found.push(n);
    ts.forEachChild(n, visit);
  };
  const file = files.find((f) => f.fileName === d.loc.file);
  if (file !== undefined) ts.forEachChild(file, visit);
  return found;
}

function liesIn(d: ScrDiagnostic, site: ts.Node): boolean {
  return site.getSourceFile().fileName === d.loc.file && site.getStart() <= d.loc.start && d.loc.start < site.end;
}
