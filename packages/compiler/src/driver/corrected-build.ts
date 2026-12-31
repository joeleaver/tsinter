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
import { whereItStops } from "./never-stops.js";

/** The gates that `second` may have on and `first` off: they are about strings
 * and views that only new code makes (ambient-union-build.ts MAY_GROW, which has
 * one more; that one changes what older code does). */
const MAY_GROW: ReadonlySet<string> = new Set(["nodesLive", "strViewsLive", "viewsLive", "mayThrowIndirect"]);

const GATES = 0;
/** Slots for an integrity level, named properties or a copy's origin; marks. */
const LAYOUT: readonly number[] = [1, 2, 3, 6, 7, 8];

/** Why the emitter's `second` could go otherwise than Node where `first` does
 * not (LowerOptions.emittedOtherwise), or null: it can stop (never-stops.ts), or
 * the emitter treats the code of the two differently. That a call may throw now
 * that could not before is no such reason in a module that never stops, which
 * has no `try`. */
export function emittedOtherwise(first: IrModule, second: IrModule): string | null {
  const stop = whereItStops(second);
  if (stop !== null) return `it can stop where a value is new: ${stop}`;
  // (As for a library: how often each function tests is not counted. The code of
  // the `??`s differs, so that number may.)
  const [before, after] = [first, second].map((m) => emissionChoices(m, true));
  if (before === null || after === null) return "the emitter refuses one of the two";
  // The parts of emissionChoices, in its order.
  const [a, b] = [before, after].map((text) => JSON.parse(text!) as string[][]);
  const added = b![GATES]!.filter((g) => !a![GATES]!.includes(g)).map((g) => JSON.parse(g) as string);
  const lost = a![GATES]!.some((g) => !b![GATES]!.includes(g));
  if (lost || added.some((g) => !MAY_GROW.has(g))) return `the emitter has other gates: ${added.join(" ")}`;
  return LAYOUT.every((part) => JSON.stringify(a![part]) === JSON.stringify(b![part])) ? null : "the emitter lays values out another way";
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
