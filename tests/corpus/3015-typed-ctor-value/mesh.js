// The JavaScript spelling (Playweft's stdlib.js:1547-1566): a typed-array
// constructor passed as a value, then `new Kind(list)` through it.
const numbers = (parts, key, each, Kind) => {
  const list = parts[key];
  if ((!Array.isArray(list) && !ArrayBuffer.isView(list)) || list.length % each !== 0) {
    throw new TypeError("mesh: " + key + " takes numbers, " + each + " for each corner.");
  }
  return new Kind(list);
};

const show = (a) => {
  let s = "";
  for (let i = 0; i < a.length; i++) s += (i ? "," : "") + a[i];
  return a.constructor.name + "(" + a.length + ") " + s;
};

export function runJs() {
  const parts = { positions: [0, 1.1, 2, 3, 4, 5], triangles: [0, 1, 2] };
  const positions = numbers(parts, "positions", 3, Float32Array);
  const triangles = numbers(parts, "triangles", 3, Uint32Array);
  console.log(show(positions), show(triangles));
  console.log(positions.constructor === Float32Array, Uint32Array === triangles.constructor);
  console.log(Float32Array === new Float32Array(1).constructor, Int32Array === new Int32Array(0).constructor);
  try {
    numbers({ positions: [1, 2] }, "positions", 3, Float32Array);
  } catch (e) {
    console.log(e instanceof TypeError, e.message);
  }
  // A typed array is accepted as the source too: a converted copy.
  const again = numbers({ positions }, "positions", 3, Int32Array);
  console.log(show(again), again !== positions);

  console.log(Float32Array.name, Float32Array.length, Float32Array.BYTES_PER_ELEMENT, Int32Array.BYTES_PER_ELEMENT, Uint8Array.BYTES_PER_ELEMENT);
  const each = (K) => {
    const a = new K([-1, 4294967301, NaN, "7", 1.5, true, null, undefined]);
    console.log(K.name, K.BYTES_PER_ELEMENT, show(a));
    console.log(show(new K(3)), show(new K()), show(new K(undefined)));
    const c = new K(new Float32Array([1.5, -2.5]));
    console.log(show(c), c instanceof K, positions instanceof K);
  };
  for (const K of [Uint8Array, Uint32Array, Int32Array, Float32Array]) each(K);

  // Without `new`: Node's catchable TypeError.
  try {
    Float32Array([1]);
  } catch (e) {
    console.log(e instanceof TypeError, e.message);
  }
  const call = (K, x) => K(x);
  try {
    call(Uint32Array, 2);
  } catch (e) {
    console.log(e instanceof TypeError, e.message);
  }
  const make = (K, x) => new K(x);
  try {
    make(Float32Array, -1);
  } catch (e) {
    console.log(e instanceof RangeError, e.message);
  }
  const viaVar = Float32Array;
  console.log(viaVar === Float32Array, typeof viaVar, String(viaVar));
}
