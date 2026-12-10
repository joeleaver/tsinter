/* lowerToIr, the lowering's entry point: the narrowing set-up, then
 * the discovery, emit (arm rounds) and coverage-remainder passes, each a
 * fresh Lowerer over the same program. */
import { extrasCoreKeys, extrasGrew, notedExtrasCores } from "./array-extras/live.js";
import { notedKeyedIndex } from "./record-attrs/live.js";
import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { FenceLedger } from "./fence-accounting.js";
import { setUpNarrowing, type NarrowingSetup } from "./narrowing-setup.js";
import { isJsSourceFile } from "../program.js";
import { validateModule } from "../../ir/validate/module.js";
import { appendDynamicImportModules } from "./modules/files.js";
import { validateFfiImports } from "./calls/ffi.js";
import { runArmRounds, type ArmPassFn } from "./arm-rounds.js";
import type { ArmFailures } from "./arm-failures.js";
import { usesClassUnions } from "../../ir/class-unions.js";
import type { LowerResult, LowerOptions } from "./lower-api.js";
import { Lowerer } from "./lowerer.js";

/** Does a --dynamic program carry a JavaScript source: a .js/.cjs/.mjs
 * file of the program, or any file of an npm package it loaded (package
 * code is embedded and runs as JavaScript; `@types` and the TypeScript
 * libraries are declarations of nothing embedded)? */
function programHasJsSource(program: ts.Program, moduleOrder: ts.SourceFile[]): boolean {
  const isJs = (sf: ts.SourceFile): boolean => !sf.isDeclarationFile && isJsSourceFile(sf);
  if (moduleOrder.some(isJs) || program.getSourceFiles().some(isJs)) return true;
  return program.getSourceFiles().some((sf) => {
    const f = sf.fileName.replace(/\\/g, "/");
    return /\/node_modules\//.test(f) && !/\/node_modules\/(@types|typescript|@typescript)\//.test(f) && !/\/lib\.[^/]*\.d\.ts$/.test(f);
  });
}

/** Build lowering runs in two passes over the same ts.Program:
 *
 * 1. DISCOVERY — a worklist computes the set of reachable bodies. Seeds are
 *    the per-file init bodies (module top-level statements always run, in
 *    import order); lowering a body yields IR whose call/closure/new/
 *    virtualCall nodes are the edges that enqueue further bodies. The
 *    pass's IR, diagnostics, and stats are discarded — it exists only to
 *    answer "which bodies does the entry reach?".
 * 2. EMIT — a fresh Lowerer lowers in the HISTORICAL order (per file:
 *    function declarations, then class members; then file inits, %main,
 *    generic instances, lifted lambdas), skipping bodies the discovery
 *    pass did not mark. Keeping the emit order (and lambda/instance
 *    numbering) identical to the pre-reachability compiler means a fully
 *    reachable program emits byte-identical C. An emit pass that
 *    references a body discovery did not mark (an arm round's class view,
 *    lowered only there) re-runs discovery seeded with it and lowers again.
 *
 * `coverage: true` adds a third pass — the REMAINDER — that lowers only
 * the bodies discovery did NOT mark (plus deferred collection diagnostics
 * nothing flushed), reported separately: whole-program analysis without
 * letting unreached code fail builds. */
export function lowerToIr(
  program: ts.Program,
  entry: ts.SourceFile,
  moduleOrder: ts.SourceFile[],
  options: LowerOptions = {},
): LowerResult {
  // Narrowing after calls (narrowing-setup.ts): with the overlay on, every
  // pass below lowers the overlay's program.
  const narrowing = setUpNarrowing(program, options);
  try {
    const r = lowerSetUp(narrowing, entry, moduleOrder, options);
    return narrowing.overlayStats === undefined ? r : { ...r, narrowingOverlay: narrowing.overlayStats };
  } finally {
    narrowing.dispose();
  }
}

