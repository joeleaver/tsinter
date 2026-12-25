/* Unit N4c (d) of docs/design/narrowing-after-calls.md: reads of a union
 * whose arms are all arrays (exprs/array-union.ts, stmts/
 * for-of-array-union.ts): `x.length`, `x[i]`, `for (… of x)`. One row per
 * property, on both WasmGC lanes, each equal to Node:
 *
 *   len-*, get-*   the arm the value holds answers; a miss (past the end,
 *                  negative, fractional, NaN) and a hole read undefined;
 *                  elements keep their identity; the receiver evaluates
 *                  once and before the index;
 *   null-*         arms the checker narrowed away, or a lying assertion:
 *                  Node's TypeError, the index evaluated first;
 *   of-*           the array at loop entry is walked, its length and
 *                  elements read live; breaks, labels, closures, patterns;
 *   from-*         Array.from, with and without a mapper, where the other
 *                  arms may be typed arrays too (GH #1046,
 *                  stdlib-members/array-from-union.ts);
 *   kept-*         element writes, spreads and mixed unions keep their refusal;
 *   overlay-*      a narrowed read a call replaced, built with the overlay:
 *                  it reads here, with nothing put back. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const NS = `function ns(i: number): number[] | string[] { if (i > 0) return [10, 20, 30]; return ['a', 'b']; }`;
const RQ = `type R = { n: number; a: number }; type Q = { n: number; b: string };
function rq(i: number): R[] | Q[] { if (i > 0) return [{ n: 1, a: 5 }, { n: 2, a: 6 }]; return [{ n: 3, b: 'z' }]; }`;

const ROWS: Row[] = [
  { id: "len-arms", src: `${NS}\nconsole.log(ns(1).length, ns(0).length);\nconst r: readonly number[] | readonly string[] = ns(0); console.log(r.length);\nlet e: number[] | string[] = ns(1); e = []; console.log(e.length);` },
  { id: "len-three-arms", src: `class C { c = 1; }\nfunction f(i: number): boolean[] | C[] | string[][] { if (i === 0) return [true]; if (i === 1) return [new C(), new C()]; return [['x'], [], ['y']]; }\nconsole.log(f(0).length, f(1).length, f(2).length, f(0)[0], f(1)[1], f(2)[2], f(2)[9]);` },
  { id: "get-values", src: `${NS}\nconst x = ns(1), y = ns(0);\nconsole.log(x[0], x[2], y[0], y[1]);\nconst v = x[1]; console.log(typeof v === 'number' ? v + 1 : v.toUpperCase());\nconst w = y[1]; console.log(typeof w === 'number' ? w + 1 : w.toUpperCase());` },
  { id: "get-misses", src: `${NS}\nfor (const x of [ns(1), ns(0)]) for (const i of [3, 99, -1, 0.5, NaN, Infinity, -0, 1]) { const v = x[i]; console.log(i, x[i], v === undefined, typeof v, typeof v === 'undefined', typeof v !== 'undefined'); }` },
  { id: "get-holes", src: `const a: number[] = [1]; a[3] = 4;\nconst b: string[] = []; b[2] = 'z';\nconst f = (i: number): number[] | string[] => { if (i > 0) return a; return b; };\nconsole.log(f(1).length, f(1)[1], f(1)[3], f(0).length, f(0)[0], f(0)[2]);\nfor (const v of f(1)) console.log(v);\nfor (const v of f(0)) console.log(v === undefined, v);` },
  { id: "get-undefined-elements", src: `const f = (i: number): (number | undefined)[] | (string | null)[] => { if (i > 0) return [1, undefined]; return ['s', null]; };\nfor (const i of [0, 1]) { const x = f(i); console.log(x[0], x[1], x[2], x[1] === undefined, x[1] === null, x[1] ?? 'none'); for (const v of x) console.log(v); }` },
  { id: "get-identity", src: `${RQ}\nconst x = rq(1); const p = x[0]!; p.n = 77; console.log(x[0]!.n, rq(1)[0]!.n);\nfor (const v of x) v.n += 1;\nconsole.log(x[0]!.n, x[1]!.n, JSON.stringify(x[1]), JSON.stringify(x));` },
  { id: "get-overlapping-elements", src: `const f = (i: number): (string | number)[] | boolean[] | string[] => { if (i === 0) return ['p', 4]; if (i === 1) return [true, false]; return ['q']; };\nfor (const i of [0, 1, 2]) { const x = f(i); console.log(x.length, x[0], x[1], x[2]); for (const v of x) console.log(typeof v, v); }` },
  { id: "get-classes", src: `class P { who(): string { return 'P'; } }\nclass B extends P { n = 1; who(): string { return 'B' + this.n; } } class D extends B { d = 2; who(): string { return 'D' + this.d; } } class E extends P { n = 9; who(): string { return 'E'; } }\nconst bs: B[] = [new B(), new D()];\nconst f = (i: number): B[] | E[] => { if (i > 0) return bs; return [new E()]; };\nconsole.log(f(1)[1]!.who(), f(0)[0]!.who(), f(1)[1]!.n, f(1)[1] instanceof D, f(0)[0] instanceof B);\nfor (const v of f(1)) console.log(v.who(), v instanceof D);\nconst g = (i: number): B[] | D[] => { if (i > 0) return bs; return [new D()]; };\nfor (const i of [0, 1]) for (const v of g(i)) console.log(v.who(), v instanceof D);` },
  { id: "get-functions-arrays", src: `const f = (i: number): (() => number)[] | number[][] => { if (i > 0) return [() => 5]; return [[1, 2], [3]]; };\nconst a = f(1)[0]!, b = f(0)[1]!;\nconsole.log(typeof a === 'function' ? a() : a.length, typeof b === 'function' ? b() : b.length);` },
  {
    id: "get-order-once",
    src: `${NS}\nconst log: string[] = [];\nconst recv = (i: number): number[] | string[] => { log.push('recv'); return ns(i); };\nconst idx = (i: number): number => { log.push('idx'); return i; };\nconsole.log(recv(1)[idx(2)], recv(0)[idx(0)], recv(1).length, log.join());\nlet x: number[] | string[] = ns(1);\nconst swap = (): number => { x = ns(0); return 1; };\nconsole.log(x[swap()], x[1]);\nconst o: { p: number[] | string[]; } = { p: ns(1) };\nconst swap2 = (): number => { o.p = ns(0); return 1; };\nconsole.log(o.p[swap2()], o.p[1]);`,
  },
  { id: "get-getter-once", src: `${NS}\nlet reads = 0;\nclass H { get p(): number[] | string[] { reads++; return ns(reads % 2); } }\nconst h = new H(); console.log(h.p[0], h.p[0], h.p.length, reads);\nfor (const v of h.p) console.log(v, reads);` },
  { id: "get-narrowed-element", src: `${NS}\nconst x = ns(0);\nif (typeof x[0] === 'string') console.log(x[0].length, x[0].toUpperCase());\nconst k = x[1]!; switch (typeof k) { case 'string': console.log(k + '!'); break; default: console.log(k * 2); }` },
  {
    id: "get-default",
    src: `${RQ}
const ns2 = (i: number): number[] | string[] => { if (i > 0) { const a = [0, 2]; a[3] = 4; return a; } const b = ['', 'b']; b[3] = 'z'; return b; };
for (const x of [ns2(1), ns2(0)]) for (const i of [0, 1, 2, 3, 9]) { console.log(x[i] ?? 'dflt', x[i] ?? 7, x[i] || 'or', x[i]! ?? 'd'); const v = x[i]; console.log(v ?? 'dflt', v || 'or'); }
const d = rq(1)[0]!; for (const a of [rq(1), rq(0)]) for (const i of [0, 9]) console.log((a[i] ?? d).n, (a[i] || d).n);`,
  },
  {
    id: "get-typeof-narrowed",
    src: `${NS}
for (const x of [ns(1), ns(0), [] as number[]]) {
  if (typeof x[0] === 'string') console.log('s', x[0].length); else if (typeof x[0] === 'number') console.log('n', x[0] + 1); else console.log('u', x[0]);
  if (typeof x[0] !== 'undefined') console.log('def', x[0]); if (x[0] !== undefined) console.log('def2', x[0]); if (typeof x[0] !== 'string') console.log('ns', x[0]);
  console.log(typeof x[0] === 'string' && x[0].length, typeof x[0] === 'string' ? x[0] + '!' : x[0]! * 2, typeof x[5] === 'string' ? x[5].length : 'x');
}
for (const x of [ns(1), ns(0)]) for (const i of [0, 9]) { const j = i; if (typeof x[j] === 'number') { const z: number = x[j]; console.log(z + 1); } else if (typeof x[j] === 'string') console.log(x[j].length); else console.log('none'); }`,
  },
  { id: "get-length-key", src: `${NS}\nconst nn = (b: boolean): number[] | string[] | null => b ? null : ns(0);\nconsole.log(ns(1)['length'], nn(false)!['length']);\ntry { console.log(nn(true)!['length']); } catch (e) { console.log((e as Error).message); }` },
  { id: "get-nested", src: `${NS}\nconst m: (number[] | string[])[] = [ns(1), ns(0)];\nconsole.log(m[0]![1], m[1]![1], m[1]![m[1]!.length - 1], m.map((r) => r.length).join());\nconst f = (i: number): number[][] | string[][] => { if (i > 0) return [[1, 2]]; return [['s']]; };\nconsole.log(f(1)[0]![1], f(0)[0]![0], f(1)[0]!.length);\nfor (const row of f(1)) for (const c of row) console.log(c);` },
  { id: "get-generic", src: `function last<T>(x: T[] | string[]): T | string { return x[x.length - 1]!; }\nconsole.log(last<number>([1, 2]), last<number>(['q']), last<boolean>([true]));` },
  { id: "null-narrowed", src: `${NS}\nfunction f(x: number[] | string[] | null | undefined): string {\n  if (x === null) return 'null'; if (!x) return 'undef';\n  let s = ''; for (const v of x) s += v; return s + x.length + x[0];\n}\nconsole.log(f(null), f(undefined), f(ns(1)), f(ns(0)));` },
  {
    id: "null-asserted",
    src: `${NS}\nconst pick = (i: number): number[] | string[] | null | undefined => { if (i === 0) return null; if (i === 1) return undefined; return ns(1); };
const idx = (i: number): number => { console.log('idx'); return i; };
const tryIt = (f: () => unknown): void => { try { console.log(f()); } catch (e) { console.log((e as Error).name, (e as Error).message); } };
for (const i of [0, 1, 2]) {
  const x = pick(i);
  tryIt(() => x!.length); tryIt(() => x![0]); tryIt(() => x![idx(1)]); tryIt(() => x![idx(-1.5)]); tryIt(() => x![idx(NaN)]);
  tryIt(() => { let n = 0; for (const v of x!) { n++; console.log(v); } return n; });
}`,
  },
  { id: "null-slot", src: `${NS}\nconst m: (number[] | string[])[] = [ns(1)];\nconst tryIt = (f: () => unknown): void => { try { console.log(f()); } catch (e) { console.log((e as Error).name, (e as Error).message); } };\ntryIt(() => m[4]!.length); tryIt(() => m[4]![2]); const u = m[7]!; tryIt(() => { for (const v of u) console.log(v); return 0; }); tryIt(() => { for (const v of m[4]!) console.log(v); return 0; });` },
  { id: "of-grow-shrink", src: `const a: number[] = [1, 2, 3];\nconst pick = (i: number): number[] | string[] => { if (i > 0) return a; return ['s']; };\nconst x = pick(1);\nconst walk = (x: number[] | string[], f: (n: number) => void): void => { let n = 0; for (const v of x) { console.log(v); f(n++); } };\nwalk(x, (n) => { if (n < 2) a.push(10 + n); });\nwalk(x, (n) => { if (n === 1) a.length = 3; });\nwalk(x, (n) => { if (n === 0) a[1] = 99; if (n === 1) a.pop(); });\nwalk(x, () => a.shift());\nconsole.log(a.length);` },
  { id: "of-replace", src: `${NS}\nlet x: number[] | string[] = ns(1);\nconst swap = (): void => { x = ns(0); };\nlet n = 0;\nfor (const v of x) { console.log(v, x.length); if (n++ === 0) swap(); }\nconsole.log(x[0]);\nfor (const v of x) { console.log(v); x = ns(1); }\nconsole.log(x[0]);` },
  { id: "of-control", src: `${NS}\nfunction find(x: number[] | string[], w: unknown): number { let i = 0; for (const v of x) { if (v === w) return i; i++; } return -1; }\nconsole.log(find(ns(1), 20), find(ns(0), 'b'), find(ns(0), 1));\nouter: for (const v of ns(1)) { for (const w of ns(0)) { if (v === 20) continue outer; if (w === 'b') { console.log('cont', v); continue; } if (v === 30) break outer; console.log(v, w); } }\nfor (const v of ns(1)) { if (v === 10) continue; console.log(v); break; }\nfor (const v of ns(1)) { try { console.log('body', v); } finally { console.log('fin', v); } }` },
  { id: "of-closures", src: `${NS}\nconst fs: (() => unknown)[] = [];\nfor (const v of ns(1)) fs.push(() => v);\nfor (let v of ns(0)) { fs.push(() => v); v = 'm' + v; }\nfor (var w of ns(1)) fs.push(() => w);\nconsole.log(fs.map((f) => String(f())).join(), w!);` },
  { id: "of-heads", src: `${NS}\n${RQ}\nlet v: number | string = 0; for (v of ns(0)) console.log(v); console.log(v);\nfor (const { n } of rq(1)) console.log(n);\nfor (const { n } of rq(0)) console.log(n);\nlet last = 0; for (const { n: m } of rq(1)) { last = m; } console.log(last);` },
  { id: "of-async", src: `${NS}\nasync function f(x: number[] | string[]): Promise<void> { for (const v of x) { await null; console.log(v); } }\nfunction* g(x: number[] | string[]): Generator<number | string> { for (const v of x) yield v; }\nvoid f(ns(1)).then(() => { for (const v of g(ns(0))) console.log(v); });` },
  {
    // The type `s.match(re) ?? []` has. The checker itself panics on that `[]`
    // (tests/diagnostics/checker-panic-tuple.ts), so the empty array is named.
    id: "match-or-empty",
    src: `const none: never[] = [];
for (const s of ['axbx', 'q']) {
  const m = s.match(/(a)(x)/) ?? none; console.log(m.length, m[0], m[2], m[9]); for (const x of m) console.log('of', x);
  const g = s.match(/x/g) || none; console.log(g.length, g[1]); for (const x of g) console.log('all', x);
  console.log((s.match(/b/) ?? none).length, (s.match(/b/g) || none).length);
}`,
  },
  { id: "from-arms", src: `type H = readonly number[] | Uint8Array | Int32Array | Uint32Array | Float32Array | Float64Array;
const f = (h: H): number[] => Array.from(h);
const all: H[] = [[1, 2.5], new Uint8Array([1, 257]), new Int32Array([-1, 2 ** 31]), new Uint32Array([-1]), new Float32Array([0.1]), new Float64Array([0.1, NaN, -0])];
for (const h of all) { const r = f(h); r.push(7); console.log(r, f(h).length, Array.isArray(r)); }
console.log(f([]), f(new Float32Array(0)), f(Buffer.from('ab')), f(new Uint8Array([1, 2, 3, 4]).subarray(1, 3)));` },
  { id: "from-map", src: `const f = (h: readonly number[] | Float32Array): unknown[] => [Array.from(h, (v, i) => v * 2 + i), Array.from(h, (v) => '<' + v + '>'), Array.from(h, () => 1)];
console.log(f([1, 2.5]), f(new Float32Array([0.1, 3])), f([]));` },
  { id: "from-map-live", src: `const f = (h: number[] | Float32Array): number[] => Array.from(h, (v, i) => { if (i === 0) { if (Array.isArray(h)) h.push(50); else h.set([9.5], 1); } return v; });
const g = (h: number[] | Int32Array): number[] => Array.from(h, (v, i) => { if (Array.isArray(h) && i === 0) h.length = 1; return v; });
console.log(f([1, 2]), f(new Float32Array([1, 2, 3])), g([1, 2, 3]));` },
  { id: "from-map-order", src: `type H = number[] | Int32Array;
const log: string[] = []; const box: { cur: H } = { cur: [1, 2] };
const src = (): H => { log.push('src'); return box.cur; };
const mk = (): ((v: number) => number) => { log.push('mk'); box.cur = new Int32Array([7]); return (v) => { log.push('v' + v); return v + 1; }; };
console.log(Array.from(src(), mk()), Array.from(src(), mk()), log.join());
let cur: H = [3];
const swap = (): ((v: number) => number) => { cur = new Int32Array([7]); return (v) => v + 1; };
const h = (): number[] => Array.from(cur, swap()); console.log(h(), h());
const none = (x: H | undefined): void => { log.length = 0; try { console.log(Array.from(x!, mk())); } catch (e) { console.log(String(e), log.join()); } }; none(undefined);
try { Array.from(src(), (v): number => { if (v > 0) throw new RangeError('at ' + v); return v; }); } catch (e) { console.log(String(e)); }` },
  { id: "from-elements", src: `const f = (h: number[] | string[]): (number | string)[] => Array.from<number | string>(h);
const b = (h: string[] | Uint8Array): string[] => Array.from<number | string, string>(h, (v, i) => typeof v + v + i);
const c = (h: string[] | Uint8Array): (number | string)[] => Array.from<number | string>(h);
console.log(f([1]), f(['a', '']), b(['a']), b(new Uint8Array([3])), c(['a']), c(new Uint8Array([3])));` },
  { id: "from-objects", src: `type P = { a: number }; type Q = { b: string };
const f = (h: P[] | Q[]): (P | Q)[] => Array.from<P | Q>(h);
const o: P[] = [{ a: 1 }]; const r = f(o); o[0]!.a = 5; const x = r[0]!;
console.log('a' in x ? x.a : -1, r[0] === o[0], f([{ b: 'q' }])); if ('a' in x) x.a = 6; console.log(o[0]!.a);` },
  { id: "from-holes", src: `const f = (h: number[] | Float32Array): number[] => Array.from(h);
const s = (h: number[] | string[]): (number | string)[] => Array.from<number | string>(h);
const m = (h: number[] | string[]): string[] => Array.from<number | string, string>(h, (v) => typeof v + (v === undefined));
const a = [1]; a[2] = 4; const b = ['x']; b[2] = 'y';
const q = f(a); console.log(q.length, q[0], q[1], q[1] === undefined, q[2]);
for (const r of [s(a), s(b)]) console.log(r.length, r[0], r[1], r[1] === undefined, r[2]);
console.log(m(a), m(b));` },
  { id: "from-nullish", src: `type H = number[] | Float32Array;
const f = (h: H | null | undefined): number[] => Array.from(h!); const m = (h: H | null | undefined): number[] => Array.from(h!, (v) => v + 1);
console.log(f([1]), m(new Float32Array([2])));
const slots: H[] = [[1]];
for (const t of [() => f(undefined), () => f(null), () => m(undefined), () => m(null), () => Array.from(slots[4]!), () => Array.from(slots[4]!, (v) => v)]) try { console.log(t()); } catch (e) { console.log(String(e), e instanceof TypeError); }` },
  { id: "from-narrowed", src: `const f = (h: string | number[] | Float32Array | undefined): number[] => { if (h === undefined || typeof h === 'string') return []; return Array.from(h); };
console.log(f('x'), f([1]), f(new Float32Array([2])), f(undefined));
const g = <T extends number[] | Float32Array>(h: T): number[] => Array.from(h); console.log(g([1]), g(new Float32Array([2])));` },
  // The guard leaves intersections (`readonly number[] & any[]`) in the checker's type.
  { id: "from-guarded", src: `const f = (h: readonly number[] | Float32Array): number[] => { if (!Array.isArray(h) && !ArrayBuffer.isView(h)) throw new TypeError('no list'); return Array.from(h); };
const m = (h: readonly number[] | Float32Array): number[] => { if (!Array.isArray(h) && !ArrayBuffer.isView(h)) throw new TypeError('no list'); return Array.from(h, (v) => v + 1); };
console.log(f([1, 2]), f(new Float32Array([3])), m([1, 2]), m(new Float32Array([3])));` },
  // ... and a call typed `any[]`: a dynamic array.
  { id: "from-guarded-any", src: `const f = (h: readonly number[] | Float32Array) => { if (!Array.isArray(h) && !ArrayBuffer.isView(h)) throw new TypeError('no list'); const r = Array.from(h); r.push('x'); r[0] = { q: 1 }; return r; };
const g = (h: readonly number[] | Uint8Array) => { if (!Array.isArray(h) && !ArrayBuffer.isView(h)) throw new TypeError('no list'); return [Array.from(h), Array.from(h, (v) => v), Array.from(h, (v, i) => typeof v + i)]; };
const a = [1, 2]; console.log(f(a), f(new Float32Array([3, 4])), a.length, g(a), g(new Uint8Array([5])), g(new DataView(new ArrayBuffer(3)) as unknown as Uint8Array));` },
  // A DataView cast into the union has the Uint8Array's type here, and neither
  // an iterator nor a length in Node.
  { id: "from-dataview", src: `const f = (h: number[] | Uint8Array): number[] => Array.from(h); const m = (h: number[] | Uint8Array): number[] => Array.from(h, (v) => v + 1);
const dv = new DataView(new ArrayBuffer(2)) as unknown as Uint8Array;
console.log(f(dv), m(dv), f(new Uint8Array(2)), m(new Uint8Array(2)), f(Buffer.from('a')));` },
  {
    id: "from-stray",
    src: `const is = (h: unknown): h is number[] | Float32Array => true;
const f = (h: string | number[] | Float32Array): number[] => (is(h) ? Array.from(h) : []);
console.log(f([1]).length);
console.log(f('ab'));`,
    fence: { text: /^tsinter: unsupported: Array\.from of a value narrowed to an array that holds another member of its union .*SC1100/, stdout: "1\n" },
  },
  // As for an array alone: no `this` argument, no rest mapper; no tuple arm.
  { id: "kept-from-this", src: `const f = (h: number[] | Float32Array): number[] => Array.from(h, function (this: { k: number }, v: number) { return v * this.k; }, { k: 3 });\nconsole.log(f([1]));`, refuses: /^SC2020$/ },
  { id: "kept-from-rest", src: `const f = (h: number[] | Float32Array): number[] => Array.from(h, (...a: number[]) => a.length);\nconsole.log(f([1]));`, refuses: /^SC2020$/ },
  { id: "kept-from-tuple", src: `const f = (h: [number, number] | Float32Array): number[] => Array.from(h);\nconsole.log(f([1, 2]));`, refuses: /^SC2020$/ },
  { id: "kept-write", src: `${NS}\nconst x = ns(1); x[0] = 1 as never; console.log(x.length);`, refuses: /^SC1090$/ },
  { id: "kept-spread", src: `${NS}\nconsole.log([...ns(1)]);`, refuses: /^SC1090$/ },
  { id: "kept-mixed-string", src: `const f = (i: number): number[] | string => { if (i > 0) return [1]; return 'ab'; };\nconsole.log(f(0).length);`, refuses: /^SC1090$/ },
  { id: "kept-mixed-bytes", src: `const f = (i: number): string[] | Uint8Array => { if (i > 0) return ['x']; return new Uint8Array(2); };\nconsole.log(f(0)[0]);`, refuses: /^SC1090$/ },
];

const OVERLAY: Row[] = [
  {
    id: "overlay-replaced",
    src: `class A { a = 1; } class B { b = 2; }\nlet x: A[] | B[] = [new A()];\nconst put = (): void => { x = [new B(), new B()]; };\nput(); console.log(x.length, x[1]); for (const v of x) console.log(v);`,
    overlay: { putBack: 0 },
  },
  {
    id: "overlay-representation",
    src: `let x: number[] | string[] = [1, 2];\nconst put = (): void => { x = ['a', 'b', 'c']; };\nput(); console.log(x.length, x[0], x[5]); for (const v of x) console.log(v);`,
    overlay: { putBack: 0 },
  },
  {
    id: "overlay-nulled",
    src: `let x: number[] | string[] | null = [1, 2];\nconst put = (v: null | string[]): void => { x = v; };\nput(null); try { console.log(x.length); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    id: "overlay-unreplaced",
    src: `let x: number[] | string[] = [1, 2];\nconst put = (): void => { if (Date.now() < 0) x = ['a']; };\nput(); console.log(x.length, x[0]); for (const v of x) console.log(v);`,
    overlay: { putBack: 0 },
  },
  {
    id: "overlay-loop-closure",
    src: `type R = { n: number; a: number }; type Q = { n: number; b: number };\nclass H { s: R[] | Q[] = [{ n: 1, a: 1 }]; put(): void { this.s = [{ n: 2, b: 2 }, { n: 3, b: 3 }]; }\n  go(): void { this.s = [{ n: 0, a: 0 }, { n: 5, a: 5 }]; for (const v of this.s) { console.log(v.n, this.s.length); this.put(); const n = this.s.length; console.log(n, this.s[1]!.n); } const f = (): number => this.s.length; console.log(f()); } }\nnew H().go();`,
  },
].map((r) => ({ ...r, narrowingOverlay: true as const }));

/* `this.items = this.first` narrows the field, a call in the loop replaces it
 * and tsc keeps the narrowing: without the overlay the read of it stops by
 * name (S122); with it the read is Node's. */
const STALE = `class Queue {
  items: number[] | string[] = []; readonly first: number[] = [1, 2];
  swap(): void { this.items = ['other']; }
  run(): void {
    this.items = this.first;
    const seen: (() => number | string)[] = [];
    for (const v of this.items as number[] | string[]) { seen.push(() => v); if (this.first.length < 4) this.first.push(this.first.length * 10); this.swap(); }
    console.log(seen.map((f) => f()).join()); console.log(this.items.length);
  }
}
new Queue().run();`;
ROWS.push({ id: "stale-length", src: STALE, fence: { text: /^tsinter: unsupported: a value narrowed to one member of a union holds another member .*SC1100/, stdout: "1,2,20,30\n" } });
OVERLAY.push({ id: "overlay-stale-length", src: STALE, narrowingOverlay: true as const });

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`reads of a union of arrays (${backend})`, () => {
    for (const row of [...ROWS, ...ROWS.filter((r) => r.refuses === undefined && r.fence === undefined).map((r) => ({ ...r, id: `${r.id}-overlay`, narrowingOverlay: true as const })), ...OVERLAY]) {
      test(row.id, () => check(row, backend), 120_000);
    }
  });
}
