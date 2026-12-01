/* Bare package specifiers and type directives, through node_modules. */

import { dirname, join, resolve } from "node:path";
import { isNpmStaticPackage, npmStaticTransformPkgJson, type NpmStaticWrapperSubstitution } from "../npm-static.js";
import { isFile, isDirectory, realpathOr } from "./fs-probe.js";
import { type PkgJson, pkgJsonOf } from "./package-json.js";
import { workspaceMemberDirOf } from "./workspace-members.js";
import {
  EXPORT_CONDITIONS,
  JS_ONLY_CONDITIONS,
  JS_ONLY_REQUIRE_CONDITIONS,
  DECLARED_REQUIRE_CONDITIONS,
  resolveExportsTypes,
} from "./exports-map.js";
import { isNodeModulesPath } from "./paths.js";

/* 5.9.3 with allowJs resolves node_modules in TWO FULL PASSES (probed): the
 * whole node_modules walk-up first admits only TypeScript/declaration
 * answers (a .js exports target or main maps to its .ts/.d.ts twins, JS
 * itself never matches, @types included), and only when that entire walk
 * fails does a second identical walk run admitting the JavaScript files
 * themselves. An untyped package with an @types twin therefore answers the
 * @types files; an untyped package without one answers its own .js. */
type NmPass = "types" | "js";

function extensionsFor(pass: NmPass, flavor: "plain" | "x" | "m" | "c"): string[] {
  if (pass === "types") {
    switch (flavor) {
      case "m": return [".mts", ".d.mts"];
      case "c": return [".cts", ".d.cts"];
      case "x": return [".tsx", ".ts", ".d.ts"];
      default: return [".ts", ".tsx", ".d.ts"];
    }
  }
  switch (flavor) {
    case "m": return [".mjs"];
    case "c": return [".cjs"];
    case "x": return [".jsx", ".js"];
    default: return [".js", ".jsx"];
  }
}

/** File resolution of an exports-map target (or types/typings/main field)
 * inside node_modules, for one pass: recognized-extension substitution,
 * extension addition, then directory index. */
function loadTargetInPass(pkgDir: string, target: string, pass: NmPass): string | null {
  const path = join(pkgDir, target);
  if (pass === "types") {
    if (/\.(d\.ts|d\.mts|d\.cts|ts|tsx|mts|cts)$/.test(path) && isFile(path)) return path;
  } else if (/\.(js|jsx|mjs|cjs)$/.test(path) && isFile(path)) {
    return path;
  }
  const sub = (ext: string, flavor: "plain" | "x" | "m" | "c"): string | null => {
    const stem = path.slice(0, -ext.length);
    for (const r of extensionsFor(pass, flavor)) {
      if (isFile(stem + r)) return stem + r;
    }
    return null;
  };
  if (path.endsWith(".mjs")) return sub(".mjs", "m");
  if (path.endsWith(".cjs")) return sub(".cjs", "c");
  if (path.endsWith(".js")) return sub(".js", "plain");
  if (path.endsWith(".jsx")) return sub(".jsx", "x");
  // No/unknown extension: extension addition, then a directory — a NESTED
  // package.json's types/typings/main first (probed: 5.9.3 resolves
  // "@restart/hooks/useMergedRefs" through the subdirectory's own
  // package.json, "module" ignored), then the index files.
  for (const ext of extensionsFor(pass, "plain")) {
    if (isFile(path + ext)) return path + ext;
  }
  if (isDirectory(path)) {
    const nested = pkgJsonOf(path);
    if (nested) {
      for (const field of [nested.types, nested.typings, nested.main]) {
        if (typeof field === "string" && field !== "") {
          const via = loadTargetInPass(path, field, pass);
          if (via) return via;
        }
      }
    }
    for (const ext of extensionsFor(pass, "plain")) {
      const idx = join(path, "index" + ext);
      if (isFile(idx)) return idx;
    }
  }
  return null;
}

/** node_modules file-or-directory resolution for a package-internal path (a
 * subpath without exports, the root lookup), for one pass. */
function loadPathInPass(pkgDir: string, rel: string, pass: NmPass): string | null {
  const base = rel === "." ? pkgDir : join(pkgDir, rel);
  if (rel !== ".") {
    const viaFile = loadTargetInPass(pkgDir, rel, pass);
    if (viaFile) return viaFile;
    return null;
  }
  if (!isDirectory(base)) return null;
  const pkg = pkgJsonOf(base);
  if (pkg) {
    for (const field of [pkg.types, pkg.typings]) {
      if (typeof field === "string" && field !== "") {
        const viaTypes = loadTargetInPass(base, field, pass);
        if (viaTypes) return viaTypes;
      }
    }
    if (typeof pkg.main === "string" && pkg.main !== "") {
      const viaMain = loadTargetInPass(base, pkg.main, pass);
      if (viaMain) return viaMain;
    }
  }
  for (const ext of extensionsFor(pass, "plain")) {
    const idx = join(base, "index" + ext);
    if (isFile(idx)) return idx;
  }
  return null;
}

