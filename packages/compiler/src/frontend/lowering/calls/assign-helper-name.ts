/** The names of Object.assign's copy helpers, `%obj.assign.<n>`. A module of
 * its own, as both sides that make them import it: a copy into a record of
 * fixed fields (object-static-helpers.ts, object-static-assign-lift.ts) and one
 * into an index signature (containers/index-capture.ts). */
import type { Lowerer } from "../lowerer.js";

/** A free name for a new helper that `table` is to hold: numbered by the size
 * of its table, past the names either table has given. The two count apart, so
 * the size alone can give one name twice. */
export function assignHelperName(L: Lowerer, table: ReadonlyMap<string, string>): string {
  const given = new Set([...L.arrHofHelpers.values(), ...L.widthHelpers.values()]);
  let n = table.size;
  while (given.has(`%obj.assign.${n}`)) n++;
  return `%obj.assign.${n}`;
}
