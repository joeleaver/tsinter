/* The build of a program that may keep the defaults its `??`s would lose
 * (GH #1026, frontend/lowering/keep-default.ts), and whose ambient unions may
 * cross (ambient-union-build.ts). Both go by one rule: a failure after the
 * lowering builds the program again without what the lowering added. One with
 * both is built again without the defaults first, for that is the module it
 * was compared with. The program without the crossing comes after that, and
 * may keep defaults of its own.
 *
 * A module with kept defaults may only take the place of the one it was
 * compared with. Where a failure of that one would end the build in yet
 * another module (keep-default.ts hasFallback), it is built first
 * (plainFirst), and the kept defaults are used only if it builds (GH #1387).
 *
 * Around both, a module that fails after the lowering may name a round of the
 * lowering to go on from (frontend/lowering/lowering-rounds.ts says which do):
 * while there is such a round, the program is built again from it on. And after
 * a failed module of a round before the new forms' pair, the build without what
 * its lowering added has no round with a new form. That goes for a library's
 * second build too, the one without generic values (compile-wasm-library.ts),
 * which is made inside this one with the same AddedLowerings.
 *
 * The build again without the crossing starts at the first round, and can be
 * refused in every one, while the failed module left a round of the first walk to
 * go on from. The step after the last round (lowering/last-step.ts) then waits,
 * and the walks after the first with it: they come once the rounds that are left
 * have failed too, in one more build from the first round. (A round left in a
 * later walk makes nothing wait: the first walk and its step came before it.)
 *
 * Where all of that fails and a later lift had come on, the program is built as
 * before there was that lift, by all the rules above, and this is the answer
 * (the same header).
 *
 * A module of the lifts that came on together (lowering/lowering-walks.ts) is
 * given only if it is the first of its build that is tried. If anything of it
 * fails, all of that build is dropped, whatever else it came to, and the program
 * is built with its later lifts one by one, by all the rules above.
 *
 * AROUND ALL OF THAT, a program that fails every way and has a list under a
 * tuple type (GH #1318) is built once more, all of it, with those compiled
 * (frontend/lowering/refusal-lifts.ts says why no round of the lowering does).
 * This is the only second whole build: the builds without a crossing or a kept
 * default, from a later round, with the step, and without the newest lift are
 * parts of each of the two. The two share nothing: each loads its program anew,
 * and what the passes remember hangs on that program (types/pass-memory.ts).
 * What the second gives must be a module that an engine takes. If it fails too,
 * the program fails as the first did, whatever either says. So no build here
 * ever takes the place of a program that was given: each is made only after a
 * failure of all before it, and one that fails is dropped.
 *
 * COST: a whole build is one build from the first round, two for a crossing and
 * two for kept defaults, at most one from each round a failed module left, and
 * at most one more from the first round for the step; all of it again without
 * the newest lift, once for each later lift that gave a failing module; one more
 * build from the first round before all that, if a module of lifts together fails;
 * and all of it twice with the lists. */
import { readFile, writeFile } from "node:fs/promises";
import { emissionChoices } from "../backend/wasm/emitter.js";
import type { LowerResult, TupleLists } from "../frontend/lowering/lower-api.js";
import { hasFallback } from "../frontend/lowering/keep-default.js";
import { ROUNDS } from "../frontend/lowering/lowering-rounds.js";
import { leavesRound } from "../frontend/lowering/lowering-walks.js";
import { type AmbientUnionBuild, buildAmbientUnions, engineTakes } from "./ambient-union-build.js";
import type { IrModule } from "../ir/nodes.js";
import { neverLoads } from "./module-loads.js";
import type { CompileResult } from "./options.js";

/** Does the emitter decide the same for `kept` as for the module without the
 * defaults (LowerOptions.emittedAlike)? Their code is the same but for the
 * `??`s and the variables these read (keep-default-agreement.ts). Still, a
 * variable checked for initialization makes its function one that may throw,
 * and a test for a pending exception after a call of that one can raise what
 * is raised a step later without it (GH #1051). Where the emitter refuses
 * `without` there is no program whose answer could change: it is the only
 * module the build could end in, or plainFirst has it built first, which fails
 * the same way. */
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
  readonly lists: TupleLists;
}

/** Which rounds one build may take its module from, and what its lowerings
 * said of that. */
