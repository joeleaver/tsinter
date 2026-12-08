// Census item 11: Float64Array as a constructor value. It is the same
// function a Float64Array's `constructor` reads as, `new` through it builds
// Node's array (doubles kept exactly, not rounded to f32), and a call
// without `new` throws Node's TypeError. main.ts is the TypeScript
// spelling; kinds.js the JavaScript one.
import { runJs } from "./kinds.js";

const make = (Kind: any, src: any): any => new Kind(src);
const show = (a: any): string => {
  let s = "";
  for (let i = 0; i < a.length; i++) s += (i ? "," : "") + a[i];
  return a.constructor.name + "(" + a.length + ") " + s;
};

const f = make(Float64Array, [0.1, -2, "3.000000001", 1e-320]);
console.log(show(f), f.constructor === Float64Array, f instanceof Float64Array, f instanceof Float32Array);
const K: any = Float64Array;
console.log(K === Float64Array, K === new Float64Array(0).constructor, K.name, K.length, K.BYTES_PER_ELEMENT);
const typed: Float64Array = make(Float64Array, 2);
typed[1] = 0.1 + 0.2;
console.log(typed.length, typed[1], typed.constructor === Float64Array);
const fromF32: Float64Array = make(Float64Array, new Float32Array([0.1, 16777217]));
console.log(show(fromF32));
const toF32: Float32Array = make(Float32Array, f);
console.log(show(toF32));
const toInt: Int32Array = make(Int32Array, new Float64Array([2147483648.7, -1.9, NaN]));
console.log(show(toInt));
const ctors: any[] = [Float32Array, Float64Array];
for (const C of ctors) console.log(C.name, C.BYTES_PER_ELEMENT, show(make(C, [16777217, 0.1])));
console.log(make(Float64Array, 2) instanceof Float64Array, typed instanceof Float32Array, toF32 instanceof Float64Array);

try {
  K(1);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
try {
  K.call(null, 1);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
try {
  make(Float64Array, -5);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
const seen: unknown = Float64Array;
console.log(typeof seen, seen === Float64Array, seen === Float32Array, String(seen));

runJs();
