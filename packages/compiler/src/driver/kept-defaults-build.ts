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
 * while there is such a round, the program is built again from it on.
 *
 * Around all of that, a program that fails every way and has a list under a
 * tuple type (GH #1318) is built once more, all of it, with those compiled
 * (frontend/lowering/refusal-lifts.ts says why no round of the lowering does).
 * The two builds share nothing: each loads its program anew, and what the
 * passes remember hangs on that program (types/pass-memory.ts). If the second
 * fails too, the program fails as the first did, whatever either says. */
import { readFile, writeFile } from "node:fs/promises";
import { emissionChoices } from "../backend/wasm/emitter.js";
import type { LowerResult, TupleLists } from "../frontend/lowering/lower-api.js";
import { hasFallback } from "../frontend/lowering/keep-default.js";
import { leavesRound } from "../frontend/lowering/lowering-rounds.js";
import { type AmbientUnionBuild, buildAmbientUnions, crossedModuleRuns } from "./ambient-union-build.js";
import type { IrModule } from "../ir/nodes.js";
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
  /** LowerOptions.fromRound. */
  readonly from: number | undefined;
  /** The first round its lowerings leave to try (LowerResult.nextRound); 0
   * where no module of theirs has one. */
  next: number;
  /** What a failure of the last module is to say in place of its own
   * (LowerResult.refusedBefore). */
  refused: CompileResult | null;
}

/** What a build came to: its result, or the exception it ended in. */
type End = { readonly result: CompileResult } | { readonly error: unknown };
const succeeded = (end: End): boolean => "result" in end && end.result.ok;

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
 * later rounds that one leaves to try. */
async function buildRounds(build: (added: AddedLowerings) => Promise<CompileResult>, lists: TupleLists): Promise<End> {
  const buildFrom = async (rounds: RoundsBuild): Promise<End> => {
    let end: End;
    try {
      end = { result: await buildAmbientUnions((unions) => buildAmbientUnions((defaults) => build({ unions, defaults, rounds, lists }))) };
    } catch (error) {
      end = { error };
    }
    return succeeded(end) || rounds.refused === null ? end : { result: rounds.refused };
  };
  let rounds: RoundsBuild = { from: undefined, next: 0, refused: null };
  const first = await buildFrom(rounds);
  let end = first;
  while (!succeeded(end) && rounds.next > 0 && leavesRound(rounds.next)) {
    rounds = { from: rounds.next, next: 0, refused: null };
    end = await buildFrom(rounds);
  }
  // Failed every way: as the first build did.
  return succeeded(end) ? end : first;
}

/** The options a lowering gets for them. */
export const addedOptions = (a: AddedLowerings): { ambientUnions: boolean; keptDefaults: boolean; tupleLists: TupleLists; fromRound?: number } =>
  ({ ambientUnions: a.unions.allowed, keptDefaults: a.defaults.allowed, tupleLists: a.lists, ...(a.rounds.from !== undefined ? { fromRound: a.rounds.from } : {}) });

/** Notes which of them the lowering has. */
export function noteAdded(a: AddedLowerings, lowered: LowerResult, sourceTexts: () => Map<string, string>): void {
  a.unions.crossed = lowered.ambientUnions === true;
  a.defaults.crossed = lowered.keptDefaults === true;
  const next = lowered.nextRound ?? 0;
  if (next > 0 && (a.rounds.next === 0 || next < a.rounds.next)) a.rounds.next = next;
  a.rounds.refused = lowered.refusedBefore !== undefined ? { ok: false, diagnostics: lowered.refusedBefore, sourceTexts: sourceTexts() } : null;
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

/** Does an engine take the module (crossedModuleRuns)? */
export const addedModuleRuns = (a: AddedLowerings, bytes: Uint8Array): boolean =>
  crossedModuleRuns(a.unions, bytes) && crossedModuleRuns(a.defaults, bytes);
