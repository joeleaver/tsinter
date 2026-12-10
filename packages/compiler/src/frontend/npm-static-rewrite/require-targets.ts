/* The files a bundle's require() calls load, and the facts the rewrite reads
 * from them. */

import { dirname, join, resolve as resolvePath } from "node:path";
import { cjsLexedExportsOf, cjsLexerVisibleNames } from "../cjs-lexer/lex.js";
import { resolveExports } from "../npm.js";
import { currentWorld } from "../world/source-world.js";

/** Node's file-first CJS probes over an ABSOLUTE base (the dist-tree
 * subset: exact, .js/.cjs, /index.js, package.json "main" for
 * directories). */
function resolveCjsBase(base: string): string | null {
  const candidates = [base, `${base}.js`, `${base}.cjs`];
  for (const c of candidates) {
    const world = currentWorld();
    try {
      if (world.isFile(c) && /\.(js|cjs)$/.test(c)) return c;
    } catch {
      /* keep probing */
    }
  }
  const world = currentWorld();
  try {
    if (world.isDirectory(base)) {
      const pkgPath = resolvePath(base, "package.json");
      if (world.exists(pkgPath)) {
        const main = (JSON.parse(world.readText(pkgPath)) as { main?: unknown }).main;
        if (typeof main === "string") {
          const m = resolvePath(base, main);
          for (const c of [m, `${m}.js`, `${m}.cjs`, resolvePath(m, "index.js")]) {
            if (world.isFile(c) && /\.(js|cjs)$/.test(c)) return c;
          }
        }
      }
      const idx = resolvePath(base, "index.js");
      if (world.exists(idx)) return idx;
    }
  } catch {
    /* unresolved */
  }
  return null;
}

/** Resolves a RELATIVE CJS require target (resolveCjsBase over the
 * importer-anchored path). Bare specifiers answer null — their names ride
 * the spread entry and the program resolver. */
export function resolveRelativeCjs(fromFile: string, spec: string): string | null {
  if (!spec.startsWith("./") && !spec.startsWith("../")) return null;
  return resolveCjsBase(resolvePath(dirname(fromFile), spec));
}

/** Resolves a BARE require target the way Node's CJS resolution would (the
 * __toESM default-shape probe's subset): node_modules/<name> walked up from
 * the requiring file, "exports" honored with the require condition, then
 * main/index. Best-effort — null keeps the caller conservative. */
function resolveBareRequireCjs(fromFile: string, spec: string): string | null {
  if (spec.startsWith("#") || spec.startsWith("node:")) return null;
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
  const subparts = spec.startsWith("@") ? parts.slice(2) : parts.slice(1);
  const subpath = subparts.length > 0 ? `./${subparts.join("/")}` : ".";
  for (let dir = dirname(fromFile); ; ) {
    const pkgDir = join(dir, "node_modules", name);
    const world = currentWorld();
    try {
      if (world.isDirectory(pkgDir)) {
        const pkgPath = join(pkgDir, "package.json");
        let exports: unknown;
        try {
          exports = world.exists(pkgPath)
            ? (JSON.parse(world.readText(pkgPath)) as { exports?: unknown }).exports
            : undefined;
        } catch {
          return null;
        }
        if (exports !== undefined) {
          const target = resolveExports(exports, subpath, "require");
          return target === null ? null : resolveCjsBase(join(pkgDir, target));
        }
        return resolveCjsBase(subpath === "." ? pkgDir : join(pkgDir, subpath));
      }
    } catch {
      return null;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Whether `require(spec)` from `fromFile` answers an object whose
 * `__esModule` is TRUTHY at runtime under Node — the branch esbuild's
 * __toESM takes to decide what `default` binds. True for the transpiled-ESM
 * stamps (the lexer-visible `exports.__esModule =` / defineProperty forms,
 * esbuild's own `module.exports = __toCommonJS(…)` where the stamp hides
 * from the lexer inside the helper) and for real ES-module targets
 * (require(esm) marks the namespace for interop); `module.exports =
 * require(…)` forwarding chains follow. False (the CJS answer: `default`
 * IS module.exports) everywhere else, unresolvable targets included —
 * their require throws before `default` matters. */
export function requireTargetEsModuleStamped(fromFile: string, spec: string, depth = 0): boolean {
  if (depth > 8) return false;
  const file =
    spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("/")
      ? resolveCjsBase(spec.startsWith("/") ? spec : resolvePath(dirname(fromFile), spec))
      : resolveBareRequireCjs(fromFile, spec);
  if (file === null) return false;
  if (file.endsWith(".mjs")) return true;
  if (file.endsWith(".json")) return false;
  if (file.endsWith(".js")) {
    // the nearest package.json "type" decides the .js format
    for (let dir = dirname(file); ; ) {
      const pkgPath = join(dir, "package.json");
      if (currentWorld().exists(pkgPath)) {
        const world = currentWorld();
        try {
          if ((JSON.parse(world.readText(pkgPath)) as { type?: unknown }).type === "module") return true;
        } catch {
          /* unreadable — treat as CJS */
        }
        break;
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  let src: string;
  const world = currentWorld();
  try {
    src = world.readText(file);
  } catch {
    return false;
  }
  try {
    if (cjsLexedExportsOf(src, file).exports.has("__esModule")) return true;
  } catch {
    /* unlexable — keep probing */
  }
  if (src.includes("__toCommonJS(")) return true;
  const fwd = /module\.exports\s*=\s*require\(\s*["']([^"']+)["']\s*\)/.exec(src);
  if (fwd !== null) return requireTargetEsModuleStamped(file, fwd[1]!, depth + 1);
  return false;
}

/** The Node-visible named-export set of a star-re-export TARGET file:
 * its recursive lexer-visible names (relative edges only — exactly what
 * the emitted member entries must enumerate). */
export function starTargetNames(file: string): Set<string> {
  const world = currentWorld();
  try {
    return cjsLexerVisibleNames(
      file,
      (f) => world.readText(f),
      (from, spec) => resolveRelativeCjs(from, spec),
    );
  } catch {
    return new Set();
  }
}
