/* Which index values take the keyed layout (types/keyed-index.ts): the
 * ones some Object.defineProperty onto an index-signature record names.
 *
 * A shape is mapped before the first define that needs it is lowered, so
 * the define notes its target's index value here (by stableTypeKey, the
 * same in every pass) and lower-entry.ts lowers again with the larger set
 * (LowererMode.keyedLive) when a pass, refused or not, noted one it did
 * not know. A program with no such define notes nothing and lowers once,
 * as it did before. */
import type { IrType } from "../../../ir/nodes.js";
import { stableTypeKey, type KeyLookup } from "../../types/keyed-index.js";

const noted = new WeakMap<object, Set<string>>();

/** Records that a define of the pass `L` targets a record whose index
 * value is `iv`. */
export function noteKeyedIndex(L: KeyLookup, iv: IrType): void {
  let s = noted.get(L);
  if (s === undefined) noted.set(L, (s = new Set()));
  s.add(stableTypeKey(iv, L));
}

/** The index values the pass `L` noted (empty when it noted none). */
export function notedKeyedIndex(L: object): ReadonlySet<string> {
  return noted.get(L) ?? new Set();
}
