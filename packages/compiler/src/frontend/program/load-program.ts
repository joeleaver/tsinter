/* The program load: the tsgo host with its fs shadows, the root files, the
 * lowering program and its project and per-package worlds. */

import { dirname, resolve } from "node:path";
import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import {
  isNodeModulesPath,
  projectDtsRuntimeSibling,
  projectPkgJsonShadow,
  resolveBareModule,
  setProjectRealm,
} from "../resolve.js";
import {
  adoptedOptionsFor,
  CHECK_ONLY_RELAXED,
  effectiveOption,
  nearestTsconfig,
  SURFACE_LIB,
  SURFACE_TYPES,
  optionSetKey,
  setPackageOptions,
  type AdoptedOptions,
} from "../package-options.js";
import { scanDevGraph, type DevGraphConflict } from "../dev-graph.js";
import { installDtsBridge } from "../dts-bridge.js";
import {
  npmStaticActive,
  npmStaticDtsPaths,
  npmStaticDtsRoots,
  npmStaticFsShadow,
  setNpmStaticPackages,
} from "../npm-static.js";
import { provenancePaths } from "../provenance-registry.js";
import {
  ADOPTED_OPTIONS,
  ambientDtsPath,
  clearWorkspacePackages,
  fallbackDtsPath,
  fetchInitDtsPath,
  libIncludesDom,
  overridesDtsPath,
  registerWorkspacePackage,
} from "../shared.js";
import {
  BASE_OPTIONS,
  FORCED_OPTIONS,
  readAdoptedOptions7,
  adoptProjectConfig7,
  syntheticDefaultsByProgram,
  resolveNodeTypes7,
} from "./project-config.js";
import { type CheckWorld, type LoadResult, EntryLoadError } from "./load-result.js";
import {
  registerDtsView,
  registerDtsViewsFromGraph,
  registerDtsSubpathViews,
  registerDtsViewsFromDeclarations,
} from "./dts-views.js";

/** SC1010 at every import site of a dev-runner specifier the checker's one
 * resolution per specifier cannot express (dev-graph.ts conflicts). */
function devConflictDiags(conflicts: readonly DevGraphConflict[]): ScrDiagnostic[] {
  const out: ScrDiagnostic[] = [];
  const show = (a: string | null): string => (a === null ? "nothing" : a === "node" ? "Node's own resolution" : a);
  for (const c of conflicts) {
    const answers = [...new Set(c.sites.map((s) => show(s.answer)))];
    const feature =
      `the '${c.spec}' import (its importers resolve it to different modules — ${answers.join(", ")} — ` +
      `through their own tsconfig "paths" or workspace source; the checker takes one module per specifier, SEMANTICS.md S130)`;
    for (const s of c.sites) out.push(unsupportedDiag("SC1010", { file: s.file, start: s.start, end: s.end }, feature));
  }
  return out;
}

/** A check program's `roots` in the order tsc gives them under a tsconfig
 * that lists `listed` (its files, then its include matches; references add no
 * roots). Between overloads declared in several files tsc tries the last
 * file's first, so the included declaration files that tsconfig does not
 * list, which its own tsc never sees, go ahead of the ones it does. */
function rootsInOrderOf(listed: readonly string[], roots: readonly string[], includedDts: readonly string[]): string[] {
  const own = listed.map((f) => resolve(f));
  const unlisted = includedDts.filter((f) => !own.includes(f));
  const known = new Set(roots);
  return [...new Set([...unlisted, ...own.filter((f) => known.has(f)), ...roots])];
}

