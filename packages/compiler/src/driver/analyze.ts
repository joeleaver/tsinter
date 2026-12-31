/* analyze(): the frontend's verdict on a program, without a build.
 *
 * A program that the lowering refuses may still build: compile() goes on to the
 * further whole builds it asks for (kept-defaults-build.ts). Whether one of them
 * gives the program is not worked out here but asked of compile()'s own code,
 * with every step it has for a `wasm` module: the lowerings with and without
 * what they add, the validator, the emitter, the engine. Only the files are left
 * out. If one does, the analysis is that of the lowering that gave it, made once
 * more to count what a build leaves out; if none does, the first analysis is.
 *
 * NOT ASKED, so that a program can be reported clean and still be refused:
 *   - What comes after the lowering, of a program that the first analysis finds
 *     clean: the validator, the emitter and the engine, and what compile() goes
 *     on to where they refuse it. (Asked for a module of later lifts that came on
 *     together, lowering-walks.ts: where it fails, the first analysis is made
 *     again with the lifts one by one, and that one goes by this rule.)
 *   - What only wasm-native refuses (its translator, its host, a target it is
 *     not ported to, a failed link), of any program.
 *
 * ASKED FOR MORE than compile() does: a form that only code no one reaches has
 * makes the analysis of a refused program go on to a further whole build that
 * compile() does not make. It costs time, and should it give the program, that
 * is reported clean though compile() refuses it (none is known). */

import { provenanceSources } from "../frontend/provenance-registry.js";
import type { LowerOptions, LowerResult, TupleLists } from "../frontend/lowering/lower-api.js";
import type { AnalyzeResult, AnalyzeOptions } from "./options.js";
import { runStepsNow } from "./build-steps.js";
import { type AskedBuild, buildLowered, compileExecutable, type ExecutableOptions } from "./compile.js";
import { frontendOrGate } from "./frontend.js";
import { checkBackendOption } from "./backend-option.js";
import { buildFurther, togetherHolds } from "./kept-defaults-build.js";

/** Analysis without codegen: how much of the program compiles statically.
 * Unlike compile(), lowering diagnostics are data here, not failure. */
export function analyze(entryPath: string, opts: AnalyzeOptions = {}): AnalyzeResult {
  checkBackendOption(opts.backend);
  const lists: TupleLists = { on: false, asked: false };
  let { result, lowered, fenced } = analyzeOnce(entryPath, opts, { tupleLists: lists });
  // A module of lifts that came on together may fail after the lowering. The
  // program is then what its lifts one by one make of it, as for compile(), and
  // what the dropped lowering asked for is forgotten.
  if (lowered?.lift?.together === true && !together(entryPath, opts, lowered, result)) {
    lists.asked = false;
    ({ result, lowered, fenced } = analyzeOnce(entryPath, opts, { tupleLists: lists, liftsTogether: false }));
  }
  if (fenced || lowered === null || lowered.module !== null) return result;
  return analyzeFurther(entryPath, opts, { lists: lists.asked, phantoms: lowered.asksPhantoms === true }) ?? result;
}

/** compile()'s options for a build that is only asked about. */
const askedOptions = (opts: AnalyzeOptions, asked: AskedBuild): ExecutableOptions => ({
  backend: "wasm",
  outPath: "",
  outDir: "",
  asked,
  ...(opts.dynamic !== undefined ? { dynamic: opts.dynamic } : {}),
  ...(opts.npmStatic !== undefined ? { npmStatic: opts.npmStatic } : {}),
});

/** Does the module of the first analysis build, for one of lifts together? */
const together = (entryPath: string, opts: AnalyzeOptions, lowered: LowerResult, { sourceTexts }: AnalyzeResult): boolean =>
  togetherHolds((added) => buildLowered(entryPath, askedOptions(opts, { lowering: null }), added, lowered, sourceTexts));

/** The analysis of the lowering by which a further whole build gives the
 * program, or null where none does. */
function analyzeFurther(entryPath: string, opts: AnalyzeOptions, on: { lists: boolean; phantoms: boolean }): AnalyzeResult | null {
  const asked: AskedBuild = { lowering: null };
  const build = askedOptions(opts, asked);
  const built = runStepsNow(buildFurther((added) => compileExecutable(entryPath, build, added), on));
  if (built === null || asked.lowering === null) return null;
  try {
    const { result, lowered } = analyzeOnce(entryPath, opts, asked.lowering);
    return lowered !== null && lowered.module !== null ? result : null;
  } catch {
    // Of what only the analysis lowers: the first one stands.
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
