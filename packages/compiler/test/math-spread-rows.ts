/* Programs with a spread among the arguments of Math.max, Math.min and
 * Math.hypot (GH #1078, GH #1079), for wasm-math-spread.test.ts. */

export interface SpreadRow {
  id: string;
  src: string;
}

const T = `function t(f: () => unknown): void { try { console.log(f()); } catch (e) { console.log(String(e)); } }\n`;
const BITS = `const buf = Buffer.alloc(8);
const bits = (v: number): string => { buf.writeDoubleBE(v, 0); return buf.toString("hex"); };
const from = (h: string): number => Buffer.from(h, "hex").readDoubleBE(0);\n`;

export const ROWS: SpreadRow[] = [
  {
    id: "issue-1078",
    src: `const v: number[] = [3, 4]; console.log(Math.hypot(...v));
const w: [number, number, number] = [2, 3, 6]; console.log(Math.hypot(...w));
const none: number[] = []; console.log(Math.hypot(...none));`,
  },
  {
    id: "issue-1079",
    src: `const xs: number[] = [4, -2, 9]; const ys: number[] = [11, -5]; const none: number[] = [];
console.log(Math.max(0, ...xs)); console.log(Math.min(...xs, 1)); console.log(Math.max(...xs, ...ys));
console.log(Math.max(0, ...none), Math.min(...none, 1), Math.min(3, ...xs, -7, ...ys, 2));`,
  },
  {
    id: "empty",
    src: `const e: number[] = []; const f: number[] = [];
console.log(Math.max(...[]), Math.min(...[]), Math.hypot(...[]), Math.max(...e, ...f), Math.min(...e, ...f), Math.hypot(...e, ...f));
console.log(Math.max(...[], 1), Math.min(2, ...[]), Math.hypot(-3, ...e), Math.hypot(...e, -3), Object.is(Math.hypot(...e, -0), 0));`,
  },
  {
    id: "values",
    src: `const inf = [NaN, Infinity]; const nan = [1, NaN]; const pz = [0]; const nz = [-0];
console.log(Math.hypot(...inf), Math.hypot(...nan, -Infinity), Math.hypot(...nan, 1, 2, 3), Math.hypot(...inf, 1, 2, 3), Math.hypot(...nan, 1));
console.log(Math.max(1, ...nan), Math.min(...nan, 0), Math.max(...inf, 1), Math.min(-Infinity, ...inf), Math.max(-Infinity, ...pz));
console.log(Math.max(...nz, 0), Math.max(0, ...nz), Math.min(...pz, -0), Math.min(-0, ...pz), Math.max(-0, ...nz), Math.min(...pz, ...pz));
console.log(Object.is(Math.hypot(...nz), 0), Object.is(Math.hypot(...nz, -0, ...nz, -0), 0));`,
  },
  {
    id: "undefined-elements",
    src: `const xs: number[] = [1, 2]; const u = xs[7]; const holes: number[] = new Array(2); const some: number[] = [5]; some[2] = 6;
console.log(Math.max(0, ...holes), Math.min(...holes, 0), Math.hypot(...holes), Math.hypot(0, ...holes));
console.log(Math.max(...some, 1), Math.hypot(...some), Math.max(u!, ...xs), Math.hypot(...xs, u!));
const one: number[] = new Array(1); const h = Math.hypot(...one);
console.log(h, h === undefined, typeof h, -h, [h], [-h], JSON.stringify([-h]));`,
  },
  {
    id: "nan-bits",
    src: BITS + `const q = from("fff8dead0000beef"); const e: number[] = []; const a = [q]; const hole: number[] = new Array(1);
console.log(bits(Math.hypot(...a)), bits(Math.hypot(q, ...e)), bits(Math.hypot(...e, q)), bits(Math.hypot(...e, ...a)), bits(Math.hypot(...hole)), bits(-Math.hypot(...hole)));
console.log(bits(Math.hypot(1, ...a)), bits(Math.hypot(...a, 1)), bits(Math.max(1, ...e, NaN)), bits(Math.min(NaN, ...e)));`,
  },
  {
    id: "read-out-in-place",
    src: `const xs = [1, 2]; const ys = [3];
console.log(Math.max(...xs, xs.push(50)), xs); // the push's length, not the 50
console.log(Math.max(xs.push(60), ...xs)); // pushed before the spread
console.log(Math.hypot(...ys, ys.push(4)), Math.hypot(ys.pop()!, ...ys), ys);
console.log(Math.min(...xs, (xs[0] = -9)), Math.min((xs[0] = 5), ...xs), Math.min(...xs, xs.shift()!, ...xs));
let zs = [1]; console.log(Math.max(...zs, (zs = [7, 8]).length, ...zs), Math.max(...zs, ...(zs = [0])));
let n = 1; console.log(Math.max(n, ...ys, (n = -5)), Math.max(n, ...ys, n++, n));
console.log(ys, xs, zs);`,
  },
  {
    id: "order",
    src: `const log: string[] = [];
const num = (k: string, v: number): number => { log.push(k); return v; };
const arr = (k: string, v: number[]): number[] => { log.push(k); return v; };
console.log(Math.max(num("a", 1), ...arr("b", [2]), num("c", 3), ...arr("d", [])), Math.hypot(...arr("e", [3]), num("f", 4)), log.join());
function boom(): number { throw new Error("boom"); }
try { Math.max(...arr("g", [1]), boom(), num("h", 1)); } catch (e) { console.log(String(e), log.join()); }`,
  },
  {
    id: "conversion-order",
    src: `const log: string[] = []; const xs = [1, 2];
const obj = (k: string, v: number): any => ({ valueOf() { log.push(k); xs.push(100 + log.length); return v; } });
const see = (k: string): number => { log.push(k); return 0; };
console.log(Math.max(obj("a", 5), ...xs, see("b"), obj("c", NaN), ...xs, obj("d", 7)), log.join(), xs.length);
console.log(Math.hypot(obj("e", NaN), see("f"), obj("g", 3), ...xs), log.join(), xs.length);
let n = 2; const set: any = { valueOf() { n = 90; return 1; } };
console.log(Math.max(set, n, ...[n, 3]), n);
const bad: any = { valueOf() { throw new RangeError("no"); } };
try { Math.min(bad, ...xs, see("h")); } catch (e) { console.log(String(e), log.join()); }
const s: any = "12"; const b: any = true; const nul: any = null; const un: any = undefined;
console.log(Math.max(s, ...xs.slice(0, 2)), Math.min(...xs.slice(0, 1), b, nul), Math.hypot(s, ...[5]), Math.max(...[1], un), Math.hypot(...[], s));
const maybe: number | undefined = xs.length > 0 ? undefined : 1; console.log(Math.max(...xs, maybe as number));`,
  },
  {
    id: "source-kinds",
    src: `const ro: readonly number[] = [3, 9]; const tup: [number, number] = [4, 5]; const as = [1, 2, 3, 4] as const;
const f64 = new Float64Array([0.1, 0.2, 0.3]); const f32 = new Float32Array([0.1, -7]); const u8 = new Uint8Array([250, 3]); const set = new Set([6, 8, 6]);
console.log(Math.max(0, ...ro), Math.max(...tup, 1), Math.min(...as, ...tup), Math.hypot(...as), Math.hypot(...tup, ...ro));
console.log(Math.hypot(...f64), Math.min(...f32, 0), Math.max(1, ...u8), Math.hypot(...set), Math.max(...set, ...u8), Math.hypot(...f32, ...f64));
console.log(Math.max(...tup), Math.min(...f64), Math.max(...set), Math.max(...[2, 3]), Math.min(1, ...[2, 3]));
console.log(Math.max(0, ...(ro.length > 1 ? [1, 2] : [])), Math.max(0, ...ro.map((x) => x * 2), ...ro.filter((x) => x > 100)));
console.log(Math.max(...set, set.add(99).size), Math.max(...f64, (f64[0] = 9)), Math.max(...tup, (tup[0] = 70)), Math.min((tup[1] = -3), ...tup));`,
  },
  {
    id: "missing-source",
    src: T + `const m: Record<string, number[]> = {}; const id = "x"; const g = (): number[] => m[id]!; const xs = [1]; const aa: number[][] = [];
t(() => Math.max(0, ...m[id]!)); t(() => Math.max(...m[id]!, 0)); t(() => Math.min(...xs, ...m[id]!)); t(() => Math.min(...m.foo!, ...xs));
t(() => Math.hypot(...m[id]!)); t(() => Math.hypot(1, ...aa[3]!)); t(() => Math.hypot(...aa[3]!, 1)); t(() => Math.max(...g(), 1));
t(() => Math.max(...g())); t(() => Math.max(0, ...xs, ...g())); const o = { h: g }; t(() => Math.max(...o.h(), 1)); t(() => Math.max(...(xs.length > 5 ? xs : g()), 1)); t(() => Math.max(...(xs.push(2), g()), 1)); t(() => Math.max(...(m.a ?? m.b)!, 1));
const mt: Record<string, [number, number]> = {}; const ms: Record<string, Set<number>> = {}; const af: Float64Array[] = [];
t(() => Math.max(0, ...mt[id]!)); t(() => Math.hypot(...ms[id]!)); t(() => Math.max(...af[3]!, 1)); t(() => Math.max(...ms[id]!, 1));
const seen: string[] = []; const see = (k: string): number => { seen.push(k); return 0; };
const v: any = { valueOf() { seen.push("valueOf"); return 1; } };
t(() => Math.max(see("a"), ...m[id]!, see("b"))); t(() => Math.max(v, see("c"), ...m[id]!)); console.log(seen.join());`,
  },
  {
    id: "array-literal-suspension", // the array the mixed calls are lowered to
    src: `const xs = [3, 4]; const push = async (v: number): Promise<number> => { await null; xs.push(v); return v; };
const own = async (): Promise<number[]> => { await null; return xs; }; const names = ["a"];
function* gen(): Generator<number, void, number> { const l = [...xs, yield 1, ...xs]; console.log(l); }
async function main(): Promise<void> {
  console.log([...xs, await push(1)], [0, ...xs, await push(2), ...xs, await push(5), ...xs]);
  console.log([...(await own()), await push(6)], [...names, await (async () => { names.push("b"); return "c"; })(), ...names]);
  const g = gen(); g.next(0); xs.length = 2; g.next(7);
}
void main();`,
  },
  {
    id: "suspension",
    src: `const xs = [3, 4]; const push = async (v: number): Promise<number> => { await null; xs.push(v); return v; };
const own = async (): Promise<number[]> => { await null; return xs; }; const o: any = { valueOf: () => xs.push(0) };
function* gen(): Generator<number, void, number> { yield 1; console.log(Math.hypot(...xs, yield 2), Math.max(...xs, yield 3, yield 4)); }
async function main(): Promise<void> {
  console.log(Math.max(...xs, await push(70)), Math.min(...xs, await push(-1), ...xs, await push(-2)), Math.hypot(...xs, await push(8), ...xs));
  console.log(Math.max(...(await own()), await push(99)), Math.max(o, ...xs, await push(300), ...xs), xs.length);
  const g = gen(); g.next(0); xs.length = 2; g.next(0); xs.push(1000); g.next(12); xs.push(9000); g.next(5); g.next(6); console.log(xs);
}
void main();`,
  },
  {
    id: "contexts",
    src: `const xs = [3, 4]; const later = async (v: number): Promise<number> => { await null; xs.push(v); return v; };
async function main(): Promise<void> { console.log(Math.max(...xs, await later(1)), Math.hypot(...xs, await later(2), ...xs)); console.log(xs.length); }
class P { constructor(readonly v: number[]) {} len(): number { return Math.hypot(...this.v); } top(z: number): number { return Math.max(z, ...this.v); } }
const widest = (...names: string[]): number => Math.max(4, ...names.map((s) => s.length));
function rest(...ns: number[]): number { return Math.min(...ns, ns.length); }
function* gen(): Generator<number> { yield Math.max(...xs, 9); const got = Math.hypot(...xs, 0); yield got; }
console.log(new P([2, 3, 6]).len(), new P([2]).top(1), widest("ab", "abcdef"), widest(), rest(5, 6, 7), [...gen()]);
void main();`,
  },
];

