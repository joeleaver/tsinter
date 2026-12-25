/* Is a lowering one to keep while another could be tried? The arm rounds,
 * the rest-key rounds, the generic-values lowering (lower-entry.ts) and the
 * one that shares tuples (tuple-arms.ts) ask. */
import type { IrModule, IrRecordShape, IrUnionDef, SrcLoc } from "../../ir/nodes.js";
import { validateModule } from "../../ir/validate/module.js";
import { libHost } from "../lib-host.js";
import type { LowerResult } from "./lower-api.js";
import { structuresOf } from "./shape-agreement.js";

/** The stops a lowering put in place of keyed writes into copied records
 * (exprs/other-key.ts settleOtherKeys). */
export interface StoreStops {
  /** The functions that only stop the program there. Writes of one file
   * share one. */
  readonly names: ReadonlySet<string>;
  /** Each write, with the record type it writes to: a generic function's
   * write is one per instance, and only some may stop. */
  readonly writes: readonly { readonly loc: SrcLoc; readonly shapeId: string }[];
  /** What the shape ids mean, also where the lowering has no module. */
  readonly records: readonly IrRecordShape[];
  readonly unions: readonly IrUnionDef[];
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
  return r.storeStops !== undefined && r.module !== null && stopsWithin(r.storeStops, base.storeStops) ? valid(r.module) : passValid(r);
}

/** A library's driver declares its host imports on the finished module, so
 * they are handed to the check here. */
const valid = (module: IrModule): boolean => validateModule(module, libHost()?.imports()).length === 0;

/** Is each write of `stops` one of `base`: the same place, and the same type
 * of record? Shape ids differ between lowerings. */
function stopsWithin(stops: StoreStops, base: StoreStops | undefined): boolean {
  if (base === undefined) return false;
  const [mine, theirs] = structuresOf(stops, base);
  const keys = (s: StoreStops, of: ReadonlyMap<string, string>): string[] =>
    s.writes.map(({ loc, shapeId }) => `${loc.file}\0${loc.start}\0${loc.end}\0${of.get(shapeId)}`);
  const known = new Set(keys(base, theirs));
  return keys(stops, mine).every((k) => known.has(k));
}
