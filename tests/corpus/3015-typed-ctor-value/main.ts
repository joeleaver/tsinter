// Census item 10: the typed-array constructors as values. Each is the
// same function a typed array's `constructor` reads as, `new` through it
// builds Node's array, and a call without `new` throws Node's TypeError.
// main.ts is the TypeScript spelling; mesh.js the JavaScript one.
import { runJs } from "./mesh.js";

const make = (Kind: any, src: any): any => new Kind(src);
const show = (a: any): string => {
  let s = "";
  for (let i = 0; i < a.length; i++) s += (i ? "," : "") + a[i];
  return a.constructor.name + "(" + a.length + ") " + s;
};

const f = make(Float32Array, [1.1, -2, "3"]);
console.log(show(f), f.constructor === Float32Array, f instanceof Float32Array, f instanceof Uint32Array);
const K: any = Uint32Array;
console.log(K === Uint32Array, K === new Uint32Array(0).constructor, K.name, K.length, K.BYTES_PER_ELEMENT);
const typed: Float32Array = make(Float32Array, 2);
typed[1] = 0.25;
console.log(typed.length, typed[1], typed.constructor === Float32Array);
const fromTyped: Int32Array = make(Int32Array, f);
console.log(show(fromTyped));
const ctors: any[] = [Uint8Array, Int32Array];
for (const C of ctors) console.log(C.name, show(make(C, [300, -1])));
console.log(make(Uint8Array, 2) instanceof Uint8Array, f instanceof Uint8Array, typed instanceof Float32Array);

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
  make(Int32Array, -5);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
const seen: unknown = Float32Array;
console.log(typeof seen, seen === Float32Array, seen === Int32Array, String(seen));

runJs();
