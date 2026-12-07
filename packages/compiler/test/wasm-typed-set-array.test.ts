/* Census item 16: `TypedArray.prototype.set(source, offset?)` from a
 * number[], an array literal or a tuple of numbers (bytesIntrinsic
 * "setFromArray", backend/wasm/typedarrays-set-array.ts; the source is
 * shaped in frontend/lowering/typed-set-source.ts). Playweft mesh.ts:112
 * and :117 write each vertex's normal with `normals.set(unit(x, y, z),
 * 3 * i)`. Each row runs against Node on both lanes; the corpus pins the
 * same surface in 3018 (.ts) and 3019 (.js). */
import { defineRows } from "./u3u4-rows.js";

const SHOW = `const show = (label: string, xs: number[]): void => console.log(label, xs.join(","));`;

defineRows("typed-array set from numbers", [
  { id: "TSA-01 mesh.ts's smooth normals: a tuple-returning call per vertex into a Float32Array", entry: "main.ts",
    src: `${SHOW}
function unit(x: number, y: number, z: number): [number, number, number] {
  const len = Math.sqrt(x * x + y * y + z * z);
  return len < 1e-12 ? [0, 1, 0] : [Math.fround(x / len), Math.fround(y / len), Math.fround(z / len)];
}
const sum: number[] = [3, 0, 4, 0, 0, 0, 1, 2, 2];
const normals = new Float32Array(9);
for (let i = 0; i < 3; i++) normals.set(unit(sum[3 * i], sum[3 * i + 1], sum[3 * i + 2]), 3 * i);
show("normals", Array.from(normals));` },
  { id: "TSA-02 each kind converts every element with its own rule (Uint8, Int32, Uint32, Float32, Buffer)", entry: "main.ts",
    src: `${SHOW}
const vals: number[] = [256 + 7, -1, 2.9, -2.9, NaN, Infinity, -Infinity, 2 ** 32 - 1, 2 ** 31, 1e-50, 16777217, -0];
const u8 = new Uint8Array(12); u8.set(vals); show("u8", Array.from(u8));
const i32 = new Int32Array(12); i32.set(vals); show("i32", Array.from(i32));
const u32 = new Uint32Array(12); u32.set(vals); show("u32", Array.from(u32));
const f32 = new Float32Array(12); f32.set(vals); show("f32", Array.from(f32));
console.log(Object.is(f32[11], -0), Object.is(i32[11], 0));
const b = Buffer.alloc(2); b.set([0x4f + 512, 0x4b]); console.log(b.toString());` },
  { id: "TSA-03 offsets: fractions truncate, NaN is 0, negative and overflowing ones throw Node's RangeError before any write", entry: "main.ts",
    src: `${SHOW}
const t = new Uint32Array(3);
for (const off of [0.99, -0.99, NaN, 1, 2, -1, -Infinity, Infinity]) {
  try {
    t.set([off, 5], off);
    show("ok " + off, Array.from(t));
  } catch (e) {
    console.log("threw " + off, e instanceof RangeError, (e as Error).name, (e as Error).message);
  }
}
show("final", Array.from(t));` },
  { id: "TSA-04 empty sources: a literal and a number[], at the end; past the end still throws", entry: "main.ts",
    src: `const t = new Int32Array(2);
const none: number[] = [];
t.set([]); t.set(none, 2); t.set([], 1.5);
for (const off of [3, Infinity]) {
  try { t.set(none, off); console.log("no throw"); } catch (e) { console.log((e as Error).message); }
}
console.log(t.length, t[0], t[1]);` },
  { id: "TSA-05 mixed-literal tuples, readonly arrays and tuples, as-const and expression sources, a view target", entry: "main.ts",
    src: `${SHOW}
const mixed: [1, number, -2.5] = [1, 40, -2.5];
const ro: readonly number[] = [6, 7];
const rot: readonly [number, 3] = [8, 3];
const w = new Int32Array(12);
w.set(mixed);
w.set(ro, 3);
w.set(rot, 5);
w.set([9, 10] as const, 7);
w.set(ro.map((x) => x * 100), 9);
const store = new Float32Array(4);
store.subarray(1, 3).set([0.5, 0.25]);
show("w", Array.from(w));
show("store", Array.from(store));` },
  { id: "TSA-06 evaluation order: target, source, offset, then the check", entry: "main.ts",
    src: `const log: string[] = [];
const t = new Float32Array(2);
const tgt = (): Float32Array => (log.push("t"), t);
const src = (): number[] => (log.push("s"), [1, 2, 3]);
const at = (): number => (log.push("o"), 0);
try { tgt().set(src(), at()); } catch (e) { log.push((e as Error).message); }
console.log(log.join(" | "), t[0], t[1]);` },
  { id: "TSA-07 JavaScript: literals with holes, an array-returning function, [] and an uncaught RangeError", entry: "main.js",
    uncaught: "RangeError: offset is out of bounds",
    src: `const f = new Float32Array(4);
f.set([1, , 3]);
f.set([], 4);
const pair = (a) => [Math.abs(a), Math.abs(a) / 3];
f.set(pair(2), 2);
const u = new Uint8Array(3);
u.set([, -1]);
console.log(Array.from(f).join(","), Array.from(u).join(","));
u.set([1, 2], 2);
console.log("not reached");` },
  { id: "TSA-08 JavaScript: a literal holding a string stops by name where the call runs (S122)", entry: "main.js",
    fence: { text: /'string' values where 'number' is expected.*SC1090/, stdout: "" },
    src: `const t = new Float32Array(2);
t.set([1, "2"]);
console.log(t[1]);` },
  { id: "TSA-09 a typed array of another kind still refuses by name", entry: "main.ts",
    refused: /SC2020 '\.set from 'Uint8Array' values'/,
    src: `const t = new Float32Array(2);
t.set(new Uint8Array([1, 2]));
console.log(t[1]);` },
]);
