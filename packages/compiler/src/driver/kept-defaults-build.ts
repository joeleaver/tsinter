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
 * Around all of that go the phantom fields (LowerOptions.phantomFields, GH
 * #1166). Where nothing above gives a program, and a lowering asked for them,
 * all of it is done once more with them on in every lowering. A program that
 * builds without them is so the program it was before there were any. A module
 * that only they gave must load, as they can reach a mistake of the emitter's
 * in lines that have nothing to do with them (GH #1084).
 *
 * The build again without the crossing starts at the first round, and can be
 * refused in every one, while the failed module left a round to go on from.
 * The step after the last round (lowering/last-step.ts) then waits: it comes
 * once the rounds that are left have failed too, in one more build. */
import { emissionChoices } from "../backend/wasm/emitter.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import { ROUNDS } from "../frontend/lowering/lowering-rounds.js";
import { type AmbientUnionBuild, buildAmbientUnions, engineTakes } from "./ambient-union-build.js";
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
  readonly phantoms: PhantomBuild;
}

/** The phantom fields in one try at the program (the header). */
export interface PhantomBuild {
  readonly on: boolean;
  /** Did a lowering ask for them (LowerResult.asksPhantoms)? */
  asked: boolean;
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
type End<R> = { readonly result: R } | { readonly error: unknown };

/** What `run` gives without the phantom fields, or, if that is no program (`ok`)
 * and asked for them, with them. Without a program either way: as without them,
 * an exception included. */
export async function withPhantomsLast<R>(run: (phantoms: PhantomBuild) => Promise<R>, ok: (r: R) => boolean): Promise<R> {
  const tryWith = async (phantoms: PhantomBuild): Promise<End<R>> => {
    try {
      return { result: await run(phantoms) };
    } catch (error) {
      return { error };
    }
  };
  const without: PhantomBuild = { on: false, asked: false };
  const first = await tryWith(without);
  if (without.asked && !("result" in first && ok(first.result))) {
    const second = await tryWith({ on: true, asked: false });
    if ("result" in second && ok(second.result)) return second.result;
  }
  if ("error" in first) throw first.error;
  return first.result;
}

/** `last`: the number of the last round. */
export const buildProgram = (build: (added: AddedLowerings) => Promise<CompileResult>, last = ROUNDS.length): Promise<CompileResult> =>
  withPhantomsLast((phantoms) => buildRounds((added) => build({ ...added, phantoms }), last), (r) => r.ok);

/** The program with the phantom fields, or without them. */
async function buildRounds(build: (added: Omit<AddedLowerings, "phantoms">) => Promise<CompileResult>, last: number): Promise<CompileResult> {
  const succeeded = (end: End<CompileResult>): boolean => "result" in end && end.result.ok;
  const buildFrom = async (rounds: RoundsBuild): Promise<End<CompileResult>> => {
    let end: End<CompileResult>;
    try {
      end = { result: await buildAmbientUnions((defaults) => buildAmbientUnions((unions) => build({ unions, defaults, rounds }))) };
    } catch (error) {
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
    if ("result" in withStep) return withStep.result;
  }
  // Failed every way: as the first build did.
  if (!succeeded(end)) end = first;
  if ("error" in end) throw end.error;
  return end.result;
}

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean; fromRound?: number; newForms?: false; phantomFields?: true; lastStep?: false } => ({
  ambientUnions: a.unions.allowed,
  keptDefaults: a.defaults.allowed,
  ...(a.rounds.from !== undefined ? { fromRound: a.rounds.from } : {}),
  ...(a.rounds.older ? { newForms: false as const } : {}),
  ...(stepWaits(a.rounds) ? { lastStep: false as const } : {}),
  ...(a.phantoms.on ? { phantomFields: true as const } : {}),
});

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult, sourceTexts: () => Map<string, string>): void {
  a.unions.crossed = lowered.ambientUnions === true;
  a.defaults.crossed = lowered.keptDefaults === true;
  if (lowered.asksPhantoms === true) a.phantoms.asked = true;
  if (lowered.module === null && stepWaits(a.rounds)) a.rounds.stepLeft = true;
  const next = lowered.nextRound ?? 0;
  if (next > 0 && (a.rounds.next === 0 || next < a.rounds.next)) a.rounds.next = next;
  if (lowered.module !== null && lowered.newForms !== true) a.rounds.older = true;
  a.rounds.refused = lowered.refusedBefore !== undefined ? { ok: false, diagnostics: lowered.refusedBefore, sourceTexts: sourceTexts() } : null;
}

/** Has the module one of them? Then, if it fails, the next thing to try is
 * the program without it, and nothing else. */
export const hasAdded = (a: AddedLowerings): boolean => a.unions.crossed || a.defaults.crossed;

/** May the module go out? One with the crossing, with kept defaults, or that
 * only the phantom fields gave must be one that an engine takes: where it is
 * not, that is a failure of the emitter that no check before it reports. */
export const addedModuleRuns = (a: AddedLowerings, bytes: Uint8Array): boolean => !(hasAdded(a) || a.phantoms.on) || engineTakes(bytes);
