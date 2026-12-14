// `ArrayLike<T>` parameters, fields, results and record members hold the
// caller's own array, typed array or string: a live view, shared as in Node.
const show = (xs: ArrayLike<number>): string => {
  let s = "";
  for (let i = 0; i < xs.length; i++) s += (i ? "," : "") + xs[i];
  return s;
};
const sum = (xs: ArrayLike<number>): number => {
  let t = 0;
  for (let i = 0; i < xs.length; i++) t += xs[i]!;
  return t;
};

const arr = [1, 2, 3];
const u8 = new Uint8Array([250, 5]);
const u32 = new Uint32Array([7, 8, 9]);
const i32 = new Int32Array([-4, 4]);
const f32 = new Float32Array([1.5, 2.5]);
const f64 = new Float64Array([0.25, 0.5]);
console.log(sum(arr), sum(u8), sum(u32), sum(i32), sum(f32), sum(f64));
console.log(show(arr), show(u8), show(u32), show(i32), show(f32), show(f64));

// A class field keeps the caller's object: later writes and growth show.
class Keep {
  readonly items: ArrayLike<number>;
  constructor(items: ArrayLike<number>) { this.items = items; }
  first(): number { return this.items[0]!; }
}
const k = new Keep(arr);
arr[0] = 100;
arr.push(4);
console.log(k.first(), k.items.length, k.items === arr);
const kf = new Keep(f32);
f32[0] = 9;
console.log(kf.first(), kf.items === f32, show(kf.items));

// A record member, an optional one, and reads past the end.
const back0 = (xs: ArrayLike<number>): ArrayLike<number> => xs;
interface Parts { readonly positions: ArrayLike<number>; readonly uvs?: ArrayLike<number> }
const p: Parts = { positions: u32 };
console.log(p.positions.length, p.uvs === undefined, p.positions[5], String(p.positions[9]));
console.log(p.positions[1]! + p.positions[7]!, back0(p.positions) === u32);
u32[1] = 80;
console.log(p.positions[1]);
const q: Parts = { positions: arr, uvs: f64 };
console.log(sum(q.positions), q.uvs !== undefined ? show(q.uvs) : "none");

// Strings are array-likes of their characters.
const strs = (xs: ArrayLike<string>): string => {
  let s = "";
  for (let i = 0; i < xs.length; i++) s += xs[i] + ".";
  return s;
};
console.log(strs(["a", "b"]), strs("xyz"));

// A result typed `ArrayLike<T>` is the very same object.
const back = (xs: ArrayLike<number>): ArrayLike<number> => xs;
console.log(back(arr) === arr, back(f32) === f32, back(arr).length);
const mk = (): ArrayLike<number> => new Float64Array([1, 2]);
const r = mk();
console.log(r.length, r[1]);

// Building a typed array from one copies, as in Node.
const built = new Float32Array(back(arr));
arr[1] = -2;
console.log(built.length, built[1], new Uint32Array(p.positions)[2]);

// Elements of other types, generic elements, arrays of array-likes.
const firstA = (xs: ArrayLike<{ a: number }>): number => xs[0]!.a;
console.log(firstA([{ a: 5 }]));
const at = <T>(xs: ArrayLike<T>, i: number): T => xs[i]!;
console.log(at(["p", "q"], 1), at(new Int32Array([3, 4]), 0), at(u8, 0));
const lens = (xss: readonly ArrayLike<number>[]): number => {
  let t = 0;
  for (const x of xss) t += x.length;
  return t;
};
console.log(lens([[1], new Float32Array(3), u8]));

// A value of unknown type checked and cast to `ArrayLike<…>`.
const count = (list: unknown): number => {
  if (!Array.isArray(list) && !ArrayBuffer.isView(list)) return -1;
  return (list as ArrayLike<unknown>).length;
};
console.log(count([1, 2]), count(i32), count({}), count("ab"));
