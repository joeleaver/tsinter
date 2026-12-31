/* analyze(): the frontend's verdict on a program, without a build.
 *
 * A program that the lowering refuses is analyzed as compile() builds it: with
 * what each further whole build has on that it asks for, in the same order
 * (kept-defaults-build.ts furtherBuilds). A further analysis is the answer only
 * where its build could give the program: the validator, which compile() asks
 * after the lowering, must take the module, or the one without generic values
 * that is built in its place, or that of a round it leaves to go on from.
 *
 * NOT ASKED HERE, so that a program can be reported clean and still be refused:
 * what the emitter refuses, whether an engine takes the module, and what
 * wasm-native's translator and host can't take. Nor is the validator asked about
 * the first analysis: a module of it that is not valid is reported as it was
 * lowered, though compile() goes on or refuses it.
 * The other way round, a further build that gives the program only when lowered
 * again without the crossing of its ambient unions, with a last step that had to
 * wait, or without its newest lift, is not found, and the first analysis is the
 * answer. */

import { provenanceSources } from "../frontend/provenance-registry.js";
import type { LowerOptions, LowerResult, TupleLists } from "../frontend/lowering/lower-api.js";
import { ROUNDS } from "../frontend/lowering/lowering-rounds.js";
import { leavesRound } from "../frontend/lowering/lowering-walks.js";
import { validateModule } from "../ir/validate/module.js";
import type { AnalyzeResult, AnalyzeOptions } from "./options.js";
import { frontendOrGate } from "./frontend.js";
import { checkBackendOption } from "./backend-option.js";
import { furtherBuilds } from "./kept-defaults-build.js";

/** Analysis without codegen: how much of the program compiles statically.
 * Unlike compile(), lowering diagnostics are data here, not failure. */
export function analyze(entryPath: string, opts: AnalyzeOptions = {}): AnalyzeResult {
  checkBackendOption(opts.backend);
  const lists: TupleLists = { on: false, asked: false };
  const { result, lowered, fenced } = analyzeOnce(entryPath, opts, { tupleLists: lists });
  if (fenced || lowered === null || lowered.module !== null) return result;
  for (const on of furtherBuilds({ lists: lists.asked, phantoms: lowered.asksPhantoms === true })) {
    const further = analyzeFurther(entryPath, opts, { tupleLists: { on: on.lists, asked: false }, phantomFields: on.phantoms });
    if (further !== null) return further;
  }
  return result;
}

/** The analysis for a further whole build with `on`, or null where the build
 * gives no program (the header). */
function analyzeFurther(entryPath: string, opts: AnalyzeOptions, on: LowerOptions): AnalyzeResult | null {
  try {
    let fromRound: number | undefined;
    for (;;) {
      const { result, lowered } = analyzeOnce(entryPath, opts, { ...on, ...(fromRound !== undefined ? { fromRound } : {}) });
      if (lowered === null || lowered.module === null) return null;
      if ([lowered, lowered.withoutGenericValues].some((l) => l !== undefined && l.module !== null && validateModule(l.module).length === 0)) return result;
      fromRound = lowered.nextRound;
      if (fromRound === undefined || !leavesRound(fromRound, ROUNDS.length)) return null;
    }
  } catch {
    return null;
  }
}

/** One analysis. */
interface Analyzed {
  readonly result: AnalyzeResult;
  /** Its lowering, if it came to one. */
  readonly lowered: LowerResult | null;
  /** Is the program refused before the lowering, whatever that gives? */
  readonly fenced: boolean;
}

/** `further`: the options of a build's lowering beside those of the analysis. */
function analyzeOnce(entryPath: string, opts: AnalyzeOptions, further: LowerOptions): Analyzed {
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
    return { result, lowered: null, fenced: true };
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
      return { result, lowered: null, fenced: true };
    }
    // Coverage is whole-program by design: builds stop at what the entry
    // reaches, but the analysis additionally lowers the unreached remainder
    // (throwaway) so the report covers everything the source declares — with
    // the unreached share in its own group.
    const lowered = fe.lower({
      dynamic: opts.dynamic ?? false,
      coverage: true,
      ...further,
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
    return { result, lowered, fenced: preflight.length > 0 };
  } finally {
    fe.dispose();
  }
}
