// Number's statics and the global number functions passed straight to an
// array iteration method: the callback receives every argument Node
// passes (value, index, array), and each built-in reads what it reads.
// parseInt reads two, so the index is its radix: ["10","10","10"]
// maps to [10, NaN, 2]. Number.parseInt and Number.parseFloat ARE the
// global functions. The Number predicates never coerce; the globals
// isNaN/isFinite ToNumber first.
const nums = [1, -2.5, 4, NaN, Infinity, -Infinity, 2 ** 53, 0.1, -0];
console.log(nums.every(Number.isFinite), nums.filter(Number.isFinite));
console.log(nums.map(Number.isNaN), nums.map(Number.isInteger), nums.map(Number.isSafeInteger));
console.log(nums.some(Number.isNaN), nums.find(Number.isNaN), nums.findIndex(Number.isNaN));
console.log(nums.findLast(Number.isInteger), nums.findLastIndex(Number.isSafeInteger));
console.log(nums.map(isFinite), nums.map(isNaN), nums.filter(isFinite).length);

const tens = ["10", "10", "10", "10", "10", "10", "10", "10", "10", "10", "10", "10", "10", "10", "10", "10", "10", "10"];
console.log(tens.map(parseInt).join(" "));
console.log(tens.map(Number.parseInt).join(" "));
const strs = ["0x1f", " 3.5e2px", "", "-0", "1e3", "  42  ", "Infinity", "z"];
console.log(strs.map(parseInt), strs.map(Number.parseInt));
console.log(strs.map(parseFloat), strs.map(Number.parseFloat));
console.log(["7", "8", "9", "10", "11", "12", "13"].map(parseInt));

// Readonly arrays, tuples and literal receivers (Playweft's vector check).
const ro: readonly number[] = [0.5, 1.5, -0];
const v3: [number, number, number] = [1, 2, 3];
const [x, y, z] = v3;
console.log(ro.every(Number.isFinite), v3.every(Number.isFinite), [x, y, z].every(Number.isFinite), [x, NaN].every(Number.isFinite));
function vec(v: number[]): string {
  if (v.length !== 3 || ![v[0], v[1], v[2]].every(Number.isFinite)) return "bad";
  return v.join(",");
}
console.log(vec([1, 2, 3]), vec([1, Infinity, 3]), vec([1, 2]));

// Number.isFinite over a union element: "is it a number", then the predicate.
const mixed: (number | string)[] = [1, "1", NaN];
console.log(mixed.map(Number.isFinite), mixed.some(Number.isInteger));
