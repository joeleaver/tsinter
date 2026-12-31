/* When a second lowering of a program may take the place of the first: the one
 * rule for every correction of a module that builds (correct-lowering.ts). No
 * program that is right may get worse by it, so where it can't tell, the first
 * stays. Is the second as good as the first by what the lowering knows
 * (differs), and by what the emitter makes of it
 * (LowerOptions.emittedOtherwise, driver/corrected-build.ts)? */
import { asWhole } from "./ambient-union-rounds.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { passValidBeside, validates } from "./pass-valid.js";

/** Why `second` does not stand for the same program as `first`, or null where
 * it does: it is a valid module, made by the same choices, with no construct
 * left out that `first` has, and what the emitter makes of it is as good. */
export function differs(options: LowerOptions, first: LowerResult, second: LowerResult): string | null {
  if (second.module === null) return `refused, ${second.diagnostics.map((d) => `${d.code} at ${d.loc.start}`).join(", ")}`;
  if (!validates(second.module) || !passValidBeside(second, first)) return "invalid";
  const stops = new Set(first.runtimeFences.map(place));
  if (!second.runtimeFences.every((d) => stops.has(place(d)))) return "it has another stop";
  const choices = (r: LowerResult): string =>
    [r.withoutGenericValues !== undefined, r.ambientUnions === true, r.keptDefaults === true, r.refusedAs !== undefined].join();
  if (choices(second) !== choices(first) || !asWhole(second, first)) return "it is lowered by other choices";
  return options.emittedOtherwise?.(first.module!, second.module) ?? null;
}

const place = (d: LowerResult["runtimeFences"][number]): string => `${d.code} ${d.loc.file} ${d.loc.start}`;
