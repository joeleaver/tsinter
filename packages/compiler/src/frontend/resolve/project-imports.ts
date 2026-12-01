/* Project imports: a package.json "imports" alias or a package's own name. */

import { dirname, join, resolve } from "node:path";
import { provenanceEntryFor } from "../provenance-registry.js";
import { devResolve } from "../dev-resolve.js";
import { isFile } from "./fs-probe.js";
import { type PkgJson, nearestPkgDir, scopePkgJsonOf } from "./package-json.js";
import { loadAsFile } from "./relative.js";
import { EXPORT_CONDITIONS, resolveExportsTypes, PROJECT_REQUIRE_CONDITIONS } from "./exports-map.js";

/** package.json "imports" lookup — the exports machinery over "#" keys
 * (exact keys, then '*' patterns, condition objects in key order). */
function resolveImportsField(
  imports: unknown,
  specifier: string,
  conditions: ReadonlySet<string> = EXPORT_CONDITIONS,
): string | null {
  if (!imports || typeof imports !== "object" || Array.isArray(imports)) return null;
  const map = imports as Record<string, unknown>;
  // Reuse the exports resolver by re-rooting the key space: "./" + the
  // specifier past "#" against keys with their "#" swapped for ".".
  const rekeyed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(map)) {
    if (!k.startsWith("#")) continue;
    rekeyed["." + k.slice(1)] = v;
  }
  return resolveExportsTypes(rekeyed, "." + specifier.slice(1), conditions);
}

/** Resolves a PROJECT-INTERNAL package.json-mediated specifier from
 * `fromFile` — `#alias` (the imports field) or a self-name reference (the
 * nearest package.json's own name through its exports) — to an absolute
 * source path with the usual bundler extension substitution, or null.
 * Relative specifiers, real node_modules packages, and builtins are other
 * resolvers' business; callers try those first. */
export function resolveProjectImport(
  fromFile: string,
  specifier: string,
  /** The importing syntax: Node's condition set follows it (an import
   * statement matches "import", a require() "require"). */
  kind: "import" | "require" = "import",
): string | null {
  // --provenance-sources (flag-gated; the registry is empty otherwise): a
  // registered bare specifier answers its attested SOURCE entry — the one
  // chokepoint that makes preflight's user-module edges, the module
  // order, and the CJS link check all agree the package compiles as
  // program modules instead of island-embedding its published dist.
  const provenance = provenanceEntryFor(specifier);
  if (provenance !== null) return provenance;
  // Dev-runner resolution (SEMANTICS.md S130): a workspace package whose
  // runtime entry is TypeScript source, a workspace package's source twin
  // of its unbuilt output, and (where plain Node fails) the project's
  // tsconfig "paths" answer program modules, like any project import
  // (dev-resolve.ts; dev-graph.ts gives the checker the same answers).
  const dev = devResolve(fromFile, specifier, kind);
  if (dev !== null) return dev.file;
  const pkgDir = nearestPkgDir(dirname(resolve(fromFile)));
  if (pkgDir === null) return null;
  const pkg = scopePkgJsonOf(pkgDir) as (PkgJson & { imports?: unknown; exports?: unknown; type?: string }) | null;
  const conditions = kind === "require" ? PROJECT_REQUIRE_CONDITIONS : EXPORT_CONDITIONS;
  if (!pkg) return null;
  let target: string | null = null;
  if (specifier.startsWith("#")) {
    // Node's validity rule: only the bare "#" is never resolvable ("#/..."
    // matches "#/*"-pattern keys on current Node).
    if (specifier === "#") return null;
    target = resolveImportsField((pkg as { imports?: unknown }).imports, specifier, conditions);
    // An imports target that is not "./"-relative is PACKAGE_RESOLVE'd as
    // a bare specifier (Node's PACKAGE_IMPORTS_EXPORTS_RESOLVE): the
    // project-internal half of that re-entry is the self-name rule below —
    // recurse with the target as the specifier (from the same package
    // scope). Targets naming real node_modules packages answer null here;
    // callers' npm resolution owns those.
    if (target !== null && !target.startsWith("./") && !target.startsWith("#")) {
      return resolveProjectImport(join(pkgDir, "package.json"), target, kind);
    }
  } else if (typeof pkg.name === "string" && pkg.name !== "" && pkg.exports !== undefined) {
    // Self-name: the specifier's package-name part must equal the nearest
    // package.json's name; the remainder is an exports subpath.
    const parts = specifier.split("/");
    const nameLen = specifier.startsWith("@") ? 2 : 1;
    const pkgName = parts.slice(0, nameLen).join("/");
    if (pkgName !== pkg.name || parts.length < nameLen) return null;
    const subpath = parts.length === nameLen ? "." : "./" + parts.slice(nameLen).join("/");
    target = resolveExportsTypes(pkg.exports, subpath, conditions);
  }
  if (target === null) return null;
  const path = join(pkgDir, target);
  return loadAsFile(path) ?? (isFile(path) ? path : null);
}