interface RoundsBuild {
  /** LowerOptions.laterLifts. */
  readonly laterLifts: number | undefined;
  /** LowerOptions.liftsTogether is false. */
  readonly oneByOne: boolean;
  /** Has a lowering given a module of lifts that came on together
   * (LowerResult.lift)? "failed": another lowering was made after it. */
  together: "no" | "given" | "failed";
  /** LowerOptions.fromRound. */
  readonly from: number | undefined;
  /** The first round its lowerings leave to try (LowerResult.nextRound); 0
   * where no module of theirs has one. */
  next: number;
  /** Has a lowering given a module of a round before the new forms' pair? The
   * next one, which there is only if that module fails, leaves the forms out
   * (LowerOptions.newForms): the one without the crossing, without the kept
   * defaults, or without a library's generic values. */
  beforeForms: boolean;
  /** What a failure of the last module is to say in place of its own
   * (LowerResult.refusedBefore). */
  refused: CompileResult | null;
  /** May the step after the last round come before the rounds in `next`? They
   * have been tried then, and `next` names only rounds of later walks. */
  readonly stepNow: boolean;
  /** Was a lowering refused that had to leave the step out? */
  stepLeft: boolean;
  /** How many rounds a walk has. */
  readonly last: number;
  /** Must an engine take the last module? */
  mustLoad: boolean;
  /** Did none take it? */
  unloadable: boolean;
  /** Is it for the driver to say what is wrong with the last module, although a
   * later lift gave it (LowerResult.lift)? */
  driverSays: boolean;
  /** The most later lifts there were before one that gave a module
   * (LowerResult.lift); null where none did. */
  older: number | null;
}

/** Does the step wait for the rounds of the first walk that an earlier lowering
 * of the build left? */
const stepWaits = (r: RoundsBuild): boolean => r.from === undefined && !r.stepNow && r.next > 0 && r.next <= r.last;

/** What a build came to: its result, or the exception it ended in. */
type End = { readonly result: CompileResult } | { readonly error: unknown };
const succeeded = (end: End): boolean => "result" in end && end.result.ok;
/** Did the compiler itself fail: an exception, an internal error, a module
 * that no engine takes? */
const broke = (end: End, rounds: RoundsBuild): boolean =>
  rounds.unloadable || "error" in end || (!end.result.ok && end.result.diagnostics.some((d) => d.code === "SC9001"));

/** Did a module of lifts that came on together fail? */
const togetherFailed = (rounds: RoundsBuild, end: End): boolean => rounds.together === "failed" || (rounds.together === "given" && !succeeded(end));

/** The program, built without the lists under a tuple type, or with them where
 * only that builds it (the header). `last`: how many rounds a walk has. */
export async function buildProgram(build: (added: AddedLowerings) => Promise<CompileResult>, last = ROUNDS.length): Promise<CompileResult> {
  const lists: TupleLists = { on: false, asked: false };
  let end = await buildRounds(build, lists, last);
  if (!succeeded(end) && lists.asked) {
    // The IR the failed build tells of, which the next one writes over.
    const irPath = "result" in end && !end.result.ok ? end.result.irPath : undefined;
    const ir = irPath === undefined ? null : await readFile(irPath);
    const withLists = await buildRounds(build, { on: true, asked: false }, last);
    if (succeeded(withLists)) end = withLists;
    else if (irPath !== undefined && ir !== null) await writeFile(irPath, ir);
  }
  if ("error" in end) throw end.error;
  return end.result;
}

/** The program built from its first lowering that gives a module, and from the
 * rounds that one leaves to try. `laterLifts`: LowerOptions.laterLifts, for the
 * build without the newest, which has the others one by one (`oneByOne`). */
