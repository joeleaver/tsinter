// Typed-array constructors passed as values for a constructor-typed
// parameter, as Playweft's mesh helper does: `new Kind(list)` builds the
// right typed array; checked casts of a dynamic value to each kind keep
// the very array.
const show = (xs: ArrayLike<number>): string => {
  let s = "";
  for (let i = 0; i < xs.length; i++) s += (i ? "," : "") + xs[i];
  return s;
};
interface Parts {
  readonly positions: ArrayLike<number>;
  readonly triangles: ArrayLike<number>;
  readonly normals?: ArrayLike<number>;
  readonly uvs?: ArrayLike<number>;
}
type MeshPart = "positions" | "triangles" | "normals" | "uvs";
const numbers = <A>(parts: Partial<Record<MeshPart, unknown>>, key: MeshPart, each: number,
  Kind: new (list: ArrayLike<number>) => A): A => {
  const list = parts[key];
  if ((!Array.isArray(list) && !ArrayBuffer.isView(list)) || (list as ArrayLike<unknown>).length % each !== 0) {
    throw new TypeError("mesh: " + key + " takes numbers, " + each + " for each " +
      (key === "triangles" ? "triangle." : "corner."));
  }
  return new Kind(list as ArrayLike<number>);
};
const meshFrom = (parts: Parts): string => {
  const given: Partial<Record<MeshPart, unknown>> = parts;
  const positions = numbers(given, "positions", 3, Float32Array);
  const triangles = numbers(given, "triangles", 3, Uint32Array);
  let out = positions.length + " " + show(triangles) + " " + (positions instanceof Float32Array);
  if (given.uvs !== undefined) out += " uvs " + numbers(given, "uvs", 2, Float32Array).length;
  return out;
};
const src = [0, 0, 0, 1, 0, 0, 0, 1, 0];
console.log(meshFrom({ positions: src, triangles: [0, 1, 2] }));
console.log(meshFrom({ positions: new Float64Array(src), triangles: new Uint32Array([2, 1, 0]), uvs: [0, 0, 1, 0, 0, 1] }));
for (const bad of [{ positions: [1, 2], triangles: [0, 1, 2] }, { positions: src, triangles: [0, 1] }]) {
  try { console.log(meshFrom(bad)); } catch (e) { console.log((e as Error).message); }
}

// The result is a copy, as Node's constructor makes.
const shared = new Float32Array([1, 2, 3]);
const copy = numbers({ positions: shared }, "positions", 3, Float32Array);
shared[0] = 9;
console.log(copy[0], copy === shared, copy instanceof Float32Array);

// Each typed-array constructor as a generic value: element conversion as in Node.
const make = <A>(K: new (l: ArrayLike<number>) => A, xs: ArrayLike<number>): A => new K(xs);
console.log(show(make(Uint8Array, [1, 300, -1])), show(make(Int32Array, [-1.5, 2 ** 31])),
  show(make(Uint32Array, new Float32Array([-1]))), show(make(Float32Array, [1e40, 0.1])),
  show(make(Float64Array, [0.1])));
console.log(make(Uint8Array, [1]) instanceof Uint8Array, make(Int32Array, [1]) instanceof Int32Array,
  make(Float64Array, [1]) instanceof Float64Array, make(Uint32Array, [1]) instanceof Float32Array);

// A non-generic constructor-typed parameter, and the constructor's name.
const direct = (K: new (l: ArrayLike<number>) => Float32Array): Float32Array => new K([7, 8]);
console.log(show(direct(Float32Array)), (Float32Array as new (l: ArrayLike<number>) => Float32Array) === Float32Array);
const named = <A>(K: new (l: ArrayLike<number>) => A): string => K.name;
console.log(named(Uint8Array), named(Uint32Array), named(Int32Array), named(Float32Array), named(Float64Array));

// Checked casts of a dynamic value to each typed-array kind keep identity.
const f = new Float32Array([1, 2, 3]);
const u = new Uint32Array([4, 5]);
const i = new Int32Array([-1]);
const d = new Float64Array([0.5, 1.5]);
const b = new Uint8Array([3]);
const kf: unknown = f, ku: unknown = u, ki: unknown = i, kd: unknown = d, kb: unknown = b;
const back = kf as Float32Array;
back[0] = 42;
console.log(back === f, f[0], (ku as Uint32Array) === u, (ku as Uint32Array)[1]);
console.log((ki as Int32Array)[0], (ki as Int32Array) === i, (kd as Float64Array)[1], (kd as Float64Array) === d, (kb as Uint8Array) === b);
(kd as Float64Array)[0] = -3;
console.log(d[0]);
