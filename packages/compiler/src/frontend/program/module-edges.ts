/* Preflight's module edges: every user file's imports, re-exports and
 * require() calls, with the form fences and the refusals Node's resolution
 * reports. */

import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { pathToFileURL } from "node:url";
import * as ts from "../ts7/adapter.js";
import { nodePackageTypeOf } from "../node-conditions.js";
import { isJsSourceFileName, SUPPORTED_NODE_MODULES } from "../shared.js";
import { isNodeEsmFile7, locOf7 } from "./module-forms.js";
import type { CycleEdge } from "./cycle-admission.js";
import { attributeFormatOf7, importAttributeError7 } from "./import-targets.js";
import type { ModuleEdges, FileScan, RefusalCandidate } from "./edge-scan.js";
import { scanReexport } from "./reexport-edges.js";
import { scanImport } from "./import-edges.js";
import { scanRequires } from "./require-edges.js";

/** The program's ambient module names, for the import fence's wording. */
function makeAmbientDeclared(program: ts.Program): (spec: string) => boolean {
  // Ambient `declare module "name"` declarations anywhere in the program —
  // exact names and `*` patterns — so the import fence can say "type
  // surface only, no runtime module" instead of the generic package story.
  // Computed lazily: the scan only runs when a bare-import fence is about
  // to fire.
  let ambientModuleDecls: { names: Set<string>; patterns: string[] } | null = null;
  const ambientDeclared = (spec: string): boolean => {
    if (ambientModuleDecls === null) {
      ambientModuleDecls = { names: new Set(), patterns: [] };
      for (const f of program.getSourceFiles()) {
        for (const s of f.statements) {
          if (!ts.isModuleDeclaration(s) || !ts.isStringLiteral(s.name)) continue;
          const name = s.name.text;
          if (name.includes("*")) ambientModuleDecls.patterns.push(name);
          else ambientModuleDecls.names.add(name);
        }
      }
    }
    if (ambientModuleDecls.names.has(spec)) return true;
    return ambientModuleDecls.patterns.some((p) => {
      const star = p.indexOf("*");
      return (
        spec.length >= p.length - 1 &&
        spec.startsWith(p.slice(0, star)) &&
        spec.endsWith(p.slice(star + 1))
      );
    });
  };
  return ambientDeclared;
}

