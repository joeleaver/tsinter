/* The build of a program that may keep the defaults its `??`s would lose
 * (GH #1026, frontend/lowering/keep-default.ts), and whose ambient unions may
 * cross (ambient-union-build.ts). Both go by one rule: a failure after the
 * lowering builds the program again without what the lowering added. No
 * lowering has both. A program refused with the crossing is lowered again
 * without it, and that one may keep defaults: they are tried within, and left
 * out last. */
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
 * this build could end in (keep-default.ts onlyModule), so where the emitter
 * refuses it there is no program whose answer could change. The build with the
 * variables typed by their writes (written-types-build.ts) comes only after
 * this one is refused, the kept defaults too. */
export function emittedAlike(without: IrModule, kept: IrModule, library: boolean): boolean {
  const before = emissionChoices(without, library);
  return before === null || before === emissionChoices(kept, library);
}

/** The same for the build with the variables typed by their writes. A module
 * the emitter refuses is no measure there: that build answers only for what
 * was compared. */
export function emittedTheSame(without: IrModule, kept: IrModule, library: boolean): boolean {
  const before = emissionChoices(without, library);
  return before !== null && before === emissionChoices(kept, library);
}

/** What one build may add to the plain lowering, and what it added. */
export interface AddedLowerings {
  readonly unions: AmbientUnionBuild;
  /** The same for the kept defaults. */
  readonly defaults: AmbientUnionBuild;
}

export const buildProgram = (build: (added: AddedLowerings) => Promise<CompileResult>): Promise<CompileResult> =>
  buildAmbientUnions((defaults) => buildAmbientUnions((unions) => build({ unions, defaults })));

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean } =>
  ({ ambientUnions: a.unions.allowed, keptDefaults: a.defaults.allowed });

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult): void {
  a.unions.crossed = lowered.ambientUnions === true;
  a.defaults.crossed = lowered.keptDefaults === true;
}

/** Has the module one of them? Then, if it fails, the next thing to try is
 * the program without it, and nothing else. */
export const hasAdded = (a: AddedLowerings): boolean => a.unions.crossed || a.defaults.crossed;

/** Does an engine take the module (crossedModuleRuns)? */
export const addedModuleRuns = (a: AddedLowerings, bytes: Uint8Array): boolean =>
  crossedModuleRuns(a.unions, bytes) && crossedModuleRuns(a.defaults, bytes);
