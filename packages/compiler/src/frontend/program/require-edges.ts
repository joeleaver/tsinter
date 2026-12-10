/* Preflight's walk of a JavaScript file's require() calls. */

import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import * as ts from "../ts7/adapter.js";
import { probeNodeRequireRefusal } from "../npm.js";
import { isNpmStaticPackage } from "../npm-static.js";
import {
  canonicalBuiltinModule,
  isRelativeSpecifier,
  stubBuiltinModuleOf,
  unsupportedModuleFeatureOf,
} from "../shared.js";
import { requireSpecOf7, requiresOf7, nestedBareRequiresOf7, isNodeEsmFile7 } from "./module-forms.js";
import { purePrefixStmt7, requireTdzRisk7 } from "./binding-fences.js";
import {
  resolveImport7,
  resolveNpmImport7,
  npmStaticProgramDep,
  processModuleAliasRequire7,
} from "./import-targets.js";
import type { FileScan } from "./edge-scan.js";

export function scanRequires(scan: FileScan): void {
  const { program, diags, sf, deps } = scan;
  const stmts = sf.statements;
  let firstRunnable = -1;
  stmts.forEach((s, i) => {
    if (firstRunnable < 0 && !purePrefixStmt7(s)) firstRunnable = i;
  });
  for (let k = 0; k < stmts.length; k++) {
    const stmt = stmts[k]!;
    for (const req of requiresOf7(stmt)) {
      const loc = { file: sf.fileName, start: req.node.getStart(sf), end: req.node.getEnd() };
      if (isNodeEsmFile7(sf)) {
        diags.push(
          unsupportedDiag("SC1013", loc, "require() in an ES module (Node throws ReferenceError — use import)"),
        );
        continue;
      }
      if (req.decl && ts.isArrayBindingPattern(req.decl.name)) {
        diags.push(unsupportedDiag("SC1012", loc, "array-destructuring require() bindings"));
        continue;
      }
      if (req.decl && ts.isObjectBindingPattern(req.decl.name)) {
        const bad = req.decl.name.elements.find(
          (e) => e.name === undefined || !ts.isIdentifier(e.name) || e.initializer !== undefined || e.dotDotDotToken !== undefined,
        );
        if (bad) {
          diags.push(
            unsupportedDiag("SC1012", loc, "require() destructuring with defaults, rest, or nested patterns"),
          );
          continue;
        }
      }
      const isRelative = isRelativeSpecifier(req.spec);
      let dep: ts.SourceFile | null = null;
      if (!isRelative) {
        // --npm-static: a require() of an OPTED-IN package is a
        // program-module edge exactly like the import-declaration
        // form above (bundle dists require their workspace siblings —
        // the same resolution, the same offender discipline on a
        // miss).
        const npmReq = !req.spec.startsWith("#") ? resolveNpmImport7(sf.fileName, req.spec, "require") : null;
        if (npmReq !== null && isNpmStaticPackage(npmReq.packageName)) {
          dep = npmStaticProgramDep(program, npmReq.packageName, npmReq.typesFile);
          if (dep === null) continue; // offender recorded — the fallback loop reloads
        } else {
          // R2 (S129): a require of a stub builtin binds stubs (or, bare,
          // loads nothing observable) — its uses fence per statement.
          if (
            canonicalBuiltinModule(req.spec) === null &&
            stubBuiltinModuleOf(req.spec) === null &&
            !processModuleAliasRequire7(req.spec, req.decl)
          ) {
            // A binding-less require of a package NOTHING resolves:
            // Node throws MODULE_NOT_FOUND at the require site — the
            // lowering compiles exactly that catchable throw (the
            // optional-dependency try/require pattern), so no fence.
            // Binding forms keep the fence: their downstream reads
            // would need the module that never loads.
            if (req.decl !== null || probeNodeRequireRefusal(sf.fileName, req.spec) === null) {
              diags.push(unsupportedDiag("SC1010", loc, unsupportedModuleFeatureOf(req.spec)));
            }
          }
          continue;
        }
      } else {
        dep = resolveImport7(program, sf, req.spec);
      }
      if (dep && dep.fileName.endsWith(".json")) {
        diags.push(unsupportedDiag("SC1012", loc, "require() of JSON modules"));
        continue;
      }
      const tdzName =
        firstRunnable >= 0 && firstRunnable < k && req.decl
          ? requireTdzRisk7(program, sf, k, req.decl)
          : null;
      if (tdzName !== null) {
        diags.push(
          unsupportedDiag(
            "SC1013",
            loc,
            `require() below code that can reach its binding '${tdzName}' (Node initializes the binding AT the require and throws ReferenceError on any earlier access, which is not modeled — move the require above the code that can run first)`,
          ),
        );
        continue;
      }
      if (dep) deps.push({ dep });
    }
  }
  if (isNodeEsmFile7(sf)) {
    // Board #281: a require() NESTED in a block or function of a file
    // Node loads as an ES module (ESM syntax, .mjs, or a "type":
    // "module" scope) — Node throws ReferenceError "require is not
    // defined in ES module scope" when it runs, catchably; it never
    // loads. Refused like the top-level form above (whose statements
    // already reported), so no spelling of it silently loads.
    const topLevel = new Set<ts.Node>();
    for (const stmt of stmts) for (const req of requiresOf7(stmt)) topLevel.add(req.decl ? req.decl.initializer! : req.node);
    ts.walkPreorder(sf, (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "require" && !topLevel.has(n)) {
        const sym = program.getTypeChecker().getSymbolAtLocation(n.expression);
        const decls = sym ? program.getTypeChecker().declarationsOf(sym) : [];
        if (decls.some((d) => !d.getSourceFile().isDeclarationFile)) return; // a local `require`
        diags.push(
          unsupportedDiag(
            "SC1013",
            { file: sf.fileName, start: n.getStart(sf), end: n.getEnd() },
            "require() in an ES module (Node throws ReferenceError — use import)",
          ),
        );
      }
    });
  }
  if (!isNodeEsmFile7(sf)) {
    for (const call of nestedBareRequiresOf7(sf)) {
      const spec = requireSpecOf7(call)!;
      const loc = { file: sf.fileName, start: call.getStart(sf), end: call.getEnd() };
      if (!isRelativeSpecifier(spec)) {
        // --npm-static: opted-in packages ride the program-module edge
        // (the statement-level require branch above).
        const npmReq = !spec.startsWith("#") ? resolveNpmImport7(sf.fileName, spec, "require") : null;
        if (npmReq !== null && isNpmStaticPackage(npmReq.packageName)) {
          const nDep = npmStaticProgramDep(program, npmReq.packageName, npmReq.typesFile);
          if (nDep !== null) deps.push({ dep: nDep });
          continue;
        }
        if (canonicalBuiltinModule(spec) === null && stubBuiltinModuleOf(spec) === null && !processModuleAliasRequire7(spec, null)) {
          // Binding-less by construction — same require-site throw
          // channel as the statement-level form above.
          if (probeNodeRequireRefusal(sf.fileName, spec) === null) {
            diags.push(unsupportedDiag("SC1010", loc, unsupportedModuleFeatureOf(spec)));
          }
        }
        continue;
      }
      const dep = resolveImport7(program, sf, spec);
      if (dep && dep.fileName.endsWith(".json")) {
        diags.push(unsupportedDiag("SC1012", loc, "require() of JSON modules"));
        continue;
      }
      if (dep) deps.push({ dep });
    }
  }
}