export function collectModuleEdges(
  program: ts.Program,
  userFiles: readonly ts.SourceFile[],
  diags: ScrDiagnostic[],
): ModuleEdges {
  const ambientModules = new Set<string>(SUPPORTED_NODE_MODULES);
  const ambientDeclared = makeAmbientDeclared(program);

  // Module edges. An edge that closes a cycle is judged by the shared
  // admission engine (makeCycleAdmission): admissible when nothing can
  // OBSERVE the partially-initialized module through it — the importing
  // statement binds nothing (side-effect import) or binds only NAMESPACE
  // objects (initialized at link, never TDZ) whose every use is a bare
  // expression statement (the no-op lowering; no member is ever read),
  // or the cycle passes the declaration-only init window analysis (the
  // benign-cycle admission block, cycle-admission.ts). Node evaluates such cycles
  // benignly (the revisited module is a cache hit, and no binding read
  // can hit TDZ or a stale slot), so the guarded %init calls reproduce
  // its order exactly. Cycles that fail both keep the SC1016 fence,
  // because a read through them mid-cycle observes TDZ (let/const) or
  // undefined (var) in Node — runtime evaluation-order semantics the
  // static story does not model.
  const edges = new Map<ts.SourceFile, CycleEdge[]>();
  const refusals = new Map<ts.SourceFile, RefusalCandidate[]>();
  const depPositions = new Map<ts.SourceFile, { dep: ts.SourceFile; pos: number }[]>();
  for (const sf of userFiles) {
    const deps: CycleEdge[] = [];
    edges.set(sf, deps);
    refusals.set(sf, []);
    depPositions.set(sf, []);
    /** Node's load-phase refusal of an import request's ATTRIBUTES (the
     * attribute section, import-targets.ts), recorded as a startup-crash candidate
     * like a resolution refusal. The edge otherwise stays as written —
     * the program still compiles whole (buildMain), and Node refuses it
     * before any module evaluates. `target` is the resolved file, or null
     * for a builtin. (The `assert { … }` spelling is the checker's own
     * error: Node 24 no longer parses it.) */
    const attributeRefusal = (
      stmt: ts.ImportDeclaration | ts.ExportDeclaration,
      spec: string,
      target: string | null,
    ): void => {
      const attrs = stmt.attributes;
      const format = attributeFormatOf7(target);
      if (attrs === undefined && format !== "json") return;
      const url = target === null ? `node:${spec.replace(/^node:/, "")}` : pathToFileURL(target).href;
      const message = importAttributeError7(attrs, format, url);
      if (message === null) return;
      refusals.get(sf)!.push({
        crash: { message, className: "%TypeError", loc: locOf7(stmt) },
        fallback: unsupportedDiag("SC1010", locOf7(stmt), `the '${spec}' import (Node refuses its import attributes: ${message})`),
        pos: stmt.getStart(sf),
      });
    };
    const scan: FileScan = { program, diags, ambientModules, ambientDeclared, edges, refusals, depPositions, sf, deps, attributeRefusal };
    for (const stmt of sf.statements) {
      if (ts.isImportEqualsDeclaration(stmt)) {
        // The ENTITY form (`import a = A`, `import x = N.y`) is namespace
        // alias plumbing — the lowerer resolves references through it and
        // fences what it cannot honor (lowering/namespaces/). Only the
        // require form is a module edge, and its RUNTIME form stays fenced
        // (under the forced ESNext module world tsc itself rejects it, so
        // only nested/namespace-internal sites can reach the lowering's
        // fence); `import type x = require(...)` is pure type surface and
        // lowers to nothing.
        // Node runs neither CommonJS-only TypeScript form as written: type
        // stripping refuses the syntax (ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX),
        // and --experimental-transform-types turns it into `require(…)` /
        // `module.exports = …`, a ReferenceError in a file Node loads as
        // an ES module. These are tsc-CommonJS-emit programs.
        if (ts.isExternalModuleReference(stmt.moduleReference) && !stmt.isTypeOnly) {
          diags.push(
            unsupportedDiag(
              "SC1013",
              locOf7(stmt),
              isNodeEsmFile7(sf)
                ? "import = require(...) assignments (Node's type stripping refuses them, and in a file Node loads as an ES module `require` does not exist — they run only under tsc's CommonJS emit)"
                : "import = require(...) assignments (TypeScript modules Node loads as CommonJS are not compiled yet)",
            ),
          );
        }
        continue;
      }
      if (ts.isExportAssignment(stmt)) {
        if (stmt.isExportEquals) {
          diags.push(
            unsupportedDiag(
              "SC1012",
              locOf7(stmt),
              isNodeEsmFile7(sf)
                ? "export = assignments (Node's type stripping refuses them, and in a file Node loads as an ES module `module` does not exist — they run only under tsc's CommonJS emit)"
                : "export = assignments (TypeScript modules Node loads as CommonJS are not compiled yet)",
            ),
          );
        }
        continue;
      }
      if (ts.isExportDeclaration(stmt)) {
        scanReexport(scan, stmt);
        continue;
      }
      if (ts.isImportDeclaration(stmt)) scanImport(scan, stmt);
    }
    if (
      !sf.isDeclarationFile && /\.(js|mjs|cjs|ts|mts|cts)$/.test(sf.fileName) &&
      nodePackageTypeOf(sf.fileName) === "invalid"
    ) {
      // Node reads the nearest package.json of every module it loads and
      // refuses an unparsable one: Error [ERR_INVALID_PACKAGE_CONFIG].
      diags.push(
        unsupportedDiag(
          "SC1013",
          { file: sf.fileName, start: 0, end: 0 },
          "a module whose nearest package.json is not valid JSON (Node throws ERR_INVALID_PACKAGE_CONFIG at load)",
        ),
      );
    }
    if (
      (isJsSourceFileName(sf.fileName) || (!sf.isDeclarationFile && /\.(ts|tsx|cts)$/.test(sf.fileName))) &&
      !isNodeEsmFile7(sf) && ts.isExternalModule(sf)
    ) {
      // Board #281: ES module syntax in a file Node loads as CommonJS
      // (.cjs/.cts, or a .js/.ts under a package.json "type": "commonjs"
      // scope — type stripping keeps import/export as written) — Node
      // refuses the file at load with a SyntaxError ("Cannot use import
      // statement outside a module"); compiling it as either kind would
      // run a program Node never runs.
      const esm = sf.statements.find(
        (s) => ts.isImportDeclaration(s) || ts.isExportDeclaration(s) ||
          (ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)),
      );
      if (esm !== undefined) {
        diags.push(
          unsupportedDiag(
            "SC1013",
            locOf7(esm),
            "ES module syntax in a file Node loads as CommonJS (a .cjs/.cts file, or a .js/.ts file under a package.json \"type\": \"commonjs\" scope — Node throws SyntaxError at load)",
          ),
        );
      }
    }
    if (isJsSourceFileName(sf.fileName)) scanRequires(scan);
  }
  return { edges, refusals, depPositions };
}
