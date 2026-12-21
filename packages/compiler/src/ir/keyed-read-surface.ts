/* How a value a dynamic-keyed record read (`recordKeyGet`) reaches — a
 * declared field or the index-signature overflow — SURFACES as the read's
 * result type. The one rule the frontend (recordKeyResultOk, which decides
 * whether to emit the read at all), the validator (which checks the
 * emitted read) and the WasmGC emitter (emitKeyedReadSurface, which picks
 * the conversion) all ask, so the three can never disagree again
 * (GH #773: each had its own copy, and only two learned the re-tag).
 */
import { type IrType, typeEquals } from "./nodes.js";

/** Which conversion carries a value of type `vt` to the result type `t`:
 * - `same`: `vt` is `t` — the value as it is;
 * - `dyn`: `t` is `dyn` — a dyn conversion (whether `vt` has one is the
 *   caller's question: the frontend's dyn-convertible fence, the
 *   emitter's dynFrom helper);
 * - `retag`: `vt` is a union each arm of which is one of `t`'s (a union
 *   index value read at its undefined-armed type, GH #773) — the box
 *   re-tagged; `tags[i]` is `t`'s tag for `vt`'s arm `i`;
 * - `arm`: `t` is a union and `vt` its arm `tag` — an arm-into-union wrap. */
export type KeyedReadSurface =
  | { readonly kind: "same" }
  | { readonly kind: "dyn" }
  | { readonly kind: "retag"; readonly tags: readonly number[] }
  | { readonly kind: "arm"; readonly tag: number };

/** How `vt` surfaces as `t` (see KeyedReadSurface), or null when it
 * cannot. `armsOf` answers a union id's canonical arm list (undefined for
 * an unknown id, which surfaces nothing through that union). */
export function keyedReadSurface(
  vt: IrType,
  t: IrType,
  armsOf: (unionId: string) => readonly IrType[] | undefined,
): KeyedReadSurface | null {
  if (typeEquals(vt, t)) return { kind: "same" };
  if (t.kind === "dyn") return { kind: "dyn" };
  if (t.kind !== "union") return null;
  const arms = armsOf(t.unionId);
  if (arms === undefined) return null;
  // The re-tag is asked BEFORE the arm wrap. That order is safe only
  // because IR unions are flattened (an arm is never itself a union), so a
  // union `vt` can never also be one arm of `t` — the two cases are
  // disjoint and the order picks nothing the other would have.
  if (vt.kind === "union") {
    const from = armsOf(vt.unionId);
    if (from === undefined) return null;
    const tags = from.map((a) => arms.findIndex((x) => typeEquals(x, a)));
    return tags.every((tag) => tag >= 0) ? { kind: "retag", tags } : null;
  }
  const tag = arms.findIndex((a) => typeEquals(a, vt));
  return tag >= 0 ? { kind: "arm", tag } : null;
}
