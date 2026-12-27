/* The build of a program that may keep the defaults its `??`s would lose
 * (GH #1026, frontend/lowering/keep-default.ts), and whose ambient unions may
 * cross (ambient-union-build.ts). Both go by one rule: a failure after the
 * lowering builds the program again without what the lowering added. No
 * lowering has both. A program refused with the crossing is lowered again
 * without it, and that one may keep defaults: they are tried within, and left
 * out last.
 *
 * Around both, a module with refusals lifted (frontend/lowering/
 * refusal-lifts.ts) that fails after the lowering is no answer while an older
 * set of lifts is untried: the program is built again with that one. */
import { emissionChoices } from "../backend/wasm/emitter.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import { type AmbientUnionBuild, buildAmbientUnions, crossedModuleRuns } from "./ambient-union-build.js";
import type { IrModule } from "../ir/nodes.js";
import type { CompileResult } from "./options.js";

/** Does the emitter decide the same for `kept` as for the module without the
 * defaults (LowerOptions.emittedAlike)? Their code is the same but for the
 * `??`s and the variables these read (keep-default-agreement.ts). Still, a
 * variable checked for initialization makes its function one that may throw,
 * and a test for a pending exception after a call of that one can raise what
 * is raised a step later without it (GH #1051). `without` is the only module
 * the build could end in (keep-default.ts onlyModule), so where the emitter
 * refuses it there is no program whose answer could change. */
export function emittedAlike(without: IrModule, kept: IrModule, library: boolean): boolean {
  const before = emissionChoices(without, library);
  return before === null || before === emissionChoices(kept, library);
}

/** What one build may add to the plain lowering, and what it added. */
export interface AddedLowerings {
  readonly unions: AmbientUnionBuild;
  /** The same for the kept defaults. */
  readonly defaults: AmbientUnionBuild;
  readonly lifts: LiftsBuild;
}

/** What one build may lift, and what its last lowering lifted. */
interface LiftsBuild {
  /** LowerOptions.mostLifts. */
  readonly most: number | undefined;
  /** The most LowerResult.fewerLifts of its lowerings. */
  fewer: number;
  /** Where the module has refusals lifted: the program's refusal without. */
  refused: CompileResult | null;
}

export async function buildProgram(build: (added: AddedLowerings) => Promise<CompileResult>): Promise<CompileResult> {
  /** An exception of a module with refusals lifted is the program's refusal. */
  const withLifts = async (lifts: LiftsBuild): Promise<CompileResult> => {
    try {
      return await buildAmbientUnions((defaults) => buildAmbientUnions((unions) => build({ unions, defaults, lifts })));
    } catch (e) {
      if (lifts.refused === null) throw e;
      return lifts.refused;
    }
  };
  let lifts: LiftsBuild = { most: undefined, fewer: 0, refused: null };
  const first = await withLifts(lifts);
  let built = first;
  while (!built.ok && lifts.fewer > 0) {
    lifts = { most: lifts.fewer, fewer: 0, refused: null };
    built = await withLifts(lifts);
  }
  // Failed every way: as the first build did.
  return built.ok ? built : first;
}

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean; mostLifts?: number } =>
  ({ ambientUnions: a.unions.allowed, keptDefaults: a.defaults.allowed, ...(a.lifts.most !== undefined ? { mostLifts: a.lifts.most } : {}) });

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult, sourceTexts: () => Map<string, string>): void {
  a.unions.crossed = lowered.ambientUnions === true;
  a.defaults.crossed = lowered.keptDefaults === true;
  a.lifts.fewer = Math.max(a.lifts.fewer, lowered.fewerLifts ?? 0);
  a.lifts.refused = lowered.fewerLifts !== undefined ? { ok: false, diagnostics: lowered.refusedAs ?? [], sourceTexts: sourceTexts() } : null;
}

/** Has the module one of them? Then, if it fails, the next thing to try is
 * the program without it, and nothing else. */
export const hasAdded = (a: AddedLowerings): boolean => a.unions.crossed || a.defaults.crossed;

/** Does an engine take the module (crossedModuleRuns)? */
export const addedModuleRuns = (a: AddedLowerings, bytes: Uint8Array): boolean =>
  crossedModuleRuns(a.unions, bytes) && crossedModuleRuns(a.defaults, bytes);
