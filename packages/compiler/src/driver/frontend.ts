/* The frontend pipeline every entry point runs, with the --npm-static reloads. */

import { entryLoadDiag } from "../diagnostics/registry/process.js";
import { type ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { entryConstantExports, entryFunctionExports, type EntryExportInfo } from "../frontend/lib-exports.js";
import { entryContractFacts, type ContractFacts } from "../frontend/lib-contract.js";
import type { SrcLoc } from "../ir/nodes.js";
import {
  npmStaticDtsViewRefusalOf,
  npmStaticHasDtsView,
  npmStaticOffenders,
  npmStaticPackageOfPath,
} from "../frontend/npm-static.js";
import { EntryLoadError, checkPreflight, clearImportEdgeMemo, loadProgram } from "../frontend/program.js";
import { lowerToIr } from "../frontend/lowering/lower-entry.js";
import { type LowerOptions, type LowerResult } from "../frontend/lowering/lower-api.js";
import type { NpmStaticStatus } from "../coverage/report.js";
import { SourceWorld } from "../frontend/world/source-world.js";
import { detectAutoPackages, byEvaluationOrder } from "./auto-packages.js";
import { diagKey, sc0001Keys, packagesNamedByDiag } from "./npm-attribution.js";

/* ── the frontend, one pipeline shape ───────────────────────────────────
 * Load → preflight → lowering all ride the ONE tsgo program (program.ts +
 * lowering/ over the ts7 adapter) — the native TypeScript compiler is the
 * only frontend since the phase-4 flip retired the 5.9.3 pipeline
 * (typescript@5.9.3 survives solely as the sanctioned islands:
 * npm/module-specifiers.ts's parse scan and lower-comptime's
 * transpileModule). Everything after lowering is IR-world, so analyze() and compile() consume this one
 * Frontend shape. */
interface Frontend {
  preflight: ScrDiagnostic[];
  /** The entry source file's text (emitModule's header comment input). */
  entryText: () => string;
  /** Library mode's resolution input: the entry file's exported function
   * declarations (call before dispose — it reads the ts7 AST). */
  entryExports: () => Map<string, EntryExportInfo>;
  /** Library mode (WasmGC): the entry's constant exports (lib-exports.ts). */
  entryConstantExports: () => Map<string, number | string | boolean>;
  /** The contract sidecar's projection input: the entry file's exported
   * function signatures and convention consts, plus the whole graph's
   * exported type declarations, in declaration order (call before
   * dispose — it reads the ts7 AST). */
  entryContract: () => ContractFacts;
  sourceTexts: () => Map<string, string>;
  lower: (opts: LowerOptions) => LowerResult;
  /** --npm-static: each requested (or auto-detected) package's outcome —
   * compiled statically, or fallen back with the first refusal reason. */
  npmStatic: NpmStaticStatus[];
  /** Library mode only (empty otherwise): each judged npm package's first
   * import site, the anchor for the SC4020 static-or-refuse teaching. */
  npmImportSites: ReadonlyMap<string, SrcLoc>;
  /** Releases the frontend's resources (the spawned tsgo server). Call
   * exactly once, after the last lower(). */
  dispose: () => void;
}

/** The one frontend, three npm postures: `undefined`/explicit package
 * lists and `"auto"` are the executable lane's (--npm-static; fallback =
 * island). `"lib"` is library mode's mandatory auto twin — the same
 * eligibility bar and the same opt-in machinery, but every fallback
 * status the shared loops record becomes compileLibrary's SC4020
 * static-or-refuse teaching, and the detection closes over the opted-in
 * packages' own bare edges (no island exists to serve a dep from). */
/** runFrontend, with an entry the checker's program does not contain
 * answered as the SC0005 gate instead of a thrown error. */
export function frontendOrGate(entryPath: string, npmStatic?: readonly string[] | "auto" | "lib", wasmGc = false): Frontend | ScrDiagnostic {
  const world = new SourceWorld();
  try {
    return runFrontend(entryPath, npmStatic, wasmGc, world);
  } catch (e) {
    if (!(e instanceof EntryLoadError)) throw e;
    return entryLoadDiag(entryPath, world.exists(entryPath));
  }
}

/** One compile's frontend, in its own source world (frontend/world/): the
 * loads run inside it, and every method of the returned Frontend enters it
 * again, so the lowering reads the same world the loads did. */
export function runFrontend(
  entryPath: string,
  npmStatic?: readonly string[] | "auto" | "lib",
  wasmGc = false,
  world: SourceWorld = new SourceWorld(),
): Frontend {
  return world.run(() => {
    try {
      return enteredFrontend(world, runFrontendLoads(entryPath, npmStatic, wasmGc));
    } finally {
      // The reloads are over: the memo's file texts need not outlive them.
      clearImportEdgeMemo();
    }
  });
}

/** `fe` with every function-valued member running inside `world`, so a
 * member added to Frontend later is entered too, never called outside the
 * compile's world. Plain data members are copied as they are. */
function enteredFrontend(world: SourceWorld, fe: Frontend): Frontend {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fe)) {
    out[key] =
      typeof value === "function"
        ? (...args: unknown[]): unknown => world.run(() => (value as (...a: unknown[]) => unknown).apply(fe, args))
        : value;
  }
  return out as unknown as Frontend;
}

