/* package.json "exports" under the resolver's condition sets. */

/* ── bare specifiers (npm types) ─────────────────────────────────────────
 *
 * Probed 5.9.3 order per node_modules directory walking up from the
 * importer: the package directory (exports map with the bundler condition
 * set {types, import, default} in object-key order; else types/typings/
 * main; else subpath as a file; else index), then node_modules/<spec> as a
 * bare FILE (.ts .tsx .d.ts), then the mangled @types package. JavaScript
 * is NEVER a candidate inside node_modules (probed: no .js/.jsx in any
 * failedLookupLocations there), so substitution maps .js targets to their
 * declaration twins only. */

/** The conditions 5.9.3's bundler resolution enables for import sites
 * (probed: "module"/"node"/"browser"/"bundler" keys are NOT matched). */
export const EXPORT_CONDITIONS = new Set(["types", "import", "default"]);

/** The bundler condition set minus "types" — what an opted-in --npm-static
 * package resolves with (its declarations are hidden from resolution; the
 * runtime JS is the compile target). Mirrors the types-stripped
 * package.json the tsgo host serves for the same package. */
export const JS_ONLY_CONDITIONS = new Set(["import", "default"]);

/** The require() twin of JS_ONLY_CONDITIONS: the opted-in transform
 * reduced every condition object to Node's per-syntax answers
 * ({ import, require } — npmStaticTransformPkgJson), so a require()
 * edge reads the "require" key exactly where Node's require would. */
export const JS_ONLY_REQUIRE_CONDITIONS = new Set(["require", "default"]);

/** The declared (types-first) lookup for a require() site: Node's require
 * condition set plus "types", so a package with per-syntax declarations
 * (`require: { types: "./index.d.cts", default: "./index.cjs" }`) types a
 * require view against the require side's declarations. */
export const DECLARED_REQUIRE_CONDITIONS = new Set(["types", "require", "default"]);

/** package.json "exports" lookup: exact subpath keys, then '*' patterns
 * (longest literal prefix wins), condition objects in object-key order,
 * arrays first-resolvable. Returns the target path relative to the package
 * directory, or null. Mirrors npm.ts's runtime resolver with the TYPES
 * condition set. */
export function resolveExportsTypes(
  exports: unknown,
  subpath: string,
  conditions: ReadonlySet<string> = EXPORT_CONDITIONS,
): string | null {
  const resolveTarget = (target: unknown, wildcard: string | null): string | null => {
    if (typeof target === "string") {
      return wildcard === null ? target : target.split("*").join(wildcard);
    }
    if (Array.isArray(target)) {
      for (const t of target) {
        const r = resolveTarget(t, wildcard);
        if (r) return r;
      }
      return null;
    }
    if (target && typeof target === "object") {
      for (const [key, value] of Object.entries(target)) {
        if (key.startsWith(".")) continue;
        if (conditions.has(key)) {
          const r = resolveTarget(value, wildcard);
          if (r) return r;
        }
      }
    }
    return null;
  };
  if (typeof exports === "string" || Array.isArray(exports)) {
    return subpath === "." ? resolveTarget(exports, null) : null;
  }
  if (exports && typeof exports === "object") {
    const map = exports as Record<string, unknown>;
    const keys = Object.keys(map);
    if (!keys.every((k) => k.startsWith("."))) {
      return subpath === "." ? resolveTarget(exports, null) : null;
    }
    if (Object.prototype.hasOwnProperty.call(map, subpath)) {
      return resolveTarget(map[subpath], null);
    }
    let best: { key: string; prefix: string; suffix: string } | null = null;
    for (const key of keys) {
      const star = key.indexOf("*");
      if (star < 0) continue;
      const prefix = key.slice(0, star);
      const suffix = key.slice(star + 1);
      if (
        subpath.startsWith(prefix) &&
        subpath.length >= prefix.length + suffix.length &&
        subpath.endsWith(suffix) &&
        (!best || prefix.length > best.prefix.length)
      ) {
        best = { key, prefix, suffix };
      }
    }
    if (!best) return null;
    const wildcard = subpath.slice(best.prefix.length, subpath.length - best.suffix.length);
    return resolveTarget(map[best.key], wildcard);
  }
  return null;
}

/** The bundler set's require() twin for project-scope lookups: the scope's
 * package.json is read through reduceConditionTargets (Node's per-syntax
 * answers under "import"/"require", a declaration answer kept first under
 * "types"), so the syntax picks the key. */
export const PROJECT_REQUIRE_CONDITIONS = new Set(["types", "require", "default"]);
