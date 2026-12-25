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

/** The emitter's gates a module with the crossing may have on and one
 * without it off. Each only lets code answer for a value or an exception of
 * a kind that nothing made before: a view of a typed value, a call that can
 * throw, a string built from parts, a record without one of its keys. The
 * others are the module's own nature (an event loop, a host call, an exit
 * code) or make shared code stop (a key spelled like a symbol's, a
 * reflection on the global object), and must be the same. */
const MAY_GROW: ReadonlySet<string> = new Set(["viewsLive", "mayThrowIndirect", "nodesLive", "strViewsLive", "undefMarksLive"]);

/** Is `crossed` emitted as `baseline` is, in what the emitter decides for a
 * module as a whole (LowerOptions.emitsAlike)? */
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
