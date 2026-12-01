/* The errors Node's own resolution answers for an import or require it refuses. */

import { isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import { type Host, realHost } from "./host.js";
import { type PkgJson, packageNameOf, resolveExports } from "./package-json.js";

/** A bare-specifier import edge Node's ESM resolution REFUSES, with Node's
 * exact error message and code — or null (resolvable, or a shape this
 * probe stays conservative about). The three refusal shapes it answers,
 * per Node's PACKAGE_RESOLVE with the ["import","node","default"]
 * condition set:
 *   - nothing installed: no node_modules/<name> from the importer up to
 *     the filesystem root (and no matching self-scope) — ERR_MODULE_NOT_FOUND
 *     ("Cannot find package ...");
 *   - an "exports" map that refuses the subpath (unmatched, or matched to
 *     a null target) — ERR_PACKAGE_PATH_NOT_EXPORTED. Node's self-reference
 *     rule participates: a nearest package scope whose "name" matches makes
 *     that scope's "exports" the FINAL answer (no node_modules fallback);
 *   - a matched exports target whose exact file does not exist —
 *     ERR_MODULE_NOT_FOUND ("Cannot find module '<abs>' ..."). Exports
 *     targets resolve to exact files in Node's ESM — no extension guessing.
 * Everything else (no "exports": legacy main/index resolution with its
 * leniencies; directory-shaped targets; unreadable package.json) answers
 * null — the caller keeps its existing story. Callers exclude builtins and
 * project-internal (#alias/self-name) resolutions BEFORE probing. */
export interface NodeImportRefusal {
  message: string;
  code: "ERR_MODULE_NOT_FOUND" | "ERR_PACKAGE_PATH_NOT_EXPORTED";
  /** file:// url of the missing resolved target, when the refusal has one
   * (Node's ERR_MODULE_NOT_FOUND carries it for resolved-but-missing). */
  url?: string;
}

export function probeNodeImportRefusal(
  fromFile: string,
  specifier: string,
  host: Host = realHost,
): NodeImportRefusal | null {
  if (specifier.startsWith("#") || specifier.startsWith("node:")) return null;
  const name = packageNameOf(specifier);
  const parts = specifier.split("/");
  const subparts = specifier.startsWith("@") ? parts.slice(2) : parts.slice(1);
  const subpath = subparts.length > 0 ? `./${subparts.join("/")}` : ".";
  const importer = resolve(fromFile);
  const pkgJsonAt = (dir: string): PkgJson | null => {
    const text = host.readFile(join(dir, "package.json"));
    if (text === null) return null;
    try {
      return JSON.parse(text) as PkgJson;
    } catch {
      return null;
    }
  };
  // The final answer within one package scope (self or node_modules):
  // Node's PACKAGE_EXPORTS_RESOLVE outcome for the subpath.
  const withinScope = (pkgDir: string, pkg: PkgJson): NodeImportRefusal | null => {
    if (pkg.exports === undefined) return null; // legacy resolution — conservative
    const target = resolveExports(pkg.exports, subpath, "import");
    if (target === null) {
      return {
        code: "ERR_PACKAGE_PATH_NOT_EXPORTED",
        message:
          subpath === "."
            ? `No "exports" main defined in ${join(pkgDir, "package.json")} imported from ${importer}`
            : `Package subpath '${subpath}' is not defined by "exports" in ${join(pkgDir, "package.json")} imported from ${importer}`,
      };
    }
    const file = join(pkgDir, target);
    if (host.isFile(file)) return null;
    if (host.isDirectory(file)) return null; // ERR_UNSUPPORTED_DIR_IMPORT territory — conservative
    return {
      code: "ERR_MODULE_NOT_FOUND",
      message: `Cannot find module '${file}' imported from ${importer}`,
      url: `file://${file}`,
    };
  };
  // Node's PACKAGE_SELF_RESOLVE first: the nearest package scope above the
  // importer whose "name" matches AND that carries "exports" answers —
  // finally (its refusals do NOT fall back to node_modules).
  for (let dir = dirname(importer); ; ) {
    const pkg = pkgJsonAt(dir);
    if (pkg) {
      if (pkg.name === name && pkg.exports !== undefined) return withinScope(dir, pkg);
      break;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (let dir = dirname(importer); ; ) {
    const linkDir = join(dir, "node_modules", name);
    if (host.isDirectory(linkDir)) {
      const pkgDir = host.realpath(linkDir);
      const pkg = pkgJsonAt(pkgDir);
      if (pkg === null) return null; // unreadable manifest — conservative
      return withinScope(pkgDir, pkg);
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return {
        code: "ERR_MODULE_NOT_FOUND",
        message: `Cannot find package '${name}' imported from ${importer}`,
      };
    }
    dir = parent;
  }
}

/** A bare-specifier `require()` edge Node's CJS resolution REFUSES because
 * NOTHING INSTALLED resolves it: no node_modules/<name> from the requiring
 * file up to the filesystem root, and no self-scope whose "name" matches.
 * Answers Node's exact require-site Error message (MODULE_NOT_FOUND's
 * "Cannot find module '<spec>'" with the one-entry require stack — the
 * message property really carries both lines). Everything else — installed
 * packages (whatever their exports say), builtins, relative and "#"
 * specifiers — answers null: the callers' existing stories stand. Unlike
 * the ESM startup-crash channel (SEMANTICS.md 287), this refusal is a
 * RUNTIME throw at the require site, catchable — the optional-dependency
 * try/require pattern depends on exactly that. */
export function probeNodeRequireRefusal(
  fromFile: string,
  specifier: string,
  host: Host = realHost,
): { message: string } | null {
  if (
    specifier.startsWith("./") || specifier.startsWith("../") ||
    specifier.startsWith("/") || specifier.startsWith("#") ||
    specifier.startsWith("node:") ||
    // Node's require answers a builtin name before any node_modules lookup
    // (`require("v8")` loads the builtin, never "Cannot find module").
    isBuiltin(specifier)
  ) {
    return null;
  }
  const name = packageNameOf(specifier);
  const importer = resolve(fromFile);
  for (let dir = dirname(importer); ; ) {
    // A self-scope whose "name" matches: Node's require honors package
    // self-reference — conservative null (resolvable or its own story).
    const pkgText = host.readFile(join(dir, "package.json"));
    if (pkgText !== null) {
      try {
        if ((JSON.parse(pkgText) as PkgJson).name === name) return null;
      } catch {
        return null; // unreadable manifest — conservative
      }
    }
    if (host.isDirectory(join(dir, "node_modules", name))) return null;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return {
    message: `Cannot find module '${specifier}'\nRequire stack:\n- ${importer}`,
  };
}
