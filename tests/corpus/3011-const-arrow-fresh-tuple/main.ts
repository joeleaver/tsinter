// A tuple a `const` arrow or function expression builds fresh on every
// call, iterated as the `number[]` of a conditional whose other arm is an
// array literal (coin-rush physics.ts:68). The conditional's value is a
// copy of the tuple at the width of `number[]` (SEMANTICS.md S125 (b)),
// and the program writes `number[]` values elsewhere; the copy is still
// the only reference left once the call returns, as it is for a function
// declaration (GH #118), because a `const` binding can never hold another
// function. SEMANTICS.md S125 amendment (M), part B.
import { pairs, vec2 } from "./vec.ts";

type V3 = [number, number, number];

// A module-level arrow, read through a `Record` the caller passes.
const vec3 = (q: Record<string, unknown>, k: string): V3 => {
  const v = (q[k] as number[] | undefined) ?? [];
  return [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? NaN];
};

// A function expression whose result is a local it fills before returning.
const grid = function (w: number): V3 {
  const cells: V3 = [0, 0, 0];
  cells[1] = w;
  cells[2] = w * w;
  return cells;
};

function enc(q: Record<string, unknown>, overlap: boolean): number[] {
  const out: number[] = [];
  // A local arrow capturing the parameter, as in physics.ts.
  const at = (k: string): V3 => {
    const v = (q[k] as number[] | undefined) ?? [];
    return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
  };
  for (const v of at("origin")) out.push(v);
  for (const v of overlap ? [0, 0, 0] : at("dir")) out.push(v);
  for (const v of overlap ? [0, 0, 0] : vec3(q, "dir")) out.push(v);
  for (const v of overlap ? [-1] : vec2(out.length)) out.push(v);
  return out;
}

const scratch: number[] = [0, 0];
scratch[1] = 4; // the program writes some `number[]`
console.log(enc({ origin: [7, 8, 9], dir: [1, 2, 3] }, false));
console.log(enc({}, true));
console.log(scratch, pairs(3), pairs(12));

// The copy is a new array of the same elements each time; writing it does
// not reach a later call's result.
const first: number[] = Math.random() < 2 ? vec2(1) : [0];
first.push(99);
first[0] = 50;
const again: number[] = Math.random() < 2 ? vec2(1) : [0];
console.log(first, again, first === again);
const g: number[] = Math.random() < 2 ? grid(3) : [5];
g.push(-1);
console.log(g, grid(3), g.length);