/** `wasmGc`: the build targets the WasmGC lanes, where no island engine
 * exists (a package left out of --npm-static is a build-time refusal, never
 * a working --dynamic fallback). Auto's transitive pass and its minified
 * exemption (SEMANTICS.md S133 (m)) apply there only. */
function runFrontendLoads(entryPath: string, npmStatic?: readonly string[] | "auto" | "lib", wasmGc = false): Frontend {
  const statuses: NpmStaticStatus[] = [];
  const npmSites = new Map<string, SrcLoc>();
  const judged = new Set<string>();
  let requested: string[] = [];
  // The base program's own type errors (SC0001 keys, no package opted in):
  // the scout's, or loaded once if the solo probes need it.
  let baseSC0001: Set<string> | null = null;
  if (npmStatic === "auto" || npmStatic === "lib") {
    const scout = loadProgram(entryPath);
    try {
      baseSC0001 = sc0001Keys(checkPreflight(scout, wasmGc));
      requested =
        npmStatic === "lib"
          ? detectAutoPackages(scout, statuses, "lib", judged, npmSites)
          : detectAutoPackages(scout, statuses, "auto", judged, undefined, wasmGc);
    } finally {
      scout.dispose();
    }
  } else if (npmStatic !== undefined) {
    requested = [...new Set(npmStatic)];
  }

  // The all-or-nothing fallback loop: a preflight diagnostic ANCHORED in
  // an opted-in package's files (an unsupported require form, a builtin
  // fence) — or an offender the resolution itself reported — drops that
  // package from the set and the whole frontend reloads without it, so
  // its import takes the ordinary island path. Static compilation of a
  // package must never turn a working --dynamic build into a build
  // failure.
  //
  // CONSUMER-anchored attribution (the second source): an opted-in
  // package whose inferred export surface breaks the typecheck reports at
  // its IMPORT SITES — errors in program files no path-shaped attribution
  // reaches, but whose MESSAGES name the package ("Module '"pkg"' has no
  // exported member", "typeof import("…/pkg/dist/index")"). Bundle-shaped
  // dists carry surfaces inference can only partly reach (type-only
  // re-exports have no JS value to chase), and the ratified behavior is
  // graceful PER-PACKAGE degradation: the named package drops to the
  // island with a note, never a failed gate. Explicit opt-ins degrade
  // exactly like auto's — "the user asked for these packages" buys the
  // attempt, not a broken build.
  let load = loadProgram(entryPath, { npmStatic: requested });
  let preflight = checkPreflight(load, wasmGc);
  // Library mode's fixpoint: the opted-in packages' files joined the
  // program just now, and THEIR bare edges (import statements and
  // top-level requires) name packages the scout could not see. Judge each
  // by the same bar — eligible ones join the set and the frontend
  // reloads; ineligible ones record the fallback status compileLibrary
  // refuses on. Bounded by the dependency count (every iteration settles
  // at least one new package for good).
  if (npmStatic === "lib") {
    for (;;) {
      const grown = detectAutoPackages(load, statuses, "lib", judged, npmSites);
      if (grown.length === 0) break;
      requested = [...requested, ...grown];
      load.dispose();
      load = loadProgram(entryPath, { npmStatic: requested });
      preflight = checkPreflight(load, wasmGc);
    }
  }
  // Auto's transitive pass (SEMANTICS.md S133 (m)): a package an opted-in
  // package's JavaScript imports (@clack/prompts importing @clack/core) is
  // judged by auto's own bar and joins when eligible, so the importer's
  // declarations type against it and its JS compiles with the importer's.
  // Bounded like the library fixpoint above.
  if (npmStatic === "auto" && wasmGc) {
    let grewAny = false;
    for (;;) {
      const grown = detectAutoPackages(load, statuses, "deps", judged, undefined, true);
      if (grown.length === 0) break;
      grewAny = true;
      requested = [...requested, ...grown];
      load.dispose();
      load = loadProgram(entryPath, { npmStatic: requested });
      preflight = checkPreflight(load, wasmGc);
    }
    // The opt-in list in Node's evaluation order (each package's first
    // module in the loaded program's module order: dependencies first, a
    // diamond's shared dependency before both importers): a deterministic
    // order, though the build no longer depends on it (GH #237).
    if (grewAny) {
      const ordered = byEvaluationOrder(requested, load);
      if (ordered.some((pk, i) => pk !== requested[i])) {
        requested = ordered;
        load.dispose();
        load = loadProgram(entryPath, { npmStatic: requested });
        preflight = checkPreflight(load, wasmGc);
      }
    }
  }
  const effective = new Set(requested);
  while (effective.size > 0) {
    const reasons = new Map<string, string>(npmStaticOffenders());
    for (const d of preflight) {
      const pkg = npmStaticPackageOfPath(d.loc.file);
      if (pkg !== null && !reasons.has(pkg)) reasons.set(pkg, `${d.code}: ${d.message}`);
    }
    if (![...reasons.keys()].some((p) => effective.has(p))) {
      const named = new Map<string, number>();
      for (const d of preflight) {
        if (d.code !== "SC0001") continue;
        for (const pkg of packagesNamedByDiag(d.message, effective)) {
          named.set(pkg, (named.get(pkg) ?? 0) + 1);
        }
      }
      for (const [pkg, count] of named) {
        const viewRefusal = npmStaticDtsViewRefusalOf(pkg);
        reasons.set(
          pkg,
          `${viewRefusal !== undefined ? `no declared-surface view: ${viewRefusal}; ` : ""}its inferred export surface breaks ${count} import site${count === 1 ? "" : "s"} in program files${npmStatic === "lib" ? "" : " — the package serves from the island instead"} (bundler-emitted surfaces type only as far as inference reaches)`,
        );
      }
    }
    const dropping = [...reasons.keys()].filter((p) => effective.has(p));
    if (dropping.length === 0) break;
    for (const p of dropping) {
      effective.delete(p);
      statuses.push({ package: p, status: "fallback", detail: reasons.get(p)! });
    }
    load.dispose();
    load = loadProgram(entryPath, { npmStatic: effective });
    preflight = checkPreflight(load, wasmGc);
  }
  // The last resort, ALL modes: an opt-in can change the PROGRAM's OWN
  // typecheck through errors that name no package at all (the inferred
  // surface replaces the shipped .d.ts — the commander name()/description()
  // chaining shape, or a .d.ts type-GUARD an inferred JS function cannot
  // reproduce, so every catch-clause narrowing site reports "'err' is of
  // type 'unknown'"). Those SC0001s anchor in USER files no offender or
  // message attribution reaches, so each remaining package is probed
  // ALONE-dropped (n is the opt-in count — a handful of extra analysis
  // loads); culprits whose removal clears the errors fall back with a
  // note, and if no subset typechecks, everything drops. Explicit opt-ins
  // degrade the same way — the ratified stance for bundle-shaped dists is
  // graceful per-package degradation, never a failed gate the user cannot
  // act on (the note carries the why).
  // A package with a declared-surface view (SEMANTICS.md S133) types the
  // program against its shipped declarations, exactly as the project's own
  // tsc does: a program error against them is the program's own, never a
  // reason to drop the package (the island would type it the same way).
  //
  // Attribution is measured against the BASE program (no package opted
  // in; the scout's load when there was one): a type error the base has
  // too is the program's own, so it neither drops a package nor needs a
  // probe. A probe drops its package only for SC0001s the base lacks, and
  // when every remaining SC0001 is the base's, nothing is attributable and
  // no probe runs (each probe is a full load).
  const inferredOnly = [...effective].filter((p) => !npmStaticHasDtsView(p));
  const beyondBase = (diags: readonly ScrDiagnostic[], base: ReadonlySet<string>): ScrDiagnostic[] =>
    diags.filter((d) => d.code === "SC0001" && !base.has(diagKey(d)));
  if (inferredOnly.length > 0 && preflight.some((d) => d.code === "SC0001") && baseSC0001 === null) {
    const baseLoad = loadProgram(entryPath, { npmStatic: [] });
    try {
      baseSC0001 = sc0001Keys(checkPreflight(baseLoad, wasmGc));
    } finally {
      baseLoad.dispose();
    }
  }
  const base = baseSC0001 ?? new Set<string>();
  if (inferredOnly.length > 0 && beyondBase(preflight, base).length > 0) {
    const dropWithNote = (p: string): void => {
      effective.delete(p);
      // A package that ships declarations but got no declared-surface view
      // says why (SEMANTICS.md S133 (j)).
      const viewRefusal = npmStaticDtsViewRefusalOf(p);
      statuses.push({
        package: p,
        status: "fallback",
        detail: viewRefusal !== undefined
          ? `no declared-surface view: ${viewRefusal}${npmStatic === "auto" || npmStatic === "lib" ? "" : " — the package serves from the island instead"}`
          : npmStatic === "auto"
            ? "auto: the program does not typecheck against its inferred surface"
            : npmStatic === "lib"
              ? "the program does not typecheck against its inferred surface (type-only declarations and .d.ts type guards have no JS value inference can chase)"
              : "the program does not typecheck against its inferred surface (type-only declarations and .d.ts type guards have no JS value inference can chase) — the package serves from the island instead",
      });
    };
    // Attribute per package by probing each SOLO (culprits are almost
    // always independent — each package's inferred surface breaks its own
    // import sites), then reload with the survivors; interaction effects
    // that still fail drop everything left.
    const newErrorsOf = (pkgs: string[]): number => {
      const probe = loadProgram(entryPath, { npmStatic: pkgs });
      const n = beyondBase(checkPreflight(probe, wasmGc), base).length;
      probe.dispose();
      return n;
    };
    for (const p of inferredOnly) {
      if (newErrorsOf([p]) > 0) dropWithNote(p);
    }
    load.dispose();
    load = loadProgram(entryPath, { npmStatic: effective });
    preflight = checkPreflight(load, wasmGc);
    const left = inferredOnly.filter((p) => effective.has(p));
    if (beyondBase(preflight, base).length > 0 && left.length > 0) {
      for (const p of left) dropWithNote(p);
      load.dispose();
      load = loadProgram(entryPath, { npmStatic: effective });
      preflight = checkPreflight(load, wasmGc);
    }
  }
  for (const p of requested) {
    if (effective.has(p)) statuses.push({ package: p, status: "static" });
  }

  const finalLoad = load;
  return {
    preflight,
    entryText: () => finalLoad.entry.text,
    entryExports: () => entryFunctionExports(finalLoad.entry),
    entryConstantExports: () => entryConstantExports(finalLoad.entry, finalLoad.program.getTypeChecker()),
    // The contract scans the PROGRAM's source files, not the runtime
    // module order: a type-only module (nothing but exported types) has no
    // runtime edge and never joins moduleOrder, yet its declarations are
    // contract surface. Declaration files (default libs, @types) stay out,
    // and so do statically-compiled npm packages' files: their .d.ts is
    // dropped by construction (inference types the bodies), so no npm
    // declaration can name a wire-contract type — the contract vocabulary
    // is authored program surface only, and a workspace-linked package's
    // shipped .ts must not smuggle same-name declarations into the type
    // table.
    entryContract: () =>
      entryContractFacts(
        finalLoad.entry,
        finalLoad.program.getSourceFiles().filter((sf) => !sf.isDeclarationFile && npmStaticPackageOfPath(sf.fileName) === null),
      ),
    // Runtime evaluation order first, then any type-only program modules
    // (no runtime edge, so absent from moduleOrder — but they are contract
    // surface now, and the library identity hashes cover the WHOLE module
    // graph; the Map dedups by fileName). Statically-compiled npm modules
    // are in moduleOrder like any program module, so their bytes join the
    // library identity hashes (source_hash/build_id) — compiled code is
    // identity, whatever directory it came from.
    sourceTexts: () =>
      new Map<string, string>(
        [finalLoad.entry, ...finalLoad.moduleOrder, ...finalLoad.program.getSourceFiles().filter((sf) => !sf.isDeclarationFile)].map(
          (sf) => [sf.fileName, sf.text],
        ),
      ),
    lower: (opts) => lowerToIr(finalLoad.program, finalLoad.entry, finalLoad.moduleOrder, { ...opts, startupCrash: finalLoad.startupCrash ?? null }),
    npmStatic: statuses,
    npmImportSites: npmSites,
    dispose: finalLoad.dispose,
  };
}