function lowerSetUp(narrowing: NarrowingSetup, entry: ts.SourceFile, moduleOrder: ts.SourceFile[], options: LowerOptions): LowerResult {
  const program = narrowing.program;
  const dynamic = options.dynamic ?? false;
  const targetPlatform = options.targetPlatform ?? process.platform;
  const hostFetch = options.hostFetch ?? false;
  const undefSlots = options.undefSlots ?? false;
  // The one dynamic world (units U1a/U1b): on the WasmGC lanes `any`,
  // `unknown` and `object` are one island value in every program,
  // JavaScript sources included (SEMANTICS.md S014's amendments) — except
  // under --dynamic, where a program with a JavaScript source (its own
  // .js/.cjs/.mjs file, or an embedded npm package) keeps the pre-U1
  // checked-dynamic world whole, as on main (S014's U1b amendment): the
  // engine-mode JS paths were never ported to the one world.
  const sharedDynamic = (options.sharedDynamic ?? false) && !(dynamic && programHasJsSource(program, moduleOrder));
  const startupCrash = options.startupCrash ?? null;
  // --dynamic: modules reachable only through dynamic import() of the
  // program's own files join the compiled graph here, ONCE, before any
  // pass constructs (nothing calls their %init at startup — the import()
  // site's namespace builder does, on the engine microtask, Node's
  // evaluation point for them). Inadmissible static cycles inside the
  // added subgraph are minted here and handed to the EMIT pass: the
  // discovery pass's diagnostics are discarded by design, and after this
  // extension of the shared array no later pass re-walks the subgraph.
  const dynamicCycleDiags: ScrDiagnostic[] = [];
  if (dynamic) {
    appendDynamicImportModules(program, moduleOrder, (cycle, reason) => {
      dynamicCycleDiags.push(
        unsupportedDiag("SC1016", { file: entry.fileName, start: 0, end: 0 }, `circular imports (${cycle}; ${reason})`),
      );
    });
  }
  const ffiImports = options.ffiImports ?? [];
  const narrowingFacts = narrowing.facts;
  const validation = new Lowerer(program, entry, moduleOrder, dynamic, {
    targetPlatform,
    hostFetch,
    undefSlots,
    sharedDynamic,
    ffiImports,
  });
  const ffiValidation = validateFfiImports(validation);
  // Discovery must use the same exact-symbol ownership as emit. Otherwise a
  // local function shadowing a configured ambient name is mistaken for FFI
  // while computing reachability, even though emit would correctly lower it
  // as ordinary TypeScript. FFI-free builds reuse the validation lowerer
  // (validation is an immediate no-op there), retaining the historical
  // two-pass construction cost.
  const discovery = (): Lowerer => new Lowerer(program, entry, moduleOrder, dynamic, {
    targetPlatform,
    hostFetch,
    undefSlots,
    sharedDynamic,
    ffiImports,
    ...(ffiImports.length === 0 ? {} : { ffiBindingSymbols: ffiValidation.symbolsByName }),
  });
  const reachRoots = [...(options.libRoots ?? [])];
  let reachable = (ffiImports.length === 0 ? validation : discovery()).discover(reachRoots);
  const armFailures: ArmFailures = new Map();
  const pass: ArmPassFn = (dynArmSites, noSpec, exactSites) => {
    // GH #171 (SEMANTICS.md S122): a program is lowered as main lowered it
    // first. Only if that lowering met a class-union construct (a program
    // main refused) does it lower again with every class-union narrowing a
    // check no fold drops (ordinary unions' narrowings stay pure): whether
    // the emitter checks class unions is known only from the lowered
    // program, and every fold already happened in it.
    let classUnionChecks = false;
    let extrasLive: ReadonlySet<string> = new Set();
    let keyedLive: ReadonlySet<string> = new Set();
    for (;;) {
      const l = new Lowerer(program, entry, moduleOrder, dynamic, {
        reachable,
        classUnionChecks,
        extrasLive,
        keyedLive,
        narrowingFacts,
        narrowingMarks: narrowing.marks,
        targetPlatform,
        hostFetch,
        undefSlots,
        sharedDynamic,
        startupCrash,
        ffiImports,
        ffiBindingSymbols: ffiValidation.symbolsByName,
        dynArmSites,
        noSpec,
        exactSites,
        armFailures,
      });
      for (const d of dynamicCycleDiags) l.pushDiag(d);
      for (const d of ffiValidation.diagnostics) l.pushDiag(d);
      const r = l.run();
      // The pass referenced a body discovery never reached: discovery
      // lowers with no arm, so a class instance stored into an armed slot
      // reaches its members only through the slot's class view (S125
      // amendment (K)). Those bodies join the reachable set, from a fresh
      // discovery seeded with them, and the pass lowers again.
      if (l.missedEdges.size > 0) {
        reachRoots.push(...l.missedEdges);
        reachable = discovery().discover(reachRoots);
        continue;
      }
      // The emitter's test (usesClassUnions) over every function, which
      // holds the reachable ones it asks about: a program it checks is
      // always one lowered for it.
      const lowered = r.module;
      if (!classUnionChecks && undefSlots && lowered !== null && usesClassUnions(lowered, () => new Set(lowered.functions.map((f) => f.name)))) {
        classUnionChecks = true;
        continue;
      }
      // A core given named members that this pass's printers and key
      // lists did not know (array-extras/live.ts): lower again with it.
      if (sharedDynamic === true) {
        const found = new Set([...(lowered !== null ? extrasCoreKeys(lowered) : []), ...notedExtrasCores(l)]);
        if (extrasGrew(extrasLive, found)) {
          extrasLive = new Set([...extrasLive, ...found]);
          continue;
        }
        // An index value Object.defineProperty met that this pass's
        // shapes did not key (record-attrs/live.ts): lower again with it.
        const keyed = notedKeyedIndex(l);
        if (extrasGrew(keyedLive, keyed)) {
          keyedLive = new Set([...keyedLive, ...keyed]);
          continue;
        }
      }
      // A pass that took either arm must also validate: an IR mismatch it
      // made falls back like a refusal.
      const took = dynArmSites.size > 0 || l.specKeys.size > 0 || noSpec.size > 0 || exactSites.size > 0;
      const ok = r.module !== null && (!took || validateModule(r.module).length === 0);
      return { emit: l, result: r, ok };
    }
  };
  const { emit, result, dynArmSites, noSpec, exactSites } = runArmRounds(pass);
  if (options.coverage !== true) return result;
  const remainder = new Lowerer(program, entry, moduleOrder, dynamic, {
    reachable,
    remainder: true,
    alreadyFlushed: emit.flushedSymbols,
    classUnionChecks: emit.classUnionChecks,
    extrasLive: emit.extrasLive,
    keyedLive: emit.keyedLive,
    targetPlatform,
    hostFetch,
    undefSlots,
    sharedDynamic,
    ffiImports,
    ffiBindingSymbols: ffiValidation.symbolsByName,
    dynArmSites,
    noSpec,
    exactSites,
    armFailures,
  });
  const rem = remainder.run();
  const uncounted = FenceLedger.uncountedRejections(
    [emit.runtimeFences, remainder.runtimeFences],
    [...result.diagnostics, ...rem.diagnostics],
  );
  return { ...result, unreached: { diagnostics: [...rem.diagnostics, ...uncounted], uncounted, stats: rem.stats } };
}
