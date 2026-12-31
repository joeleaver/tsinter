/** The names of Object.assign's copy helpers, `%obj.assign.<n>`. A module of
 * its own, as both sides that make them import it: a copy into a record of
 * fixed fields (object-static-helpers.ts, object-static-assign-lift.ts) and one
 * into an index signature (containers/index-capture.ts). */
import type { Lowerer } from "../lowerer.js";

/** The name of a new helper that `table` is to hold: numbered by the size of its
 * table. The two tables count apart, so one name can come up twice, and such a
 * module is refused as an internal error. A program with the lift "Object.assign
 * into a record" takes the next number that is free. Without the lift the name
 * stays as it is: a lowering that is refused for it today, and whose place
 * another takes, would be kept (refusal-lifts.ts). */
export function assignHelperName(L: Lowerer, table: ReadonlyMap<string, string>): string {
  let n = table.size;
  if (L.refusalLifts.lifted("Object.assign into a record")) {
    const given = new Set([...L.arrHofHelpers.values(), ...L.widthHelpers.values()]);
    while (given.has(`%obj.assign.${n}`)) n++;
  }
  return `%obj.assign.${n}`;
}
