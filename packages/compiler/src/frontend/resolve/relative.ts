/* Relative specifiers: TypeScript's candidate order, and the project realm whose
 * declaration twins hide. */

import { dirname, join, resolve } from "node:path";
import { npmStaticPackageOfPath } from "../npm-static.js";
import { isFile, isDirectory } from "./fs-probe.js";
import { pkgJsonOf, nearestPkgJsonPath } from "./package-json.js";

/* ── relative specifiers ─────────────────────────────────────────────────
 *
 * Probed 5.9.3 bundler candidate orders (failedLookupLocations, exhaustive
 * for each specifier shape; "stem" is the specifier minus its extension):
 *   ./x       → x.ts x.tsx x.d.ts x.js x.jsx, then directory
 *   ./x.js    → stem+[.ts .tsx .d.ts .js .jsx], x.js+[.ts .tsx .d.ts .js
 *               .jsx], then directory   (.ts and .tsx specifiers identical:
 *               the exact name sits in the first group)
 *   ./x.jsx   → stem+[.tsx .ts .d.ts .jsx .js], then as above
 *   ./x.mjs   → stem+[.mts .d.mts .mjs], full-name group, directory
 *   ./x.cjs   → stem+[.cts .d.cts .cjs], full-name group, directory
 *   ./x.json  → stem+.d.json.ts, x.json, full-name group, directory
 * Directory: package.json probed (types/typings, then main, each resolved
 * like a relative FILE), then index.[ts tsx d.ts js jsx]. */

const TS_FIRST = [".ts", ".tsx", ".d.ts", ".js", ".jsx"];
const TSX_FIRST = [".tsx", ".ts", ".d.ts", ".jsx", ".js"];

/** The extension-substitution group for a specifier, or null when the
 * specifier's extension is unrecognized (full-name candidates only). */
function substitutionCandidates(base: string): string[] {
  const stemOf = (ext: string): string => base.slice(0, -ext.length);
  for (const ext of [".ts", ".js"]) {
    if (base.endsWith(ext)) return TS_FIRST.map((e) => stemOf(ext) + e);
  }
  for (const ext of [".tsx", ".jsx"]) {
    if (base.endsWith(ext)) return TSX_FIRST.map((e) => stemOf(ext) + e);
  }
  if (base.endsWith(".mts") || base.endsWith(".mjs")) {
    const stem = stemOf(".mjs");
    return [stem + ".mts", stem + ".d.mts", stem + ".mjs"];
  }
  if (base.endsWith(".cts") || base.endsWith(".cjs")) {
    const stem = stemOf(".cjs");
    return [stem + ".cts", stem + ".d.cts", stem + ".cjs"];
  }
  if (base.endsWith(".json")) {
    return [stemOf(".json") + ".d.json.ts", base];
  }
  return [];
}

/** Loads `base` as a FILE with 5.9.3's bundler candidate order: the
 * extension-substitution group when the extension is recognized, then the
 * full name with every extension appended. */
export function loadAsFile(base: string): string | null {
  for (const candidate of substitutionCandidates(base)) {
    if (isFile(candidate)) return candidate;
  }
  for (const ext of TS_FIRST) {
    if (isFile(base + ext)) return base + ext;
  }
  return null;
}

/** Loads `base` as a DIRECTORY: package.json types/typings then main (each
 * like a relative file), then the index files. */
function loadAsDirectory(base: string): string | null {
  if (!isDirectory(base)) return null;
  const pkg = pkgJsonOf(base);
  if (pkg) {
    for (const field of [pkg.types, pkg.typings, pkg.main]) {
      if (typeof field === "string" && field !== "") {
        const target = join(base, field);
        const viaFile = loadAsFile(target) ?? (isFile(target) ? target : null);
        if (viaFile) return viaFile;
      }
    }
  }
  for (const ext of TS_FIRST) {
    const idx = join(base, "index" + ext);
    if (isFile(idx)) return idx;
  }
  return null;
}

