/* S125-M (SEMANTICS.md S125 amendment (M)): copies census item 8 showed
 * no program can observe. Part B: GH #118's fresh-result rule (a copy of a
 * value nothing else holds once the call returns) reaches a call through a
 * `const` binding of an arrow or function expression, which can only ever
 * run that one function (width-fresh-callee.ts). Every binding that could
 * hold another function at the call, and every function that hands out an
 * array something else still holds, keeps the copy's refusal by name. Each
 * row runs against Node on both lanes. */
import { defineRows } from "./u3u4-rows.js";

/** The width copy's refusal (S125 (b)), whose type is written elsewhere. */
const COPY = /SC1090 a '\[number, number, number\]' value where 'number\[\]' is expected: the slot would hold a COPY where JavaScript shares the object, and the program writes to values of the slot's type.*SEMANTICS\.md S125/;

/** The iterated conditional of coin-rush physics.ts:68, `call` standing for
 * the tuple-returning call under test. */
const enc = (call: string): string => `function enc(overlap: boolean): number[] {
  const out: number[] = [];
  for (const v of overlap ? [0, 0, 0] : ${call}) out.push(v);
  return out;
}`;

defineRows("S125-M (B): a const arrow's fresh result", [
  { id: "S125-M-B01 a module-level const arrow answering a fresh tuple: the conditional's copy is exact (physics.ts:68)", entry: "main.ts",
    src: `type V3 = [number, number, number];
const vec3 = (q: Record<string, unknown>, k: string): V3 => {
  const v = (q[k] as number[] | undefined) ?? [];
  return [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? NaN];
};
function enc(q: Record<string, unknown>, overlap: boolean): number[] {
  const out: number[] = [];
  for (const v of overlap ? [0, 0, 0] : vec3(q, "dir")) out.push(v);
  return out;
}
const scratch: number[] = [0, 0];
scratch[1] = 4;
console.log(enc({ dir: [1, 2, 3] }, false), enc({}, true), scratch);` },
  { id: "S125-M-B02 a local const arrow capturing a parameter, and a const function expression filling a local it returns", entry: "main.ts",
    src: `type V3 = [number, number, number];
const fill = function (n: number): V3 {
  const t: V3 = [0, 0, 0];
  t[2] = n;
  return t;
};
function enc(q: number[], overlap: boolean): number[] {
  const out: number[] = [];
  const at = (i: number): V3 => [q[i] ?? 0, q[i + 1] ?? 0, q[i + 2] ?? 0];
  for (const v of overlap ? [0, 0, 0] : at(1)) out.push(v);
  for (const v of overlap ? [9] : fill(out.length)) out.push(v);
  return out;
}
const xs = [5, 6, 7, 8];
xs.push(9);
const c: number[] = Math.random() < 2 ? fill(4) : [1];
c.push(1);
console.log(enc(xs, false), enc(xs, true), c, fill(4));` },
  { id: "S125-M-B03 a let arrow, never reassigned, keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
let mk = (): V3 => [1, 2, 3];
${enc("mk()")}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
  { id: "S125-M-B04 a let arrow reassigned to one answering a shared tuple keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const shared: V3 = [1, 2, 3];
let mk = (): V3 => [1, 2, 3];
if (Math.random() < 2) mk = (): V3 => shared;
${enc("mk()")}
const r = enc(false);
shared[0] = 9;
console.log(r, shared);` },
  { id: "S125-M-B05 a const arrow answering a module-level tuple keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const shared: V3 = [1, 2, 3];
const mk = (): V3 => shared;
${enc("mk()")}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), shared);` },
  { id: "S125-M-B06 a const arrow answering a tuple it captured from its enclosing function keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
function run(): void {
  const held: V3 = [1, 2, 3];
  const mk = (): V3 => held;
  const out: number[] = [];
  for (const v of Math.random() > 2 ? [0, 0, 0] : mk()) out.push(v);
  held[1] = 7;
  console.log(out, held);
}
run();
const scratch: number[] = [0];
scratch[0] = 4;` },
  { id: "S125-M-B07 a const arrow that keeps the tuple it returns (stored in a module array) keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const kept: V3[] = [];
const mk = (): V3 => {
  const r: V3 = [1, 2, 3];
  kept.push(r);
  return r;
};
${enc("mk()")}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), kept);` },
  { id: "S125-M-B08 an exported let arrow another module replaces keeps the copy's refusal", entry: "main.ts", refused: COPY,
    files: {
      "mk.ts": `export type V3 = [number, number, number];
export let mk = (): V3 => [1, 2, 3];
export function setMk(f: () => V3): void { mk = f; }`,
      "other.ts": `import { setMk, type V3 } from "./mk.ts";
export const shared: V3 = [4, 5, 6];
setMk(() => shared);`,
    },
    src: `import { mk } from "./mk.ts";
import { shared } from "./other.ts";
${enc("mk()")}
const r = enc(false);
shared[0] = 9;
console.log(r, shared);` },
  { id: "S125-M-B09 an arrow held in a record field keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const o = { mk: (): V3 => [1, 2, 3] };
${enc("o.mk()")}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
  { id: "S125-M-B10 a module-level const arrow called from a function that runs before its declaration keeps the copy's refusal (Node: the early call throws a ReferenceError, a later one succeeds)", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
${enc("vec3()")}
try {
  enc(false);
} catch (e) {
  console.log((e as Error).name);
}
const vec3 = (): V3 => [1, 2, 3];
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
  { id: "S125-M-B11 a const arrow answering a module-level tuple, imported through a re-export, keeps the copy's refusal", entry: "main.ts", refused: COPY,
    files: {
      "mk.ts": `export type V3 = [number, number, number];
export const shared: V3 = [1, 2, 3];
export const mk = (): V3 => shared;`,
      "re.ts": `export { mk } from "./mk.ts";`,
    },
    src: `import { mk } from "./re.ts";
import { shared } from "./mk.ts";
${enc("mk()")}
const r = enc(false);
shared[0] = 9;
console.log(r, shared);` },
]);
