/* The module-level consequences of type stripping (strip-model.ts) for the
 * program's own ES modules, as Node reports them:
 *
 *   - PARSE: a local `export { x }` whose `x` the stripped module does not
 *     bind (`declare const x; export { x }`, an interface, a type-only
 *     import) is V8's SyntaxError "Export 'x' is not defined in module",
 *     raised when the module is loaded, before anything runs. It joins the
 *     resolution walk (evaluation-order.ts resolutionCrash) as the module's
 *     first refusal candidate, so the crash Node reports first is the one
 *     the program compiles to; a module Node never loads statically keeps a
 *     build-time refusal (parseRefusals).
 *   - LINK: a named or default import, or a named re-export, of an export
 *     whose every declaration is erased (`export declare const ek`, an
 *     exported interface or type alias, merged or not) is the link-time
 *     SyntaxError "The requested module '<spec>' does not provide an export
 *     named '<name>'" (namesErasedExport; cjs-link-check.ts walks V8's
 *     order).
 *   - NAMESPACE: `ns.ek` through `import * as ns`, or through `export * as
 *     ns` (imported or re-exported, read as `ns.ek` or `m.ns.ek`), of such
 *     a value reads undefined in Node, which the declared type cannot
 *     carry, so it is refused by name (erasedNamespaceReads).
 *   - DEFAULT: `export default <expression>` always binds `default`, so a
 *     default import of it links whatever the expression names
 *     (strip-model.ts exportLeavesBinding); an erased name in it is read
 *     off the global object when the module runs
 *     (lowering/erased-default-export.ts). */

import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic, unsupportedDiag } from "../../diagnostics/diagnostic.js";
import type { RefusalCandidate } from "./edge-scan.js";
import { erasedTypeOnlyImport, erasedTypeOnlyReexport, locOf7, requireSpecOf7 } from "./module-forms.js";
import { exportLeavesBinding, isStrippedEsmSource, unboundLocalExport } from "./strip-model.js";

export { isStrippedEsmSource };

/** True when the import or re-export binding `name` (an import element's
 * or default clause's local name, a re-export element's exported name)
 * names an export of a stripped program module that leaves no runtime
 * binding: Node's module record does not have it. */
export function namesErasedExport(checker: ts.TypeChecker, name: ts.Node): boolean {
  const sym = checker.getSymbolAtLocation(name);
  return sym !== undefined && exportLeavesBinding(checker, sym) === false;
}

/** The program modules something can load at run time: the entry, and
 * every module a non-type-only import or re-export, an `import("...")`
 * or a `require("...")` names (resolved as the checker resolves them). A
 * module only `import type` names is never loaded by Node. */
function runtimeLoaded(checker: ts.TypeChecker, entry: ts.SourceFile, files: readonly ts.SourceFile[]): Set<ts.SourceFile> {
  const out = new Set<ts.SourceFile>([entry]);
  const add = (spec: ts.Node | undefined): void => {
    if (spec === undefined || !ts.isStringLiteralLike(spec)) return;
    const sym = checker.getSymbolAtLocation(spec);
    if (sym === undefined) return;
    for (const d of checker.rawDeclarationsOf(sym)) if (ts.isSourceFile(d)) out.add(d);
  };
  for (const sf of files) {
    ts.walkPreorder(sf, (n) => {
      if (ts.isImportDeclaration(n)) {
        if (!erasedTypeOnlyImport(n)) add(n.moduleSpecifier);
        return "skip";
      }
      if (ts.isExportDeclaration(n)) {
        if (!n.isTypeOnly && !erasedTypeOnlyReexport(n)) add(n.moduleSpecifier);
        return "skip";
      }
      if (ts.isImportEqualsDeclaration(n)) {
        if (!n.isTypeOnly && ts.isExternalModuleReference(n.moduleReference)) add(n.moduleReference.expression);
        return "skip";
      }
      if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || requireSpecOf7(n) !== null)) add(n.arguments[0]);
      return undefined;
    });
  }
  return out;
}

