// Typed-array parameters of a function boxed into dynamic code (Playweft
// bridge.ts:347-348, `G.pw_meshCheck = meshCheck`): Float32Array,
// Uint32Array, Int32Array and `Float32Array | null` arrive BY REFERENCE, so a
// write on either side is seen on the other and `===` holds across the
// crossing, as in Node. Also `Uint8Array | null`, and subarray views.
const G = globalThis as any;

function meshCheck(positions: Float32Array, normals: Float32Array | null, triangles: Uint32Array): string | undefined {
  if (positions.length % 3 !== 0) return "bad";
  if (positions.length > 0) positions[0] = 9.1;
  if (normals !== null) normals[1] = -2.5;
  triangles[2] = 4294967295;
  return triangles.length + ":" + (normals === null ? "none" : String(normals.length));
}
G.pw_meshCheck = meshCheck;

const p = new Float32Array([1, 2, 3]);
const n = new Float32Array(2);
const t = new Uint32Array([0, 1, 2]);
const holder: any = { p, n, t };

// Called from the dynamic side, with dynamic and static arguments.
console.log(G.pw_meshCheck(holder.p, null, holder.t));
console.log(G.pw_meshCheck(p, n, t));
console.log(G.pw_meshCheck(new Float32Array(2), null, t));
console.log(p[0], n[1], t[2], holder.p[0], holder.n[1], holder.t[2]);

// Identity: the parameter is the caller's array.
let seen: Float32Array | null = null;
G.keep = (x: Float32Array, y: Float32Array | null): boolean => {
  seen = x;
  return x === y;
};
console.log(G.keep(p, p), G.keep(holder.p, holder.p), G.keep(p, null), seen === p);
G.ident = (x: Uint32Array): Uint32Array => x;
const back: Uint32Array = G.ident(t);
const back2: Uint32Array = G.ident(holder.t);
console.log(back === t, back2 === t, back2 === back);

// Int32Array, wrapping.
G.bump = (a: Int32Array): number => {
  a[0] = a[0]! + 1;
  return a.length;
};
const ints = new Int32Array([2147483647, -5]);
console.log(G.bump(ints), ints[0], ints[1]);

// Subarray views: the same buffer, a different array.
const sub = p.subarray(1);
console.log(G.keep(sub, p), G.keep(sub, sub), G.pw_meshCheck(sub.subarray(0, 0), sub, t));
console.log(p[1], p[2], sub[0], sub[1], sub.length);
G.fill = (v: Float32Array, x: number): void => {
  for (let i = 0; i < v.length; i++) v[i] = x;
};
G.fill(p.subarray(1, 2), 0.1);
console.log(p[0], p[1], p[2]);

// `Uint8Array | null`, the same crossing.
G.first = (u: Uint8Array | null): number => (u === null ? -1 : u[0]!);
console.log(G.first(null), G.first(new Uint8Array([5, 6])), G.first(holder.missing ?? null));
