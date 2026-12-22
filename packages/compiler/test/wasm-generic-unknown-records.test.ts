/* GH #735: inside a generic instance with T = `unknown` or `object`, the
 * body's own type for `{ a: T }` is one dynamic value, while a parameter
 * holds what the caller passed: a typed record, or a Map or Set of them.
 *
 * - An engine operation on such a parameter (`m[k]`) takes the record's live
 *   view, as `const q: { a: T } = m` does: the caller's object, not a copy.
 *   Concise bodies and default parameters reach the same check.
 * - A Map or Set method takes its slots from the collection in hand.
 *
 * FIXED rows crash or are refused without the fix. KEPT rows are values that
 * live only inside the body: they run before and after, as dynamic values,
 * and pin that the body's mapping has not changed (a first attempt typed
 * them as static records and lost each one). STOPS rows end by name.
 *
 * Every row that runs equals Node, on both lanes, overlay off and on. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const AT = `const at = <T,>(m: { a: T; b: T }, k: 'a'): T => m[k];\n`;

const FIXED: Row[] = [
  { id: "GUR-01 the issue's program, T unknown and object", src: `${AT}console.log(at<unknown>({ a: 1, b: 'x' }, 'a'));
console.log(at<object>({ a: [1], b: { q: 1 } }, 'a'));` },
  { id: "GUR-02 any first, then unknown", src: `${AT}console.log(at<any>({ a: 1, b: 'x' }, 'a')); console.log(at<unknown>({ a: 2, b: 'x' }, 'a'));` },
  { id: "GUR-03 unknown first, then any", src: `${AT}console.log(at<unknown>({ a: 1, b: 'x' }, 'a')); console.log(at<any>({ a: 2, b: 'x' }, 'a'));` },
  { id: "GUR-04 {}, a union, number and a union that collapses to unknown", src: `${AT}console.log(at<{}>({ a: 1, b: 'x' }, 'a'), at<number | string>({ a: 1, b: 'x' }, 'a'), at<number>({ a: 1, b: 2 }, 'a'), at<unknown | string>({ a: 1, b: 'x' }, 'a'));` },
  { id: "GUR-05 a keyed write reaches the caller's object", src: `function put<T>(m: { a: T; b: T }, k: 'a' | 'b', x: T) { m[k] = x; return m[k] === x; }
const r: { a: unknown; b: unknown } = { a: 1, b: 2 };
const x: unknown = { z: 1 };
console.log(put<unknown>(r, 'b', x), r, r.b === x);` },
  { id: "GUR-06 a closure reads the caller's later write, and its own write shows", src: `const cell = <T,>(m: { a: T }, k: 'a') => ({ get: () => m[k], set: (x: T) => { m[k] = x; } });
const r: { a: unknown } = { a: 1 };
const c = cell<unknown>(r, 'a');
r.a = 2; console.log(c.get());
c.set('three'); console.log(r.a, c.get());` },
  { id: "GUR-07 swapping and storing elements keeps the caller's objects", src: `function swap<T>(l: { a: T }[], i: number, j: number) { const t = l[i]; l[i] = l[j]; l[j] = t; }
function store<T>(l: { a: T }[], e: { a: T }) { l[0] = e; return l[0] === e; }
const l: { a: unknown }[] = [{ a: 1 }, { a: 2 }];
const first = l[0];
swap<unknown>(l, 0, 1);
first.a = 9;
console.log(l, l[1] === first);
const e: { a: unknown } = { a: 7 };
console.log(store<unknown>(l, e), l[0] === e, l);` },
  { id: "GUR-08 an absent optional field: read, written, and its key order", src: `function get<T>(m: { a?: T; b: number }, k: 'a' | 'b') { return m[k]; }
function put<T>(m: { a?: T; b: number }, k: 'a', x: T) { m[k] = x; }
const r: { a?: unknown; b: number } = { b: 1 };
console.log(get<unknown>(r, 'a'), get<unknown>(r, 'b'));
put<unknown>(r, 'a', 4);
console.log(r, Object.keys(r).join());` },
  { id: "GUR-09 a nested record read by key: spread over it, its JSON", src: `function f<T>(m: { p: { a: T }; o: { a?: T; n?: number } }, k: 'p', j: 'o') { const r = { ...m[k], ...m[j] }; return [r.a, Object.keys(r).join(), JSON.stringify(m[k])]; }
console.log(f<unknown>({ p: { a: 'keep' }, o: { n: 1 } }, 'p', 'o'));` },
  { id: "GUR-10 default parameters and concise bodies", src: `function f<T>(k: 'a', m: { a: T }, x: T = m[k]) { return x; }
const g = <T,>(k: 'a', m: { a: T }, x: T = m[k]) => x;
const h = <T,>(m: { p: { a: T }[] }, k: 'a') => \`\${m.p[0][k]}\`;
const o = <T,>(m: { a: T } | undefined, k: 'a') => (m ? m[k] : 0);
console.log(f<unknown>('a', { a: 1 }), g<unknown>('a', { a: 2 }), h<unknown>({ p: [{ a: 3 }] }, 'a'), o<unknown>({ a: 4 }, 'a'), o<unknown>(undefined, 'a'));` },
  { id: "GUR-11 class, static and object-literal generic methods", src: `class C<U> { constructor(readonly o: { a: U }) {} at<T>(m: { b: T }, k: 'b') { return [this.o.a, m[k]]; } static at<T>(m: { b: T }, k: 'b'): T { return m[k]; } }
const o = { at<T>(m: { b: T }, k: 'b'): T { return m[k]; } };
console.log(new C<unknown>({ a: 3 }).at<unknown>({ b: 1 }, 'b'), C.at<unknown>({ b: 2 }, 'b'), o.at<object>({ b: [4] }, 'b'));` },
  { id: "GUR-12 async, with a write after an await", src: `async function f<T>(m: { a: T }, k: 'a', p: Promise<T>) { m[k] = await p; return m[k]; }
const r: { a: unknown } = { a: 1 };
f<unknown>(r, 'a', Promise.resolve([3] as unknown)).then((v) => console.log(v, r, v === r.a));` },
  { id: "GUR-13 tuples, a numeric field and an increment", src: `function t<T>(m: [T, T], i: 0 | 1, x: T) { m[i] = x; return m[0]; }
function n<T>(m: { a: T; n: number }, k: 'n') { m[k]++; m[k] = m[k] + 4; return m.n; }
const p: [unknown, unknown] = [1, 2]; const r: { a: unknown; n: number } = { a: 1, n: 1 };
console.log(t<unknown>(p, 1, 'q'), p, n<unknown>(r, 'n'), r);` },
  { id: "GUR-14 a class instance as the field, and beside it", src: `class P { constructor(public z: unknown) {} }
const at = <T,>(m: { a: T; l: P[] }, k: 'a') => m[k];
const p = new P(1);
console.log(at<unknown>({ a: p, l: [p] }, 'a') === p);` },
  { id: "GUR-15 a Map of records: get, a write through it, a miss", src: `function f<T>(m: Map<string, { a: T; n: number }>, k: string, x: T) { const e = m.get(k); if (e) { e.a = x; e.n++; return e.a; } return 'none'; }
const m = new Map<string, { a: unknown; n: number }>([['q', { a: 1, n: 1 }]]);
console.log(f<unknown>(m, 'q', 'new'), f<unknown>(m, 'z', 0), m);` },
  { id: "GUR-16 a Map stores the caller's object", src: `function f<T>(m: Map<string, { a: T }>, e: { a: T }) { m.set('q', e).set('r', e); return [m.get('q') === e, m.size]; }
const m = new Map<string, { a: unknown }>(); const e: { a: unknown } = { a: 1 };
console.log(f<unknown>(m, e), m.get('q') === e);
e.a = 5; console.log(m);` },
  { id: "GUR-17 a Map whose values are a union", src: `function f<T>(m: Map<string, { a: T } | null>) { const v = m.get('q'); return v === undefined ? 'miss' : v === null ? 'null' : v.a; }
const m = new Map<string, { a: unknown } | null>([['q', null]]);
console.log(f<unknown>(m)); m.set('q', { a: 3 }); console.log(f<unknown>(m)); m.clear(); console.log(f<unknown>(m));` },
  { id: "GUR-18 a Map keyed by records, its values and keys spread, forEach", src: `function f<T>(m: Map<{ a: T }, number>, k: { a: T }) { let n = 0; m.forEach(() => { n++; }); return [n, m.get(k), m.has(k), [...m.values()], [...m.keys()].length, m.delete(k), m.size]; }
const k: { a: unknown } = { a: 1 };
console.log(f<unknown>(new Map([[k, 3]]), k));` },
  { id: "GUR-19 a Map with any and with unknown, in both orders", src: `function f<T>(m: Map<string, { a: T }>) { return m.get('q')!.a; }
function g<T>(m: Map<string, { a: T }>) { return m.get('q')!.a; }
const e: any = { a: 2 };
const a = new Map<string, { a: any }>([['q', e]]); const u = new Map<string, { a: unknown }>([['q', { a: 1 }]]);
console.log(f<any>(a), f<unknown>(u), g<unknown>(u), g<any>(a));` },
  { id: "GUR-20 a Set of records", src: `function f<T>(s: Set<{ a: T }>, e: { a: T }) { s.add(e).add(e); return [s.has(e), s.size]; }
function d<T>(s: Set<{ a: T }>, e: { a: T }) { return [s.delete(e), s.has(e)]; }
const e: { a: unknown } = { a: 1 }; const s = new Set<{ a: unknown }>();
console.log(f<unknown>(s, e), s); e.a = 2; console.log(s, d<unknown>(s, e), s.size);` },
];

const body = (code: string): string => `function f<T>(x: T, y: T) { ${code} }\nconsole.log(f<unknown>(1, 2)); console.log(f<unknown>("s", [1])); console.log(f<object>({ q: 1 }, [2]));`;

const KEPT: Row[] = [
  { id: "GUR-30 an absent optional field spread over a value", src: body(`const p: { a: T; n: number } = { a: x, n: 1 }; const d: { a?: T; n?: number } = {}; const r = { ...p, ...d }; return r.a;`) },
  { id: "GUR-31 key order: an optional field added later", src: body(`const r: { a?: T; n: number } = { n: 1 }; const had = "a" in r; r.a = x; const w = { ...r, b: 1 }; return [had, Object.keys(r).join(), Object.keys(w).join()];`) },
  { id: "GUR-32 key order: the literal's, not the type's", src: body(`const p: { a: T; b: T } = { a: x, b: y }; const q: { b: T; a: T } = { b: x, a: y }; console.log(p, q); return [Object.keys(p).join(), Object.keys(q).join()];`) },
  { id: "GUR-33 JSON.stringify, Object.entries and Object.values", src: body(`const r: { a: T; n: number } = { a: x, n: 1 }; return [JSON.stringify(r), Object.entries(r).length, Object.values(r).length].join("|");`) },
  { id: "GUR-34 a recursive type", src: `type N<T> = { v: T; kids: N<T>[] };\n${body(`const root: N<T> = { v: x, kids: [] }; root.kids.push({ v: y, kids: [] }); return [root.kids.length, root.kids[0].v];`)}` },
  { id: "GUR-35 one object under a narrower type: === and a write", src: body(`const r: { a: T; n: number } = { a: x, n: 1 }; const w: { a: T } = r; w.a = y; return [w === r, r.a];`) },
  { id: "GUR-36 a narrower helper, array and Map share the object", src: body(`const set = (m: { a: T }, v: T) => { m.a = v; }; const r: { a: T; n: number } = { a: x, n: 1 }; const l: { a: T }[] = []; l.push(r); const m = new Map<string, { a: T }>(); m.set("k", r); set(r, y); return [l[0].a, m.get("k")!.a];`) },
  { id: "GUR-37 a cast out of any, written through", src: body(`const v: any = { a: x, n: 1 }; const r = v as { a: T; n: number }; r.n = 5; return [v.n, r.a, v === r];`) },
  { id: "GUR-38 any before unknown in the same instance", src: `function save<T>(value: T): string { const e: { value: T; at: number } = { value, at: 1 }; return JSON.stringify(e); }
const a: any = JSON.parse('{"q":[1,2]}'); const u: unknown = JSON.parse('{"q":[3]}'); console.log(save(a)); console.log(save(u));` },
  { id: "GUR-39 unknown before any in the same instance", src: `function save<T>(value: T): string { const e: { value: T; at: number } = { value, at: 1 }; return JSON.stringify(e); }
const a: any = JSON.parse('{"q":[1,2]}'); const u: unknown = JSON.parse('{"q":[3]}'); console.log(save(u)); console.log(save(a));` },
  { id: "GUR-40 a parameter under an alias, returned and stored", src: `const reg: { a: unknown }[] = [];
function f<T>(m: { a: T }, x: T): { a: T } { const q: { a: T } = m; q.a = x; reg.push(m as { a: unknown }); console.log(q === m); return m; }
const r: { a: unknown } = { a: 1 }; const s = f<unknown>(r, 5); s.a = [6]; console.log(r.a, s === r, reg[0] === r);` },
];

const STOPS: (Row & { refuses: RegExp })[] = [
  { id: "GUR-50 a record with a Map field has no live view", refuses: /^SC1090$/, refusesText: /'\{ a: unknown; s: Map<string, number> \}' values crossing into/, src: `const at = <T,>(m: { a: T; s: Map<string, number> }, k: 'a') => m[k];
console.log(at<unknown>({ a: 1, s: new Map() }, 'a'));` },
  { id: "GUR-51 a record the body built cannot leave as the caller's typed one", refuses: /^SC1090$/, refusesText: /using an 'any' value where '\{ a: unknown \}' is expected/, src: `function f<T>(m: Map<string, { a: T }>, x: T) { m.set('q', { a: x }); }
const m = new Map<string, { a: unknown }>(); f<unknown>(m, 1); console.log(m);` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    describe(`GH #735 generic unknown records: ${backend}${overlay ? ", overlay" : ""}`, () => {
      for (const row of [...FIXED, ...KEPT, ...STOPS]) {
        test.concurrent(row.id, () => check(overlay ? { ...row, narrowingOverlay: true } : row, backend), 240_000);
      }
    });
  }
}
