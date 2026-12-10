/* The npm-import chokepoint, run during collection: npm imports, and
 * (--dynamic) the packages dynamic `import()` and `createRequire` requires
 * name, embedded at collection time. */
import { isBuiltin } from "node:module";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dirname as dirnamePath, resolve as resolvePath } from "node:path";
import { NpmGraphBuilder, packageNameOfPath, probeNodeImportRefusal, probeNodeRequireRefusal } from "../../npm.js";
import { isNpmStaticPackage } from "../../npm-static.js";
import { isJsSourceFileName, isRelativeSpecifier } from "../../shared.js";
import { canonicalBuiltinModule, locOf, resolveNpmImport } from "../../program.js";
import { npmEmbedFailedDiag, requiresDynamicImportDiag } from "../../../diagnostics/registry/dynamic.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { IrExpr, IrStmt, JSVAL, STRING } from "../../../ir/nodes.js";
import { createRequireSpecOf } from "../builtins/create-require.js";
import type { FileParts } from "./files.js";

/** The npm-import chokepoint, run once per pass during collection (so
   * bodies lowered in ANY pass resolve the bindings). In a static build
   * every value-importing npm import reports the requires-dynamic
   * diagnostic naming the package — the package's shipped JS has exactly
   * one execution home, the embedded engine. Under --dynamic each value
   * binding becomes a jsval GLOBAL, registered by ALIASED symbol (modules
   * importing the same export share one global) and initialized at the
   * top of the importing module's %init by island.import — the engine's
   * module registry caches, so re-imports are lookups, not re-evaluations.
   * The runtime graph (the package entry plus everything it reaches)
   * builds here too; its failures are ordinary diagnostics at the import
   * site. Type-only imports are free either way: the .d.ts is a type
   * surface, not code. */
  export function collectNpmImports(L: Lowerer, parts: FileParts[]): void {
    const builder = L.engine ? new NpmGraphBuilder() : null;
    for (const fp of parts) {
      for (const stmt of fp.sf.statements) {
        // STAR re-exports (`export * from "pkg"`, `export * as ns from
        // "pkg"`) of a package the build does not compile (preflight let
        // them through): a static build names the engine requirement, as
        // for any import of the package; under the engine there is no
        // member list to bind by name, which is named instead.
        if (
          ts.isExportDeclaration(stmt) && !stmt.isTypeOnly &&
          (stmt.exportClause === undefined || ts.isNamespaceExport(stmt.exportClause)) &&
          stmt.moduleSpecifier !== undefined && ts.isStringLiteral(stmt.moduleSpecifier) &&
          !isRelativeSpecifier(stmt.moduleSpecifier.text) && !stmt.moduleSpecifier.text.startsWith("#")
        ) {
          const npm = resolveNpmImport(fp.sf.fileName, stmt.moduleSpecifier.text);
          if (npm !== null && !isNpmStaticPackage(npm.packageName)) {
            if (!builder) L.pushDiag(requiresDynamicImportDiag(npm.packageName, locOf(stmt)));
            else L.pushDiag(unsupportedDiag("SC1014", locOf(stmt), "star re-exports of a package the embedded engine runs (re-export its members by name)"));
          }
          continue;
        }
        // NAMED re-exports from npm packages (`export { isUrl } from
        // "url-or-path"` — preflight admitted them): import-plus-export
        // plumbing — the island load registers at this statement's
        // position, and each binding keys the same aliased symbol a
        // direct import would, so consumers' alias chains land on the
        // same storage.
        const reexport =
          ts.isExportDeclaration(stmt) &&
          !stmt.isTypeOnly &&
          stmt.moduleSpecifier !== undefined &&
          ts.isStringLiteral(stmt.moduleSpecifier) &&
          stmt.exportClause !== undefined &&
          ts.isNamedExports(stmt.exportClause) &&
          stmt.exportClause.elements.some((e) => !e.isTypeOnly) &&
          !stmt.moduleSpecifier.text.startsWith("#")
            ? stmt.exportClause
            : null;
        if (reexport === null && (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier))) continue;
        const specNode = ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt) ? stmt.moduleSpecifier : undefined;
        if (specNode === undefined || !ts.isStringLiteral(specNode)) continue;
        const clause = ts.isImportDeclaration(stmt) ? stmt.importClause : undefined;
        if (ts.isImportDeclaration(stmt) && clause?.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
        if (
          clause?.namedBindings &&
          ts.isNamedImports(clause.namedBindings) &&
          !clause.name &&
          clause.namedBindings.elements.every((e) => e.isTypeOnly)
        ) {
          continue;
        }
        const spec = specNode.text;
        const npm = resolveNpmImport(fp.sf.fileName, spec);
        // --npm-static: an opted-in package that made it through preflight
        // is a PROGRAM-MODULE dependency — its entry sits in the module
        // order, orderedImportsOf answers it for the %init header, and the
        // checker's alias chains bind the imports to its own exports. The
        // island owns nothing here, in static and --dynamic builds alike.
        if (
          npm !== null &&
          isNpmStaticPackage(npm.packageName) &&
          isJsSourceFileName(npm.typesFile) &&
          L.program.getSourceFile(npm.typesFile) !== undefined
        ) {
          continue;
        }
        // A RELATIVE specifier resolving INTO node_modules (the e2e driver
        // shape: `import "../node_modules/vercel/dist/index.js"`) is
        // package code too — tsc pulls the FILE into the program under
        // allowJs, but shipped JS has exactly one execution home, the
        // embedded engine, so it takes the same island path as a bare
        // specifier (previously it lowered to NOTHING: not an npm import,
        // and node_modules files never lower as program modules — the
        // import silently dropped).
        const relPkg =
          npm === null && isRelativeSpecifier(spec)
            ? packageNameOfPath(resolvePath(dirnamePath(fp.sf.fileName), spec))
            : null;
        const relIsJs =
          relPkg !== null && !/\.(ts|tsx|mts|cts)$/.test(spec);
        // A relative import INTO an opted-in --npm-static package is the
        // program-module path too (preflight resolved the file edge).
        if (relIsJs && isNpmStaticPackage(relPkg)) continue;
        if (!npm && !relIsJs) continue;
        // An edge Node's RUNTIME resolution refuses at startup (types
        // resolved, but the exports target ships no JS — the types-only
        // package shape): preflight registered Node's startup crash for
        // it, %main throws before any init runs, and the bindings never
        // link — nothing to embed, no island requirement, in EITHER mode.
        if (npm !== null && probeNodeImportRefusal(fp.sf.fileName, spec) !== null) continue;
        if (!builder) {
          L.pushDiag(requiresDynamicImportDiag(npm?.packageName ?? relPkg!, locOf(stmt)));
          continue;
        }
        const before = builder.errors.length;
        const entryKey = npm
          ? (builder.addImport(fp.sf.fileName, spec), builder.entryOf(fp.sf.fileName, spec))
          : builder.addFileImport(fp.sf.fileName, spec);
        for (const err of builder.errors.slice(before)) {
          L.pushDiag(npmEmbedFailedDiag(err.message, locOf(stmt)));
        }
        if (entryKey === null) continue; // resolution failed — reported above
        const loc = locOf(stmt);
        const byStmt = L.npmInitActions.get(fp.sf) ?? new Map<ts.Statement, IrStmt[]>();
        L.npmInitActions.set(fp.sf, byStmt);
        const actions = byStmt.get(stmt) ?? [];
        byStmt.set(stmt, actions);
        const importExpr = (exportName: string): IrExpr => ({
          kind: "libCall",
          fn: "island.import",
          args: [
            { kind: "strLit", value: entryKey, type: STRING, loc },
            { kind: "strLit", value: exportName, type: STRING, loc },
            // The specifier as WRITTEN — Node's missing-export SyntaxError
            // names it ("The requested module 'x' does not provide an
            // export named 'y'"), and the runtime check reproduces that
            // message exactly (scr_jsval_import).
            { kind: "strLit", value: spec, type: STRING, loc },
          ],
          type: JSVAL,
          loc,
        });
        const bind = (nameNode: ts.Identifier | ts.StringLiteral, exportName: string): void => {
          let symbol = L.checker.getSymbolAtLocation(nameNode);
          if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
            const target = L.checker.getAliasedSymbol(symbol);
            // A SHORTHAND ambient module (`declare module "pkg";`) answers
            // its one module symbol for EVERY binding — default, named and
            // namespace alike — so keying by it would collapse them into
            // one global (the last import assigned wins: `import W, {
            // label }` read W as label's value). Those bindings key by
            // their own local alias symbol instead, which
            // resolveValueSymbol answers first for registered aliases.
            const shorthand = L.checker
              .declarationsOf(target)
              .some((d) => ts.isModuleDeclaration(d) && d.body === undefined);
            if (!shorthand) symbol = target;
          }
          if (!symbol) return;
          let g = L.globalsBySymbol.get(symbol);
          if (!g) {
            g = {
              id: `%g.npm.${L.globalsList.length}`,
              name: nameNode.text,
              type: JSVAL,
              mutable: false,
            };
            L.globalsBySymbol.set(symbol, g);
            L.globalsList.push(g);
          }
          actions.push({ kind: "assign", localId: g.id, value: importExpr(exportName), loc });
        };
        if (reexport !== null) {
          for (const el of reexport.elements) {
            if (el.isTypeOnly) continue;
            bind(el.name, el.propertyName?.text ?? el.name.text);
          }
          continue;
        }
        if (!clause) {
          // Side-effect import: load for its top-level effects, keep nothing.
          actions.push({ kind: "exprStmt", expr: importExpr("*"), loc });
          continue;
        }
        if (clause.name) bind(clause.name, "default");
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            bind(clause.namedBindings.name, "*");
          } else {
            for (const el of clause.namedBindings.elements) {
              if (el.isTypeOnly) continue;
              bind(el.name, el.propertyName?.text ?? el.name.text);
            }
          }
        }
      }
    }
    if (builder) {
      for (const fp of parts) collectDynamicImports(L, builder, fp.sf);
      for (const fp of parts) collectCreateRequires(L, builder, fp.sf);
      const graph = builder.finish();
      if (graph.modules.length > 0) {
        L.npmEmbedded = { modules: graph.modules, edges: graph.edges };
      }
      if (graph.builtins.length > 0) L.npmBuiltins = graph.builtins;
      if (graph.lazyTraps.length > 0) L.npmLazyTraps = graph.lazyTraps;
    }
  }

