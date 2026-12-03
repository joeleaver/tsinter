/* The resolver's package.json reads and their cache. */

import { dirname, join, resolve } from "node:path";
import { npmStaticPackageOfPath, npmStaticTransformPkgJson } from "../npm-static.js";
import { hasConditionTargets, projectPkgJsonShadowText, reduceConditionTargets } from "../node-conditions.js";
import { isNodeModulesPath } from "./paths.js";
import { currentWorld } from "../world/source-world.js";
import { WorldMap } from "../world/world-cache.js";

export interface PkgJson {
  name?: string;
  version?: string;
  types?: string;
  typings?: string;
  main?: string;
  exports?: unknown;
  /** The workspace ROOT's member declaration: an array of directory globs
   * (or `{ packages: [...] }` — the tool-config twin of the same field). */
  workspaces?: unknown;
}

const pkgJsonCache = new WorldMap<string, PkgJson | null>();

export function pkgJsonOf(dir: string): PkgJson | null {
  let cached = pkgJsonCache.get(dir);
  if (cached === undefined) {
    const path = join(dir, "package.json");
    let parsed: PkgJson | null = null;
    if (currentWorld().exists(path)) {
      const world = currentWorld();
      try {
        parsed = JSON.parse(world.readText(path)) as PkgJson;
      } catch {
        parsed = null;
      }
    }
    cached = parsed;
    pkgJsonCache.set(dir, cached);
  }
  return cached;
}

/* ── project imports (package.json "imports" / self-name "exports") ─────
 *
 * The two package.json-mediated specifier families that resolve INSIDE the
 * project rather than into node_modules — Node's `#alias` imports field and
 * the self-name reference (a bare specifier naming the nearest package.json's
 * own "name", resolved through its "exports"). 5.9.3's bundler resolution
 * answers both (probed: `#cjs` → ./index.cjs → index.cts by extension
 * substitution; `pkg/sub/x.js` through a `./sub/*` exports pattern →
 * ./src/x.ts), with the SAME condition set and pattern rules as the
 * node_modules exports lookup — so the machinery is shared. Two Node rules
 * carry over verbatim: only the specifier exactly "#" is invalid ("#/..."
 * resolves through "#/*"-style pattern keys — probed on Node v24.15.0,
 * which the ERR_INVALID_MODULE_SPECIFIER carve-out no longer covers), and
 * self-name resolution requires the nearest package.json to carry BOTH a
 * matching "name" and an "exports" field (no exports → no self-reference;
 * the walk stops at the nearest package.json either way). An imports-field
 * TARGET that is not "./"-relative is Node's PACKAGE_RESOLVE re-entry (an
 * alias may name another package — including the package's own self-name):
 * the project half of that re-entry resolves here; bare targets naming
 * real node_modules packages stay other resolvers' business. */

/** The nearest directory at or above `dir` holding a package.json, or
 * null. Node's LOOKUP_PACKAGE_SCOPE, minus the node_modules stop (callers
 * hand in project files only). */
export function nearestPkgDir(dir: string): string | null {
  let d = dir;
  for (;;) {
    if (pkgJsonOf(d)) return d;
    const parent = dirname(d);
    if (parent === d) return null;
    d = parent;
  }
}

/** The package.json document a PROJECT-scope lookup (imports field,
 * self-name) reads: an opted-in --npm-static package's transformed
 * document (types gone — the same one the tsgo host serves), a project
 * scope's Node-reduced document (projectPkgJsonShadowText's twin), or the
 * raw document for a non-opted node_modules scope (the island's own
 * resolver owns those at runtime). Cloned; the raw cache stays clean. */
export function scopePkgJsonOf(pkgDir: string): (PkgJson & Record<string, unknown>) | null {
  const raw = pkgJsonOf(pkgDir);
  if (raw === null) return null;
  const opted = npmStaticPackageOfPath(join(pkgDir, "package.json")) !== null;
  if (!opted && isNodeModulesPath(join(pkgDir, "package.json"))) return raw as PkgJson & Record<string, unknown>;
  const clone = JSON.parse(JSON.stringify(raw)) as PkgJson & Record<string, unknown>;
  if (opted) npmStaticTransformPkgJson(clone, pkgDir);
  else if (hasConditionTargets(clone)) reduceConditionTargets(clone, { keepTypes: true });
  return clone;
}

/** Absolute path of the nearest package.json at or above `fromFile`'s
 * directory — the package scope Node's imports-field refusals name
 * (ERR_PACKAGE_IMPORT_NOT_DEFINED carries it). Null outside any scope. */
/** The tsgo host's shadow CONTENT for a project-scope package.json (one
 * outside every node_modules and not an opted-in --npm-static workspace
 * package, whose own transform the npm-static shadow serves): Node's
 * per-syntax "exports"/"imports" answers, the same document
 * scopePkgJsonOf hands resolveProjectImport. Undefined = serve the file
 * as is. */
export function projectPkgJsonShadow(path: string): string | undefined {
  const norm = path.split("\\").join("/");
  if (!norm.endsWith("/package.json") || isNodeModulesPath(norm)) return undefined;
  if (npmStaticPackageOfPath(norm) !== null) return undefined;
  let text: string;
  const world = currentWorld();
  try {
    text = world.readText(path);
  } catch {
    return undefined;
  }
  return projectPkgJsonShadowText(text);
}

export function nearestPkgJsonPath(fromFile: string): string | null {
  const dir = nearestPkgDir(dirname(resolve(fromFile)));
  return dir === null ? null : join(dir, "package.json");
}
