/* The build of a program whose ambient unions may cross (GH #1001).
 *
 * The lowering has already compared the program with the crossing to the one
 * without it (frontend/lowering/ambient-union-rounds.ts). What comes after it
 * can still fail with the crossing only: a check of the driver, a refusal or
 * an exception of the backend, a module no engine takes. Then the program is
 * built from the start without the crossing, its fallbacks included, so no
 * failure of the crossing's reaches it. Every build mode asks here. The
 * lowering asks here too, for the emitter's part of its comparison. */
import { computeMayThrow } from "../backend/shared/may-throw.js";
import { emissionGates } from "../backend/wasm/emitter.js";
import type { IrModule } from "../ir/nodes.js";
import type { CompileResult } from "./options.js";

/** What a build says of itself while it runs. */
export interface AmbientUnionBuild {
  /** May the program's ambient unions cross? */
  readonly allowed: boolean;
  /** Set once the lowering answers: its module has the crossing. */
  crossed: boolean;
}

/** The build with the crossing if it succeeds, else the one without. A
 * program whose lowering has no crossing is built once, and the outcome is
 * its own, an exception included. `died` is told of one with the crossing. */
export async function buildAmbientUnions(build: (unions: AmbientUnionBuild) => Promise<CompileResult>, died?: (e: unknown) => void): Promise<CompileResult> {
  const unions: AmbientUnionBuild = { allowed: true, crossed: false };
  try {
    const built = await build(unions);
    if (built.ok || !unions.crossed) return built;
  } catch (e) {
    if (!unions.crossed) throw e;
    died?.(e);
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
  // key into a declared field (record/keyed-access.ts) does. So the marks do
  // not count until a use of the crossing has begun, whichever check set them:
  // every reader asks undef/slot-undef.ts fieldAbsentHelper, which answers
  // "present" until then, as the baseline does (a rest over a copied record
  // asks for itself: undef.fieldMaybeAbsent). That keeps an undefined stored
  // under a computed key, which sets no mark, and it keeps the baseline's
  // wrong answer for a key that is missing (GH #1042; AGV-40, 48..53).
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
 * function its contract does not give fails the build, which falls back. */
export function emitterGrowth(baseline: IrModule, crossed: IrModule): readonly string[] | null {
  const [b, c] = [emissionGates(baseline), emissionGates(crossed)];
  const grown = [...c].filter((g) => !b.has(g));
  return [...b].every((g) => c.has(g)) && grown.every((g) => MAY_GROW.has(g)) ? grown : null;
}

/** Is the module whose rests ask the original (GH #312) emitted as `baseline`
 * is (LowerOptions.restsGrowth)? Leaving those rests out only leaves them as
 * empty as they were, so they are held to more than the crossing: no code of
 * the baseline may come to test for a pending exception where it did not,
 * which could raise one of before (GH #1051). */
export function restsGrowth(baseline: IrModule, carried: IrModule): Pick<IrModule, "viewFnsApart"> & { readonly crossingOnly: readonly string[] } | null {
  const may = computeMayThrow(baseline);
  const marks: Pick<IrModule, "viewFnsApart"> = may.indirect ? {} : { viewFnsApart: true };
  const marked = { ...carried, ...marks };
  if (!throwsAlike(baseline, may, marked)) return null;
  const crossingOnly = emitterGrowth(baseline, marked);
  return crossingOnly === null ? null : { ...marks, crossingOnly };
}

/** Does every function both have test for a pending exception after the same
 * calls? The emitter does so after a call of a function that may throw, and
 * after one through a value if any function that is a value may (`indirect`).
 * So both must agree on the second, on which of their functions may throw, and,
 * for each function, on the ones it calls that may: a helper only `other` has
 * is one more there. (The compiler numbers its helpers as it makes them, so
 * the numbers do not count.) To be removed when GH #1051 is repaired: once
 * every call that can throw is checked, one more check raises nothing old. */
function throwsAlike(baseline: IrModule, may: ReturnType<typeof computeMayThrow>, other: IrModule): boolean {
  const others = computeMayThrow(other);
  if (may.indirect !== others.indirect) return false;
  const after = ({ fns, callees }: typeof may, name: string): string =>
    callees.get(name)!.filter((c) => fns.has(c)).map((c) => (c.startsWith("%") ? c.replace(/\d+$/, "") : c)).join();
  return baseline.functions.every(({ name }) => !others.callees.has(name) || (may.fns.has(name) === others.fns.has(name) && after(may, name) === after(others, name)));
}

/** Node's own, which the project's libraries (no DOM) do not declare. */
const engine = globalThis as unknown as { WebAssembly: { validate(bytes: Uint8Array): boolean } };

/** Does an engine take a module with the crossing? One it does not is a
 * failure of the emitter that no check before it reports. */
export function crossedModuleRuns(unions: AmbientUnionBuild, bytes: Uint8Array): boolean {
  return !unions.crossed || engine.WebAssembly.validate(bytes);
}
