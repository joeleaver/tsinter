// Float64Array over an ArrayBuffer (census item 11): a view at a byte
// offset shares the buffer with a Uint8Array and a DataView, so each sees
// the other's writes as IEEE 754 doubles, little-endian, as in Node.
// V8's RangeErrors for a misaligned offset, a ragged buffer and an
// overlong length; `new Float64Array(new ArrayBuffer(n))` erases the
// buffer. Conversions between kinds: a Float32Array rounds a double, an
// Int32Array wraps it, and a Float64Array holds any 32-bit element exactly.
function hex(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
  return s;
}

const ab = new ArrayBuffer(32);
const view = new Float64Array(ab, 8, 2);
const bytes = new Uint8Array(ab);
const dv = new DataView(ab);
view[0] = 1;
view[1] = -0.1;
console.log(view.length, view.byteOffset, view.byteLength, view.buffer.byteLength);
console.log(hex(bytes.subarray(8, 24)));
dv.setFloat64(24, Math.PI, true);
console.log(new Float64Array(ab)[3], new Float64Array(ab, 16)[1]);
bytes[15] = 0xc0;
console.log(view[0]);
dv.setFloat64(16, -2.5, false);
console.log(view[1], dv.getFloat64(8, true));

// The whole buffer, and a Float64Array's own buffer read back.
const whole = new Float64Array(new ArrayBuffer(24));
whole[2] = 6.02214076e23;
console.log(whole.length, whole[2]);
const own = new Float64Array([NaN, -0, Infinity]);
console.log(hex(new Uint8Array(own.buffer)));
console.log(new DataView(own.buffer).getFloat64(16, true));

// V8's RangeErrors.
for (const thunk of [
  () => new Float64Array(ab, 4),
  () => new Float64Array(new ArrayBuffer(12)),
  () => new Float64Array(ab, 8, 4),
  () => new Float64Array(ab, 40),
]) {
  try {
    console.log(thunk().length);
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
}

// Conversions between kinds, both ways.
const d = new Float64Array([0.1, 2 ** 31 + 0.5, -3.75, 1e40, NaN]);
console.log(Array.from(new Float32Array(d)).join(","));
console.log(Array.from(new Int32Array(d)).join(","));
console.log(Array.from(new Uint32Array(d)).join(","));
console.log(Array.from(new Float64Array(new Float32Array([0.1, 1.5]))).join(","));
console.log(Array.from(new Float64Array(new Uint32Array([4294967295, 7]))).join(","));
console.log(Array.from(new Float64Array(new Int32Array([-2147483648, 9]))).join(","));

// instanceof over the static kinds.
const views: (Float64Array | Float32Array)[] = [d, new Float32Array(1)];
for (const v of views) console.log(v instanceof Float64Array, v instanceof Float32Array);
