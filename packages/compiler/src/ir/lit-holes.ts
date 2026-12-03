/* The `holes` list of a dynamic array literal (GH #214 H3): `dynArrLit`
 * and `jsOp arrLit` may name positions of the result that are HOLES (the
 * literal's elisions, `[1, , 3]`), the elements filling the other
 * positions in order. Only the WasmGC lanes store a hole (a null slot,
 * docs/design/dynamic-array-holes.md), so the list is legal only in an
 * undefSlots module.
 */

/** Why `holes` is malformed for a literal of `elemCount` elements, or
 * null when it is well formed (absent counts as well formed). */
export function litHolesProblem(holes: readonly number[] | undefined, elemCount: number, undefSlots: boolean): string | null {
  if (holes === undefined) return null;
  if (!undefSlots) return "array literal holes outside an undefSlots module";
  if (holes.length === 0) return "an empty array literal holes list (omit it)";
  const total = elemCount + holes.length;
  let prev = -1;
  for (const h of holes) {
    if (!Number.isInteger(h) || h <= prev || h >= total) {
      return `array literal holes must be ascending positions below ${total}, got [${holes.join(", ")}]`;
    }
    prev = h;
  }
  return null;
}

/** The holes list for a literal's elements, `isHole` telling elisions
 * apart: undefined when there is none. */
export function litHolesOf<T>(elements: readonly T[], isHole: (el: T) => boolean): number[] | undefined {
  const holes: number[] = [];
  elements.forEach((el, i) => {
    if (isHole(el)) holes.push(i);
  });
  return holes.length > 0 ? holes : undefined;
}