/** Each stripped ES module's parse-time refusal (an unbound local export),
 * recorded at the head of its resolution steps: V8 compiles a module
 * before it resolves the module's own requests. A module the entry's
 * static graph does not reach but something loads later (a dynamic
 * import, a require) refuses by name at build time instead; one nothing
 * loads (only `import type` names it) never reaches V8. */
export function parseRefusals(
  checker: ts.TypeChecker,
  entry: ts.SourceFile,
  files: readonly ts.SourceFile[],
  refusals: Map<ts.SourceFile, RefusalCandidate[]>,
): void {
  let loaded: Set<ts.SourceFile> | null = null;
  for (const sf of files) {
    if (!isStrippedEsmSource(sf)) continue;
    const bad = unboundLocalExport(sf);
    if (bad === null) continue;
    loaded ??= runtimeLoaded(checker, entry, files);
    const message = `Export '${bad.local}' is not defined in module`;
    const loc = locOf7(bad.node);
    const list = refusals.get(sf) ?? [];
    refusals.set(sf, list);
    list.unshift({
      crash: { message, className: "%SyntaxError", loc },
      fallback: !loaded.has(sf)
        ? null
        : unsupportedDiag(
            "SC1013",
            loc,
            `exporting '${bad.local}', which type stripping leaves unbound in this module (Node refuses the module when it loads it: SyntaxError: ${message}), from a module the entry does not load through its static imports`,
          ),
      pos: -1,
    });
  }
}

/** The member reads `ns.ek` of a module namespace (`import * as ns`, or
 * `export * as ns` reached through imports and re-exports) of a
 * stripped program ES module, where `ek` is a value whose every
 * declaration is erased: Node's namespace object has no such member and
 * the read answers `undefined`, which the declared type cannot carry, so
 * each such read refuses by name. */
export function erasedNamespaceReads(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): ScrDiagnostic[] {
  const out: ScrDiagnostic[] = [];
  // The specifier of the namespace binding `e` names (`ns` of `import * as
  // ns from "./a.ts"`, or of `export * as ns from "./a.ts"` reached through
  // imports and re-exports, read as `ns` or `m.ns`), when that module is a
  // stripped program ES module; else null.
  const namespaceSpecOf = (e: ts.Expression): string | null => {
    const at = ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name) ? e.name : null;
    const sym = at === null ? undefined : checker.getSymbolAtLocation(at);
    if (sym === undefined || !(sym.flags & ts.SymbolFlags.Alias)) return null;
    const target = checker.rawDeclarationsOf(checker.rawGetAliasedSymbol(sym)).find(ts.isSourceFile);
    if (target === undefined || !isStrippedEsmSource(target)) return null;
    for (let s: ts.Symbol | null = sym, hop = 0; s !== null && hop < 32; s = checker.rawGetImmediateAliasedSymbol(s), hop++) {
      for (const d of checker.rawDeclarationsOf(s)) {
        const decl = ts.isNamespaceImport(d) ? d.parent.parent : ts.isNamespaceExport(d) ? d.parent : null;
        if (decl === null || !(ts.isImportDeclaration(decl) || ts.isExportDeclaration(decl))) continue;
        const spec = decl.moduleSpecifier;
        return spec !== undefined && ts.isStringLiteral(spec) ? spec.text : null;
      }
    }
    return null;
  };
  for (const sf of files) {
    ts.walkPreorder(sf, (n) => {
      if (!ts.isPropertyAccessExpression(n) || !ts.isIdentifier(n.name)) return;
      const spec = namespaceSpecOf(n.expression);
      if (spec === null) return;
      const member = checker.getSymbolAtLocation(n.name);
      if (member === undefined) return;
      const target = member.flags & ts.SymbolFlags.Alias ? checker.rawGetAliasedSymbol(member) : member;
      // a type (`implements ns.I`) is no read; a value Node's record lacks is
      if (!(target.flags & ts.SymbolFlags.Value) || exportLeavesBinding(checker, member) !== false) return;
      out.push(
        unsupportedDiag(
          "SC1090",
          locOf7(n.name),
          `reading '${n.name.text}' through the namespace of '${spec}', whose every declaration of it is erased by type stripping (the module does not export it, so Node reads undefined)`,
        ),
      );
    });
  }
  return out;
}
