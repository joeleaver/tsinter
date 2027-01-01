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
 * fails, all of that build is dropped, whatever else it came to and asked for,
 * and the same whole build is made again from its start with the later lifts one
 * by one, by all the rules above. That is a part of the whole build it is in,
 * comes before the next one below, and is not one of their list.
 *
 * AROUND ALL OF THAT, a program that fails every way may be built once or twice
 * more, all of it (WHOLE_BUILDS; analyze() asks the same code, buildFurther):
 * with the lists under a tuple type compiled, if it has one (GH #1318,
 * frontend/lowering/refusal-lifts.ts says why no round of the lowering does),
 * and, if that gives nothing either, with the phantom fields
 * (LowerOptions.phantomFields, GH #1166), if two of its shapes differ in nothing
 * else. Both are asked for by the first of the whole builds. The lists come
 * first, as they are the older: what they build is the program it was before
 * there were phantom fields. The phantoms' build is without the lists, though
 * they were asked for: a program may ask for them and build with the phantoms
 * alone, and with both on it could come out another. One that needs both stays
 * refused. A fourth build could give it, and every refused program that asks for
 * both would pay for that.
 * These are the only further whole builds, and the list is closed: one more is a
 * decision for the project's lead, as every refused program that asks for it
 * would pay for it. The builds without a crossing or a kept default, from a
 * later round, with the step, and without the newest lift are parts of each of
 * the three. They share nothing: each loads its program
 * anew, and what the passes remember hangs on that program (types/pass-memory.ts).
 * What the second or third gives must be a module that an engine takes, as the
 * forms can reach a mistake of the emitter's in lines that have nothing to do
 * with them (GH #1084). If they fail too, the program fails as the first did,
 * whatever they say. So no build here ever takes the place of a program that was
 * given: each is made only after a failure of all before it, and one that fails
 * is dropped.
 * TSINTER_FIRST_BUILD_ONLY=1, for work on the compiler, leaves the further ones
 * out: a refused program says at once what the first has to say, and one that
 * only they give is refused too.
 * Once a rule of the phantom fields has refused a module (lowering-rounds.ts
 * ruledOut), the rest of that lowering of the program gives none. So where later
 * lifts are left out one at a time, one that could be left out after that stays
 * on. Where it was a walk of lifts together, they come on one by one instead,
 * and only the walks of that way count (lowering-walks.ts).
 *
 * COST: a whole build is one build from the first round, two for a crossing and
 * two for kept defaults, at most one from each round a failed module left, and
 * at most one more from the first round for the step; all of it again without
 * the newest lift, once for each later lift that gave a failing module; one more
 * build from the first round, or two with the step, before all that, if a module
 * of lifts together fails; and all of it once more for the lists and once more
 * for the phantom fields, where they were asked for. */
import { readFile, rm, writeFile } from "node:fs/promises";
import { emissionChoices } from "../backend/wasm/emitter.js";
import { carryScanOn } from "../frontend/lowering/carried-copies.js";
import { copyProofOn } from "../frontend/lowering/copy-proof.js";
import type { LowerResult, TupleLists } from "../frontend/lowering/lower-api.js";
import { hasFallback } from "../frontend/lowering/keep-default.js";
import { ROUNDS } from "../frontend/lowering/lowering-rounds.js";
import { leavesRound } from "../frontend/lowering/lowering-walks.js";
import { type AmbientUnionBuild, buildAmbientUnions, engineTakes } from "./ambient-union-build.js";
import { runSteps, runStepsNow, type Steps, wait } from "./build-steps.js";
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
  readonly phantoms: PhantomBuild;
  /** What the build tells of its copies (frontend/lowering/copy-proof.ts). */
  copyProof?: readonly string[] | undefined;
  /** LowerResult.carryScan, likewise. */
  carryScan?: readonly string[] | undefined;
}

/** One build of the program, with what it may add. */
type Build = (added: AddedLowerings) => Steps<CompileResult>;

/** The phantom fields in one whole build (the header). */
export interface PhantomBuild {
  readonly on: boolean;
  /** Did a lowering ask for them (LowerResult.asksPhantoms)? */
  asked: boolean;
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

/** The rounds of one build before its first lowering. */
const startingRounds = (last: number, { laterLifts, oneByOne = false, from, stepNow = false }: Partial<Pick<RoundsBuild, "laterLifts" | "oneByOne" | "from" | "stepNow">> = {}): RoundsBuild =>
  ({ laterLifts, oneByOne, together: "no", from, next: 0, beforeForms: false, refused: null, stepNow, stepLeft: false, last, mustLoad: false, unloadable: false, driverSays: false, older: null });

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

/** What a whole build has on in every lowering. */
interface OnThroughout {
  readonly lists: boolean;
  readonly phantoms: boolean;
}

/** The whole builds of a program, in order (the header). At most three, which
 * the type holds: DON'T ADD ONE, or widen the type for it, without the decision
 * of the project's lead. A lift that needs a whole build shares one of these. */
const WHOLE_BUILDS = [
  { lists: false, phantoms: false },
  { lists: true, phantoms: false },
  { lists: false, phantoms: true },
] as const satisfies readonly [OnThroughout, OnThroughout?, OnThroughout?];

/** The whole builds to try, in order, after the first one failed: those with
 * nothing on that its lowerings did not ask for. */
const furtherBuilds = (asked: OnThroughout): OnThroughout[] =>
  WHOLE_BUILDS.slice(1).filter((on) => (asked.lists || !on.lists) && (asked.phantoms || !on.phantoms));

/** One of them, and what its lowerings asked for. */
type WholeBuild = Pick<AddedLowerings, "lists" | "phantoms">;
const wholeBuild = ({ lists, phantoms }: OnThroughout): WholeBuild => ({ lists: { on: lists, asked: false }, phantoms: { on: phantoms, asked: false } });

/** The program, from the first whole build that gives it: the one without the
 * lists under a tuple type and the phantom fields, the one with the lists, the
 * one with the phantom fields (the header). `last`: how many rounds a walk has. */
export const buildProgram = (build: (added: AddedLowerings) => Promise<CompileResult>, last = ROUNDS.length): Promise<CompileResult> =>
  runSteps(programSteps((added) => wait(build(added)), last));

/** buildProgram, in steps. */
export function* programSteps(build: Build, last = ROUNDS.length): Steps<CompileResult> {
  if (!copyProofOn() && !carryScanOn()) return yield* wholeBuilds(build, last);
  // What they say of the copies is printed for the build that is the answer.
  const told = new WeakMap<CompileResult, readonly string[]>();
  const answer = yield* wholeBuilds(function* (added) {
    const result = yield* build(added);
    const lines = [...(added.copyProof ?? []), ...(added.carryScan ?? [])];
    if (lines.length > 0) told.set(result, lines);
    return result;
  }, last);
  process.stderr.write(`${(told.get(answer) ?? [...(copyProofOn() ? ["[copies] none listed: the program was refused before its copies were judged"] : []), ...(carryScanOn() ? ["[carry] nothing judged: the program was refused before"] : [])]).join("\n")}\n`);
  return answer;
}

function* wholeBuilds(build: Build, last: number): Steps<CompileResult> {
  const first = wholeBuild(WHOLE_BUILDS[0]);
  const end = yield* buildRounds(build, first, last);
  const asked: OnThroughout = { lists: first.lists.asked, phantoms: first.phantoms.asked };
  if (!succeeded(end) && furtherBuilds(asked).length > 0) {
    // The IR the failed build tells of, which the next ones write over.
    const irPath = "result" in end && !end.result.ok ? end.result.irPath : undefined;
    const ir = irPath === undefined ? null : yield* wait(readFile(irPath));
    const built = yield* buildFurther(build, asked, last);
    if (built !== null) return built;
    if (irPath !== undefined && ir !== null) yield* wait(writeFile(irPath, ir));
  }
  if ("error" in end) throw end.error;
  return end.result;
}

/** The program from the further whole builds, for one whose first gave nothing
 * and asked for `asked`; null where they give nothing either. */
export function* buildFurther(build: Build, asked: OnThroughout, last = ROUNDS.length): Steps<CompileResult | null> {
  if (process.env.TSINTER_FIRST_BUILD_ONLY === "1") return null;
  for (const on of furtherBuilds(asked)) {
    const built = yield* buildRounds(build, wholeBuild(on), last);
    if ("result" in built && built.result.ok) return built.result;
  }
  return null;
}

/** For analyze(), which has the first lowering of the program already, with a
 * module of lifts together (LowerResult.lift): does that module build, or are
 * the lifts to come on one by one? `build`: the rest of its build. */
export function togetherHolds(build: Build): boolean {
  try {
    const none = { allowed: true, crossed: false };
    return runStepsNow(build({ unions: { ...none }, defaults: { ...none }, rounds: startingRounds(ROUNDS.length), ...wholeBuild(WHOLE_BUILDS[0]) })).ok;
  } catch {
    return false;
  }
}

/** The program built from its first lowering that gives a module, and from the
 * rounds that one leaves to try. `laterLifts`: LowerOptions.laterLifts, for the
 * build without the newest, which has the others one by one (`oneByOne`). */
function* buildRounds(build: Build, whole: WholeBuild, last: number, laterLifts?: number, oneByOne = false): Steps<End> {
  /** What the builds before this one asked for: more is asked by it alone. */
  const before = { lists: whole.lists.asked, phantoms: whole.phantoms.asked };
  /** The build again with the lifts one by one, after a module of lifts together
   * failed. What the dropped one asked for is forgotten: the first walk asks
   * again, and no other walk of it has a say in the further whole builds. So is
   * the IR it wrote: the program can now be refused without any. */
  const singly = function* (failed: End): Steps<End> {
    const irPath = "result" in failed && !failed.result.ok ? failed.result.irPath : undefined;
    if (irPath !== undefined) yield* wait(rm(irPath, { force: true }));
    whole.lists.asked = before.lists;
    whole.phantoms.asked = before.phantoms;
    return yield* buildRounds(build, whole, last, laterLifts, true);
  };
  const buildFrom = function* (rounds: RoundsBuild): Steps<End> {
    let end: End;
    try {
      end = { result: yield* buildAmbientUnions((unions) => buildAmbientUnions((defaults) => build({ unions, defaults, rounds, ...whole }))) };
    } catch (error) {
      end = { error };
    }
    if (broke(end, rounds)) rounds.driverSays = false;
    return succeeded(end) || rounds.refused === null ? end : { result: rounds.refused };
  };
  const starting = (from?: number, stepNow = false): RoundsBuild => startingRounds(last, { laterLifts, oneByOne, from, stepNow });
  /** `end`, or where that failed what the rounds come to that it left. */
  const goOn = function* (begun: RoundsBuild, end: End): Steps<End> {
    let rounds = begun;
    let now = end;
    while (!succeeded(now) && rounds.next > 0 && leavesRound(rounds.next, last)) {
      rounds = starting(rounds.next);
      now = yield* buildFrom(rounds);
    }
    return now;
  };
  /** The build whose failure is the program's. */
  let begun = starting();
  let first = yield* buildFrom(begun);
  if (togetherFailed(begun, first)) return yield* singly(first);
  let end = yield* goOn(begun, first);
  // It goes as the first build did, and then has the step and the further walks.
  // Refused there too, the program says the same, with the step's hint.
  if (!succeeded(end) && begun.stepLeft) {
    const again = starting(undefined, true);
    const withStep = yield* buildFrom(again);
    if (togetherFailed(again, withStep)) return yield* singly(withStep);
    end = yield* goOn(again, withStep);
    if ("result" in withStep) [begun, first] = [again, withStep];
  }
  if (succeeded(end)) return end;
  // Failed every way: as the program without the newest lift, if one came on
  // (a round to go on from is of the same walk); else as the first build did.
  return begun.older !== null && !begun.driverSays ? yield* buildRounds(build, whole, last, begun.older, true) : first;
}

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean; tupleLists: TupleLists; fromRound?: number; laterLifts?: number; liftsTogether?: false; newForms?: false; phantomFields?: true; lastStep?: false } => ({
  ambientUnions: a.unions.allowed,
  keptDefaults: a.defaults.allowed,
  tupleLists: a.lists,
  ...(a.rounds.from !== undefined ? { fromRound: a.rounds.from } : {}),
  ...(a.rounds.laterLifts !== undefined ? { laterLifts: a.rounds.laterLifts } : {}),
  ...(a.rounds.oneByOne ? { liftsTogether: false as const } : {}),
  ...(a.rounds.beforeForms ? { newForms: false as const } : {}),
  ...(stepWaits(a.rounds) ? { lastStep: false as const } : {}),
  ...(a.phantoms.on ? { phantomFields: true as const } : {}),
});

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult, sourceTexts: () => Map<string, string>): void {
  a.unions.crossed = lowered.ambientUnions === true;
  a.copyProof = lowered.copyProof;
  a.carryScan = lowered.carryScan;
  a.defaults.crossed = lowered.keptDefaults === true;
  if (lowered.asksPhantoms === true) a.phantoms.asked = true;
  if (lowered.module === null && stepWaits(a.rounds)) a.rounds.stepLeft = true;
  if (a.rounds.together !== "no") a.rounds.together = "failed";
  else if (lowered.lift?.together === true) a.rounds.together = "given";
  const next = lowered.nextRound ?? 0;
  const tried = a.rounds.stepNow && next <= a.rounds.last;
  if (next > 0 && !tried && (a.rounds.next === 0 || next < a.rounds.next)) a.rounds.next = next;
  if (lowered.module !== null && lowered.newForms !== true) a.rounds.beforeForms = true;
  a.rounds.refused = lowered.refusedBefore !== undefined ? { ok: false, diagnostics: lowered.refusedBefore, sourceTexts: sourceTexts() } : null;
  a.rounds.mustLoad = lowered.lift !== undefined || a.lists.on || a.phantoms.on;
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
 * tuple type or with the phantom fields gave, must be one that an engine takes: where it is not, that is a
 * failure of the emitter that no check before it reports. `trial`: the module is
 * only built because another is to take its place (plainFirst). That one is asked
 * about itself, so for the lift, the lists or the phantoms this one need not load. */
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