async function buildRounds(build: (added: AddedLowerings) => Promise<CompileResult>, lists: TupleLists, last: number, laterLifts?: number, oneByOne = false): Promise<End> {
  const buildFrom = async (rounds: RoundsBuild): Promise<End> => {
    let end: End;
    try {
      end = { result: await buildAmbientUnions((unions) => buildAmbientUnions((defaults) => build({ unions, defaults, rounds, lists }))) };
    } catch (error) {
      end = { error };
    }
    if (broke(end, rounds)) rounds.driverSays = false;
    return succeeded(end) || rounds.refused === null ? end : { result: rounds.refused };
  };
  const starting = (from?: number, stepNow = false): RoundsBuild =>
    ({ laterLifts, oneByOne, together: "no", from, next: 0, beforeForms: false, refused: null, stepNow, stepLeft: false, last, mustLoad: false, unloadable: false, driverSays: false, older: null });
  /** `end`, or where that failed what the rounds come to that it left. */
  const goOn = async (begun: RoundsBuild, end: End): Promise<End> => {
    let rounds = begun;
    let now = end;
    while (!succeeded(now) && rounds.next > 0 && leavesRound(rounds.next, last)) {
      rounds = starting(rounds.next);
      now = await buildFrom(rounds);
    }
    return now;
  };
  /** The build whose failure is the program's. */
  let begun = starting();
  let first = await buildFrom(begun);
  if (togetherFailed(begun, first)) return buildRounds(build, lists, last, laterLifts, true);
  let end = await goOn(begun, first);
  // It goes as the first build did, and then has the step and the further walks.
  // Refused there too, the program says the same, with the step's hint.
  if (!succeeded(end) && begun.stepLeft) {
    const again = starting(undefined, true);
    const withStep = await buildFrom(again);
    if (togetherFailed(again, withStep)) return buildRounds(build, lists, last, laterLifts, true);
    end = await goOn(again, withStep);
    if ("result" in withStep) [begun, first] = [again, withStep];
  }
  if (succeeded(end)) return end;
  // Failed every way: as the program without the newest lift, if one came on
  // (a round to go on from is of the same walk); else as the first build did.
  return begun.older !== null && !begun.driverSays ? buildRounds(build, lists, last, begun.older, true) : first;
}

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean; tupleLists: TupleLists; fromRound?: number; laterLifts?: number; liftsTogether?: false; newForms?: false; lastStep?: false } => ({
  ambientUnions: a.unions.allowed,
  keptDefaults: a.defaults.allowed,
  tupleLists: a.lists,
  ...(a.rounds.from !== undefined ? { fromRound: a.rounds.from } : {}),
  ...(a.rounds.laterLifts !== undefined ? { laterLifts: a.rounds.laterLifts } : {}),
  ...(a.rounds.oneByOne ? { liftsTogether: false as const } : {}),
  ...(a.rounds.beforeForms ? { newForms: false as const } : {}),
  ...(stepWaits(a.rounds) ? { lastStep: false as const } : {}),
});

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult, sourceTexts: () => Map<string, string>): void {
  a.unions.crossed = lowered.ambientUnions === true;
  a.defaults.crossed = lowered.keptDefaults === true;
  if (lowered.module === null && stepWaits(a.rounds)) a.rounds.stepLeft = true;
  if (a.rounds.together !== "no") a.rounds.together = "failed";
  else if (lowered.lift?.together === true) a.rounds.together = "given";
  const next = lowered.nextRound ?? 0;
  const tried = a.rounds.stepNow && next <= a.rounds.last;
  if (next > 0 && !tried && (a.rounds.next === 0 || next < a.rounds.next)) a.rounds.next = next;
  if (lowered.module !== null && lowered.newForms !== true) a.rounds.beforeForms = true;
  a.rounds.refused = lowered.refusedBefore !== undefined ? { ok: false, diagnostics: lowered.refusedBefore, sourceTexts: sourceTexts() } : null;
  a.rounds.mustLoad = lowered.lift !== undefined || a.lists.on;
  a.rounds.unloadable = false;
  a.rounds.driverSays = lowered.lift?.driverSays === true;
  if (lowered.lift !== undefined) a.rounds.older = Math.max(a.rounds.older ?? 0, lowered.lift.older);
}

/** The lowering without the kept defaults of `lowered`, where that one has to
 * build before `lowered` may take its place: where the build would go on to a
 * different module should it fail. Null for every other. (The C compiler is
 * left out of that first build: it would double the slowest step.) */
export function plainFirst(lowered: LowerResult): LowerResult | null {
  const plain = lowered.withoutKeptDefaults;
  return plain !== undefined && hasFallback(plain) ? plain : null;
}

/** Has the module one of them? Then, if it fails, the next thing to try is
 * the program without it, and nothing else. */
export const hasAdded = (a: AddedLowerings): boolean => a.unions.crossed || a.defaults.crossed;

/** Is a failure of the module nothing to go on from: the program is built one by
 * one then (the header)? */
export const failsWhole = (a: AddedLowerings): boolean => a.rounds.together !== "no";

/** Is an engine asked about the module for what it was added (addedModuleRuns)? */
const asksEngine = (a: AddedLowerings, trial: boolean): boolean => hasAdded(a) || (a.rounds.mustLoad && !trial);

/** May the module go out? One with the crossing, with kept defaults, or that
 * only a later lift (lowering-rounds.ts) or the build with the lists under a
 * tuple type gave, must be one that an engine takes: where it is not, that is a
 * failure of the emitter that no check before it reports. `trial`: the module is
 * only built because another is to take its place (plainFirst). That one is asked
 * about itself, so for the lift or the lists this one need not load. */
export function addedModuleRuns(a: AddedLowerings, bytes: Uint8Array, trial = false): boolean {
  const runs = !asksEngine(a, trial) || engineTakes(bytes);
  a.rounds.unloadable = !runs;
  return runs;
}

/** Is a module that addedModuleRuns let through, for the `wasm` lane, one that
 * no engine loads (module-loads.ts, GH #1399)? Then it is refused, like one the
 * emitter refuses: what is left to try is tried, as on wasm-native. One asked
 * about above has loaded and is not asked about again. A trial is not asked
 * about: it never goes out, and the module that takes its place may load. */
export const finishedNeverLoads = (a: AddedLowerings, bytes: Uint8Array, trial = false): boolean =>
  !trial && !asksEngine(a, false) && neverLoads(bytes);
