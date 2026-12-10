/* Preflight's walk of one `export … from` statement. */

import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import * as ts from "../ts7/adapter.js";
import { resolveProjectImport } from "../resolve.js";
import { isNpmStaticPackage, reportNpmStaticOffender } from "../npm-static.js";
import { canonicalBuiltinModule, isRelativeSpecifier, stubBuiltinModuleOf } from "../shared.js";
import { isCjsJsFile7, locOf7, erasedTypeOnlyReexport } from "./module-forms.js";
import { resolveImport7, resolveNpmImport7, npmStaticWrapperOffence7, npmStaticProgramDep } from "./import-targets.js";
import type { FileScan } from "./edge-scan.js";

export function scanReexport(scan: FileScan, stmt: ts.ExportDeclaration): void {
  const { program, diags, ambientDeclared, depPositions, sf, deps, attributeRefusal } = scan;
  if (stmt.isTypeOnly || erasedTypeOnlyReexport(stmt)) return;
  if (!stmt.moduleSpecifier) return;
  const fromSpec = ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : "";
  // A program module a bare specifier names — an opted-in
  // --npm-static package's entry, or a PROJECT import (#alias /
  // self-name) — re-exports exactly like a relative one (below).
  let programReDep: ts.SourceFile | null = null;
  if (!isRelativeSpecifier(fromSpec)) {
    // NAMED re-exports from a SUPPORTED builtin pass (`export { ok }
    // from "node:assert"` — a universal re-export facade facade): the
    // statement binds nothing locally and evaluates nothing (builtins
    // have no %init), and importers' references chase the alias to
    // the builtin's own declarations exactly as if they imported the
    // builtin directly — per-member support stays the lowering's
    // per-site business. Star and namespace re-exports and package
    // specifiers keep the fence.
    // R2 (S129): the same for a builtin whose bindings are stubs —
    // the importers' uses chase the alias to the stub and fence there.
    if (
      (canonicalBuiltinModule(fromSpec) !== null || (stubBuiltinModuleOf(fromSpec) !== null && program.getTypeChecker().getSymbolAtLocation(stmt.moduleSpecifier) !== undefined)) &&
      stmt.exportClause !== undefined &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      attributeRefusal(stmt, fromSpec, null);
      return;
    }
    // NAMED re-exports from an INSTALLED npm package (`export
    // { isUrl } from "url-or-path"` — the pattern's universal facade,
    // `export { visitorKeys as default } from "@glimmer/syntax"`):
    // import-plus-export plumbing. collectNpmImports registers the
    // island load at this statement's position in the exporter's
    // init and keys each binding by the same aliased symbol a
    // direct import would, so consumer reads resolve identically
    // through the alias chain. Star re-exports and unresolvable
    // specifiers keep the fence (no member list to bind / nothing
    // installed to load).
    if (stubBuiltinModuleOf(fromSpec) !== null && program.getTypeChecker().getSymbolAtLocation(stmt.moduleSpecifier) !== undefined) {
      diags.push(unsupportedDiag("SC1014", locOf7(stmt), "star and namespace re-exports of builtin modules"));
      return;
    }
    const reNpm = !fromSpec.startsWith("#") ? resolveNpmImport7(sf.fileName, fromSpec) : null;
    // An opted-in package reached through its CJS-first wrapper
    // substitution re-exports only what the wrapper serves.
    if (reNpm?.viaWrapper !== undefined && isNpmStaticPackage(reNpm.packageName)) {
      const offence = npmStaticWrapperOffence7(reNpm.viaWrapper, stmt);
      if (offence !== null) {
        reportNpmStaticOffender(reNpm.packageName, offence);
        return;
      }
    }
    if (reNpm !== null && isNpmStaticPackage(reNpm.packageName)) {
      programReDep = npmStaticProgramDep(program, reNpm.packageName, reNpm.typesFile);
      if (programReDep === null) return; // offender recorded — the fallback loop reloads
    } else if (reNpm !== null) {
      // A package the build does not compile: its code runs in the
      // embedded engine. Named re-exports bind through
      // collectNpmImports; a STAR re-export has no member list the
      // engine could bind, so collectNpmImports names it (and a
      // static build names the engine requirement, as for any
      // import of the package).
      return;
    } else if (canonicalBuiltinModule(fromSpec) === null) {
      const proj = resolveProjectImport(sf.fileName, fromSpec);
      const projSf = proj !== null ? (program.getSourceFile(proj) ?? null) : null;
      if (projSf !== null && !projSf.isDeclarationFile) {
        programReDep = projSf;
      } else {
        diags.push(
          unsupportedDiag(
            "SC1010",
            locOf7(stmt),
            ambientDeclared(fromSpec)
              ? `the '${fromSpec}' module (it exists only as an ambient 'declare module' type surface — there is no runtime module to import)`
              : fromSpec.startsWith("#")
                ? `the '${fromSpec}' import (no program source answers it through the package.json imports field)`
                : `the '${fromSpec}' package (nothing installed resolves it)`,
          ),
        );
        return;
      }
    } else {
      diags.push(unsupportedDiag("SC1014", locOf7(stmt), "star and namespace re-exports of builtin modules"));
      return;
    }
  }
  const reDep = programReDep ?? resolveImport7(program, sf, fromSpec);
  if (reDep !== null) attributeRefusal(stmt, fromSpec, reDep.fileName);
  // `export * as ns from "./m"` re-exports the module NAMESPACE
  // object under a name: importers' `x.ns.member` reads resolve
  // statically through the same alias machinery as `import * as ns`
  // (moduleNsSymbolOf follows the chain to the module symbol), so a
  // RESOLVED user module lowers; everything else keeps the fence —
  // there is no namespace object to materialize.
  if (stmt.exportClause && ts.isNamespaceExport(stmt.exportClause)) {
    if (reDep === null || reDep.fileName.endsWith(".json") || isCjsJsFile7(reDep)) {
      diags.push(unsupportedDiag("SC1013", locOf7(stmt), "namespace re-exports (export * as ns) of this module form"));
      return;
    }
  }
  if (reDep && !reDep.fileName.endsWith(".json")) {
    deps.push({ dep: reDep, stmt });
    depPositions.get(sf)!.push({ dep: reDep, pos: stmt.getStart(sf) });
  }
}