export interface BareResolution {
  /** The resolved types file, realpath'd (5.9.3 resolves node_modules
   * symlinks — pnpm stores — and answers the real location). */
  typesFile: string;
  /** package.json "name" when present (5.9.3's packageId.name), else the
   * specifier's package prefix. For @types answers this is the @types
   * package's own name ("@types/foo"). */
  packageName: string;
  /** package.json "version" (packageId is only formed when it exists). */
  version?: string;
  /** Set when the node_modules package directory is a SYMLINK whose real
   * location lies outside every node_modules — a workspace-linked package
   * (pnpm/npm/yarn/bun workspaces all install internal packages this way):
   * the realpath of the package directory. The resolved typesFile then
   * carries no node_modules segment, and callers must not read that as
   * "not an npm package". */
  workspaceDir?: string;
  /** --npm-static, import-syntax edges only: the answer is a CJS-first
   * substitution — Node's import target is the named-export wrapper
   * `wrapper` over this CJS file (npmStaticTransformPkgJson step 3). The
   * import site checks its clause against what the wrapper serves. */
  viaWrapper?: { wrapper: string; names: ReadonlySet<string>; hasDefault: boolean };
}

/** Package name prefix of a bare specifier ("@scope/pkg/sub" → "@scope/pkg",
 * "pkg/sub" → "pkg"). */
export function packagePrefixOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** The DefinitelyTyped name mangling: "@scope/pkg" → "scope__pkg". */
function mangleScopedName(name: string): string {
  return name.startsWith("@") ? name.slice(1).replace("/", "__") : name;
}

function packageAnswer(pkgDir: string, fallbackName: string, typesFile: string): BareResolution {
  const pkg = pkgJsonOf(pkgDir);
  const name = typeof pkg?.name === "string" && pkg.name !== "" ? pkg.name : fallbackName;
  const version = typeof pkg?.version === "string" ? pkg.version : undefined;
  return {
    typesFile: realpathOr(typesFile),
    packageName: version !== undefined ? name : fallbackName,
    ...(version !== undefined ? { version } : {}),
  };
}

/** Resolves a BARE import specifier to its npm TYPES file the way 5.9.3's
 * ts.resolveModuleName does under scriptc's options (bundler, types-only in
 * node_modules), walking node_modules directories up from the importing
 * file. Null when nothing resolves. */