export function loadProgram7(host: ts.Ts7Host, entryPath: string): LoadResult & { disposeAll: () => void } {
  const config = adoptProjectConfig7(host, entryPath);
  const nodeTypes = config.configFile ? resolveNodeTypes7(entryPath) : null;
  // skipLibCheck is FORCED with @types/node in the program: checking a
  // third-party lib's internals against OUR lib choice (es2025, no dyn) is
  // not scriptc's fence and drowns real diagnostics in hundreds of
  // .d.ts-internal errors. Fence discipline never depended on it: the
  // lowerer checks provenance and forms at every use site.
  let options: ts.Ts7CompilerOptions = nodeTypes ? { ...config.options, skipLibCheck: true } : { ...config.options };
  // The project's non-ES libs (S130) join the es2025 floor only beside
  // @types/node, which is written to coexist with them; scriptc's own
  // fallback declarations (console, process, URL, ...) redeclare what
  // lib.dom declares, so without @types/node the project's DOM names stay
  // undeclared and their uses fail the type check by name.
  const projectLibs = config.projectLibs ?? [];
  if (nodeTypes && projectLibs.length > 0) options.lib = [...(options.lib ?? []), ...projectLibs];
  // --npm-static: opted-in packages' shipped JS must be TYPE-INCLUDED (not
  // just resolved) — without maxNodeModuleJsDepth, node_modules JS types as
  // an implicit-any module (TS7016) and nothing infers. Only flagged
  // compiles pay this; flagless builds keep the exact historical options.
  // The depth must reach every module an opted-in package's own import
  // graph evaluates: drizzle's pg-core/columns/date.common.js sits five
  // relative imports below the package entry, and a shallower limit left it
  // out of the program (its classes then "not declared") while Node loads
  // it. Non-opted packages' JS still serves as the any-surface stub.
  if (npmStaticActive()) options.maxNodeModuleJsDepth = 32;
  // --provenance-sources: the registered entries become tsconfig "paths"
  // so tsgo's OWN resolution of the bare specifiers lands on the same
  // source files the preflight resolver answers — the checker types the
  // driver against the package's real TypeScript, not its shipped .d.ts.
  const paths = provenancePaths();
  // Dev-runner resolution (SEMANTICS.md S130): every specifier the source
  // graph resolves through a tsconfig "paths" alias or a workspace
  // package's source twin becomes an exact "paths" entry, so the checker
  // lands on the file preflight answers; a specifier exact entries cannot
  // express refuses by name at its import sites.
  const includedDts = config.includedDts ?? [];
  const dev = scanDevGraph([entryPath, ...includedDts]);
  const configDiags = [...config.diags, ...devConflictDiags(dev.conflicts)];
  if (paths !== null || Object.keys(dev.paths).length > 0) options = { ...options, paths: { ...dev.paths, ...(paths ?? {}) } };
  // The declared-surface views (npm-static.ts, SEMANTICS.md S133): each
  // viewed package's bare specifier — and each SUBPATH of it the source
  // graph names (S133 (f)) — types against its mirrored declarations, and
  // its JS joins as a root.
  registerDtsViewsFromGraph(dev.bareSites);
  registerDtsSubpathViews(dev.bareSpecs);
  registerDtsViewsFromDeclarations(dev.bareSites);
  const dtsPaths = npmStaticDtsPaths();
  if (dtsPaths !== null) options = { ...options, paths: { ...(options.paths ?? {}), ...dtsPaths } };
  // Per-package options (SEMANTICS.md S136): each file is checked under its
  // nearest tsconfig's adopted knobs. The entry's set is the one the
  // program already carries (floor applied); another set anywhere in the
  // source graph makes the project MIXED.
  setPackageOptions((cfg) => readAdoptedOptions7(host, cfg));
  const entrySet: AdoptedOptions = {};
  for (const key of ADOPTED_OPTIONS) {
    const v = (config.options as Record<string, unknown>)[key];
    if (v !== undefined) entrySet[key] = v;
  }
  entrySet[SURFACE_LIB] = [...projectLibs].sort();
  entrySet[SURFACE_TYPES] = [...(config.options.types ?? [])].sort();
  const entryKey = optionSetKey(entrySet);
  // A file under the entry's own tsconfig, or under none, is the entry's
  // set (its floor applied); any other tsconfig answers its own knobs over
  // scriptc's strict base, as its package's tsc would see them.
  const setOf = (file: string): AdoptedOptions => {
    const cfg = nearestTsconfig(file);
    if (cfg === null || cfg === config.configFile) return entrySet;
    // Without @types/node no project lib is adopted (S130), so lib lists
    // cannot tell sets apart.
    if (!nodeTypes) {
      const own = { ...BASE_OPTIONS, ...adoptedOptionsFor(file), [SURFACE_LIB]: entrySet[SURFACE_LIB] } as AdoptedOptions;
      return optionSetKey(own) === entryKey ? entrySet : own;
    }
    const set = { ...BASE_OPTIONS, ...adoptedOptionsFor(file) } as AdoptedOptions;
    return optionSetKey(set) === entryKey ? entrySet : set;
  };
  const configOf = (file: string | undefined): string | null =>
    (file === undefined ? null : nearestTsconfig(file)) ?? config.configFile;
  const files = dev.files.filter((f) => !isNodeModulesPath(f));
  const mixed = files.some((f) => optionSetKey(setOf(f)) !== entryKey);
  let loweringSet: AdoptedOptions = entrySet;
  if (mixed) {
    const relaxed: Record<string, unknown> = { ...options };
    delete relaxed[SURFACE_LIB];
    delete relaxed[SURFACE_TYPES];
    for (const [k, v] of Object.entries(CHECK_ONLY_RELAXED)) {
      if (v === undefined) delete relaxed[k];
      else relaxed[k] = v;
    }
    options = relaxed as ts.Ts7CompilerOptions;
    loweringSet = {};
    for (const key of ADOPTED_OPTIONS) {
      const v = relaxed[key];
      if (v !== undefined) loweringSet[key] = v;
    }
  }
  const coreRoots = [entryPath, ...includedDts, ambientDtsPath(), nodeTypes ?? fallbackDtsPath()];
  // lib.dom's fetch init names, unless an adopted dom lib declares them.
  // A CORE root: preflight's project world (the second-chance program
  // without the overrides) needs them as much as the lowering world does.
  if (!libIncludesDom(options.lib as string[] | undefined)) coreRoots.push(fetchInitDtsPath());
  const lowering: ts.Program[] = [];
  const loweringProgram = (opts: ts.Ts7CompilerOptions): { program: ts.Program; entry: ts.SourceFile } => {
    const made = ts.createProgram([...coreRoots, overridesDtsPath(), ...npmStaticDtsRoots()], opts, host);
    if (config.syntheticDefaults !== undefined) syntheticDefaultsByProgram.set(made, config.syntheticDefaults);
    installDtsBridge(made);
    const entry = made.getSourceFile(entryPath);
    if (!entry) {
      made.dispose();
      throw new EntryLoadError(entryPath);
    }
    lowering.push(made);
    return { program: made, entry };
  };
  const { program, entry } = loweringProgram(options);
  const projectWorlds: ts.Program[] = [];
  const projectWorldOf = (opts: ts.Ts7CompilerOptions): (() => ts.Program) => {
    let world: ts.Program | null = null;
    return () => {
      if (world === null) projectWorlds.push((world = ts.createProgram(coreRoots, opts, host)));
      return world;
    };
  };
  let worlds: CheckWorld[] | null = null;
  const reordered: ts.Program[] = [];
  const typeRoots = [ambientDtsPath(), nodeTypes ?? fallbackDtsPath()];
  // Every check world shares the entry's type surface: its included
  // declaration files and scriptc's lib.dom fetch-init names.
  const buildWorlds = (): CheckWorld[] => {
    // The program's own files, grouped by their set's identity. The common
    // knobs (lib, types, paths, the forced ones) are the lowering
    // program's; only the adopted knobs differ per set.
    const common: Record<string, unknown> = { ...options };
    for (const key of ADOPTED_OPTIONS) delete common[key];
    const groups = new Map<string, { set: AdoptedOptions; files: string[] }>();
    groups.set(entryKey, { set: entrySet, files: [] });
    const keyOfFile = (file: string): string => optionSetKey(setOf(file));
    for (const name of program.getSourceFileNames()) {
      const file = resolve(name);
      if (isNodeModulesPath(file) || typeRoots.includes(file) || file.endsWith(".json")) continue;
      if (file === overridesDtsPath() || file === fetchInitDtsPath()) continue;
      const key = keyOfFile(file);
      let g = groups.get(key);
      if (g === undefined) groups.set(key, (g = { set: setOf(file), files: [] }));
      g.files.push(file);
    }
    const out: CheckWorld[] = [];
    for (const [key, g] of groups) {
      if (g.files.length === 0) continue;
      // skipLibCheck is FORCED beside @types/node (see above), whatever
      // the set says. The set's own lib (beside @types/node, as the
      // entry's) and types list replace the entry's.
      const { [SURFACE_LIB]: setLibs, [SURFACE_TYPES]: setTypes, ...knobs } = g.set;
      const libs = nodeTypes ? (setLibs as string[] | undefined) ?? [] : [];
      const opts = {
        ...common,
        ...knobs,
        lib: [...(FORCED_OPTIONS.lib ?? []), ...libs],
        types: (setTypes as string[] | undefined) ?? [],
        ...(nodeTypes ? { skipLibCheck: true } : {}),
      } as ts.Ts7CompilerOptions;
      const setHasDom = libs.some((l) => /^(lib\.)?dom(\.d\.ts)?$/i.test(l));
      const surface = [...includedDts.filter((f) => !g.files.includes(f)), ...(setHasDom ? [] : [fetchInitDtsPath()])];
      const roots = [...g.files, ...surface, ...typeRoots];
      const world = ts.createProgram(roots, opts, host);
      const isEntry = key === entryKey;
      out.push({
        program: world,
        owns: (file) => {
          if (file === undefined) return isEntry;
          const abs = resolve(file);
          if (isNodeModulesPath(abs) || typeRoots.includes(abs)) return isEntry;
          return keyOfFile(abs) === key;
        },
        inOrderOf: (config) => {
          const ordered = rootsInOrderOf(host.parseConfigFile(config).fileNames, roots, includedDts);
          if (ordered.every((f, i) => f === roots[i])) return null;
          // Beside the first program's config, so only the order differs.
          const again = host.createProgram(ordered, opts, false, dirname(roots[0]!));
          reordered.push(again);
          return again;
        },
      });
    }
    return out;
  };
  // See LoadResult.packageChecks.typedByWrites.
  const typedByWrites = files.every((f) => effectiveOption(setOf(f), "noImplicitAny") === true)
    ? () => {
        const opts: ts.Ts7CompilerOptions = { ...options, noImplicitAny: true };
        return { ...loweringProgram(opts), projectWorld: projectWorldOf(opts) };
      }
    : undefined;
  return {
    program,
    entry,
    moduleOrder: [],
    configDiags,
    liftedConflicts: devConflictDiags(dev.lifted),
    projectWorld: projectWorldOf(options),
    ...(mixed ? { packageChecks: { loweringSet, setOf, configOf, worlds: () => (worlds ??= buildWorlds()), typedByWrites } } : {}),
    disposeAll: () => {
      for (const p of projectWorlds) p.dispose();
      for (const w of worlds ?? []) w.program.dispose();
      for (const p of reordered) p.dispose();
      for (const p of lowering) p.dispose();
      setPackageOptions(null);
    },
  };
}