/** The dynamic-import half of the npm chokepoint (--dynamic only): every
   * `import("literal")` in the file — whatever body it sits in — resolves
   * and embeds AT COLLECTION time, so the per-site lowering later just
   * looks its key up (the emitted tables are assembled once, here; a
   * site lowered in any pass finds its module embedded). Resolution
   * failures and unshimmed builtins are diagnostics HERE, at the import
   * expression, exactly like static npm imports at their statements; the
   * lowering poisons those sites without re-reporting. Non-literal
   * specifiers are skipped — the lowering owns that fence (the module
   * graph is a build-time artifact; there is nothing to embed for a
   * runtime-computed name). */
  function collectDynamicImports(L: Lowerer, builder: NpmGraphBuilder, sf: ts.SourceFile): void {
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length >= 1 &&
        node.arguments[0] !== undefined &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        const spec = node.arguments[0].text;
        const mapKey = `${sf.fileName}\u0000${spec}`;
        if (!L.dynImports.has(mapKey)) {
          // The program's OWN modules first, by the checker's resolution
          // (tsc already resolved "./helper.js" to helper.ts): a compiled
          // module has no runtime namespace object — the per-site fence
          // says so. Only non-declaration source files count; a sibling
          // .d.mts typing shipped JS is the EMBED case, not this one.
          const modSym = L.checker.getSymbolAtLocation(node.arguments[0]);
          const ownModule = modSym !== undefined && L.checker.declarationsOf(modSym).some(
            (d) => ts.isSourceFile(d) && !d.isDeclarationFile,
          );
          const res = ownModule
            ? ({ kind: "program-module" } as const)
            : builder.addDynamicImport(sf.fileName, spec);
          L.dynImports.set(mapKey, res);
          if (res.kind === "unsupported-builtin") {
            L.pushDiag(
              npmEmbedFailedDiag(
                `'${spec}' is a Node builtin the island does not provide a shim for`,
                locOf(node),
              ),
            );
          } else if (res.kind === "unresolved") {
            L.pushDiag(npmEmbedFailedDiag(res.message, locOf(node)));
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

/** The createRequire half of the npm chokepoint (--dynamic only): every
   * `require("bare-literal")` through a createRequire binding — whatever
   * body it sits in — resolves under Node's "require" condition and
   * embeds AT COLLECTION time, so the per-site lowering later just looks
   * its entry up (lowerCreateRequireCall). Builtins, relative documents,
   * "#" specifiers, --npm-static opt-ins, and Node-refused bare names
   * are the lowering's own arms — only resolvable installed packages
   * register here; resolution failures are diagnostics at the call
   * expression, exactly like static npm imports at their statements. */
  function collectCreateRequires(L: Lowerer, builder: NpmGraphBuilder, sf: ts.SourceFile): void {
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const cr = createRequireSpecOf(L, node);
        const spec = cr?.spec ?? null;
        if (
          cr !== null &&
          spec !== null &&
          canonicalBuiltinModule(spec) === null &&
          !isBuiltin(spec) &&
          !isRelativeSpecifier(spec) &&
          !spec.startsWith("/") &&
          !spec.startsWith("#") &&
          probeNodeRequireRefusal(cr.baseFile.fileName, spec) === null
        ) {
          const pkgName = spec.startsWith("@")
            ? spec.split("/").slice(0, 2).join("/")
            : spec.split("/")[0]!;
          const mapKey = `${cr.baseFile.fileName}\u0000${spec}`;
          if (!L.createRequireImports.has(mapKey) && !isNpmStaticPackage(pkgName)) {
            const before = builder.errors.length;
            const entryKey = builder.addRequire(cr.baseFile.fileName, spec);
            for (const err of builder.errors.slice(before)) {
              L.pushDiag(npmEmbedFailedDiag(err.message, locOf(node)));
            }
            L.createRequireImports.set(
              mapKey,
              entryKey === null
                ? ""
                : { entryKey, format: builder.moduleFormatOf(entryKey) ?? "cjs" },
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
