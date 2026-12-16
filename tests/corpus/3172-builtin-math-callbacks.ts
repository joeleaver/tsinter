// Math's functions passed straight to an array iteration method. Each
// receives (value, index, array) and reads its own arity: the unary ones
// the value, Math.pow/atan2/imul the value and the INDEX, and reduce's
// callback starts with the accumulator. The variadic Math.max/min/hypot
// read all three, so the array itself goes through ToNumber (its
// join): NaN except for a one-element array. tsc accepts that spelling
// only through a cast.
const nums = [1, -2.5, 4, NaN, Infinity, 0.1, -0, 2.5];
console.log(nums.map(Math.abs), nums.map(Math.sign), nums.map(Math.round));
console.log(nums.map(Math.floor), nums.map(Math.ceil), nums.map(Math.trunc));
console.log(nums.map(Math.fround), nums.map(Math.sqrt), nums.map(Math.cbrt));
console.log(nums.map(Math.exp), nums.map(Math.log), nums.map(Math.log2));
console.log(nums.map(Math.sin), nums.map(Math.atan), nums.map(Math.tanh));
console.log(nums.map(Math.clz32), nums.map(Math.expm1), nums.map(Math.log1p));
console.log(nums.map(Math.pow), nums.map(Math.atan2), nums.map(Math.imul));
console.log(nums.flatMap(Math.sign), nums.filter(Math.sign), nums.some(Math.round), nums.every(Math.abs));
const sides = [3, 4, 12];
console.log(sides.reduce(Math.pow), sides.reduceRight(Math.pow), sides.reduce(Math.atan2, 1), sides.reduce(Math.imul, 7));
let calls = 0;
sides.forEach(Math.sqrt);
sides.forEach(() => calls++);
console.log(calls);

type Cb = (v: number, i: number, a: number[]) => number;
console.log([5].map(Math.max as unknown as Cb), [5].map(Math.min as unknown as Cb), [5, 1].map(Math.max as unknown as Cb));
console.log([2, 3].map(Math.hypot as unknown as Cb), [7].map(Math.hypot as unknown as Cb), ([] as number[]).map(Math.max as unknown as Cb));
console.log(sides.map((Math.max) as unknown as Cb), sides.map(Math.min as unknown as Cb));

// Playweft's view rectangle: the f32 values the host would get.
const rect: unknown = [0.1, 0.2, 0.30000001, 1 / 3];
if (Array.isArray(rect)) {
  const [rx, ry, rw, rh] = rect.map(Math.fround);
  console.log(rx, ry, rw, rh, [rx, ry, rw, rh].every(Number.isFinite));
}
