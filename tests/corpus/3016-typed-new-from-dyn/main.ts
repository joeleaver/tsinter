// Census item 10: a typed array built from a value known only at run time
// (a length, an Array, a typed array of any kind, a DataView), as Node
// builds it; and a static typed array of another 32-bit kind as the
// source. main.ts is the TypeScript spelling; build.js the JavaScript one.
import { runJs } from "./build.js";

const show = (a: any): string => {
  let s = "";
  for (let i = 0; i < a.length; i++) s += (i ? "," : "") + a[i];
  return a.constructor.name + "(" + a.length + ") " + s;
};

const raw: any = JSON.parse("[4, 5.5, -6, \"8\", null, true]");
const u = new Uint32Array(raw);
const g = new Float32Array(raw);
const i = new Int32Array(raw);
console.log(show(u), show(g), show(i));
const n: any = JSON.parse("3");
console.log(show(new Int32Array(n)), show(new Float32Array(n)));
const src: any = new Uint8Array([1, 255]);
console.log(show(new Float32Array(src)), show(new Int32Array(src)));
const dv: any = new DataView(new ArrayBuffer(8));
console.log(show(new Float32Array(dv)), show(new Uint8Array(dv)));
const fromAny: unknown = [0.1, 0.2];
console.log(show(new Float32Array(fromAny as any)));

// A static typed array of another 32-bit kind: a converted copy.
const f32 = new Float32Array([1.5, -2.5, 3e9]);
console.log(show(new Int32Array(f32)), show(new Uint32Array(f32)), show(new Float32Array(new Int32Array([-7]))));

// Dynamic writes at canonical numeric keys that are no index are ignored,
// as in Node (a typed array makes no own property for them).
const target = new Float32Array(2);
const h: any = target;
h[-1] = 5;
h["1.5"] = 2;
h.NaN = 3;
h["-0"] = 4;
h.Infinity = 6;
h[2] = 7;
h["1"] = 8;
console.log(show(target));

runJs();
