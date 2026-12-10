/* What a program file's import resolves to: program modules, npm packages,
 * builtins, and the targets Node cannot load. */

import { builtinModules } from "node:module";
import { dirname, extname, resolve } from "node:path";
import * as ts from "../ts7/adapter.js";
import { isNodeModulesPath, resolveBareModule, resolveProjectImport, resolveRelativeModule } from "../resolve.js";
import { devResolve } from "../dev-resolve.js";
import { isNpmStaticPackage, npmStaticActive, reportNpmStaticOffender } from "../npm-static.js";
import { provenanceEntryFor } from "../provenance-registry.js";
import { isJsSourceFileName, isRelativeSpecifier, registerWorkspacePackage } from "../shared.js";
import { erasedTypeOnlyImport, erasedTypeOnlyReexport } from "./module-forms.js";
import { currentWorld } from "../world/source-world.js";

/* ── import attributes (Node's validateAttributes) ────────────────────────
 * Node validates every static import request's attributes when it loads
 * the target (internal/modules/esm/assert.js): a key other than `type` is
 * ERR_IMPORT_ATTRIBUTE_UNSUPPORTED; a JSON module demands `type: "json"`
 * (ERR_IMPORT_ATTRIBUTE_MISSING without it); a JavaScript module (and a
 * builtin) takes no `type` (ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE for
 * `json`, ERR_IMPORT_ATTRIBUTE_UNSUPPORTED for any other value); a
 * TypeScript module's format is not in Node's table, so its attributes are
 * not checked. All are TypeErrors of the load phase — the startup crash
 * channel's resolution walk reports the first. */

/** The module format Node's attribute table keys, for a resolved target
 * file or a builtin: "json", "javascript" (module, commonjs, builtin), or
 * null (a TypeScript module — not in the table). */
export function attributeFormatOf7(target: string | null): "json" | "javascript" | null {
  if (target === null) return "javascript"; // a builtin
  if (target.endsWith(".json")) return "json";
  if (/\.(js|mjs|cjs|jsx)$/.test(target)) return "javascript";
  return null;
}

/** Node's attribute-validation TypeError message for one import request,
 * or null when Node accepts it. `url` is the target's URL (`file:///…`, or
 * `node:<name>` for a builtin). */
export function importAttributeError7(
  attrs: ts.ImportAttributes | undefined,
  format: "json" | "javascript" | null,
  url: string,
): string | null {
  const pairs: [string, string][] = [];
  for (const a of attrs?.attributes ?? []) {
    const value = ts.isStringLiteralLike(a.value) ? a.value.text : a.value.getText();
    pairs.push([a.name.text, value]);
  }
  for (const [k, v] of pairs) {
    if (k !== "type") return `Import attribute "${k}" with value "${v}" is not supported in ${url}`;
  }
  if (format === null) return null;
  const type = pairs.find(([k]) => k === "type")?.[1];
  const invalid = (t: string): string =>
    t !== "json" ? `Import attribute "type" with value "${t}" is not supported in ${url}` : `Module "${url}" is not of type "${t}"`;
  if (format === "javascript") return type === undefined ? null : invalid(type);
  if (type === "json") return null;
  return type === undefined ? `Module "${url}" needs an import attribute of "type: json"` : invalid(type);
}

/** For a relative specifier no program module answers: a description of
 * the file it names when that file is not a module Node can load (an
 * asset a bundler imports — `./x.css`, `./logo.svg?url` — which Node
 * refuses with ERR_UNKNOWN_FILE_EXTENSION), "jsx" when it resolves to a
 * JSX module (the checker's own error names that, for every import form:
 * '--jsx' is not set), null otherwise. */
