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
 * Explicit type arguments put right (GH #1438,
 * frontend/lowering/calls/type-argument-order.ts) are the first thing given up,
 * inside both: whatever fails with them is built again with those arguments
 * where they went by position, before anything else is left out. And they are
 * only used if the module with them there builds too (byPositionBuilds). Else
 * the program without them would go on to another module, which may lack a
 * function that this one has.
 *
 * Around all that, a module that fails after the lowering may name a round of the
 * lowering to go on from (frontend/lowering/lowering-rounds.ts says which do):
 * while there is such a round, the program is built again from it on. Where all
 * fail and a later lift had come on, the program is built as before there was
 * that lift, and this is the answer (the same header).
 *
 * Around all of that, a program that fails every way and has a list under a
 * tuple type (GH #1318) is built once more, all of it, with those compiled
 * (frontend/lowering/refusal-lifts.ts says why no round of the lowering does).
 * The two builds share nothing: each loads its program anew, and what the
 * passes remember hangs on that program (types/pass-memory.ts). What the second
 * gives must be a module that an engine takes. If it fails too, the program
 * fails as the first did, whatever either says. */
import { readFile, writeFile } from "node:fs/promises";
import { emissionChoices, emitWasmModule } from "../backend/wasm/emitter.js";
import type { LowerResult, TupleLists } from "../frontend/lowering/lower-api.js";
import { hasFallback } from "../frontend/lowering/keep-default.js";
import { leavesRound } from "../frontend/lowering/lowering-rounds.js";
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
  /** The same for the type arguments put right (GH #1438). */
  readonly order: AmbientUnionBuild;
  readonly rounds: RoundsBuild;
  readonly lists: TupleLists;
}

/** Which rounds one build may take its module from, and what its lowerings
 * said of that. */
interface RoundsBuild {
  /** LowerOptions.laterLifts. */
  readonly laterLifts: number | undefined;
  /** LowerOptions.fromRound. */
  readonly from: number | undefined;
  /** The first round its lowerings leave to try (LowerResult.nextRound); 0
   * where no module of theirs has one. */
  next: number;
  /** What a failure of the last module is to say in place of its own
   * (LowerResult.refusedBefore). */
  refused: CompileResult | null;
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

/** What a build came to: its result, or the exception it ended in. */
type End = { readonly result: CompileResult } | { readonly error: unknown };
const succeeded = (end: End): boolean => "result" in end && end.result.ok;
/** Did the compiler itself fail: an exception, an internal error, a module
 * that no engine takes? */
const broke = (end: End, rounds: RoundsBuild): boolean =>
  rounds.unloadable || "error" in end || (!end.result.ok && end.result.diagnostics.some((d) => d.code === "SC9001"));

/** The program, built without the lists under a tuple type, or with them where
 * only that builds it (the header). */
export async function buildProgram(build: (added: AddedLowerings) => Promise<CompileResult>): Promise<CompileResult> {
  const lists: TupleLists = { on: false, asked: false };
  let end = await buildRounds(build, lists);
  if (!succeeded(end) && lists.asked) {
    // The IR the failed build tells of, which the next one writes over.
    const irPath = "result" in end && !end.result.ok ? end.result.irPath : undefined;
    const ir = irPath === undefined ? null : await readFile(irPath);
    const withLists = await buildRounds(build, { on: true, asked: false });
    if (succeeded(withLists)) end = withLists;
    else if (irPath !== undefined && ir !== null) await writeFile(irPath, ir);
  }
  if ("error" in end) throw end.error;
  return end.result;
}

/** The program built from its first lowering that gives a module, and from the
 * later rounds that one leaves to try. `laterLifts`: LowerOptions.laterLifts,
 * for the build without the newest. */
async function buildRounds(build: (added: AddedLowerings) => Promise<CompileResult>, lists: TupleLists, laterLifts?: number): Promise<End> {
  const buildFrom = async (rounds: RoundsBuild): Promise<End> => {
    let end: End;
    try {
      end = { result: await buildAmbientUnions((unions) => buildAmbientUnions((defaults) => buildAmbientUnions((order) => build({ unions, defaults, order, rounds, lists })))) };
    } catch (error) {
      end = { error };
    }
    if (broke(end, rounds)) rounds.driverSays = false;
    return succeeded(end) || rounds.refused === null ? end : { result: rounds.refused };
  };
  const starting = (from: number | undefined): RoundsBuild =>
    ({ laterLifts, from, next: 0, refused: null, mustLoad: false, unloadable: false, driverSays: false, older: null });
  let rounds = starting(undefined);
  const first = await buildFrom(rounds);
  const { older, driverSays } = rounds;
  let end = first;
  while (!succeeded(end) && rounds.next > 0 && leavesRound(rounds.next)) {
    rounds = starting(rounds.next);
    end = await buildFrom(rounds);
  }
  if (succeeded(end)) return end;
  // Failed every way: as the program without the newest lift, if one came on
  // (a round to go on from is of the same walk); else as the first build did.
  return older !== null && !driverSays ? buildRounds(build, lists, older) : first;
}

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean; typeArguments: boolean; tupleLists: TupleLists; fromRound?: number; laterLifts?: number } =>
  ({ ambientUnions: a.unions.allowed, keptDefaults: a.defaults.allowed, typeArguments: a.order.allowed, tupleLists: a.lists, ...(a.rounds.from !== undefined ? { fromRound: a.rounds.from } : {}), ...(a.rounds.laterLifts !== undefined ? { laterLifts: a.rounds.laterLifts } : {}) });

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult, sourceTexts: () => Map<string, string>): void {
  a.unions.crossed = lowered.ambientUnions === true;
  a.defaults.crossed = lowered.keptDefaults === true;
  a.order.crossed = lowered.byPosition !== undefined;
  const next = lowered.nextRound ?? 0;
  if (next > 0 && (a.rounds.next === 0 || next < a.rounds.next)) a.rounds.next = next;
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

/** Do the modules build that a program would come to without its type arguments
 * put right (LowerResult.byPosition)? `prepare`: what a module needs before it
 * is emitted; false if it is refused there. */
export function byPositionBuilds(lowered: LowerResult, sourceTexts: Map<string, string>, prepare: (mod: IrModule) => boolean = () => true): boolean {
  const was = lowered.byPosition;
  if (was === undefined) return true;
  try {
    return [plainFirst(was), was].every((r) => r === null || (prepare(r.module!) && engineTakes(emitWasmModule(r.module!, sourceTexts))));
  } catch {
    // Whatever it died of, the build without them tells.
    return false;
  }
}

/** Has the module one of them? Then, if it fails, the next thing to try is
 * the program without it, and nothing else. */
const hasAdded = (a: AddedLowerings): boolean => a.unions.crossed || a.defaults.crossed || a.order.crossed;

/** Does a build that failed go on to the module without the generic functions of
 * its `any` slots? Not one that has anything added. But where it has only type
 * arguments put right and is `invalid`, the module these were compared with is
 * that one (type-argument-order.ts asWhole). */
export const goesOnWithoutValues = (a: AddedLowerings, invalid: boolean): boolean =>
  !hasAdded(a) || (invalid && !a.unions.crossed && !a.defaults.crossed);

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
