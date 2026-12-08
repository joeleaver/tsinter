// The JavaScript spelling: Float64Array passed as a value, then
// `new Kind(list)` through it (Playweft's stdlib.js shape).
const numbers = (parts, key, each, Kind) => {
  const list = parts[key];
  if ((!Array.isArray(list) && !ArrayBuffer.isView(list)) || list.length % each !== 0) {
    throw new TypeError("bodies: " + key + " takes numbers, " + each + " for each body.");
  }
  return new Kind(list);
};

const show = (a) => {
  let s = "";
  for (let i = 0; i < a.length; i++) s += (i ? "," : "") + a[i];
  return a.constructor.name + "(" + a.length + ") " + s;
};

export function runJs() {
  const parts = { positions: [0, 0.1, 2, 1e300, -0, 5.5], masses: [1 / 3] };
  const positions = numbers(parts, "positions", 3, Float64Array);
  const masses = numbers(parts, "masses", 1, Float64Array);
  console.log(show(positions), show(masses));
  console.log(positions.constructor === Float64Array, Float64Array === masses.constructor);
  try {
    numbers({ positions: [1, 2] }, "positions", 3, Float64Array);
  } catch (e) {
    console.log(e instanceof TypeError, e.message);
  }
  const again = numbers({ positions }, "positions", 3, Float32Array);
  console.log(show(again), again !== positions);

  console.log(Float64Array.name, Float64Array.length, Float64Array.BYTES_PER_ELEMENT);
  const make = (K, x) => new K(x);
  const a = make(Float64Array, [-1, 4294967301, NaN, "7", 1.5, true, null, undefined]);
  console.log(show(a));
  console.log(show(new Float64Array(3)), show(new Float64Array()), show(make(Float64Array, undefined)));
  const c = new Float64Array(new Int32Array([7, -8]));
  console.log(show(c), c instanceof Float64Array, positions instanceof Float32Array);

  try {
    Float64Array([1]);
  } catch (e) {
    console.log(e instanceof TypeError, e.message);
  }
  const call = (K, x) => K(x);
  try {
    call(Float64Array, 2);
  } catch (e) {
    console.log(e instanceof TypeError, e.message);
  }
  try {
    make(Float64Array, -1);
  } catch (e) {
    console.log(e instanceof RangeError, e.message);
  }
  const viaVar = Float64Array;
  console.log(viaVar === Float64Array, typeof viaVar, String(viaVar));
}