export function nonModuleImportTarget7(fromFile: string, spec: string): string | null {
  const bare = spec.replace(/[?#].*$/, "");
  const path = resolve(dirname(resolve(fromFile)), bare);
  const ext = extname(path);
  const isFile = (p: string): boolean => {
    const world = currentWorld();
    try {
      return world.isFile(p);
    } catch {
      return false;
    }
  };
  if (ext !== "" && !/^\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json|node)$/.test(ext) && isFile(path)) {
    return `the '${spec}' import (a '${ext}' file is not a JavaScript module — a bundler loads it; Node refuses it with ERR_UNKNOWN_FILE_EXTENSION)`;
  }
  const answer = resolveRelativeModule(fromFile, bare);
  if (answer !== null && /\.(tsx|jsx)$/.test(answer)) return "jsx";
  return null;
}

/** Resolves an import specifier from `from` to a source file of the
 * program, or null (unresolvable / outside the program). Exported (as
 * resolveImport) for the lowering: CommonJS require statements lower to
 * guarded %init calls of exactly the module preflight resolved here. */
export function resolveImport7(program: ts.Program, from: ts.SourceFile, specifier: string): ts.SourceFile | null {
  const resolved = resolveRelativeModule(from.fileName, specifier);
  if (resolved === null) return null;
  return program.getSourceFile(resolved) ?? null;
}

/** An import that resolves into node_modules: the package's shipped .d.ts
 * is the type surface, and the package's shipped JS runs in the dynamic
 * island under --dynamic. Resolution rides the own resolver (resolve.ts).
 * Null for relative and node: specifiers, and for anything that doesn't
 * resolve into node_modules. */
export function resolveNpmImport7(
  fromFileName: string,
  specifier: string,
  /** The importing syntax (resolveBareModule's `kind`): only an opted-in
   * --npm-static package's answer depends on it. */
  kind: "import" | "require" = "import",
): {
  packageName: string;
  version?: string;
  typesFile: string;
  viaWrapper?: { wrapper: string; names: ReadonlySet<string>; hasDefault: boolean };
} | null {
  if (isRelativeSpecifier(specifier) || specifier.startsWith("node:")) {
    return null;
  }
  // --provenance-sources: a registered specifier is NOT an npm import —
  // its attested source compiles as program modules (resolveProjectImport
  // answers the entry), so no island embed and no .d.ts type surface.
  if (provenanceEntryFor(specifier) !== null) return null;
  // A dev-runner answer (SEMANTICS.md S130) is a program module, never an
  // npm import: resolveProjectImport answers it.
  if (devResolve(fromFileName, specifier, kind) !== null) return null;
  const resolved = resolveBareModule(fromFileName, specifier, undefined, kind);
  if (!resolved) return null;
  if (!isNodeModulesPath(resolved.typesFile)) {
    // A workspace-linked package (the node_modules entry is a symlink into
    // the project — every monorepo tool's internal-package install): Node
    // resolves and runs it exactly like any installed package, so it IS an
    // npm import; the realpath'd answer escaping node_modules must not
    // refuse the edge. Registered so path-keyed package attribution
    // (shared.ts) recognizes the package's real files. Anything else
    // whose answer left node_modules stays refused.
    if (resolved.workspaceDir === undefined) return null;
    registerWorkspacePackage(resolved.packageName, resolved.workspaceDir);
  }
  return {
    packageName: resolved.packageName,
    ...(resolved.version !== undefined ? { version: resolved.version } : {}),
    typesFile: resolved.typesFile,
    ...(resolved.viaWrapper !== undefined ? { viaWrapper: resolved.viaWrapper } : {}),
  };
}

/** --npm-static's CJS-first wrapper substitution (npmStaticTransformPkgJson
 * step 3) is exact only for what the wrapper ESM file serves: the named
 * exports it destructures off the CJS module (and a default when it
 * re-exports one). Node links an import statement against the WRAPPER,
 * so a default import it doesn't export, a namespace (whose shape is the
 * wrapper's, not the CJS module's), a star re-export, or a name outside
 * its list would observe a different module than the substituted CJS
 * entry — the package is then an offender (the island serves the
 * import as shipped), never a silent different entry (board #258). Null
 * when the clause is within the wrapper's surface. */
export function npmStaticWrapperOffence7(
  viaWrapper: { wrapper: string; names: ReadonlySet<string>; hasDefault: boolean },
  stmt: ts.ImportDeclaration | ts.ExportDeclaration,
): string | null {
  const lead = `its ESM entry '${viaWrapper.wrapper}' is a named-export wrapper over its CommonJS entry`;
  const tail = "(the static compile substitutes the CommonJS entry only for the wrapper's own named exports)";
  const outside = (what: string): string => `${lead}, and ${what} observes the wrapper's own namespace ${tail}`;
  const checkName = (name: string): string | null => {
    if (name === "default" ? viaWrapper.hasDefault : viaWrapper.names.has(name)) return null;
    return `${lead} that does not export '${name}' ${tail}`;
  };
  if (ts.isImportDeclaration(stmt)) {
    const clause = stmt.importClause;
    if (clause === undefined) return null; // side-effect import: both sides evaluate the same CJS module
    if (clause.name !== undefined) {
      const r = checkName("default");
      if (r !== null) return r;
    }
    const nb = clause.namedBindings;
    if (nb !== undefined) {
      if (ts.isNamespaceImport(nb)) return outside("a namespace import");
      for (const el of nb.elements) {
        if (el.isTypeOnly) continue;
        const r = checkName((el.propertyName ?? el.name).text);
        if (r !== null) return r;
      }
    }
    return null;
  }
  const ec = stmt.exportClause;
  if (ec === undefined || ts.isNamespaceExport(ec)) return outside("a star / namespace re-export");
  for (const el of ec.elements) {
    if (el.isTypeOnly) continue;
    const r = checkName((el.propertyName ?? el.name).text);
    if (r !== null) return r;
  }
  return null;
}

/** The PROGRAM source file an opted-in --npm-static package's resolved
 * entry maps to, or null with the package marked an offender (resolution
 * still answering declarations, or the file missing from the type-checked
 * program — a path-identity mismatch between the two resolvers). */
export function npmStaticProgramDep(
  program: ts.Program,
  packageName: string,
  resolvedFile: string,
): ts.SourceFile | null {
  if (!isJsSourceFileName(resolvedFile)) {
    reportNpmStaticOffender(
      packageName,
      `its import resolves to '${resolvedFile}', not to runtime JavaScript`,
    );
    return null;
  }
  let dep = program.getSourceFile(resolvedFile) ?? null;
  if (dep === null) {
    // A workspace-linked package shipping its .ts SOURCE beside the
    // compiled .js: the checker's resolution preferred the source (it
    // outranks the sibling .js under bundler resolution), so the program
    // holds the .ts twin at the same stem — the same module, in its
    // richer spelling.
    for (const ext of [".ts", ".tsx", ".mts", ".cts"]) {
      dep = program.getSourceFile(resolvedFile.replace(/\.(js|mjs|cjs)$/, ext)) ?? null;
      if (dep !== null) break;
    }
  }
  if (dep === null) {
    reportNpmStaticOffender(
      packageName,
      `its entry '${resolvedFile}' did not join the type-checked program`,
    );
    return null;
  }
  return dep;
}

/** `const process = require('node:process')` (identifier binding) and the
 * bare side-effect `require('node:process')`: Node's process module IS
 * the global process object, so the binding is a stdlib-global alias
 * (lowering/surfaces/provenance.ts registers it; reads lower through the process surface) and
 * the bare load is a no-op. These forms are exempt from the SC1010
 * builtin fence; every other shape (destructuring, subpath) keeps it. */
export function processModuleAliasRequire7(spec: string, decl: ts.VariableDeclaration | null): boolean {
  if (spec !== "process" && spec !== "node:process") return false;
  return decl === null || ts.isIdentifier(decl.name);
}

/* node's builtin-module name list, for the SC1010 wording decision ("the
 * 'fs' module" vs the generic package message) — shared verbatim with the
 * retired 5.9.3 lane's builtinModules use. */
export const nodeBuiltinNames: ReadonlySet<string> = new Set(builtinModules);

/** A file's import declarations — and value re-exports with a specifier
 * (`export { x } from "./y.js"`, `export * from "./y.js"`), which Node
 * evaluates exactly like imports — in SOURCE ORDER, each with its resolved
 * user-module dependency (null for npm/builtin/JSON specifiers — those are
 * not module-order edges). The per-file %init header (lowerFileInit) uses
 * this to interleave island imports with user-module init calls exactly
 * where Node would evaluate them. CommonJS require statements are
 * deliberately NOT here: Node evaluates a require AT ITS STATEMENT, inline
 * in the module body, so the statement lowering emits their guarded %init
 * calls in place instead of hoisting them. */
export function orderedImportsOf(
  program: ts.Program,
  sf: ts.SourceFile,
): { stmt: ts.Statement; dep: ts.SourceFile | null }[] {
  const out: { stmt: ts.Statement; dep: ts.SourceFile | null }[] = [];
  for (const stmt of sf.statements) {
    if (ts.isExportDeclaration(stmt) && (stmt.isTypeOnly || erasedTypeOnlyReexport(stmt) || !stmt.moduleSpecifier)) continue;
    if (!ts.isImportDeclaration(stmt) && !ts.isExportDeclaration(stmt)) continue;
    if (ts.isImportDeclaration(stmt) && erasedTypeOnlyImport(stmt)) continue;
    if (!stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    const isRelative = isRelativeSpecifier(spec);
    // Relative edges as ever; PROJECT imports (#alias/self-name — the
    // package.json-mediated specifiers preflight admits as user-module
    // edges) resolve to the same dep so the importer's %init header calls
    // theirs. Builtin and npm bare specifiers stay null (resolveProjectImport
    // answers only inside the project) — EXCEPT opted-in --npm-static
    // packages, whose entries are program modules the header must init.
    const dep = isRelative
      ? resolveImport7(program, sf, spec)
      : (npmStaticDepSf7(program, sf, spec) ?? resolveProjectImportSf7(program, sf, spec));
    const isJson = dep !== null && dep.fileName.endsWith(".json");
    out.push({ stmt, dep: isJson ? null : dep });
  }
  return out;
}

/** The program source file a bare specifier reaches when it names an
 * opted-in --npm-static package (the shipped-JS entry preflight admitted
 * as a module edge), else null. No offender reporting here — preflight
 * already classified the import; this is the lookup the module-order and
 * lowering paths share. */
export function npmStaticDepSf7(
  program: ts.Program,
  sf: ts.SourceFile,
  spec: string,
  kind: "import" | "require" = "import",
): ts.SourceFile | null {
  if (!npmStaticActive() || isRelativeSpecifier(spec)) return null;
  if (spec.startsWith("node:") || spec.startsWith("#")) return null;
  const npm = resolveNpmImport7(sf.fileName, spec, kind);
  if (npm === null || !isNpmStaticPackage(npm.packageName)) return null;
  if (!isJsSourceFileName(npm.typesFile)) return null;
  return program.getSourceFile(npm.typesFile) ?? null;
}

/** resolveProjectImport lifted to SourceFile answers: the program's file
 * for a `#alias`/self-name resolution, or null (unresolved, or resolved
 * outside the program — declaration files included; callers that admit
 * d.ts answers probe resolveProjectImport directly). */
function resolveProjectImportSf7(
  program: ts.Program,
  sf: ts.SourceFile,
  spec: string,
): ts.SourceFile | null {
  if (spec.startsWith("node:")) return null;
  const p = resolveProjectImport(sf.fileName, spec);
  if (p === null) return null;
  const dep = program.getSourceFile(p) ?? null;
  return dep !== null && !dep.isDeclarationFile ? dep : null;
}
