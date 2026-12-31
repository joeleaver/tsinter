/* analyze(): the frontend's verdict on a program, without a build. */

import { provenanceSources } from "../frontend/provenance-registry.js";
import type { LowerResult, TupleLists } from "../frontend/lowering/lower-api.js";
import type { AnalyzeResult, AnalyzeOptions } from "./options.js";
import { frontendOrGate } from "./frontend.js";
import { checkBackendOption } from "./backend-option.js";

/** Analysis without codegen: how much of the program compiles statically.
 * Unlike compile(), lowering diagnostics are data here, not failure. */
export function analyze(entryPath: string, opts: AnalyzeOptions = {}): AnalyzeResult {
  checkBackendOption(opts.backend);
  // As a build does (kept-defaults-build.ts buildProgram): lists under a tuple
  // type are compiled only in a program that is refused without, and phantom
  // fields only in one that is refused then too.
  const lists: TupleLists = { on: false, asked: false };
  const { result, lowered } = analyzeOnce(entryPath, opts, lists, false);
  /** The analysis with one of the two on, or null where it failed. */
  const again = (tupleLists: TupleLists, phantomFields: boolean): Analyzed | null => {
    try {
      return analyzeOnce(entryPath, opts, tupleLists, phantomFields);
    } catch {
      return null;
    }
  };
  if (result.coverage.diagnostics.length > 0 && lists.asked) {
    const withLists = again({ on: true, asked: false }, false);
    if (withLists?.result.coverage.diagnostics.length === 0) return withLists.result;
  }
  if (lowered?.module === null && lowered.asksPhantoms === true) {
    const withPhantoms = again({ on: false, asked: false }, true);
    if (withPhantoms !== null && withPhantoms.lowered !== null && withPhantoms.lowered.module !== null) return withPhantoms.result;
  }
  return result;
}

/** One analysis, and its lowering, if it came to one. */
interface Analyzed {
  readonly result: AnalyzeResult;
  readonly lowered: LowerResult | null;
}

function analyzeOnce(entryPath: string, opts: AnalyzeOptions, tupleLists: TupleLists, phantomFields: boolean): Analyzed {
  // Both WasmGC lanes (the only ones since N4) lower the same way;
  // `opts.backend` names which of the two the caller means.
  const fe = frontendOrGate(entryPath, opts.npmStatic);
  if (!("preflight" in fe)) {
    const result: AnalyzeResult = {
      coverage: {
        file: entryPath,
        dynamic: opts.dynamic ?? false,
        stats: { statementsTotal: 0, statementsFailed: 0, statementsIsland: 0, functionsSkipped: 0 },
        diagnostics: [fe],
        preflightFailed: true,
      },
      sourceTexts: new Map(),
    };
    return { result, lowered: null };
  }
  try {
    const emptyStats = { statementsTotal: 0, statementsFailed: 0, statementsIsland: 0, functionsSkipped: 0 };

    const preflight = fe.preflight;
    // Import-FORM fences don't stop the analysis: the module graph is still
    // computable (a fenced import contributes no edges), the imported
    // bindings poison at their use sites, and the fences join the blockers
    // list beside statement-level ones — the report shows a statement
    // percentage instead of stopping at the import lines. Everything else —
    // tsc errors, config incompatibilities, circular imports — still stops
    // at preflight (no trustworthy program to lower). Builds are unchanged:
    // compile() fails on every preflight diagnostic exactly as before.
    const IMPORT_FENCES = new Set(["SC1010", "SC1012", "SC1013", "SC1014", "SC1015"]);
    if (preflight.some((d) => !IMPORT_FENCES.has(d.code))) {
      const result: AnalyzeResult = {
        coverage: {
          file: entryPath,
          dynamic: opts.dynamic ?? false,
          stats: emptyStats,
          diagnostics: preflight,
          ...(fe.npmStatic.length > 0 ? { npmStatic: fe.npmStatic } : {}),
          preflightFailed: true,
        },
        sourceTexts: fe.sourceTexts(),
      };
      return { result, lowered: null };
    }
    // Coverage is whole-program by design: builds stop at what the entry
    // reaches, but the analysis additionally lowers the unreached remainder
    // (throwaway) so the report covers everything the source declares — with
    // the unreached share in its own group.
    const lowered = fe.lower({
      dynamic: opts.dynamic ?? false,
      coverage: true,
      tupleLists,
      ...(phantomFields ? { phantomFields } : {}),
    });
    const provenance = provenanceSources();
    const result: AnalyzeResult = {
      coverage: {
        file: entryPath,
        dynamic: opts.dynamic ?? false,
        stats: lowered.stats,
        // The import fences report as blockers alongside the statement-level
        // ones (use sites of the fenced bindings emit matching diagnostics,
        // which the report groups with these).
        diagnostics: [...preflight, ...lowered.diagnostics],
        ...(lowered.runtimeFences.length > 0 ? { runtimeFences: lowered.runtimeFences } : {}),
        ...(lowered.unreached ? { unreached: lowered.unreached } : {}),
        ...(lowered.npmBuiltins ? { npmBuiltins: lowered.npmBuiltins } : {}),
        ...(lowered.npmLazyTraps ? { npmLazyTraps: lowered.npmLazyTraps } : {}),
        ...(fe.npmStatic.length > 0 ? { npmStatic: fe.npmStatic } : {}),
        // --provenance-sources: the per-package attribution inputs (the
        // report aggregates statsByFile under each package's source dir).
        ...(provenance !== null ? { provenance } : {}),
        ...(lowered.statsByFile ? { statsByFile: lowered.statsByFile } : {}),
        ...(lowered.provenanceElided ? { provenanceElided: lowered.provenanceElided } : {}),
        preflightFailed: false,
      },
      sourceTexts: fe.sourceTexts(),
    };
    return { result, lowered };
  } finally {
    fe.dispose();
  }
}
