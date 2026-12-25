/* The build of a program whose ambient unions may cross (GH #1001).
 *
 * The lowering has already compared the program with the crossing to the one
 * without it (frontend/lowering/ambient-union-rounds.ts). What comes after it
 * can still fail with the crossing only: a check of the driver, a refusal or
 * an exception of the backend, a module no engine takes. Then the program is
 * built from the start without the crossing, its fallbacks included, so no
 * failure of the crossing's reaches it. Every build mode asks here. The
 * lowering asks here too, for the emitter's part of its comparison.
 *
 * The same goes for the object rests that ask a copy for its original
 * (GH #312, frontend/lowering/lost-fields/): `buildProgram` tries both. */
import { computeMayThrow } from "../backend/shared/may-throw.js";
import { emissionGates } from "../backend/wasm/emitter.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import type { IrModule } from "../ir/nodes.js";
import type { CompileResult } from "./options.js";

/** One of the two things a build may leave out, and what the build says of
 * it while it runs. */
export interface OptionalLowering {
  /** May the program's ambient unions cross (or its rests ask)? */
  readonly allowed: boolean;
  /** Set once the lowering answers: its module has the crossing. */
  crossed: boolean;
}

/** Both, for one build. */
export interface OptionalLowerings {
  readonly unions: OptionalLowering;
  readonly rests: OptionalLowering;
}

/** Has the module one of them? Then, if it fails, the next thing to try is
 * the program without it, and nothing else. */
export const hasOptional = (o: OptionalLowerings): boolean => o.unions.crossed || o.rests.crossed;

/** The options a lowering gets for them. */
export const optionalOptions = (o: OptionalLowerings): { ambientUnions: boolean; lostFields: boolean } => ({ ambientUnions: o.unions.allowed, lostFields: o.rests.allowed });

/** Notes which of them the lowering has. */
export function noteLowered(o: OptionalLowerings, lowered: LowerResult): void {
  o.unions.crossed = lowered.ambientUnions === true;
  o.rests.crossed = lowered.lostFields === "carried";
}

/** The build of a program: without its asking rests where it fails with them,
 * and then without its crossing where it fails with that. */
export const buildProgram = (build: (o: OptionalLowerings) => Promise<CompileResult>): Promise<CompileResult> =>
  buildOptional((unions) => buildOptional((rests) => build({ unions, rests })));

/** The build with the crossing if it succeeds, else the one without. A
 * program whose lowering has no crossing is built once, and the outcome is
 * its own, an exception included. */
export async function buildOptional(build: (unions: OptionalLowering) => Promise<CompileResult>): Promise<CompileResult> {
  const unions: OptionalLowering = { allowed: true, crossed: false };
  try {
    const built = await build(unions);
    if (built.ok || !unions.crossed) return built;
  } catch (e) {
    if (!unions.crossed) throw e;
  }
  return build({ allowed: false, crossed: false });
}

/** The emitter's gates (assembler/init-gates.ts) a module with the crossing
 * may have on and the baseline off. The code only the crossing compiled may
 * never run, so the question for each is what the gate's readers do with the
 * values and calls of the BASELINE's code. Leaving the crossing out is no safe
 * answer to a doubt: it stops every use of the globals that works with it
 * (AGV-37..39). The other gates are the module's own nature (an event loop, a
 * host call, an exit code) or make shared code stop (a key spelled like a
 * symbol's, a reflection on the global object), and must be the same.
 *
 * Two of them do change what the baseline's code does. Only `undefMarksLive`
 * is handled: the emitter is told that the crossing alone turned it on
 * (IrModule.crossingOnly) and keeps to the baseline there. `mayThrowIndirect`
 * is known to give wrong output in some programs (GH #1051). For the other
 * three the reason is from reading, and from programs written to break it,
 * none of which did; that no program can is not proved. */
