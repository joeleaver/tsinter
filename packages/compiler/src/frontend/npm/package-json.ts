/* Package names, and package.json "exports" as Node's runtime reads it. */

export interface PkgJson {
  name?: string;
  main?: string;
  module?: string;
  type?: string;
  exports?: unknown;
}

/** Package name from a specifier ("@scope/pkg/sub" → "@scope/pkg"). */
export function packageNameOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** Package name from a PATH into node_modules ("…/node_modules/@s/p/d/x.js"
 * → "@s/p"), for diagnostics/chains when the entry is a file, not a bare
 * specifier. Null when the path holds no node_modules segment. */
export function packageNameOfPath(path: string): string | null {
  const norm = path.split("\\").join("/");
  const idx = norm.lastIndexOf("/node_modules/");
  if (idx === -1) return null;
  const rest = norm.slice(idx + "/node_modules/".length);
  return rest === "" ? null : packageNameOf(rest);
}

/** package.json "exports" resolution, per Node: subpath map with exact
 * keys first, then '*' patterns (longest literal prefix wins, the matched
 * text substitutes into the target), condition objects matched in OBJECT
 * KEY order against the enabled set ("import" or "require", plus "node"
 * and "default"), string targets, arrays taking the first resolvable
 * entry. Returns a path relative to the package dir, or null. */
export function resolveExports(
  exports: unknown,
  subpath: string,
  mode: "import" | "require",
): string | null {
  const enabled = new Set([mode, "node", "default"]);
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
        if (key.startsWith(".")) continue; // a subpath map, not conditions
        if (enabled.has(key)) {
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
    const isSubpathMap = keys.every((k) => k.startsWith("."));
    if (!isSubpathMap) {
      // A bare condition object applies to the root subpath only.
      return subpath === "." ? resolveTarget(exports, null) : null;
    }
    if (Object.prototype.hasOwnProperty.call(map, subpath)) {
      return resolveTarget(map[subpath], null);
    }
    // Pattern keys: "./v4/locales/*" etc. Longest literal prefix wins.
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
