/* Node's resolution for the runtime graph: a (directory, specifier, call
 * form) to the realpath'd module key, and the key's embedded format. Failures
 * go to the graph's error list, which the builder shares. */

import { dirname, join } from "node:path";
import type { Host } from "./host.js";
import { packageNameOf, resolveExports, type PkgJson } from "./package-json.js";
import type { EmbeddedFormat, NpmGraphError } from "./runtime-graph.js";

export class PackageResolver {
  private readonly pkgJsonCache = new Map<string, PkgJson | null>();
  /** Modules whose format the RESOLUTION decided (the "module" field names
   * ESM sources regardless of the package's "type"). */
  private readonly formatOverrides = new Map<string, EmbeddedFormat>();

  constructor(
    private readonly host: Host,
    private readonly errors: NpmGraphError[],
  ) {}

  private pkgJsonOf(dir: string): PkgJson | null {
    let cached = this.pkgJsonCache.get(dir);
    if (cached === undefined) {
      const text = this.host.readFile(join(dir, "package.json"));
      cached = text === null ? null : (JSON.parse(text) as PkgJson);
      this.pkgJsonCache.set(dir, cached);
    }
    return cached;
  }

  /** The nearest package.json "type" above `file` — the .js format rule.
   * Resolution-time overrides (the "module" field) win. */
  formatOf(file: string): EmbeddedFormat {
    const override = this.formatOverrides.get(file);
    if (override) return override;
    if (file.endsWith(".mjs")) return "esm";
    if (file.endsWith(".cjs")) return "cjs";
    if (file.endsWith(".json")) return "json";
    for (let dir = dirname(file); ; ) {
      const pkg = this.pkgJsonOf(dir);
      if (pkg) return pkg.type === "module" ? "esm" : "cjs";
      const parent = dirname(dir);
      if (parent === dir) return "cjs";
      dir = parent;
    }
  }

  /** Node-style file resolution: exact file, extension candidates
   * (commander requires './suggestSimilar'; ".node" is in Node's require
   * probe list — the resolved addon embeds as a throwing dlopen stub),
   * then directory resolution (the directory's package.json "main", else
   * its index files). */
  resolveFile(path: string, depth = 0): string | null {
    if (depth > 8) return null; // a "main" cycle — refuse quietly
    if (this.host.isFile(path)) return path;
    for (const ext of [".js", ".json", ".mjs", ".cjs", ".node"]) {
      if (this.host.isFile(path + ext)) return path + ext;
    }
    if (this.host.isDirectory(path)) {
      const dir = this.host.realpath(path);
      const main = this.pkgJsonOf(dir)?.main;
      if (typeof main === "string" && main !== "") {
        const viaMain = this.resolveFile(join(dir, main), depth + 1);
        if (viaMain) return viaMain;
      }
      for (const idx of ["index.js", "index.json", "index.mjs", "index.cjs", "index.node"]) {
        const p = join(path, idx);
        if (this.host.isFile(p)) return p;
      }
    }
    return null;
  }

  /** "a → b → c" — the package chain from the user's import to the point
   * of failure, for diagnostics. */
  static chainOf(chain: readonly string[], last?: string): string {
    const full = last === undefined ? chain : [...chain, last];
    return full.join(" → ");
  }