export function resolveBareModule(
  fromFile: string,
  specifier: string,
  /** "js-only" forces the runtime-JS resolution regardless of the active
   * --npm-static set (the auto-detection probe); "declared" forces the
   * ordinary types-first lookup regardless of it (the declared-surface
   * view of an opted-in package: npm-static.ts registerDtsViews); default
   * follows the set. */
  mode?: "js-only" | "declared",
  /** The importing SYNTAX: an import statement / import() / export-from
   * ("import") or a require() call ("require"). Only an opted-in
   * --npm-static package's resolution depends on it (Node's per-syntax
   * condition sets, board #258); every other answer is the types-first
   * bundler lookup, syntax-blind as ever. */
  kind: "import" | "require" = "import",
): BareResolution | null {
  const pkgName = packagePrefixOf(specifier);
  const rest = specifier.slice(pkgName.length).replace(/^\//, "");
  const subpath = rest === "" ? "." : `./${rest}`;
  // An opted-in --npm-static package resolves to its RUNTIME JS: the js
  // pass only, the "types" export condition dropped, the @types mangling
  // never consulted — mirroring the shadowed world the tsgo host serves.
  const npmStatic = mode === "js-only" || (mode !== "declared" && isNpmStaticPackage(pkgName));
  const conditions = npmStatic
    ? kind === "require"
      ? JS_ONLY_REQUIRE_CONDITIONS
      : JS_ONLY_CONDITIONS
    : mode === "declared" && kind === "require"
      ? DECLARED_REQUIRE_CONDITIONS
      : EXPORT_CONDITIONS;

  const inPackage = (nmPkgDir: string, name: string, pass: NmPass): BareResolution | null => {
    // A workspace link: the answer's realpath escaped node_modules, so the
    // package directory is a symlink into the project. Stamp the realpath'd
    // package root so callers can classify (and register) the package.
    // Workspace trees that COPY instead of symlink leave the answer inside
    // node_modules — the workspace ROOT's "workspaces" globs still declare
    // the member, so a name match stamps the declared member directory and
    // both install shapes classify identically.
    const withWorkspace = (r: BareResolution | null): BareResolution | null => {
      if (r === null) return r;
      if (!isNodeModulesPath(r.typesFile)) {
        const realDir = realpathOr(nmPkgDir);
        if (!isNodeModulesPath(realDir)) return { ...r, workspaceDir: realDir };
      }
      const normDir = nmPkgDir.split("\\").join("/");
      const nmIdx = normDir.lastIndexOf("/node_modules/");
      const root = nmIdx > 0 ? nmPkgDir.slice(0, nmIdx) : null;
      const member = root !== null ? workspaceMemberDirOf(root, r.packageName) : null;
      // A member directory inside SOME node_modules (a published tree
      // copied under an installed package) is plain npm surface, not the
      // program author's own workspace code.
      return member !== null && !isNodeModulesPath(member) ? { ...r, workspaceDir: member } : r;
    };
    const rawPkg = pkgJsonOf(nmPkgDir);
    // The opted-in exports lookup runs over the SAME transformed document
    // the tsgo host serves (types stripped, condition objects reduced to
    // Node's per-syntax answers, wrapper duals CJS-first) — the two
    // resolvers must answer one file. Cloned per lookup; never cached, so
    // the raw cache stays clean for flagless compiles.
    let subs: NpmStaticWrapperSubstitution[] = [];
    const pkg =
      npmStatic && rawPkg !== null
        ? (() => {
            const clone = JSON.parse(JSON.stringify(rawPkg)) as PkgJson & Record<string, unknown>;
            subs = npmStaticTransformPkgJson(clone, nmPkgDir);
            return clone;
          })()
        : rawPkg;
    if (pkg?.exports !== undefined) {
      const target = resolveExportsTypes(pkg.exports, subpath, conditions);
      if (target !== null) {
        const file = loadTargetInPass(nmPkgDir, target, pass);
        if (file) {
          const answer = withWorkspace(packageAnswer(nmPkgDir, name, file));
          const sub = kind === "import" ? subs.find((x) => x.subpath === subpath && x.cjs === target) : undefined;
          return answer !== null && sub !== undefined
            ? { ...answer, viaWrapper: { wrapper: sub.wrapper, names: sub.names, hasDefault: sub.hasDefault } }
            : answer;
        }
      }
      return null;
    }
    const file = loadPathInPass(nmPkgDir, subpath === "." ? "." : `./${rest}`, pass);
    if (!file) return null;
    // A SUBPATH answered through a nested package.json (the
    // @restart/hooks/useMergedRefs shape): 5.9.3 forms the packageId from
    // THAT package.json — its (usually absent) version, not the root's.
    const subDir = subpath === "." ? null : join(nmPkgDir, rest);
    const answerDir = subDir !== null && isDirectory(subDir) && pkgJsonOf(subDir) ? subDir : nmPkgDir;
    return withWorkspace(packageAnswer(answerDir, name, file));
  };

  const passOnce = (pass: NmPass): BareResolution | null => {
    for (let dir = dirname(resolve(fromFile)); ; ) {
      const nm = join(dir, "node_modules");
      if (isDirectory(nm)) {
        // 1. The package directory.
        const viaPkg = inPackage(join(nm, pkgName), pkgName, pass);
        if (viaPkg) return viaPkg;
        // 2. The specifier as a bare FILE under node_modules.
        for (const ext of extensionsFor(pass, "plain")) {
          const asFile = join(nm, specifier + ext);
          if (isFile(asFile)) {
            return { typesFile: realpathOr(asFile), packageName: pkgName };
          }
        }
        // 3. The mangled @types package (declaration pass only).
        if (pass === "types" && !npmStatic) {
          const typesPkgName = `@types/${mangleScopedName(pkgName)}`;
          const viaTypes = inPackage(join(nm, typesPkgName), typesPkgName, pass);
          if (viaTypes) return viaTypes;
        }
      }
      const parent = dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  };

  return npmStatic ? passOnce("js") : (passOnce("types") ?? passOnce("js"));
}

/** Resolves a `/// <reference types="name" />`-style TYPE DIRECTIVE the way
 * ts.resolveTypeReferenceDirective does with typeRoots emptied (the
 * secondary lookup only): walking up from the anchor file, per directory
 * node_modules/<name> then node_modules/@types/<name>, each via package.json
 * types/typings then index.d.ts. Returns the realpath'd file or null. */
export function resolveTypeDirective(name: string, fromFile: string): string | null {
  const tryPkg = (base: string): string | null => {
    const pkg = pkgJsonOf(base);
    for (const field of [pkg?.types, pkg?.typings]) {
      if (typeof field === "string" && field !== "") {
        const target = join(base, field);
        if (isFile(target)) return target;
      }
    }
    const asFile = base + ".d.ts";
    if (isFile(asFile)) return asFile;
    const idx = join(base, "index.d.ts");
    return isFile(idx) ? idx : null;
  };
  for (let dir = dirname(resolve(fromFile)); ; ) {
    const nm = join(dir, "node_modules");
    if (isDirectory(nm)) {
      const viaSelf = tryPkg(join(nm, name));
      if (viaSelf) return realpathOr(viaSelf);
      const viaTypes = tryPkg(join(nm, "@types", mangleScopedName(name)));
      if (viaTypes) return realpathOr(viaTypes);
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
