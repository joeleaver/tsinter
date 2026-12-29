/* Which core types carry named members (array-extras/): the typeKeys of
 * the values some `arrExtras` node in a lowered module takes.
 *
 * A read, a write or an Object.assign of a named member emits `arrExtras`
 * over the value's core type wherever it is lowered. What else must see
 * the table (a value's printer, its key list) is shared per TYPE and may
 * be built before the first such site is lowered, so it asks the set a
 * previous pass found (LowererMode.extrasLive): lower-entry.ts lowers
 * again with the larger set when a pass finds a core it did not know, unless
 * the pass never asked for that core (live-types.ts).
 * A program with no named member never emits the node and lowers once,
 * as it did before. A pass that refused builds no module to scan, yet a
 * refusal may be one the larger set lifts (`Object.keys` of a plain
 * `number[]` that a define gave a member), so the sites that make the
 * node also note their core here (noteExtrasCore) and lower-entry.ts
 * reads the notes of a failed pass. */
import { typeKey, type IrModule, type IrType } from "../../../ir/nodes.js";
import { tuplePairs } from "../../../ir/tuple-pairs.js";

const noted = new WeakMap<object, Set<string>>();

/** Records that a site of the pass `L` (a Lowerer) made `arrExtras` over
 * a value of core type `t`. */
export function noteExtrasCore(L: object, t: IrType): void {
  let s = noted.get(L);
  if (s === undefined) noted.set(L, (s = new Set()));
  s.add(typeKey(t));
}

/** The cores the pass `L` noted (empty when it noted none). */
export function notedExtrasCores(L: object): ReadonlySet<string> {
  return noted.get(L) ?? new Set();
}

/** The typeKeys of the `arrExtras` operands in `mod`. */
export function extrasCoreKeys(mod: IrModule): Set<string> {
  const keys = new Set<string>();
  const seen = new Set<object>();
  const scan = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (rec["kind"] === "arrExtras") keys.add(typeKey((rec["value"] as { type: IrType }).type));
    for (const [k, value] of Object.entries(rec)) if (k !== "type" && k !== "loc") scan(value);
  };
  scan(mod.functions);
  scan(mod.globals);
  // One table under both names of a tuple that is also an array.
  const { keys: partners } = tuplePairs(mod.records ?? []);
  for (const k of [...keys]) for (const p of partners.get(k) ?? []) keys.add(p);
  return keys;
}

/** True when `found` names a core `known` does not. */
export function extrasGrew(known: ReadonlySet<string>, found: ReadonlySet<string>): boolean {
  for (const k of found) if (!known.has(k)) return true;
  return false;
}
