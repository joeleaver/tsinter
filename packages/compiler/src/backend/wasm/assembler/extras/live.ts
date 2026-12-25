/* Array-extending interfaces (frontend/lowering/array-extras/): which
 * typed representations carry an extras-table slot.
 *
 * An interface that extends `Array<E>`/`ReadonlyArray<E>` and adds named
 * members, or an array or tuple intersected with object members, is its
 * CORE here (a vector, or a tuple record); the named properties a value
 * of it holds live in a per-value EXTRAS TABLE, a dynamic object kept in
 * a `(ref null eq)` slot at the end of the core's struct. Only the
 * `arrExtras` IR node touches the slot, and the frontend emits it only
 * for core types the program gives named properties, so a representation
 * carries the slot exactly when some `arrExtras` node names its type: a
 * program with none compiles to the bytes it did before.
 *
 * As with S156's levels (integrity/live.ts), an array's slot lives on its
 * VECTOR, shared by every array type of one element representation; the
 * emitter turns the live array types into vector keys (extras.ts
 * vecExtrasLive). */
import { typeKey, type IrType } from "../../../../ir/nodes.js";
import type { WModule } from "../../smb/wir.js";
import { openedArrayTypes } from "../record/tuple-open.js";

export interface ExtrasLive {
  /** The array types given named properties, by typeKey. */
  arrays: ReadonlyMap<string, IrType & { kind: "array" }>;
  /** The tuple record shapes given named properties. */
  shapes: ReadonlySet<string>;
}

export const NO_EXTRAS_LIVE: ExtrasLive = { arrays: new Map(), shapes: new Set() };

/** Scans the whole module once for `arrExtras` nodes. */
export function extrasLiveOf(mod: WModule): ExtrasLive {
  const arrays = new Map<string, IrType & { kind: "array" }>();
  const shapes = new Set<string>();
  const opened = openedArrayTypes(mod);
  const seen = new Set<object>();
  const scan = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (rec["kind"] === "arrExtras") {
      const own = (rec["value"] as { type: IrType }).type;
      // A tuple that is also an array has that array's vector's slot.
      const t = (own.kind === "record" ? opened.get(own.shapeId) : undefined) ?? own;
      if (t.kind === "array") arrays.set(typeKey(t), t);
      else if (t.kind === "record") shapes.add(t.shapeId);
    }
    for (const [k, value] of Object.entries(rec)) if (k !== "type" && k !== "loc") scan(value);
  };
  scan(mod.functions);
  scan(mod.globals);
  return arrays.size === 0 && shapes.size === 0 ? NO_EXTRAS_LIVE : { arrays, shapes };
}
