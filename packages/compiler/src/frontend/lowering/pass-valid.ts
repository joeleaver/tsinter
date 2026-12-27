/* Is a lowering one to keep while another could be tried? The arm rounds,
 * the rest-key rounds, the generic-values lowering (lower-entry.ts) and the
 * one that shares tuples (tuple-arms.ts) ask, and the one that lifts refusals
 * (refusal-lifts.ts), which asks for less. */
import type { IrModule } from "../../ir/nodes.js";
import { validateModule } from "../../ir/validate/module.js";
import { libHost } from "../lib-host.js";
import type { LowerResult } from "./lower-api.js";

/** A write of a key its type does not name (exprs/other-key.ts
 * otherKeyWrite), in a finished lowering. */
export interface KeyedWrite {
  /** Where it is in the source: file, start and end. */
  readonly place: string;
  /** Does it only stop the program (settleOtherKeys)? */
  readonly stops: boolean;
  /** Is it in a body that is lowered once per instance: of a generic
   * function or class, a mixin, a function lowered for its arguments? */
  readonly perInstance: boolean;
}

/** The stops a lowering put in place of keyed writes into copied records
 * (settleOtherKeys). */
export interface StoreStops {
  /** The functions that only stop the program there. Writes of one file
   * share one. */
  readonly names: ReadonlySet<string>;
  /** Every keyed write, those that do not stop too. */
  readonly writes: readonly KeyedWrite[];
}

/** Did `r` lower, to a module that validates without the stops it put in
 * place of keyed writes (LowerResult.storeStops)? A lowering that calls one
 * is the last resort: a copy only it makes (a speculative binding's checked
 * one) may be all that turned the write into a stop, and another lowering
 * keeps the write, as Node does. The stops are there when none does. */
export function passValid(r: LowerResult): boolean {
  if (r.module === null) return false;
  const { module, storeStops } = r;
  return valid(storeStops === undefined ? module
    : { ...module, functions: module.functions.filter((f) => !storeStops.names.has(f.name)) });
}

/** passValid where `base`, another lowering of the program, stops at every
 * keyed write `r` stops at: then those are not `r`'s doing. */
export function passValidBeside(r: LowerResult, base: LowerResult): boolean {
  return r.storeStops !== undefined && r.module !== null && stopsWithin(r.storeStops.writes, base.storeStops?.writes ?? []) ? valid(r.module) : passValid(r);
}

/** Did `r` lower, to a module that validates as it is, its stops for keyed
 * writes included? For a lowering that has no other beside it. */
export const wholeValid = (r: LowerResult): boolean => r.module !== null && valid(r.module);

/** A library's driver declares its host imports on the finished module, so
 * they are handed to the check here. */
const valid = (module: IrModule): boolean => validateModule(module, libHost()?.imports()).length === 0;

/** Is each stop among `writes` known to be one of `base`, the writes of
 * another lowering? Only where both have one write at its place, in code that
 * is not lowered per instance: that is one statement of one function, and it
 * stops in both. Of several writes, or of an instance's, nothing says which
 * is which: the ids of their types differ between lowerings. */
export function stopsWithin(writes: readonly KeyedWrite[], base: readonly KeyedWrite[]): boolean {
  const only = (all: readonly KeyedWrite[], place: string): KeyedWrite | null => {
    const [one, ...more] = all.filter((w) => w.place === place);
    return one === undefined || more.length > 0 || one.perInstance ? null : one;
  };
  return writes.every((w) => !w.stops || (only(writes, w.place) !== null && only(base, w.place)?.stops === true));
}