/** The RUNTIME sibling of a PROJECT declaration twin — "src/index.js" for
 * "src/index.d.ts" when both exist OUTSIDE node_modules — or null. Node
 * loads the JS (declaration files do not exist in its world), and a
 * project module's implementation is what scriptc compiles: a hand-kept
 * .d.ts beside runtime JS (the classic typed-JS-library entry, the classic
 * typed-JS-library pattern) is the author's claim about the code, not
 * the code. EXACTLY the .d.ts/.js pair: the per-format spellings
 * (.d.mts/.d.cts twins — an openh264.d.mts beside its island-bound
 * wasm loader, the npm fixtures' shape.d.mts) are the established
 * scriptc idiom for declaring a typed surface over JS that deliberately
 * runs in the island, and stay authoritative. npm packages keep the npm
 * story (their declarations ARE the consumer surface; --npm-static opts
 * into the JS per package), and a declaration with NO runtime sibling
 * stays a type-only module exactly as before. The tsgo host hides the
 * same twins (loadProgram's composed fsShadow), so both resolution
 * worlds answer the JS.
 *
 * "PROJECT" means the entry's own package realm: a workspace-linked
 * package's realpaths carry no node_modules segment either, but its
 * declarations ARE the consumer surface (the npm story), so twins hide
 * only under the same package.json as the entry. */
let projectRealmPkgJson: string | null = null;

export function setProjectRealm(entryPath: string): void {
  projectRealmPkgJson = nearestPkgJsonPath(entryPath);
}

export function projectDtsRuntimeSibling(path: string): string | null {
  if (path.includes("/node_modules/") || path.includes("\\node_modules\\")) return null;
  if (!path.endsWith(".d.ts")) return null;
  if (projectRealmPkgJson === null || nearestPkgJsonPath(path) !== projectRealmPkgJson) return null;
  const sibling = path.slice(0, -".d.ts".length) + ".js";
  return isFile(sibling) ? sibling : null;
}

/** Resolves a RELATIVE import specifier from `fromFile` the way 5.9.3's
 * ts.resolveModuleName does under scriptc's options. Returns the resolved
 * absolute path (not realpath'd — matching 5.9.3, which keeps in-project
 * paths as spelled), or null. */
export function resolveRelativeModule(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(resolve(fromFile)), specifier);
  // Inside an opted-in --npm-static package, relative edges resolve to the
  // shipped JS, never to a sibling declaration twin: the .d.ts is the
  // claim, the JS is the code that compiles (npm-static.ts — the tsgo
  // host hides the same files, so both worlds answer the JS).
  if (npmStaticPackageOfPath(resolve(fromFile)) !== null) {
    return loadAsJsFile(base) ?? loadAsJsDirectory(base);
  }
  const answer = loadAsFile(base) ?? loadAsDirectory(base);
  // A project declaration TWIN answers its runtime sibling (see
  // projectDtsRuntimeSibling — Node's truth for project code).
  if (answer !== null) {
    const sibling = projectDtsRuntimeSibling(answer);
    if (sibling !== null) return sibling;
  }
  return answer;
}

/** The JS-only twin of loadAsFile for --npm-static package internals:
 * exact file first (JS/JSON only), then Node's extension candidates —
 * declaration files never answer. */
function loadAsJsFile(base: string): string | null {
  if (/\.(js|mjs|cjs|jsx|json)$/.test(base) && isFile(base)) return base;
  for (const ext of [".js", ".json", ".mjs", ".cjs"]) {
    if (isFile(base + ext)) return base + ext;
  }
  return null;
}

/** The JS-only twin of loadAsDirectory: package.json "main" (types/typings
 * deliberately skipped), then the JS index files. */
function loadAsJsDirectory(base: string): string | null {
  if (!isDirectory(base)) return null;
  const pkg = pkgJsonOf(base);
  if (pkg && typeof pkg.main === "string" && pkg.main !== "") {
    const viaFile = loadAsJsFile(join(base, pkg.main));
    if (viaFile) return viaFile;
  }
  for (const ext of [".js", ".json", ".mjs", ".cjs"]) {
    const idx = join(base, "index" + ext);
    if (isFile(idx)) return idx;
  }
  return null;
}
