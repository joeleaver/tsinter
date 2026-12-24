/* Is a lowering one to keep while another could be tried? The arm rounds,
 * the rest-key rounds and the generic-values lowering (lower-entry.ts) ask. */
import { validateModule } from "../../ir/validate/module.js";
import type { LowerResult } from "./lower-api.js";

/** Did `r` lower, to a module that validates without the stops it put in
 * place of keyed writes (LowerResult.storeStops)? A lowering that calls one
 * is the last resort: a copy only it makes (a speculative binding's checked
 * one) may be all that turned the write into a stop, and another lowering
 * keeps the write, as Node does. The stops are there when none does. */
export function passValid(r: LowerResult): boolean {
  if (r.module === null) return false;
  const { module, storeStops } = r;
  return validateModule(storeStops === undefined ? module
    : { ...module, functions: module.functions.filter((f) => !storeStops.has(f.name)) }).length === 0;
}