const MAY_GROW: ReadonlySet<string> = new Set([
  // By reading. On with a string concatenation. Its readers handle ropes,
  // which only a concatenation makes, and ask first whether the string is
  // flat: the baseline's all are, and answer themselves.
  "nodesLive",
  // By reading. On with a string or regular expression method that takes a
  // piece. Its readers handle windows on another string's characters; a flat
  // string is the window from 0 to its length. A use that did not flatten one
  // would be no valid module (crossedModuleRuns), a window being another type.
  "strViewsLive",
  // Handled. On with a checked exit into a composite type, a copy that may
  // lack a key, or a function made dynamic (ir-facts.ts moduleCanLackKey). An
  // undefined field then counts as absent once a check has let a value without
  // a required key through, and a program that also stored an explicit
  // undefined stops (S119 (i)). The baseline can have such a check with the
  // gate off, where moduleCanLackKey does not look: a write under a computed
  // key into a declared field (record/keyed-access.ts) does. So the stop waits
  // until a use of the crossing has begun (undef/slot-undef.ts
  // fieldAbsentHelper), whichever check set the mark; before that the field is
  // present, as in the baseline (AGV-40, AGV-41). A field that only lacks its
  // key counts as absent, as in Node, where the baseline has it present. Not
  // handled: an undefined stored under a computed key sets no mark, so after
  // such a check that field counts as absent too, and the baseline is right
  // (GH #1042).
  "undefMarksLive",
  // By reading. On with a live view of a typed value. Its readers ask whether
  // a dynamic value is a view, which only the node that turns it on makes. One
  // reader asks something else: a name looked up in a dynamic process.env is
  // cut at a NUL (dyn/env-record.ts cutEnvViewName). Only a copy made from
  // process.env's own record is marked so, and Node cuts the name there too:
  // the cut is Node's answer. It would be wrong only for a name with a NUL
  // written into that copy, and the lowering refuses the ways tried to reach
  // the copy without a view (S125). Unproved: that there is no other.
  "viewsLive",
  // Not handled, and known to give wrong output in some programs (GH #1051).
  // On with a function value that may throw. It adds the check for a pending
  // exception after a call through a function value, and makes the functions
  // with such calls ones that may throw; an override that may throw adds
  // checks in the same way. The analysis (may-throw.ts) misses some throws,
  // and one it misses is not checked for after the call that threw it. The
  // baseline runs on past it, and a new check can raise it in an inner `try`
  // it does not belong to. It stays in the list because leaving it out would
  // stop programs whose crossing works (AGV-37).
  "mayThrowIndirect",
]);

/** Is `crossed` emitted as `baseline` is, in what the emitter decides for a
 * module as a whole (LowerOptions.emitterGrowth)? The gates only `crossed`
 * has on, or null where it is not. What only a library's exports
 * reach is not seen here: its boundary is made after the lowering. Counting it
 * would leave out the crossing of an export that hands a typed array or a
 * structured clone to a global (the library row p5-ambient-union-kept), and no
 * library was found whose own code a gate turned on that way changes. A host
 * function its contract does not give fails the build, which falls back.
 *
 * `sameThrows`: no function of the baseline may come to need a check for a
 * pending exception either (GH #1051). The asking rests (GH #312) are held to
 * that: leaving them out only leaves a rest as empty as it was. */
export function emitterGrowth(baseline: IrModule, crossed: IrModule, sameThrows: boolean): Pick<IrModule, "crossingOnly" | "viewFnsApart"> | null {
  const may = sameThrows ? computeMayThrow(baseline) : null;
  const marks: Pick<IrModule, "viewFnsApart"> = may !== null && !may.indirect ? { viewFnsApart: true } : {};
  const marked = { ...crossed, ...marks };
  if (may !== null && !throwsAlike(baseline, may, marked)) return null;
  const [b, c] = [emissionGates(baseline), emissionGates(marked)];
  const crossingOnly = [...c].filter((g) => !b.has(g));
  return [...b].every((g) => c.has(g)) && crossingOnly.every((g) => MAY_GROW.has(g)) ? { ...marks, crossingOnly } : null;
}

/** Do the same functions, of those both have, count as ones that may throw? */
function throwsAlike(baseline: IrModule, may: ReturnType<typeof computeMayThrow>, other: IrModule): boolean {
  const others = computeMayThrow(other);
  const both = new Set(other.functions.map((f) => f.name));
  return may.indirect === others.indirect && baseline.functions.every((f) => !both.has(f.name) || may.fns.has(f.name) === others.fns.has(f.name));
}

/** Node's own, which the project's libraries (no DOM) do not declare. */
const engine = globalThis as unknown as { WebAssembly: { validate(bytes: Uint8Array): boolean } };

/** Does an engine take a module with one of the two? One it does not is a
 * failure of the emitter that no check before it reports. */
export function optionalModuleRuns(o: OptionalLowerings, bytes: Uint8Array): boolean {
  return !hasOptional(o) || engine.WebAssembly.validate(bytes);
}
