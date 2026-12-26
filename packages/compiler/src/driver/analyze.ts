/* analyze(): the frontend's verdict on a program, without a build. */

import { emitWasmModule } from "../backend/wasm/emitter.js";
import { translateForNativeRunner } from "../backend/wasm-native.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import { provenanceSources } from "../frontend/provenance-registry.js";
import type { AnalyzeResult, AnalyzeOptions } from "./options.js";
import { frontendOrGate } from "./frontend.js";
import type { WrittenTypesBuild } from "./written-types-build.js";
import { checkBackendOption } from "./backend-option.js";
import { validateModule } from "../ir/validate/module.js";

/** Analysis without codegen: how much of the program compiles statically.
 * Unlike compile(), lowering diagnostics are data here, not failure. */
export function analyze(entryPath: string, opts: AnalyzeOptions = {}): AnalyzeResult {
  checkBackendOption(opts.backend);
  // The report is of the program a build lowers (written-types-build.ts).
  const types: WrittenTypesBuild = { on: false, possible: false };
  const first = analyzeOnce(entryPath, opts, types);
  if (!types.possible || builds(first, opts)) return first.report;
  try {
    const typed = analyzeOnce(entryPath, opts, { on: true, possible: false });
    if (builds(typed, opts)) return typed.report;
  } catch {
    // Whatever it died of, the report is the first's.
  }
  return first.report;
}

interface Analysis {
  report: AnalyzeResult;
  /** What it lowered to; null where preflight stopped it. */
  lowered: LowerResult | null;
}

/** Does a build of the analyzed program succeed? Asked only where that decides
 * which program the build is of, since the answer takes the backend. */
function builds({ report, lowered }: Analysis, opts: AnalyzeOptions): boolean {
  if (report.coverage.diagnostics.length > 0 || lowered === null) return false;
  // A crossing the backend refuses is lowered again without it, which this
  // does not do (ambient-union-build.ts): the report is the first program's.
  if (lowered.ambientUnions === true) return true;
  return [lowered, lowered.withoutGenericValues].some((l) => {
    if (l === undefined || l.module === null || validateModule(l.module).length > 0) return false;
    try {
      const bytes = emitWasmModule(l.module, report.sourceTexts);
      if (opts.backend !== "wasm") translateForNativeRunner(bytes);
      return true;
    } catch {
      return false;
    }
  });
}

function analyzeOnce(entryPath: string, opts: AnalyzeOptions, types: WrittenTypesBuild): Analysis {
  // Both WasmGC lanes (the only ones since N4) lower the same way;
  // `opts.backend` names which of the two the caller means.
  const fe = frontendOrGate(entryPath, opts.npmStatic, types);
  if (!("preflight" in fe)) {
    return { lowered: null, report: {
      coverage: {
        file: entryPath,
        dynamic: opts.dynamic ?? false,
        stats: { statementsTotal: 0, statementsFailed: 0, statementsIsland: 0, functionsSkipped: 0 },
        diagnostics: [fe],
        preflightFailed: true,
      },
      sourceTexts: new Map(),
    } };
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
      return { lowered: null, report: {
        coverage: {
          file: entryPath,
          dynamic: opts.dynamic ?? false,
          stats: emptyStats,
          diagnostics: preflight,
          ...(fe.npmStatic.length > 0 ? { npmStatic: fe.npmStatic } : {}),
          preflightFailed: true,
        },
        sourceTexts: fe.sourceTexts(),
      } };
    }
    // Coverage is whole-program by design: builds stop at what the entry
    // reaches, but the analysis additionally lowers the unreached remainder
    // (throwaway) so the report covers everything the source declares — with
    // the unreached share in its own group.
    const lowered = fe.lower({
      dynamic: opts.dynamic ?? false,
      coverage: true,
    });
    const provenance = provenanceSources();
    return { lowered, report: {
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
    } };
  } finally {
    fe.dispose();
  }
}
