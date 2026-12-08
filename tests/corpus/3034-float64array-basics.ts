// Float64Array (census item 11; Playweft bridge.ts:123 and :139 build one
// with `new Float64Array(n)` and fill it element by element). Elements
// keep every double exactly: -0, NaN, the subnormals and the extremes
// round-trip, and a write is ToNumber with no rounding (where a
// Float32Array would fround). The construction forms, length and
// byteLength, the slice/subarray/fill/set/sort surface, iteration and the
// RangeErrors are Node's. Written both ways: 3038-float64array.js.
function show(label: string, xs: number[]): void {
  console.log(label, xs.map((x) => (Object.is(x, -0) ? "-0" : String(x))).join(","));
}

// bridge.ts's shape: a sized buffer written slot by slot.
const n = 6;
const out = new Float64Array(n);
const awkward: number[] = [0.1 + 0.2, -0, NaN, 5e-324, 1.7976931348623157e308, -Infinity];
for (let i = 0; i < n; i++) out[i] = awkward[i];
show("out", Array.from(out));
console.log(out.length, out.byteLength, out.byteOffset, out[0] === 0.1 + 0.2, Object.is(out[1], -0));
console.log(out[2] !== out[2], out[3] > 0, out[4] * 2);

// A Float32Array rounds the same value; a Float64Array does not.
const f32 = new Float32Array([0.1, 16777217, 1e40]);
const f64 = new Float64Array([0.1, 16777217, 1e40]);
show("f32", Array.from(f32));
show("f64", Array.from(f64));

// Construction: empty, a length, a number[] value, a copy, Float64Array.from.
const xs: number[] = [3, -1.25, 2.5, 0];
const empty = new Float64Array();
const sized = new Float64Array(3);
const fromArr = new Float64Array(xs);
const copy = new Float64Array(fromArr);
copy[0] = 99;
const mapped = Float64Array.from(xs, (v, k) => v * 10 + k);
console.log(empty.length, sized.length, sized[2], fromArr[1], copy[0], fromArr[0]);
show("mapped", Array.from(mapped));
show("from", Array.from(Float64Array.from(xs)));
console.log(Float64Array.name, Float64Array.BYTES_PER_ELEMENT, Float64Array.length);

// slice copies; subarray shares the storage.
const base = new Float64Array([1.5, 2.5, 3.5, 4.5, 5.5]);
const sl = base.slice(1, 3);
const sub = base.subarray(2);
sl[0] = -1;
sub[0] = -2;
show("base", Array.from(base));
console.log(sl.length, sub.length, sub.byteOffset, sub.byteLength, base.slice(-2)[0]);

// fill with relative indices; set from a typed array and a number[].
const filled = new Float64Array(5);
filled.fill(0.5);
filled.fill(-7.25, 1, -2);
show("filled", Array.from(filled));
const dst = new Float64Array(6);
dst.set(new Float64Array([1e-10, 2e-10]), 1);
dst.set([Math.PI, Math.E], 4);
show("dst", Array.from(dst));

// sort: numeric, -0 before +0, NaN last; toSorted leaves the receiver.
const unsorted = new Float64Array([3, NaN, -0, 0, -Infinity, 1e-300, -1e-300, 2]);
const ts = unsorted.toSorted();
show("toSorted", Array.from(ts));
show("unsorted", Array.from(unsorted));
unsorted.sort((a, b) => b - a);
show("desc", Array.from(unsorted));

// iteration, spread, entries
let total = 0;
for (const v of new Float64Array([0.25, 0.5, 0.125])) total += v;
console.log(total, [...base].length, Math.max(...[...base]));
for (const [i, v] of new Float64Array([7.5, 8.5]).entries()) console.log(i, v);

// RangeErrors
for (const thunk of [
  () => new Float64Array(-1),
  () => new Float64Array(1.5),
  () => dst.set([1, 2, 3], 4),
  () => dst.set([1], -1),
]) {
  try {
    thunk();
    console.log("no throw");
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
}
