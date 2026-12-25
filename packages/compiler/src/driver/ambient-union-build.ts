/* The build of a program whose ambient unions may cross (GH #1001).
 *
 * The lowering has already compared the program with the crossing to the one
 * without it (frontend/lowering/ambient-union-rounds.ts). What comes after it
 * can still fail with the crossing only: a check of the driver, a refusal or
 * an exception of the backend, a module no engine takes. Then the program is
 * built from the start without the crossing, its fallbacks included, so no
 * failure of the crossing's reaches it. Every build mode asks here. The
 * lowering asks here too, for the emitter's part of its comparison. */
import { emissionSettings, settingsReliedOff } from "../backend/wasm/emitter.js";
import { libHost } from "../frontend/lib-host.js";
import type { IrModule } from "../ir/nodes.js";
import { DEFAULT_MAX_DEPTH } from "../library/wasm-profile.js";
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
 * the baseline off. The question for each is what its readers do with the
 * values the BASELINE's code makes and asks about: the code only the crossing
 * compiled may never run. The other gates are the module's own nature (an
 * event loop, a host call, an exit code) or make shared code stop, and must
 * be the same. */
const MAY_GROW: ReadonlySet<string> = new Set([
  // On with a string concatenation (or strViewsLive). Its readers handle
  // ropes, which only a concatenation makes. They ask first whether the
  // string is flat, and the baseline's all are: a flat string answers itself.
  "nodesLive",
  // On with a string or regular expression method that takes a piece. Its
  // readers handle windows on another string's characters. A flat string is
  // the window from 0 to its length, with the same clamps. The baseline's
  // own dynamic calls of such methods may now make windows too: a use that
  // did not flatten one would not be a valid module (crossedModuleRuns),
  // since a window is another type than the characters.
  "strViewsLive",
]);

/** The gates that may grow only where nothing in the baseline relies on them
 * being off (settingsReliedOff, which emits it to find out). */
const MAY_GROW_UNRELIED: ReadonlySet<string> = new Set([
  // On with a checked exit into a composite type, a copy that may lack a key,
  // or a function made dynamic. It makes an undefined field of a record count
  // as absent, or stop by name, once a run has met a value without a required
  // key (undefFlag "missing"). Until then every reader answers as without it.
  // But a check the gate does not look for (what a generator returns as
  // `any`) can hold the code that sets that flag. No program is known where
  // such a check runs that code: relied on wherever it is emitted.
  "undefMarksLive",
  // On with a live view of a typed value. Its readers ask whether a dynamic
  // value is a view, and only the node that turns it on makes one; any other
  // value takes the code there was. One reader asks something else: the name
  // looked up in a dynamic copy of process.env is cut at a NUL
  // (cutEnvViewName). An event's argument is such a copy, but its
  // listener takes the record itself out of it, and no program is known that
  // looks a name up in the copy: relied on wherever one is made.
  "viewsLive",
  // On with a function value that may throw. It adds the check for a pending
  // exception after each call through a function value, and after calls of
  // the functions that make one. Where the analysis missed a throw, the
  // baseline runs on and the check would not. No such miss is known: relied
  // on wherever the baseline calls through a function value. An override that may throw adds
  // checks in the same way without the gate (moreChecks).
  "mayThrowIndirect",
]);

/** `mod` as the emitter would get it. A library's boundary is made only after
 * the lowering (compile-wasm-library.ts), but its exports are called from
 * outside, so what they reach counts here: they are given a boundary without
 * parameters or results. */
function asEmitted(mod: IrModule, libRoots: readonly string[] | undefined): IrModule {
  if (libRoots === undefined) return mod;
  const known = new Set(mod.functions.map((f) => f.name));
  return {
    ...mod,
    wasmLib: {
      exports: libRoots.filter((n) => known.has(n)).map((name) => ({ name, fnName: name, params: [], result: null })),
      imports: libHost()?.imports() ?? [],
      report: null,
      alloc: null,
      maxDepth: DEFAULT_MAX_DEPTH,
      budget: false,
      initialize: true,
    },
  };
}

/** Is `crossed` emitted as `baseline` is, in what the emitter decides for a
 * module as a whole (LowerOptions.emitsAlike)? `libRoots`: a library's
 * exports.
 *
 * Not compared, from reading: the emitter's plans that are no gate. They
 * choose a representation (which numbers are i32), or add a slot that stays
 * empty in a value the crossing's code never touches (integrity levels, named
 * members of arrays, a copy's original), or refuse the build
 * (`qsParseShapes`), which then falls back. Nor its first guess about byte
 * arrays, which each emission corrects by what it made. Nor the lowering's
 * `viewResults`: only a call the lowering marked asks for such a view, and
 * any other call of the same function gets its result as before. */
export function emitsAlike(baseline: IrModule, crossed: IrModule, libRoots?: readonly string[]): boolean {
  const before = asEmitted(baseline, libRoots);
  const [b, c] = [emissionSettings(before), emissionSettings(asEmitted(crossed, libRoots))];
  if (![...b.gates].every((g) => c.gates.has(g))) return false;
  const grown = [...c.gates].filter((g) => !b.gates.has(g) && !MAY_GROW.has(g));
  // Is an exception looked for after more calls the baseline has?
  const moreChecks =
    baseline.functions.some((f) => c.mayThrow.has(f.name) && !b.mayThrow.has(f.name)) ||
    [...c.mayThrowMethods].some((m) => !b.mayThrowMethods.has(m));
  if (moreChecks) grown.push("mayThrowIndirect");
  if (!grown.every((g) => MAY_GROW_UNRELIED.has(g))) return false;
  if (grown.length === 0) return true;
  const relied = settingsReliedOff(before);
  return !grown.some((g) => relied.has(g));
}

/** Node's own, which the project's libraries (no DOM) do not declare. */
const engine = globalThis as unknown as { WebAssembly: { validate(bytes: Uint8Array): boolean } };

/** Does an engine take a module with the crossing? One it does not is a
 * failure of the emitter that no check before it reports. */
export function crossedModuleRuns(unions: AmbientUnionBuild, bytes: Uint8Array): boolean {
  return !unions.crossed || engine.WebAssembly.validate(bytes);
}
