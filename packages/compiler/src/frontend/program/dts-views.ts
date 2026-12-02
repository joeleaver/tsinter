/* The declaration views of --npm-static packages (npm-static.ts): which shipped
 * .d.ts a load registers for each opted-in package and subpath. */

import { packagePrefixOf, resolveBareModule } from "../resolve.js";
import {
  dtsMirrorPathOf,
  isNpmStaticPackage,
  npmStaticDtsViews,
  registerNpmStaticDtsView,
  setNpmStaticDtsViewRefusal,
} from "../npm-static.js";
import { isJsSourceFileName } from "../shared.js";
import { currentWorld } from "../world/source-world.js";

/** Registers an opted-in package's declared-surface view (npm-static.ts,
 * SEMANTICS.md S133) when the ordinary types-first resolution of its bare
 * specifier from the entry lands on a declaration file of the package's
 * own (or of its @types twin): the program then types against those
 * declarations while the package's JS compiles. No view (a JS-only
 * package) keeps the inferred surface. */
export function registerDtsView(entryPath: string, pkg: string, specifier: string = pkg): void {
  const declared = resolveBareModule(entryPath, specifier, "declared");
  if (declared === null || !/\.d\.(ts|mts|cts)$/.test(declared.typesFile)) return;
  const typesEntry = declared.typesFile.split("\\").join("/");
  // The types root: the directory of the package (or @types twin) the
  // entry lives in — the innermost node_modules/<name> (or workspace dir).
  let typesRoot: string | null = null;
  const nm = typesEntry.lastIndexOf("/node_modules/");
  if (nm >= 0) {
    const rest = typesEntry.slice(nm + "/node_modules/".length).split("/");
    const depth = rest[0]!.startsWith("@") ? 2 : 1;
    typesRoot = typesEntry.slice(0, nm + "/node_modules/".length) + rest.slice(0, depth).join("/");
  } else if (declared.workspaceDir !== undefined) {
    typesRoot = declared.workspaceDir.split("\\").join("/");
  }
  if (typesRoot === null || !typesEntry.startsWith(`${typesRoot}/`)) return;
  const jsEntries: string[] = [];
  for (const kind of ["import", "require"] as const) {
    const js = resolveBareModule(entryPath, specifier, undefined, kind);
    if (js !== null && isJsSourceFileName(js.typesFile) && !jsEntries.includes(js.typesFile)) jsEntries.push(js.typesFile);
  }
  // A DUAL package whose import and require syntaxes load different
  // implementations: one declared surface cannot name both, so it keeps
  // the inferred surface (each syntax types against its own file).
  // (registerDtsViewsFromGraph serves a dual package whose program uses
  // one syntax, from the program's own import sites.)
  if (jsEntries.length !== 1) return;
  registerNpmStaticDtsView({ pkg, specifier, typesRoot, typesEntry, mirrorEntry: dtsMirrorPathOf(typesRoot, typesEntry), jsEntries });
}

/** The declared surface an opted-in package's bare specifier gets when
 * resolved from `fromFile` with `kind`'s JS entry only (null when it
 * resolves to no declaration file of the package's own, or to no JS). */
function dtsViewFrom(fromFile: string, pkg: string, kind: "import" | "require"): { typesRoot: string; typesEntry: string; js: string } | null {
  // The declarations of the syntax being viewed: a per-syntax types entry
  // (`require: { types: ".d.cts" }`) types a require view.
  const declared = resolveBareModule(fromFile, pkg, "declared", kind);
  if (declared === null || !/\.d\.(ts|mts|cts)$/.test(declared.typesFile)) return null;
  const typesEntry = declared.typesFile.split("\\").join("/");
  let typesRoot: string | null = null;
  const nm = typesEntry.lastIndexOf("/node_modules/");
  if (nm >= 0) {
    const rest = typesEntry.slice(nm + "/node_modules/".length).split("/");
    const depth = rest[0]!.startsWith("@") ? 2 : 1;
    typesRoot = typesEntry.slice(0, nm + "/node_modules/".length) + rest.slice(0, depth).join("/");
  } else if (declared.workspaceDir !== undefined) {
    typesRoot = declared.workspaceDir.split("\\").join("/");
  }
  if (typesRoot === null || !typesEntry.startsWith(`${typesRoot}/`)) return null;
  const js = resolveBareModule(fromFile, pkg, undefined, kind);
  if (js === null || !isJsSourceFileName(js.typesFile)) return null;
  return { typesRoot, typesEntry, js: js.typesFile };
}

/** SEMANTICS.md S133 (j): the declared-surface view of an opted-in package
 * the ENTRY could not give one — a DUAL package (its import and require
 * syntaxes load different files), or one only a non-entry file of the graph
 * resolves (a workspace package's own dependency) — from the program's own
 * import sites (the pre-load source-graph scan):
 *   - every site uses ONE syntax: the view types against the declarations
 *     and compiles the JS Node loads for that syntax;
 *   - both syntaxes appear: no view (one declared surface cannot type two
 *     implementations), and the fallback note says so;
 *   - the sites resolve to DIFFERENT copies of the package (different types
 *     roots or JS files): no view, and the note names the copies. */
