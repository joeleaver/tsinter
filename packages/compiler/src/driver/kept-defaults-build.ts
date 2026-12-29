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
 * OUTERMOST of all are the opened types (frontend/lowering/opened-choice.ts). A
 * module with them that fails after the lowering, by OpenedCheck or anything
 * else, an exception included, is given up at once: none of the ways above is
 * tried for it, it notes nothing for them, and the whole of the above runs
 * again from entirely new state with openedTypes off. That is the build the
 * program has without opened types, with its bytes or its refusal. Outermost,
 * because the opening comes last in a lowering, over the crossing, the slots
 * and the rounds: what these do after a failure is known only for modules
 * without it. The builds up to the opened module are the ones that the second
 * run makes too, so there are at most twice as many as without opened types.
 *
 * KNOWN LIMIT: a crash of the compiler on a module that something was added to
 * goes unreported where the build without it succeeds. That is so for opened
 * types as for the crossing and the kept defaults. Where the program is then
 * refused, the refusal names the crash with opened types in its hint.
 *
 * buildProgram is the one place that acts on OpenedCheck. Whatever catches an
 * exception between the check (dyn/walker-kit.ts stopAtOpened) and here throws
 * it on: the emitter's and the state machine's own catches, compile.ts,
 * compile-wasm-library.ts, buildAmbientUnions (noteAdded leaves `crossed` off
 * for such a module) and buildRounds. */
import { emissionChoices } from "../backend/wasm/emitter.js";
import { OpenedCheck, WasmUnsupportedError } from "../backend/wasm/unsupported.js";
import type { LowerResult, OpenedFailure } from "../frontend/lowering/lower-api.js";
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
  readonly opened: OpenedBuild;
}

/** The opened types of one run of all the rounds. */
interface OpenedBuild {
  /** Why the run before this one, which had them, failed: this one has none. */
  readonly failed: OpenedFailure | null;
  /** Did its last lowering give a module with them? */
  made: boolean;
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

/** What a refusal without opened types says of the failure with them. */
function openedFailure(end: { readonly result: CompileResult } | { readonly error: unknown }): OpenedFailure {
  if ("result" in end) {
    const [first] = end.result.ok ? [] : end.result.diagnostics;
    return first === undefined ? { why: "no engine takes the module" } : { why: first.message, loc: first.loc };
  }
  const { error } = end;
  if (error instanceof OpenedCheck || error instanceof WasmUnsupportedError) return { why: error.message, ...(error.loc !== undefined ? { loc: error.loc } : {}) };
  return { why: `the compiler failed on it (${error instanceof Error ? error.message : String(error)})` };
}

/** `last`: the number of the last round. */
export async function buildProgram(build: (added: AddedLowerings) => Promise<CompileResult>, last = ROUNDS.length): Promise<CompileResult> {
  const opened: OpenedBuild = { failed: null, made: false };
  let end: { readonly result: CompileResult } | { readonly error: unknown };
  try {
    end = { result: await buildRounds(build, last, opened) };
  } catch (error) {
    end = { error };
  }
  if (opened.made && !("result" in end && end.result.ok)) return buildRounds(build, last, { failed: openedFailure(end), made: false });
  if ("error" in end) throw end.error;
  return end.result;
}

/** All the rounds, with one state of the opened types. */
async function buildRounds(build: (added: AddedLowerings) => Promise<CompileResult>, last: number, opened: OpenedBuild): Promise<CompileResult> {
  /** What a build came to: its result, or the exception it ended in. */
  type End = { readonly result: CompileResult } | { readonly error: unknown };
  const succeeded = (end: End): boolean => "result" in end && end.result.ok;
  const buildFrom = async (rounds: RoundsBuild): Promise<End> => {
    let end: End;
    try {
      end = { result: await buildAmbientUnions((defaults) => buildAmbientUnions((unions) => build({ unions, defaults, rounds, opened }))) };
    } catch (error) {
      end = { error };
    }
    return succeeded(end) || opened.made || rounds.refused === null ? end : { result: rounds.refused };
  };
  const fromFirst = newRounds(undefined);
  let rounds = fromFirst;
  const first = await buildFrom(rounds);
  let end = first;
  while (!succeeded(end) && !opened.made && rounds.next > 0 && rounds.next <= last) {
    rounds = newRounds(rounds.next);
    end = await buildFrom(rounds);
  }
  // It goes as the first build did, and then has the step. Refused there too,
  // the program says the same, with the step's hint.
  if (!succeeded(end) && !opened.made && fromFirst.stepLeft) {
    const withStep = await buildFrom(newRounds(undefined, true));
    if ("result" in withStep) return withStep.result;
  }
  // Failed every way: as the first build did.
  if (!succeeded(end) && !opened.made) end = first;
  if ("error" in end) throw end.error;
  return end.result;
}

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean; fromRound?: number; newForms?: false; lastStep?: false; openedTypes?: OpenedFailure } => ({
  ambientUnions: a.unions.allowed,
  keptDefaults: a.defaults.allowed,
  ...(a.opened.failed !== null ? { openedTypes: a.opened.failed } : {}),
  ...(a.rounds.from !== undefined ? { fromRound: a.rounds.from } : {}),
  ...(a.rounds.older ? { newForms: false as const } : {}),
  ...(stepWaits(a.rounds) ? { lastStep: false as const } : {}),
});

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult, sourceTexts: () => Map<string, string>): void {
  a.opened.made = lowered.openedTypes === true;
  // Nothing else is tried after such a module, or known of it.
  if (a.opened.made) {
    a.unions.crossed = a.defaults.crossed = false;
    return;
  }
  a.unions.crossed = lowered.ambientUnions === true;
  a.defaults.crossed = lowered.keptDefaults === true;
  if (lowered.module === null && stepWaits(a.rounds)) a.rounds.stepLeft = true;
  const next = lowered.nextRound ?? 0;
  if (next > 0 && (a.rounds.next === 0 || next < a.rounds.next)) a.rounds.next = next;
  if (lowered.module !== null && lowered.newForms !== true) a.rounds.older = true;
  a.rounds.refused = lowered.refusedBefore !== undefined ? { ok: false, diagnostics: lowered.refusedBefore, sourceTexts: sourceTexts() } : null;
}

/** Has the module one of them? Then, if it fails, the next thing to try is
 * the program without it, and nothing else. */
export const hasAdded = (a: AddedLowerings): boolean => a.opened.made || a.unions.crossed || a.defaults.crossed;

/** Does an engine take the module (crossedModuleRuns)? */
export const addedModuleRuns = (a: AddedLowerings, bytes: Uint8Array): boolean =>
  crossedModuleRuns({ allowed: true, crossed: a.opened.made }, bytes) && crossedModuleRuns(a.unions, bytes) && crossedModuleRuns(a.defaults, bytes);
