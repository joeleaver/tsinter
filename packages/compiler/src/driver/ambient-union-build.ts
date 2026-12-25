/* The build of a program whose ambient unions may cross (GH #1001).
 *
 * The lowering has already compared the program with the crossing to the one
 * without it (frontend/lowering/ambient-union-rounds.ts). What comes after it
 * can still fail with the crossing only: a check of the driver, a refusal or
 * an exception of the backend, a module no engine takes. Then the program is
 * built from the start without the crossing, its fallbacks included, so no
 * failure of the crossing's reaches it. Every build mode asks here. The
 * lowering asks here too, for the emitter's part of its comparison. */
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
 * its own, an exception included. */
export async function buildAmbientUnions(build: (unions: AmbientUnionBuild) => Promise<CompileResult>): Promise<CompileResult> {
  const unions: AmbientUnionBuild = { allowed: true, crossed: false };
  try {
    const built = await build(unions);
    if (built.ok || !unions.crossed) return built;
  } catch (e) {
    if (!unions.crossed) throw e;
  }
  return build({ allowed: false, crossed: false });
}

/** The emitter's gates (init.ts) a module with the crossing may have on and
 * the baseline off. The code only the crossing compiled may never run, so the
 * question for each is what the gate's readers do with the values and calls of
 * the BASELINE's code. Leaving the crossing out is no safe answer to a doubt:
 * it stops every use of the globals that works with it (AGV-37..39). The
 * other gates are the module's own nature (an event loop, a host call, an exit
 * code) or make shared code stop (a key spelled like a symbol's, a reflection
 * on the global object), and must be the same.
 *
 * Each reason is from reading, and from programs written to break it. None
 * did; that no program can is not proved. */
const MAY_GROW: ReadonlySet<string> = new Set([
  // On with a string concatenation. Its readers handle ropes, which only a
  // concatenation makes, and ask first whether the string is flat: the
  // baseline's all are, and answer themselves.
  "nodesLive",
  // On with a string or regular expression method that takes a piece. Its
  // readers handle windows on another string's characters; a flat string is
  // the window from 0 to its length. A use that did not flatten one would be
  // no valid module (crossedModuleRuns), a window being another type.
  "strViewsLive",
  // On with a checked exit into a composite type, a copy that may lack a key,
  // or a function made dynamic (ir-facts.ts moduleCanLackKey). It counts an
  // undefined field as absent once a check has let a value without a required
  // key through. The baseline has such a check with the gate off only where
  // moduleCanLackKey does not look. The one known is a generator's `any`
  // return (gen/values.ts): its target is `any` or a union, and a union's arm
  // is chosen by a deep match (dyn/match.ts) that takes no value lacking a
  // required key, so it stops by name (SC1100) before the mark. Unproved: that
  // it is the only one.
  "undefMarksLive",
  // On with a live view of a typed value. Its readers ask whether a dynamic
  // value is a view, which only the node that turns it on makes. One reader
  // asks something else: a name looked up in a dynamic process.env is cut at
  // a NUL (dyn/env-record.ts cutEnvViewName). Only a copy made from
  // process.env's own record is marked so, and Node cuts the name there too:
  // the cut is Node's answer. It would be wrong only for a name with a NUL
  // written into that copy, and the lowering refuses the ways tried to reach
  // the copy without a view (S125). Unproved: that there is no other.
  "viewsLive",
  // On with a function value that may throw. It adds the check for a pending
  // exception after a call through a function value, and makes the functions
  // with such calls ones that may throw; an override that may throw adds
  // checks in the same way. A throw the analysis (may-throw.ts) sees is
  // checked for already, so a new check finds nothing. One it missed would
  // stay pending: the baseline runs on past it, and a new check would raise it
  // late. The emitter's checks were read against the analysis and its wasm
  // view (reach/fs-child.ts) and no missed throw was found. One is an error of
  // the analysis, wrong in the baseline as well (its `catch` never runs), and
  // is to be mended there.
  "mayThrowIndirect",
]);

/** Is `crossed` emitted as `baseline` is, in what the emitter decides for a
 * module as a whole (LowerOptions.emitsAlike)? What only a library's exports
 * reach is not seen here: its boundary is made after the lowering. Counting it
 * would leave out the crossing of an export that hands a typed array or a
 * structured clone to a global (the library row p5-ambient-union-kept), and no
 * library was found whose own code a gate turned on that way changes. A host
 * function its contract does not give fails the build, which falls back. */
export function emitsAlike(baseline: IrModule, crossed: IrModule): boolean {
  const [b, c] = [emissionGates(baseline), emissionGates(crossed)];
  return [...b].every((g) => c.has(g)) && [...c].every((g) => b.has(g) || MAY_GROW.has(g));
}

/** Node's own, which the project's libraries (no DOM) do not declare. */
const engine = globalThis as unknown as { WebAssembly: { validate(bytes: Uint8Array): boolean } };

/** Does an engine take a module with the crossing? One it does not is a
 * failure of the emitter that no check before it reports. */
export function crossedModuleRuns(unions: AmbientUnionBuild, bytes: Uint8Array): boolean {
  return !unions.crossed || engine.WebAssembly.validate(bytes);
}
