// String, Number and Boolean called as functions, passed straight to an
// array iteration method: each reads only the value (String(v),
// Number(v), Boolean(v)), never the index. Over an `any[]` (an island
// array), every built-in sees the engine values the method hands it,
// so parseInt gets the index as its radix and Math.max gets the array.
const strs = ["10", "", " 7 ", "0x10", "1e3", "-0", "abc", "Infinity"];
console.log(strs.map(Number), strs.map(String), strs.map(Boolean));
console.log(strs.filter(Number), strs.some(Boolean), strs.every(Boolean), strs.find(Number), strs.findIndex(Number));
const nums = [0, -0, 1.5, NaN, -Infinity, 1e21, 2 ** -20];
console.log(nums.map(String), nums.map(Boolean), nums.map(Number));
const bools = [true, false];
console.log(bools.map(Number), bools.map(String), bools.map(Boolean));
const mix: (string | number | boolean)[] = ["a", 1, "", 0, true];
console.log(mix.map(Boolean), mix.map(String), mix.map(Number));
console.log(strs.flatMap(Number), strs.map(Number).reduce((a, b) => a + b, 0));

const anys: any[] = [1, "2", null, undefined, true, "0x10", " 7 ", -0, "1e3", [4]];
console.log(anys.map(Number), anys.map(String), anys.map(Boolean));
console.log(anys.map(parseInt), anys.map(parseFloat), anys.map(Number.parseInt));
console.log(anys.map(Number.isFinite), anys.map(Number.isInteger), anys.map(isNaN), anys.map(isFinite));
console.log(anys.map(Math.abs), anys.map(Math.pow));
type Cb = (v: any, i: number, a: any[]) => number;
console.log(anys.map(Math.max as unknown as Cb), ([[3]] as any[]).map(Math.max as unknown as Cb), (["9"] as any[]).map(Math.min as unknown as Cb));

// Playweft's point check: an array narrowed out of `unknown`.
function point(p: unknown): string {
  if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) return "not a point";
  return `point ${p.join(" ")}`;
}
console.log(point([1, 2, 3]), point([1, "2", 3]), point([1, 2, NaN]), point("xyz"));
