/* A dynamic array LITERAL's construction (`dynArrLit`, and `jsOp arrLit`
 * over the same dyn payload): a fresh vector, each element pushed in
 * source order, boxed as an ARR value. Since GH #214 H3 the literal may
 * carry HOLES — its elisions, `[1, , 3]` — at the positions its `holes`
 * list names (ir/lit-holes.ts); a hole is pushed as a null slot, the
 * dynamic array's hole (docs/design/dynamic-array-holes.md §1), so every
 * reader answers as Node does for it. Never throws. */
import type { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";

/** Builds the literal into scratch local `a` (an arrRef local) and leaves
 * the boxed ARR value on the stack. `newVec` is the dyn vector's
 * `newLen` helper; `walk` pushes one element's dyn value. */
export function emitDynArrLit<T>(
  b: DynBuilder,
  c: Code,
  newVec: number,
  a: number,
  elems: readonly T[],
  holes: readonly number[] | undefined,
  walk: (el: T) => void,
): void {
  c.f64Const(0);
  c.call(newVec);
  c.localSet(a);
  const total = elems.length + (holes?.length ?? 0);
  let nextElem = 0;
  let nextHole = 0;
  for (let i = 0; i < total; i++) {
    c.localGet(a);
    if (holes !== undefined && holes[nextHole] === i) {
      nextHole++;
      c.refNull(b.dynT());
    } else {
      walk(elems[nextElem++]!);
    }
    c.call(b.arrPush());
  }
  b.boxArr(c, (x) => x.localGet(a));
}