/** The pipeline surface: ONE tsgo program serves preflight AND the
 * lowering. The caller runs checkPreflight, hands program/entry/
 * moduleOrder straight to lowerToIr, and MUST dispose() when done — the
 * spawned tsgo server must not outlive the compile. */
export function loadProgram(
  entryPath: string,
  opts?: {
    /** --npm-static: package names whose shipped JS compiles as program
     * modules this load (npm-static.ts owns the doctrine). Every load
     * RESETS the module state, so flagless loads always start clean. */
    npmStatic?: Iterable<string>;
  },
): LoadResult & { dispose: () => void } {
  // Absolute from the start: tsgo's world is absolute-path-keyed (the CLI
  // resolves before calling; this covers direct API callers too).
  entryPath = resolve(entryPath);
  setNpmStaticPackages(opts?.npmStatic ?? []);
  // Workspace-package registrations reset per load (same discipline as the
  // npm-static set), then the opted-in names are probed UP FRONT: a
  // workspace-linked opt-in resolves to files whose realpaths carry no
  // node_modules segment, and the tsgo host's fs shadow must already
  // recognize those directories while the PROGRAM is created (hiding the
  // package's declaration twins along its internal relative edges).
  // Non-opted workspace packages register lazily as preflight's own
  // resolver discovers their import edges.
  clearWorkspacePackages();
  for (const pkg of opts?.npmStatic ?? []) {
    const probe = resolveBareModule(entryPath, pkg);
    if (probe?.workspaceDir !== undefined) registerWorkspacePackage(probe.packageName, probe.workspaceDir);
    registerDtsView(entryPath, pkg);
  }
  // Declaration-twin hiding is scoped to the entry's own package realm
  // (see projectDtsRuntimeSibling) — set before the host exists so the
  // program never sees an out-of-realm twin hidden.
  setProjectRealm(entryPath);
  // Two fs shadows compose: --npm-static's per-package hiding, and the
  // always-on project declaration-TWIN hiding (a .d.ts beside runtime JS
  // outside node_modules — the classic typed-JS-library entry — must not exist for
  // the checker, so its resolution lands on the JS Node actually loads;
  // resolve.ts answers the same sibling for scriptc's own edges).
  const npmShadow = npmStaticFsShadow();
  const fsShadow = {
    fileExists: (path: string) => npmShadow?.fileExists?.(path),
    directoryExists: (path: string) => npmShadow?.directoryExists?.(path),
    getAccessibleEntries: (path: string) => npmShadow?.getAccessibleEntries?.(path),
    realpath: (path: string) => npmShadow?.realpath?.(path),
    // Project-scope package.json files (outside every node_modules) serve
    // Node's per-syntax "exports"/"imports" answers (node-conditions.ts):
    // the checker's #alias and self-name resolution then lands on the
    // file Node loads, the same one resolveProjectImport answers. Opted-
    // in --npm-static packages get their own transform from npmShadow.
    readFile: (path: string) => npmShadow?.readFile(path) ?? projectPkgJsonShadow(path),
    hideFile: (path: string) =>
      (npmShadow?.hideFile(path) ?? false) || projectDtsRuntimeSibling(path) !== null,
  };
  const host = new ts.Ts7Host({ cwd: dirname(entryPath), fsShadow });
  let load: ReturnType<typeof loadProgram7>;
  try {
    load = loadProgram7(host, entryPath);
  } catch (e) {
    host.close();
    throw e;
  }
  return {
    ...load,
    dispose: () => {
      load.disposeAll();
      host.close();
    },
  };
}