  /** Locates node_modules/<name> by walking up from `fromDir` to the
   * filesystem ROOT (dependencies hoist arbitrarily far in workspace
   * layouts), following symlinks with realpath (pnpm/bun virtual stores),
   * then resolves the runtime entry: package.json "exports" with the
   * given condition (strict — an exports map that doesn't match is an
   * error, like Node's ERR_PACKAGE_PATH_NOT_EXPORTED), else the "module"/
   * "main" fallbacks. Returns the realpath'd entry key. */
  resolvePackage(
    fromDir: string,
    specifier: string,
    mode: "import" | "require",
    ctx: { importer: string; chain: readonly string[] },
  ): string | null {
    const name = packageNameOf(specifier);
    const parts = specifier.split("/");
    const subparts = specifier.startsWith("@") ? parts.slice(2) : parts.slice(1);
    const subpath = subparts.length > 0 ? `./${subparts.join("/")}` : ".";
    const chain = PackageResolver.chainOf(ctx.chain, name);
    // Node's PACKAGE_SELF_RESOLVE runs BEFORE any node_modules lookup: the
    // nearest package scope above the importing module whose "name" equals
    // the specifier's package name AND that carries "exports" answers the
    // specifier through its OWN exports map — finally (a refusal there
    // never falls back to node_modules). Common in packages whose internal
    // modules import the package by its published name (benign self-
    // reference cycles); without this rule the up-walk only finds the
    // package when it happens to sit under a node_modules/<name> path.
    for (let dir = fromDir; ; ) {
      const selfPkg = this.pkgJsonOf(dir);
      if (selfPkg) {
        if (selfPkg.name === name && selfPkg.exports !== undefined) {
          const fromExports = resolveExports(selfPkg.exports, subpath, mode);
          if (fromExports === null) {
            this.errors.push({
              message:
                `package '${name}' does not export '${subpath}' in its package.json "exports"` +
                ` (self-reference; imported from ${ctx.importer}; dependency chain: ${chain})`,
            });
            return null;
          }
          const resolved = this.resolveFile(join(dir, fromExports));
          if (!resolved) {
            this.errors.push({
              message:
                `package '${name}' resolves its ${subpath === "." ? "entry" : `'${subpath}'`} to '${fromExports}', which does not exist` +
                ` (self-reference; imported from ${ctx.importer}; dependency chain: ${chain})`,
            });
            return null;
          }
          return this.host.realpath(resolved);
        }
        break; // nearest scope decides self-reference — matching or not
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    for (let dir = fromDir; ; ) {
      const linkDir = join(dir, "node_modules", name);
      const pkgDir = this.host.isDirectory(linkDir) ? this.host.realpath(linkDir) : null;
      const pkg = pkgDir !== null ? this.pkgJsonOf(pkgDir) : null;
      if (pkgDir !== null && pkg !== null) {
        let target: string;
        let forceEsm = false;
        if (pkg.exports !== undefined) {
          const fromExports = resolveExports(pkg.exports, subpath, mode);
          if (fromExports === null) {
            this.errors.push({
              message:
                `package '${name}' does not export '${subpath}' in its package.json "exports"` +
                ` (imported from ${ctx.importer}; dependency chain: ${chain})`,
            });
            return null;
          }
          target = fromExports;
        } else if (subpath !== ".") {
          target = subpath;
        } else if (mode === "import" && typeof pkg.module === "string" && pkg.module !== "") {
          // No "exports": the "module" field names the ESM build (a
          // bundler convention Node itself ignores; embedding prefers the
          // real ES module over require-shimming the CJS "main").
          target = pkg.module;
          forceEsm = true;
        } else {
          target = pkg.main && pkg.main !== "" ? pkg.main : "index.js";
        }
        const resolved = this.resolveFile(join(pkgDir, target));
        if (!resolved) {
          this.errors.push({
            message:
              `package '${name}' resolves its ${subpath === "." ? "entry" : `'${subpath}'`} to '${target}', which does not exist` +
              ` (imported from ${ctx.importer}; dependency chain: ${chain})`,
          });
          return null;
        }
        const key = this.host.realpath(resolved);
        if (forceEsm && !key.endsWith(".mjs") && !key.endsWith(".cjs") && !key.endsWith(".json")) {
          this.formatOverrides.set(key, "esm");
        }
        return key;
      }
      const parent = dirname(dir);
      if (parent === dir) {
        this.errors.push({
          message:
            `cannot find package '${name}' in any node_modules from ${fromDir} up to the root` +
            ` (imported from ${ctx.importer}${ctx.chain.length > 0 ? `; dependency chain: ${chain}` : ""})`,
        });
        return null;
      }
      dir = parent;
    }
  }
}
