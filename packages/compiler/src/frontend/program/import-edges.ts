/* Preflight's walk of one import declaration. */

import { libHost } from "../lib-host.js";
import { wasmLibCapabilityDiag } from "../../diagnostics/registry/wasm-library.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { dirname, resolve } from "node:path";
import * as ts from "../ts7/adapter.js";
import { nearestPkgJsonPath, resolveProjectImport, resolveRelativeModule } from "../resolve.js";
import { probeNodeImportRefusal } from "../npm.js";
import { isNpmStaticPackage, npmStaticPackageOfPath, reportNpmStaticOffender } from "../npm-static.js";
import {
  builtinDefaultImportModule,
  canonicalBuiltinModule,
  isJsSourceFileName,
  isNodeTypesPath,
  isRelativeSpecifier,
  stubBuiltinModuleOf,
  unsupportedModuleFeatureOf,
} from "../shared.js";
import { syntheticDefaultsByProgram } from "./project-config.js";
import type { StartupCrash } from "./load-result.js";
import { isCjsJsFile7, locOf7, erasedTypeOnlyImport } from "./module-forms.js";
import { selfImportTdzFences7, nsBindingUsesAreBareStatements7 } from "./binding-fences.js";
import {
  nonModuleImportTarget7,
  resolveImport7,
  resolveNpmImport7,
  npmStaticWrapperOffence7,
  npmStaticProgramDep,
  nodeBuiltinNames,
} from "./import-targets.js";
import type { FileScan } from "./edge-scan.js";

