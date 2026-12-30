/* The build of a program that may keep the defaults its `??`s would lose
 * (GH #1026, frontend/lowering/keep-default.ts), and whose ambient unions may
 * cross (ambient-union-build.ts). Both go by one rule: a failure after the
 * lowering builds the program again without what the lowering added. No
 * lowering has both. A program refused with the crossing is lowered again
 * without it, and that one may keep defaults: they are tried within, and left
 * out last.
 *
 * Around both, a module that fails after the lowering may name a round of the
 * lowering to go on from (frontend/lowering/lowering-rounds.ts says which do):
 * while there is such a round, the program is built again from it on. And after
 * a failed module of a round before the new forms' pair, the build without what
 * its lowering added has no round with a new form. That goes for a library's second build
 * too, the one without generic values (compile-wasm-library.ts), which is made
 * inside this one with the same AddedLowerings.
 *
 * The build again without the crossing starts at the first round, and can be
 * refused in every one, while the failed module left a round to go on from.
 * The step after the last round (lowering/last-step.ts) then waits: it comes
 * once the rounds that are left have failed too, in one more build.
 *
 * Around all of it: a lowering can put off rounds that are refused for sure
 * (lowering-rounds.ts, WHAT IS PUT OFF), and what a build that failed says may
 * need them. So where one did and no module is left, the whole of it is done
 * again with nothing left out, and that is the answer. */
import { emissionChoices } from "../backend/wasm/emitter.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import { NotFinal, type SkipRefused, skipRefusedSetting } from "../frontend/lowering/final-refusal.js";
import { ROUNDS } from "../frontend/lowering/lowering-rounds.js";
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
  readonly rounds: RoundsBuild;
  readonly skip: SkipBuild;
}

/** What a build does with rounds that are refused for sure, and whether one of
 * its lowerings left any out. */
interface SkipBuild {
  readonly setting: SkipRefused;
  skipped: boolean;
}

/** Which rounds one build may take its module from, and what its lowerings
 * said of that. */
interface RoundsBuild {
  /** LowerOptions.fromRound. */
  readonly from: number | undefined;
  /** The first round its lowerings leave to try (LowerResult.nextRound); 0
   * where no module of theirs has one. */
  next: number;
  /** Has a lowering given a module of a round before the new forms' pair? The
   * next one, which there is only if that module fails, leaves the forms out
   * (LowerOptions.newForms): the one without the crossing, without the kept
   * defaults, or without a library's generic values. */
  older: boolean;
  /** What a failure of the last module is to say in place of its own
   * (LowerResult.refusedBefore). */
  refused: CompileResult | null;
  /** May the step after the last round come before the rounds in `next`? */
  readonly stepNow: boolean;
  /** Was a lowering refused that had to leave the step out? */
  stepLeft: boolean;
}

const newRounds = (from: number | undefined, stepNow = false): RoundsBuild => ({ from, next: 0, older: false, refused: null, stepNow, stepLeft: false });

/** Does the step wait for the rounds an earlier lowering of the build left? */
const stepWaits = (r: RoundsBuild): boolean => r.from === undefined && !r.stepNow && r.next > 0 && r.next <= ROUNDS.length;

/** What a build came to: its result, or the exception it ended in. */
type End = { readonly result: CompileResult } | { readonly error: unknown };
const succeeded = (end: End): boolean => "result" in end && end.result.ok;

/** `last`: the number of the last round. */
export async function buildProgram(build: (added: AddedLowerings) => Promise<CompileResult>, last = ROUNDS.length): Promise<CompileResult> {
  const skip: SkipBuild = { setting: skipRefusedSetting(), skipped: false };
  let end: End;
  try {
    end = await buildRounds(build, skip, last);
  } catch (error) {
    // The rounds differ, or the rule for them is wrong. No program pays for
    // that ("check" says so).
    if (skip.setting !== "on" || !(error instanceof NotFinal)) throw error;
    skip.skipped = true;
    end = { error };
  }
  if (!succeeded(end) && skip.skipped) end = await buildRounds(build, { setting: "off", skipped: false }, last);
  if ("error" in end) throw end.error;
  return end.result;
}

/** The build and those that follow it if it fails. What it ends in; it throws
 * only NotFinal. */
async function buildRounds(build: (added: AddedLowerings) => Promise<CompileResult>, skip: SkipBuild, last: number): Promise<End> {
  const buildFrom = async (rounds: RoundsBuild): Promise<End> => {
    let end: End;
    try {
      end = { result: await buildAmbientUnions((defaults) => buildAmbientUnions((unions) => build({ unions, defaults, rounds, skip }))) };
    } catch (error) {
      if (error instanceof NotFinal) throw error;
      end = { error };
    }
    return succeeded(end) || rounds.refused === null ? end : { result: rounds.refused };
  };
  const fromFirst = newRounds(undefined);
  let rounds = fromFirst;
  const first = await buildFrom(rounds);
  let end = first;
  while (!succeeded(end) && rounds.next > 0 && rounds.next <= last) {
    rounds = newRounds(rounds.next);
    end = await buildFrom(rounds);
  }
  // It goes as the first build did, and then has the step. Refused there too,
  // the program says the same, with the step's hint.
  if (!succeeded(end) && fromFirst.stepLeft) {
    const withStep = await buildFrom(newRounds(undefined, true));
    if ("result" in withStep) return withStep;
  }
  // Failed every way: as the first build did.
  return succeeded(end) ? end : first;
}

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean; fromRound?: number; newForms?: false; lastStep?: false; skipRefused: SkipRefused } => ({
  ambientUnions: a.unions.allowed,
  keptDefaults: a.defaults.allowed,
  skipRefused: a.skip.setting,
  ...(a.rounds.from !== undefined ? { fromRound: a.rounds.from } : {}),
  ...(a.rounds.older ? { newForms: false as const } : {}),
  ...(stepWaits(a.rounds) ? { lastStep: false as const } : {}),
});

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult, sourceTexts: () => Map<string, string>): void {
  a.unions.crossed = lowered.ambientUnions === true;
  a.defaults.crossed = lowered.keptDefaults === true;
  if (lowered.skipped === true) a.skip.skipped = true;
  if (lowered.module === null && stepWaits(a.rounds)) a.rounds.stepLeft = true;
  const next = lowered.nextRound ?? 0;
  if (next > 0 && (a.rounds.next === 0 || next < a.rounds.next)) a.rounds.next = next;
  if (lowered.module !== null && lowered.newForms !== true) a.rounds.older = true;
  a.rounds.refused = lowered.refusedBefore !== undefined ? { ok: false, diagnostics: lowered.refusedBefore, sourceTexts: sourceTexts() } : null;
}

/** Has the module one of them? Then, if it fails, the next thing to try is
 * the program without it, and nothing else. */
export const hasAdded = (a: AddedLowerings): boolean => a.unions.crossed || a.defaults.crossed;

/** Does an engine take the module (crossedModuleRuns)? */
export const addedModuleRuns = (a: AddedLowerings, bytes: Uint8Array): boolean =>
  crossedModuleRuns(a.unions, bytes) && crossedModuleRuns(a.defaults, bytes);