export function registerDtsViewsFromGraph(bareSites: ReadonlyMap<string, readonly { file: string; kind: "import" | "require"; typeOnly: boolean }[]>): void {
  for (const [spec, allSites] of bareSites) {
    // Bare specifiers and SUBPATHS (S133 (f): `drizzle-orm/pg-core`) alike.
    const pkg = packagePrefixOf(spec);
    if (!isNpmStaticPackage(pkg) || npmStaticDtsViews().has(spec)) continue;
    // Type-only uses load no JS: the sites that do decide; a package only
    // named in types takes its import side's declarations.
    const runtime = allSites.filter((s) => !s.typeOnly);
    const sites = runtime.length > 0 ? runtime : allSites.slice(0, 1).map((s) => ({ ...s, kind: "import" as const }));
    const views = sites.map((s) => dtsViewFrom(s.file, spec, s.kind));
    if (views.some((v) => v === null)) continue; // no declarations: the inferred surface, as before
    // Different package copies, or one copy loading different files per
    // syntax (a dual package reached by both import and require): one
    // declared surface cannot type them. One copy whose sites all load the
    // SAME file (a non-dual package reached by both syntaxes) keeps its view.
    const roots = new Set(views.map((v) => v!.typesRoot));
    if (roots.size > 1) {
      setNpmStaticDtsViewRefusal(pkg, `its importers resolve to different copies of it (${[...roots].join(", ")})`);
      continue;
    }
    const distinct = new Map<string, { typesRoot: string; typesEntry: string; js: string }>();
    for (const v of views) distinct.set(`${v!.typesEntry}\u0000${v!.js}`, v!);
    if (distinct.size > 1) {
      setNpmStaticDtsViewRefusal(pkg, "the program loads it with both import and require, which this dual package answers with two different implementations (one declared surface cannot type both)");
      continue;
    }
    const v = [...distinct.values()][0]!;
    registerNpmStaticDtsView({ pkg, specifier: spec, typesRoot: v.typesRoot, typesEntry: v.typesEntry, mirrorEntry: dtsMirrorPathOf(v.typesRoot, v.typesEntry), jsEntries: [v.js] });
  }
}

/** Registers a declared-surface view for each SUBPATH of an opted-in
 * package the program's source graph names (SEMANTICS.md S133 (f); rea
 * step 10: `import { type Many } from "stream-chain/defs.js"`): the view
 * hides the package's real declaration files, so without a view of its
 * own a subpath import lands on the JS and types against inference (a
 * declared-only interface does not exist there). The specifiers come from
 * the pre-load source-graph scan (scanDevGraph — every specifier a reached
 * program file spells, type-only imports included), each resolved from
 * the file naming it exactly as the bare specifier is (registerDtsView:
 * the declared side and the JS side by the real resolvers). Only subpaths
 * the program names join the program: a file of the package Node never
 * loads (and the declarations' own internal imports) brings no JS in. */
export function registerDtsSubpathViews(bareSpecs: ReadonlyMap<string, string>): void {
  for (const [spec, fromFile] of bareSpecs) {
    const pkg = packagePrefixOf(spec);
    if (pkg === spec || !isNpmStaticPackage(pkg)) continue;
    registerDtsView(fromFile, pkg, spec);
  }
}

/** SEMANTICS.md S133 (m): a viewed package's declarations that import
 * another opted-in package (@clack/prompts' `index.d.mts` naming
 * @clack/core's types) type against that package's DECLARATIONS too: under
 * its inferred surface the type-only names the declarations import do not
 * exist, and the program fails to typecheck. The dependency gets a view of
 * its own, resolved from the declaring package's location (its copy), when
 * the declaring package's JavaScript imports it as well, so Node loads it;
 * a reference only the types make brings no JS in. To a fixpoint (a chain
 * of packages). When the declaring packages (or the program's own import
 * sites) resolve the dependency to DIFFERENT copies, no view is registered
 * and the note names the copies, as registerDtsViewsFromGraph does. */
export function registerDtsViewsFromDeclarations(bareSites: ReadonlyMap<string, readonly { file: string; kind: "import" | "require"; typeOnly: boolean }[]>): void {
  const BARE = /\b(?:from\s*|import\s*\(\s*|import\s+|require\s*\(\s*)["']([^"'./][^"']*)["']/g;
  const specsOf = (file: string): Set<string> => {
    const out = new Set<string>();
    let text: string;
    const world = currentWorld();
    try {
      text = world.readText(file);
    } catch {
      return out;
    }
    for (const m of text.matchAll(BARE)) if (!m[1]!.startsWith("node:")) out.add(m[1]!);
    return out;
  };
  const seen = new Set<string>();
  const refused = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    // The candidates this round: dependency specifier → the declaring
    // packages' entries that import it (types and JS both).
    const from = new Map<string, string[]>();
    for (const view of [...npmStaticDtsViews().values()]) {
      if (seen.has(view.specifier)) continue;
      seen.add(view.specifier);
      const runtime = new Set<string>();
      for (const js of view.jsEntries) for (const s of specsOf(js)) runtime.add(s);
      for (const spec of specsOf(view.typesEntry)) {
        const pkg = packagePrefixOf(spec);
        if (pkg === view.pkg || !isNpmStaticPackage(pkg) || npmStaticDtsViews().has(spec) || !runtime.has(spec) || refused.has(spec)) continue;
        from.set(spec, [...(from.get(spec) ?? []), view.typesEntry]);
      }
    }
    for (const [spec, files] of from) {
      const pkg = packagePrefixOf(spec);
      const sites = [...files, ...(bareSites.get(spec) ?? []).filter((s) => !s.typeOnly).map((s) => s.file)];
      const roots = new Set(sites.map((f) => dtsViewFrom(f, pkg, "import")?.typesRoot).filter((r): r is string => r !== undefined));
      if (roots.size > 1) {
        refused.add(spec);
        setNpmStaticDtsViewRefusal(pkg, `its importers resolve to different copies of it (${[...roots].join(", ")})`);
        continue;
      }
      registerDtsView(files[0]!, pkg, spec);
      if (npmStaticDtsViews().has(spec)) changed = true;
    }
  }
}
