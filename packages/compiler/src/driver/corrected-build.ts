/* What comes after the lowering, for a module with something put right
 * (frontend/lowering/correct-lowering.ts). It is used only if it builds and the
 * one it takes the place of (LowerResult.uncorrected) does too. For where that
 * one fails, the build goes on to another module, which this one was never
 * compared with. Else the build goes on with that one, as if nothing had been
 * put right; nothing is lowered again for it. */
import { emissionChoices, emitWasmModule } from "../backend/wasm/emitter.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import type { IrModule } from "../ir/nodes.js";
import { engineTakes } from "./ambient-union-build.js";
import { plainFirst } from "./kept-defaults-build.js";

/** The gates that `second` may have on and `first` off: they are about strings
 * and views that only new code makes (ambient-union-build.ts MAY_GROW, which has
 * two more; those change what older code does). */
const MAY_GROW: ReadonlySet<string> = new Set(["nodesLive", "strViewsLive", "viewsLive"]);

const GATES = 0;
const THROWS = 4;
const THROWS_AS_METHOD = 5;
/** Slots for an integrity level, named properties or a copy's origin; marks. */
const LAYOUT: readonly number[] = [1, 2, 3, 6, 7, 8];

/** What the emitter would do otherwise for the code `second` shares with
 * `first` (LowerOptions.emittedOtherwise), or null. A function that may throw
 * where it could not before is one such thing: a test for a pending exception
 * after a call of it can raise what is raised a step later without it (GH
 * #1051). New functions may throw. */
export function emittedOtherwise(first: IrModule, second: IrModule): string | null {
  // (As for a library: how often each function tests is not counted. The code of
  // the `??`s differs, so that number may.)
  const [before, after] = [first, second].map((m) => emissionChoices(m, true));
  if (before === null || after === null) return "the emitter refuses one of the two";
  // The parts of emissionChoices, in its order.
  const [a, b] = [before, after].map((text) => JSON.parse(text!) as (boolean | string[])[]);
  const added = (part: number): string[] => (b![part] as string[]).filter((x) => !(a![part] as string[]).includes(x)).map((x) => JSON.parse(x) as string);
  const lost = (a![GATES] as string[]).some((g) => !(b![GATES] as string[]).includes(g));
  if (lost || added(GATES).some((g) => !MAY_GROW.has(g))) return `the emitter has other gates: ${added(GATES).join(" ")}`;
  if (LAYOUT.some((part) => JSON.stringify(a![part]) !== JSON.stringify(b![part]))) return "the emitter lays values out another way";
  const known = new Set(first.functions.map((f) => f.name));
  const throws = [...added(THROWS).filter((f) => known.has(f)), ...added(THROWS_AS_METHOD)];
  return throws.length > 0 ? `may throw now: ${throws.join(" ")}` : null;
}

/** The modules the build comes to without the corrections of `lowered`, each
 * of which has to build. */
export const uncorrectedModules = (first: LowerResult): readonly LowerResult[] => [plainFirst(first), first].filter((r) => r !== null);

/** Is `lowered`, a library's, one to use? `prepare`: what a module needs before
 * it is emitted; false if it is refused there. */
export function correctedBuilds(lowered: LowerResult, first: LowerResult, sourceTexts: Map<string, string>, prepare: (mod: IrModule) => boolean): boolean {
  try {
    return [...uncorrectedModules(first), lowered].every((r) => prepare(r.module!) && engineTakes(emitWasmModule(r.module!, sourceTexts)));
  } catch {
    return false;
  }
}
