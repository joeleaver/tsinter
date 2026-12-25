/* When a refused program is lowered again with closed slots (SEMANTICS.md
 * S173; types/sole-literal.ts), and when that lowering is used.
 *
 * Every program is lowered without the rule first (lower-entry.ts
 * lowerToIr). If that builds, it is the result, so the rule changes no
 * program that builds. Only a refused one comes here. */
import * as ts from "../ts7/adapter.js";
import { walkPreorder } from "../ts7/ast.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { isJsSourceFile } from "../program.js";
import { lowerAgain } from "../lib-host.js";
import type { IsStdlibFile } from "../types/fresh-literal-slot.js";
import { buildSoleLiteralIndex } from "../types/sole-literal.js";
import { GenericLowering } from "./calls/generic-lowering.js";
import type { LowerResult } from "./lower-api.js";
import { passValid } from "./pass-valid.js";
import { voidLoss } from "./void-loss/void-loss.js";

/** "uses of 'x' inherit the blocker on its declaration": says nothing of its
 * own. */
const INHERITED = "SC2004";

/** The code whose lowering the rule changes: the one function of each
 * covered member, and each access to the member. */
function ruleSites(checker: ts.TypeChecker, isStdlib: IsStdlibFile, files: readonly ts.SourceFile[]): ts.Node[] {
  const index = buildSoleLiteralIndex(checker, isStdlib, files);
  if (index.members.size === 0) return [];
  const sites: ts.Node[] = [...index.members.values()].map((fn) => (ts.isMethodDeclaration(fn) ? fn : fn.parent));
  for (const sf of files) {
    walkPreorder(sf, (n) => {
      if (!ts.isPropertyAccessExpression(n)) return;
      const member = checker.getPropertyOfType(checker.getNonNullableType(checker.getTypeAtLocation(n.expression)), n.name.text);
      if (member === undefined || index.implementationOf(member) === null) return;
      sites.push(ts.isCallExpression(n.parent) && n.parent.expression === n ? n.parent : n);
    });
  }
  return sites;
}

function liesIn(d: ScrDiagnostic, site: ts.Node): boolean {
  return site.getSourceFile().fileName === d.loc.file && site.getStart() <= d.loc.start && d.loc.start < site.end;
}

/** What `lower` makes of a program with closed slots, where `base`, the same
 * program refused without them, was refused at such members alone. Null when
 * the rule has nothing to do, or does not make a whole program of it. */
export function withClosedSlots(
  program: ts.Program,
  base: LowerResult,
  lower: (generics: GenericLowering) => LowerResult,
): LowerResult | null {
  const refusals = base.diagnostics.filter((d) => d.code !== INHERITED);
  if (refusals.length === 0) return null;
  const checker = program.getTypeChecker();
  const files = program.getSourceFiles().filter((sf) => !sf.isDeclarationFile && !isJsSourceFile(sf));
  const sites = ruleSites(checker, (sf) => program.isSourceFileDefaultLibrary(sf), files);
  if (sites.length === 0 || !refusals.every((d) => sites.some((s) => liesIn(d, s)))) return null;
  const generics = new GenericLowering(false, true);
  return lowerAgain(() => {
    const result = lower(generics);
    // A generic member the rule does not cover is still left out of its
    // record, and something may miss it.
    if (result.module === null || generics.losesAny() || !passValid(result)) return null;
    const loss = voidLoss(files, checker, result.module);
    if (loss === null) return result;
    const hint = lossHint(loss.loc.file, lineOf(files, loss.loc), loss.reason);
    return { ...base, diagnostics: base.diagnostics.map((d, i) => (i === 0 ? { ...d, hint: d.hint === undefined ? hint : `${d.hint}; ${hint}` } : d)) };
  });
}

function lineOf(files: readonly ts.SourceFile[], loc: { file: string; start: number }): number {
  const sf = files.find((f) => f.fileName === loc.file);
  return sf === undefined ? 1 : sf.text.slice(0, loc.start).split("\n").length;
}

function lossHint(file: string, line: number, reason: string): string {
  const at = `${file.slice(file.lastIndexOf("/") + 1)}:${line}`;
  return `the generic member could compile, but at ${at} ${reason}`;
}