export function scanImport(scan: FileScan, stmt: ts.ImportDeclaration): void {
  const { program, diags, ambientModules, ambientDeclared, refusals, depPositions, sf, deps, attributeRefusal } = scan;
  if (erasedTypeOnlyImport(stmt)) return;

  // Import-like nodes whose specifier the parse could not shape into a
  // string literal — the jsdoc `/** @import x = require(...) */`
  // materialization and `import defer type * as ns` both arrive here
  // with no specifier text. Neither is a runtime module edge (both are
  // type-only forms), and where the form is malformed TS the SC0001
  // passthrough (tsc-gate.ts) already names it — never a crash here.
  const specNode: ts.Expression | undefined = stmt.moduleSpecifier;
  if (specNode === undefined || !ts.isStringLiteral(specNode)) return;
  const spec = specNode.text;
  // Library mode: a host module is the host's, not a module of the
  // program — no edge, no fences (its calls lower to wasm imports).
  if (libHost()?.isHostModule(spec, program) === true) return;
  // ...and Node's own modules are outside its closed import world.
  if (libHost() !== null && canonicalBuiltinModule(spec) !== null) {
    diags.push(wasmLibCapabilityDiag(`the '${spec}' module`, "a library module imports only its host modules (Node's modules reach the process, the clock, entropy or the file system)", locOf7(stmt)));
    return;
  }
  const isRelative = isRelativeSpecifier(spec);
  const isBare = !isRelative && !ambientModules.has(spec);
  // R2 (SEMANTICS.md S129): an unsupported builtin whose load Node
  // does not make observable imports as STUBS — no module edge, no
  // clause fences; the lowering stops the program at the first
  // statement that touches a binding (its named run-time fence).
  // Only where the checker knows the module (@types/node adopted):
  // in the fallback-declarations world the import is a type error
  // anyway, and the SC1010 fence beside it says why.
  if (!isRelative && stubBuiltinModuleOf(spec) !== null && program.getTypeChecker().getSymbolAtLocation(specNode) !== undefined) {
    attributeRefusal(stmt, spec, null);
    return;
  }
  // --npm-static: an opted-in package importing node:module admits
  // for PROGRAM code (per-member fences, divergence 370) but marks
  // the PACKAGE an offender — createRequire's static story covers
  // only literal-specifier requires, and bundler banners (esbuild's
  // __createRequire(import.meta.url) prologue) feed the returned
  // require COMPUTED specifiers at module INIT, so a static compile
  // would fence at load where the island runs the package as shipped.
  if (canonicalBuiltinModule(spec) === "module") {
    const pkg = npmStaticPackageOfPath(sf.fileName);
    if (pkg !== null) {
      reportNpmStaticOffender(pkg, "it imports node:module (bundler banners drive createRequire's require with computed specifiers; the island serves the package)");
    }
  }
  // An import edge Node's own resolution refuses BEFORE any module
  // evaluates: recorded as a startup-crash candidate (the Node-order
  // walk, evaluation-order.ts, picks the first one Node would report; the program
  // compiles to exactly that crash — buildMain) with a compile-fence
  // fallback for candidates the entry never reaches. The bindings of a
  // refused edge never link, so every clause fence below is skipped —
  // their uses meet the lowering's own fences if the code demands
  // values from them.
  const refuse = (
    message: string,
    className: StartupCrash["className"],
    fallbackFeature: string,
  ): void => {
    refusals.get(sf)!.push({
      crash: { message, className, loc: locOf7(stmt) },
      fallback: unsupportedDiag("SC1010", locOf7(stmt), fallbackFeature),
      pos: stmt.getStart(sf),
    });
  };
  // "#" specifiers can never name an npm package — they are the
  // imports-field family, resolved below.
  const npm = isBare && !spec.startsWith("#") ? resolveNpmImport7(sf.fileName, spec) : null;
  if (npm && isNodeTypesPath(npm.typesFile)) {
    diags.push(unsupportedDiag("SC1010", locOf7(stmt), unsupportedModuleFeatureOf(spec)));
    return;
  }
  // --npm-static: an opted-in package's import is a PROGRAM-MODULE
  // edge — its resolution (types stripped) answered the shipped JS,
  // which allowJs + maxNodeModuleJsDepth pulled into the program, so
  // the entry joins the module order like any user module and the
  // clause fences below apply to it as to program JS. A miss (the
  // resolution still answers declarations, or the file never joined
  // the program) marks the package an OFFENDER: the frontend's
  // fallback loop rebuilds without it and the import islands as ever.
  let npmStaticDep: ts.SourceFile | null = null;
  if (npm !== null) {
    if (isNpmStaticPackage(npm.packageName)) {
      const offence = npm.viaWrapper !== undefined ? npmStaticWrapperOffence7(npm.viaWrapper, stmt) : null;
      if (offence !== null) {
        reportNpmStaticOffender(npm.packageName, offence);
        return;
      }
      npmStaticDep = npmStaticProgramDep(program, npm.packageName, npm.typesFile);
      if (npmStaticDep === null) return;
    } else {
      // Types resolved, but Node's RUNTIME resolution can still refuse
      // the edge (a types-only package whose exports target ships no JS,
      // most commonly): that program is Node's startup crash, not an
      // island candidate — there is nothing to execute anywhere.
      const refusal = probeNodeImportRefusal(sf.fileName, spec);
      if (refusal !== null) {
        refuse(refusal.message, "%Error", `the '${spec}' package (its runtime resolution fails: ${refusal.message})`);
      }
      return;
    }
  }
  // PROJECT imports: package.json-mediated specifiers that resolve to
  // the program's own sources — `#alias` (the imports field) and
  // self-name references (the nearest package.json's name through its
  // exports). A source answer is an ordinary user-module edge, exactly
  // like a relative import (the checker resolved the bindings the same
  // way); a refused resolution is Node's startup crash with Node's
  // exact message; what keeps a compile fence: the unsupported
  // builtin and the types-only resolution (Node-hostable or ambiguous
  // — scriptc's own limitations, named as such).
  let projDep: ts.SourceFile | null = null;
  if (isBare && npmStaticDep === null) {
    const resolved = resolveProjectImport(sf.fileName, spec);
    projDep = resolved !== null ? (program.getSourceFile(resolved) ?? null) : null;
    if (projDep !== null && projDep.isDeclarationFile) {
      diags.push(
        unsupportedDiag(
          "SC1010",
          locOf7(stmt),
          `the '${spec}' import (it resolves only to type declarations — there is no runtime implementation to compile)`,
        ),
      );
      return;
    }
    if (projDep === null) {
      const nodeBuiltin = spec.startsWith("node:") || nodeBuiltinNames.has(spec);
      if (nodeBuiltin) {
        diags.push(unsupportedDiag("SC1010", locOf7(stmt), unsupportedModuleFeatureOf(spec)));
        return;
      }
      if (spec === "#") {
        refuse(
          `Invalid module "#" is not a valid internal imports specifier name imported from ${sf.fileName}`,
          "%TypeError",
          `the '#' import (Node rejects the bare '#' specifier as invalid)`,
        );
        return;
      }
      if (spec.startsWith("#")) {
        const pkgJson = nearestPkgJsonPath(sf.fileName);
        refuse(
          `Package import specifier "${spec}" is not defined${pkgJson !== null ? ` in package ${pkgJson}` : ""} imported from ${sf.fileName}`,
          "%TypeError",
          `the '${spec}' import (no package.json imports-field entry maps it)`,
        );
        return;
      }
      const refusal = probeNodeImportRefusal(sf.fileName, spec);
      if (refusal !== null) {
        const ambientNote = ambientDeclared(spec)
          ? `the '${spec}' module (it exists only as an ambient 'declare module' type surface — there is no runtime module to import)`
          : `the '${spec}' package (nothing installed resolves it)`;
        refuse(refusal.message, "%Error", ambientNote);
        return;
      }
      // Runtime-resolvable (or a shape the probe stays conservative
      // about) with no compilable types answer: scriptc's fence.
      diags.push(
        unsupportedDiag(
          "SC1010",
          locOf7(stmt),
          ambientDeclared(spec)
            ? `the '${spec}' module (it exists only as an ambient 'declare module' type surface — there is no runtime module to import)`
            : `the '${spec}' package (nothing installed resolves it)`,
        ),
      );
      return;
    }
  }
  const clause = stmt.importClause;
  const dep = isRelative ? resolveImport7(program, sf, spec) : (npmStaticDep ?? projDep);
  const isJson = dep !== null && dep.fileName.endsWith(".json");
  if (dep !== null) attributeRefusal(stmt, spec, dep.fileName);
  else if (!isRelative && canonicalBuiltinModule(spec) !== null) attributeRefusal(stmt, spec, null);
  // A relative specifier no program module answers, naming a file Node
  // cannot load as a module: a bundler's asset import (`./x.css`,
  // `./logo.svg?url`) or a JSX module. Named for what it is, whatever
  // the import form.
  if (isRelative && dep === null) {
    const what = nonModuleImportTarget7(sf.fileName, spec);
    if (what !== null) {
      if (what !== "jsx") diags.push(unsupportedDiag("SC1010", locOf7(stmt), what));
      return;
    }
    // No file answers it at all: Node's resolution refuses the program
    // (ERR_MODULE_NOT_FOUND) before any module evaluates — the startup
    // crash channel, like a bare specifier nothing installed resolves.
    if (!/[?#]/.test(spec) && resolveRelativeModule(sf.fileName, spec) === null) {
      refuse(
        `Cannot find module '${resolve(dirname(resolve(sf.fileName)), spec)}' imported from ${sf.fileName}`,
        "%Error",
        `the '${spec}' import (no file answers it — Node refuses the program with ERR_MODULE_NOT_FOUND)`,
      );
      return;
    }
  }
  // SELF-imports: the bindings alias this module's OWN declarations,
  // so a TOP-LEVEL read lexically above the aliased declaration is
  // Node's TDZ ReferenceError at runtime (exactly what tsc's TS2448
  // refuses for the DIRECT spelling — imports are exempt from that
  // check, so the fence restores the same bar). Hoisted function
  // aliases initialize at link and read fine anywhere; reads inside
  // function bodies keep the direct spelling's existing policy.
  if (dep === sf && clause !== undefined) {
    selfImportTdzFences7(program, sf, clause, diags);
  }
  if (clause) {
    // Default imports of SUPPORTED builtins pass where the spelling is
    // legal: Node's default export of a CJS builtin IS the module
    // object, so the binding exposes exactly the namespace-import
    // surface and the lowering keys the same tables
    // (builtinNamespaceModuleOf's default-import twin). JS sources
    // always (Node never asks for interop flags); TS sources when the
    // adopted interop knobs made the checker accept the spelling
    // (the `import os from 'os'` spelling under esModuleInterop — the
    // program TYPECHECKED, so the form is the project's own legal
    // dialect). A TS project without interop flags keeps the fence:
    // the SC1012 wording beats the raw TS1259 at the same site. The
    // callable module objects (assert, events, test) stay allowed
    // everywhere.
    const opts = program.getCompilerOptions() as {
      esModuleInterop?: boolean;
      allowSyntheticDefaultImports?: boolean;
    };
    const interopOn =
      syntheticDefaultsByProgram.get(program) ?? (opts.esModuleInterop === true || opts.allowSyntheticDefaultImports === true);
    const defaultOk =
      builtinDefaultImportModule(spec) !== null ||
      ((isJsSourceFileName(sf.fileName) || interopOn) && canonicalBuiltinModule(spec) !== null);
    if (clause.name && !isJson && dep === null && !defaultOk) {
      diags.push(
        canonicalBuiltinModule(spec) !== null && !isRelative
          ? unsupportedDiag(
              "SC1012",
              locOf7(clause.name),
              `a default import of the builtin '${spec}' in a project whose compiler options give modules no synthetic default (tsc reports TS1259 there; esModuleInterop, allowSyntheticDefaultImports, a bundler module resolution and module node16/nodenext/preserve all allow it)`,
              `import * as ${clause.name.text} from "${spec}", or enable esModuleInterop in the project's tsconfig`,
            )
          : unsupportedDiag("SC1012", locOf7(clause.name)),
      );
    }
    // Named imports from a JSON module: a JSON module has only a
    // default export, so Node's link phase refuses the program with a
    // SyntaxError (cjsNamedImportLinkCheck reports it in V8's order).
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      // `import * as ns from "./m"` of a RESOLVED user module lowers:
      // ns.member accesses resolve statically through the checker to
      // the exporter's own registrations (lowering/namespaces/
      // references.ts's module-namespace paths); the ns OBJECT as a first-class value
      // fences per site. What keeps a fence here: JSON modules (their
      // namespace object has no static story — default imports bake
      // the data), CommonJS JS modules (Node builds their namespace
      // from its lexer's static analysis, a different surface),
      // and unresolved specifiers. Supported builtins pass through as
      // before (their namespace members are the declared surface).
      if (isJson) {
        diags.push(unsupportedDiag("SC1013", locOf7(clause.namedBindings), "namespace imports of JSON modules"));
      } else if (dep !== null && isCjsJsFile7(dep)) {
        // A CJS namespace binding whose every use is a bare expression
        // statement (`cjs;` — the corpus's "the import linked"
        // assertion) carries no surface question: the statement lowers
        // to Node's no-op, the module still evaluates through its
        // ordinary init edge, and no member is ever read through the
        // lexer facade (self-imports of a CJS module included — the
        // partially-built exports are never observed). Any OTHER use
        // keeps the fence.
        if (!nsBindingUsesAreBareStatements7(program, sf, clause.namedBindings.name)) {
          diags.push(unsupportedDiag("SC1013", locOf7(clause.namedBindings), "namespace imports of CommonJS modules"));
        }
      } else if (dep === null && !(!isRelative && ambientModules.has(spec))) {
        diags.push(unsupportedDiag("SC1013", locOf7(clause.namedBindings)));
      }
    }
  }
  if (dep && !isJson) {
    deps.push({ dep, stmt });
    depPositions.get(sf)!.push({ dep, pos: stmt.getStart(sf) });
  }
}
