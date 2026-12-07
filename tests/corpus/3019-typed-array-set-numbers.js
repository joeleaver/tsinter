// TypedArray.prototype.set(source, offset?) from an array of numbers,
// written in JavaScript (census item 16; the TypeScript twin is
// 3018-typed-array-set-numbers.ts). Each element converts with the target
// kind's rule; a negative or overflowing offset throws Node's RangeError
// before anything is written; a fractional offset truncates; a hole in a
// literal reads as undefined, whose number is NaN.
function unit(x, y, z) {
  const len = Math.sqrt(x * x + y * y + z * z);
  return len < 1e-12 ? [0, 1, 0] : [Math.fround(x / len), Math.fround(y / len), Math.fround(z / len)];
}

function show(label, xs) {
  console.log(label, xs.join(","));
}

// Playweft mesh.ts's smooth normals: an array-returning call per vertex.
const sum = [3, 0, 4, 0, 0, 0, 1, 1, 1];
const normals = new Float32Array(9);
for (let i = 0; i < 3; i++) normals.set(unit(sum[3 * i], sum[3 * i + 1], sum[3 * i + 2]), 3 * i);
show("normals", Array.from(normals));

// Every supported kind, from one array of awkward values.
const vals = [300, -5, 1.5, -1.5, 255.9, NaN, Infinity, -Infinity, 2 ** 32 + 7, -(2 ** 31) - 1, 1e40, 0.1, -0];
const u8 = new Uint8Array(13);
u8.set(vals);
show("u8", Array.from(u8));
const i32 = new Int32Array(13);
i32.set(vals);
show("i32", Array.from(i32));
const u32 = new Uint32Array(13);
u32.set(vals);
show("u32", Array.from(u32));
const f32 = new Float32Array(13);
f32.set(vals);
show("f32", Array.from(f32));
console.log("f32 -0", Object.is(f32[12], -0));
const buf = Buffer.alloc(3);
buf.set([72, 105, 33 + 256]);
console.log("buffer", buf.toString());

// Offsets: fractional ones truncate, NaN is 0, and out-of-range ones throw.
const t = new Int32Array(4);
for (const off of [1.9, -0.5, NaN, 2.99, -1, 3, Infinity, -Infinity]) {
  try {
    t.set([7, 8], off);
    show(`ok ${off}`, Array.from(t));
  } catch (e) {
    console.log(`threw ${off}`, e instanceof RangeError, e.name, e.message);
  }
}
show("unchanged after throws", Array.from(t));

// Empty sources, at the end too; an empty one past the end still throws.
const e0 = [0].slice(1);
t.set([]);
t.set(e0, 4);
try {
  t.set([], 5);
} catch (e) {
  console.log("empty past end", e.message);
}
show("after empty", Array.from(t));

// Literal, number-array and expression sources, and literals with holes.
const mixed = [1, 42, 2.5];
const w = new Float32Array(10);
w.set(mixed);
w.set([9, 10], 3);
w.set([0.1, 0.2], 7);
w.set([5, 6].slice(0, 1), 9);
show("sources", Array.from(w));
const h = new Uint8Array(3);
h.set([1, , 3]);
show("hole", Array.from(h));
const fh = new Float32Array(3);
fh.set([1, , 3]);
show("float hole", Array.from(fh));
const doubled = new Uint32Array(4);
doubled.set([1, 2, 3].map((x) => x * 2 - 3), 1);
show("expression", Array.from(doubled));

// A view target writes through to its storage at the view's offset.
const base = new Float32Array(6);
base.subarray(2).set([1.25, 2.5], 1);
show("view", Array.from(base));

// Arguments evaluate in order: target, source, offset.
const order = [];
const tgt = () => (order.push("target"), t);
const src = () => (order.push("source"), [7.9, -7.9]);
const at = () => (order.push("offset"), 2.5);
tgt().set(src(), at());
console.log(order.join(" "));
show("ordered", Array.from(t));