/** Every seeded vector (lengths 0 to 12) through hypot's three ways of
 * spreading it and through max and min: the results' bits, a line each. The
 * last line counts the vectors a scaled sum without V8's compensation
 * answers otherwise. */
export const VECTORS = 6500;
export const HYPOT_VECTORS = BITS + `let s = 0x2f6e2b1;
const next = (): number => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
const hi = (sign: number, exp: number): number => ((sign << 31) | (exp << 20) | (next() & 0xfffff)) >>> 0;
const raw = (h: number): number => { buf.writeUInt32BE(h, 0); buf.writeUInt32BE(next(), 4); return buf.readDoubleBE(0); };
const specials = [0, -0, Infinity, -Infinity, NaN, 5e-324, -5e-324, 1.7976931348623157e308, 2.2250738585072014e-308, 1, -1];
function element(mode: number, base: number): number {
  const sign = next() & 1;
  if (next() % 60 === 0) return specials[next() % specials.length]!;
  if (mode === 0) return raw(hi(sign, next() % 2047)); // any finite binade
  if (mode === 1) return raw(hi(sign, 0)); // subnormal
  if (mode === 2) return raw(hi(sign, next() % 4)); // across the subnormal edge
  if (mode === 3) return raw(hi(sign, 2043 + (next() % 4))); // near overflow
  if (mode === 4) return (next() % 2001) - 1000;
  return raw(hi(sign, base + (next() % 6))); // one scale
}
let plainDiffers = 0;
for (let i = 0; i < ${VECTORS}; i++) {
  const n = i % 13; const mode = next() % 10; const base = 1 + (next() % 2040);
  const v: number[] = []; for (let k = 0; k < n; k++) v.push(element(mode, base));
  const cut = n === 0 ? 0 : next() % n; const a = v.slice(0, cut); const b = v.slice(cut);
  const h = bits(Math.hypot(...v)); let max = 0; for (const x of v) max = Math.max(max, Math.abs(x));
  let sum = 0; for (const x of v) sum += (x / max) * (x / max);
  if (max > 0 && max < Infinity && bits(Math.sqrt(sum) * max) !== h) plainDiffers++;
  const lead = n === 0 ? "" : bits(Math.hypot(v[0]!, ...v.slice(1)));
  console.log(h, bits(Math.hypot(...a, ...b)), lead, String(Math.max(...a, ...b)), String(Math.min(...b, ...a)));
}
console.log(plainDiffers);
`;
