/* Where closed slots (SEMANTICS.md S173; types/sole-literal.ts) change what
 * is lowered, so that a refused program is lowered again with them only if
 * it is refused there (closed-slot-choice.ts). */
import * as ts from "../ts7/adapter.js";
import { walkPreorder } from "../ts7/ast.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { OwnershipCtx } from "../types/program-dts.js";
import { buildSoleLiteralIndex, type ClosedLevel } from "../types/sole-literal.js";

/** "uses of 'x' inherit the blocker on its declaration": says nothing of its
 * own. */
export const INHERITED = "SC2004";

export interface ClosedSlotSites {
  /** Does the level cover a member that "generic" does not? */
  readonly more: boolean;
  /** Does `d` lie in code whose lowering the rule changes: the one function
   * of a covered member, or an access to the member, with its arguments? Or
   * is it of a value that an overloaded member kept from compiling? */
  holds(d: ScrDiagnostic): boolean;
  /** Is `d` of the access to a generic member itself, or of the type of such
   * a value, which nothing but the rule lowers? */
  refuses(d: ScrDiagnostic): boolean;
  /** Is `d` of a type that an overloaded member keeps from compiling? */
  ofOverloaded(d: ScrDiagnostic): boolean;
  /** Does the program need the kept members (types/kept-member.ts)? `plain`
   * is what the plain lowering refuses, `leftOut` the literals' members it
   * left out where something may miss them (GenericLowering.leftOut). Where
   * one of either is a kept member's, the program does not build at the level
   * "member" either: the member has no slot there too. Where none is, it may,
   * and has to keep its code. */
  needsKept(plain: readonly ScrDiagnostic[], leftOut: ReadonlySet<ts.Node>): boolean;
  /** Does the level cover a forwarded member (types/forwarded-member.ts)? */
  readonly forwards: boolean;
}

export function closedSlotSites(checker: ts.TypeChecker, owns: OwnershipCtx, files: readonly ts.SourceFile[], level: ClosedLevel, literals = false): ClosedSlotSites {
  const index = buildSoleLiteralIndex(checker, owns, files, level, literals);
  const covered = [...index.members.values(), ...[...index.own.members.values()].map((m) => (m.form === "forwarded" ? m.prop : m.fn))];
  const functions: ts.Node[] = covered.map((fn) => (ts.isMethodDeclaration(fn) || ts.isFunctionDeclaration(fn) || ts.isObjectLiteralElementLike(fn) ? fn : fn.parent));
  const accesses: ts.Node[] = [];
  const generic = new Set<ts.Node>();
  const keptCalls: ts.CallExpression[] = [];
  if (covered.length > 0) {
    for (const sf of files) {
      walkPreorder(sf, (n) => {
        if (!ts.isPropertyAccessExpression(n)) return;
        const member = checker.getPropertyOfType(checker.getNonNullableType(checker.getTypeAtLocation(n.expression)), n.name.text);
        const isKept = member !== undefined && index.own.keptBy(member) !== null;
        const isGeneric = isKept || (member !== undefined && index.own.of(member)?.form === "forwarded") || (member !== undefined && index.implementationOf(member) !== null);
        if (member === undefined || !(isGeneric || index.own.of(member) !== null)) return;
        const access = ts.isCallExpression(n.parent) && n.parent.expression === n ? n.parent : n;
        accesses.push(access);
        if (isGeneric) generic.add(access);
        if (isKept && access !== n) keptCalls.push(access as ts.CallExpression);
      });
    }
  }
  const overloaded = [...index.own.members.values()].some((m) => m.form === "overloaded");
  const has = (t: ts.Type): boolean => checker.getPropertiesOfType(checker.getNonNullableType(t)).some((m) => index.own.of(m)?.form === "overloaded");
  /** Is `t` such an overloaded function, or a type with one in it that keeps
   * it from compiling: a member, an element, a parameter, a result? */
  const blocked = (type: ts.Type, depth = 0): boolean => {
    const t = checker.getNonNullableType(type);
    const inner = (types: readonly ts.Type[]): boolean => depth < 3 && types.some((x) => blocked(x, depth + 1));
    if (t.isUnionType()) return inner(t.getTypes());
    if ((t.flags & ts.TypeFlags.Object) === 0) return false;
    const calls = checker.getCallSignatures(t);
    if (index.own.bodyOf(calls) !== null || has(t)) return true;
    if (inner(calls.flatMap((s) => [checker.getReturnTypeOfSignature(s), ...s.getParameters().map((p) => checker.getTypeOfSymbol(p))]))) return true;
    if (checker.isArrayType(t) || checker.isTupleType(t)) return inner(checker.getTypeArguments(t as ts.TypeReference));
    return inner(checker.getPropertiesOfType(t).filter((m) => checker.declarationsOf(m).some((d) => files.includes(d.getSourceFile()))).map((m) => checker.getTypeOfSymbol(m)));
  };
  const typesAt = (n: ts.Node): ts.Type[] => {
    const context = ts.isObjectLiteralExpression(n) || ts.isArrayLiteralExpression(n) ? checker.getContextualType(n) : undefined;
    return [checker.getTypeAtLocation(n), ...(context === undefined ? [] : [context])];
  };
  /** Is `d` of a value whose type is blocked, or of a read of a member of
   * one, or of a call with one? */
  const ofBlocked = (d: ScrDiagnostic): boolean =>
    overloaded && nodesAt(files, d).some((n) => {
      if (typesAt(n).some((t) => blocked(t))) return true;
      const call = ts.isCallExpression(n) ? n : ts.isCallExpression(n.parent) && n.parent.expression === n ? n.parent : null;
      const read = call === null ? n : call.expression;
      const of = [...(ts.isPropertyAccessExpression(read) ? [read.expression] : []), ...(call === null ? [] : call.arguments)];
      return of.some((e) => blocked(checker.getTypeAtLocation(e)));
    });
  /** Is `d` the refusal of the call `c` itself: at all of it, or its callee? */
  const refusesCall = (d: ScrDiagnostic, c: ts.CallExpression): boolean =>
    d.code === NO_CALL && liesIn(d, c) && d.loc.start === c.getStart() && (d.loc.end === c.end || d.loc.end === c.expression.end);
  const keptProps = [...index.own.members.values()].filter((m) => m.form === "kept").map((m) => propertyOf(m.fn));
  return {
    needsKept: (plain, leftOut) => keptProps.some((p) => leftOut.has(p)) || plain.some((d) => keptCalls.some((c) => refusesCall(d, c))),
    more: index.own.members.size > 0,
    forwards: [...index.own.members.values()].some((m) => m.form === "forwarded"),
    ofOverloaded: (d) => d.code === NO_TYPE && ofBlocked(d),
    holds: (d) => [...functions, ...accesses].some((s) => liesIn(d, s)) || ofBlocked(d),
    refuses: (d) => [...generic].some((s) => liesIn(d, s) && s.getStart() === d.loc.start) || (overloaded && d.code === NO_TYPE && nodesAt(files, d).some((n) => typesAt(n).some(has))),
  };
}

/** The property of an object literal whose value is the function `fn`. */
function propertyOf(fn: ts.Node): ts.Node {
  let n = fn;
  while (!ts.isObjectLiteralExpression(n.parent)) n = n.parent;
  return n;
}

/** "... is not supported yet". */
const NO_CALL = "SC1090";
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
