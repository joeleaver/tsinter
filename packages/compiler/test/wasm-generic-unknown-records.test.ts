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
 * and pin that the body's mapping has not changed (typing them as static
 * records loses all but GUR-31, 38 and 40). STOPS rows are
 * refused by name. INHERITED rows read a member the value has only through
 * its prototype, and end at S015's named stop after printing Node's prefix:
 * each is a read that did not compile before.
 *
 * A keyed read on `Record<string, T>` in a statement or a closure compiled
 * before, and answers `undefined` for an inherited name (S015): GUR-41 to 45
 * pin the programs that print Node's output through it. The same read in a
 * concise body or a default parameter crashed, so it stops (GUR-70 to 73).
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
  { id: "GUR-21 a missing key, and own keys that name inherited members", src: `const g = <T,>(m: Record<string, { a: T }>, k: string) => (m[k] === undefined ? 'none' : m[k].a);
const at = <T,>(m: { constructor: T; b: T }, k: 'b') => m[k];
const r: Record<string, { a: unknown }> = { q: { a: 1 } };
r['constructor'] = { a: 2 }; r['valueOf'] = { a: undefined };
for (const k of ['q', 'zz', 'constructor', 'valueOf', '']) console.log(k, g<unknown>(r, k));
console.log(at<unknown>({ constructor: 7, b: 8 } as { constructor: unknown; b: unknown }, JSON.parse('"constructor"')));
function l<T>(m: { a: T }[], k: any) { console.log(m[k]); }
const xs: { a: unknown }[] = [{ a: 3 }];
for (const k of [0, '0', 5, -1, 'length', 'nope']) l<unknown>(xs, k);` },
  { id: "GUR-22 get-or-create and ??= over ordinary keys", src: `function add<T>(m: Record<string, { a: T }>, k: string, e: { a: T }) { if (!m[k]) m[k] = e; return m[k].a; }
function put<T>(m: Record<string, { a: T }>, k: string, e: { a: T }) { m[k] ??= e; return m[k] === e; }
const r: Record<string, { a: unknown }> = {}; const e: { a: unknown } = { a: 9 };
for (const w of ['x', 'y', 'x']) console.log(add<unknown>(r, w, { a: w + Object.keys(r).length }));
console.log(put<unknown>(r, 'x', e), put<unknown>(r, 'z', e), r.z === e, r);` },
  { id: "GUR-23 the receiver runs before the key, once each", src: `const log: string[] = [];
const f = <T,>(m: () => { a: T; b: T }, k: () => 'a' | 'b') => m()[k()];
const r: { a: unknown; b: unknown } = { a: 1, b: 2 };
console.log(f<unknown>(() => { log.push('m'); return r; }, () => { log.push('k'); r.b = 5; return 'b'; }), log.join());` },
];

/** S015: the read of a member the value inherits ends the program by name. */
const inherits = { text: /a keyed read of a member a dynamic value inherits from its prototype .*SEMANTICS\.md S015/ };
const REC = `const r: Record<string, { a: unknown }> = { q: { a: 4 } };\n`;
const INHERITED: (Row & { fence: { text: RegExp; stdout: string } })[] = [
  { id: "GUR-60 a record", fence: { ...inherits, stdout: "number\n" }, src: `${AT}console.log(typeof at<unknown>({ a: 1, b: 2 }, 'a')); console.log(typeof at<unknown>({ a: 1, b: 2 }, JSON.parse('"valueOf"')));` },
  { id: "GUR-61 an index signature", fence: { ...inherits, stdout: "false true\n" }, src: `const g = <T,>(m: Record<string, { a: T }>, k: string) => m[k] === undefined;
${REC}console.log(g<unknown>(r, 'q'), g<unknown>(r, 'zz')); console.log(g<unknown>(r, 'constructor'));` },
  { id: "GUR-62 an array", fence: { ...inherits, stdout: "object number\n" }, src: `function g<T>(m: { a: T }[], k: any) { return typeof m[k]; }
const l: { a: unknown }[] = [{ a: 1 }]; console.log(g<unknown>(l, 0), g<unknown>(l, 'length')); console.log(g<unknown>(l, 'push'));` },
  { id: "GUR-63 a tuple", fence: { ...inherits, stdout: "number number\n" }, src: `function g<T>(m: [T, T], k: any) { return typeof m[k]; }
console.log(g<unknown>([1, 2], 0), g<unknown>([1, 2], 'length')); console.log(g<unknown>([1, 2], 'map'));` },
  { id: "GUR-64 a Map's value", fence: { ...inherits, stdout: "number\n" }, src: `function g<T>(m: Map<string, { a: T }>, k: string) { return typeof m.get('q')![k as 'a']; }
const m = new Map<string, { a: unknown }>([['q', { a: 1 }]]); console.log(g<unknown>(m, 'a')); console.log(g<unknown>(m, 'toString'));` },
  { id: "GUR-65 get-or-create", fence: { ...inherits, stdout: "x\n" }, src: `function add<T>(m: Record<string, { a: T }>, k: string, e: { a: T }) { if (!m[k]) m[k] = e; return m[k].a; }
${REC}for (const w of ['x', 'constructor']) console.log(add<unknown>(r, w, { a: w }));` },
  { id: "GUR-66 ??=", fence: { ...inherits, stdout: "true\n" }, src: `function put<T>(m: Record<string, { a: T }>, k: string, e: { a: T }) { m[k] ??= e; return m[k] === e; }
${REC}console.log(put<unknown>(r, 'z', { a: 1 })); console.log(put<unknown>(r, 'constructor', { a: 1 }));` },
  { id: "GUR-67 a default parameter", fence: { ...inherits, stdout: "number\n" }, src: `function f<T>(m: { a: T }, k: string, x: T = m[k as 'a']) { return typeof x; }
console.log(f<unknown>({ a: 1 }, 'a')); console.log(f<unknown>({ a: 1 }, 'hasOwnProperty'));` },
  { id: "GUR-68 the key __proto__", fence: { ...inherits, stdout: "false\n" }, src: `const g = <T,>(m: Record<string, { a: T }>, k: string) => m[k] === undefined;
${REC}console.log(g<unknown>(r, 'q')); console.log(g<unknown>(r, '__proto__'));` },
  { id: "GUR-70 an index signature of T in a concise body", fence: { ...inherits, stdout: "number undefined\n" }, src: `const g = <T,>(m: Record<string, T>, k: string) => typeof m[k];
console.log(g<unknown>({ a: 1 }, 'a'), g<unknown>({ a: 1 }, 'zz')); console.log(g<unknown>({ a: 1 }, 'constructor'));` },
  { id: "GUR-71 an index signature of T in a default parameter", fence: { ...inherits, stdout: "number\n" }, src: `function g<T>(m: Record<string, T>, k: string, x: unknown = m[k]) { return typeof x; }
console.log(g<unknown>({ a: 1 }, 'a')); console.log(g<unknown>({ a: 1 }, 'constructor'));` },
  { id: "GUR-72 a literal key in a concise body", fence: { ...inherits, stdout: "undefined\n" }, src: `const h = <T,>(m: Record<string, T>) => m['zz']; const g = <T,>(m: Record<string, T>) => m['constructor'];
console.log(h<object>({ a: [1] })); console.log(g<object>({ a: [1] }));` },
  { id: "GUR-73 ||= as a concise body's value", fence: { ...inherits, stdout: "number string\n" }, src: `const g = <T,>(m: Record<string, T>, k: string, x: T) => typeof (m[k] ||= x);
const r: Record<string, unknown> = { a: 1 }; console.log(g<unknown>(r, 'a', 's'), g<unknown>(r, 'zz', 's')); console.log(g<unknown>(r, 'constructor', 's'));` },
  { id: "GUR-74 a Map's index signature of T", fence: { ...inherits, stdout: "number\n" }, src: `function g<T>(m: Map<string, Record<string, T>>, k: string) { return typeof m.get('q')![k]; }
const m = new Map<string, Record<string, unknown>>([['q', { a: 1 }]]); console.log(g<unknown>(m, 'a')); console.log(g<unknown>(m, 'constructor'));` },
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
  { id: "GUR-41 an index signature of T: missing keys and own keys that name inherited members", src: `function g<T>(m: Record<string, T>, k: string) { return m[k]; }
const r: Record<string, unknown> = { a: 1, constructor: 2, toString: 'own' };
for (const k of ['a', 'zz', 'constructor', 'toString', '']) console.log(k, g<unknown>(r, k));` },
  { id: "GUR-42 an index signature of T: a filter over words, one of them inherited", src: `function pick<T>(m: Record<string, T>, ws: string[]): string[] { const out: string[] = []; for (const w of ws) if (typeof m[w] === 'string') out.push(w); return out; }
const colors: Record<string, unknown> = { red: 'r', blue: 'b' };
console.log(pick(colors, 'the constructor painted red and blue'.split(' ')));` },
  { id: "GUR-43 an index signature of T: an object with no prototype", src: `function get<T>(m: Record<string, T>, k: string) { return m[k]; }
const r: any = Object.create(null); r.a = 1;
console.log(get<unknown>(r, 'a'), get<unknown>(r, 'constructor'));` },
  { id: "GUR-44 an index signature of T: tests an inherited member fails as undefined does", src: `function f<T>(m: Record<string, T>, k: string) { m[k]; return [m[k] === 1, m[k] === null, Array.isArray(m[k]), typeof m[k] === 'number', m['constructor'] === 1].join(); }
const r: Record<string, unknown> = { a: 1 }; const o: Record<string, object> = { a: [1] };
for (const k of ['a', 'zz', 'constructor']) console.log(k, f<unknown>(r, k), f<object>(o, k));` },
  { id: "GUR-45 an index signature of T: closures in a statement, a concise body and a default parameter", src: `const c = <T,>(m: Record<string, T>, k: string) => [0].map(() => { return m[k] === 1; })[0];
function d<T>(m: Record<string, T>, k: string, x: () => boolean = () => m[k] === 1) { return x(); }
function i<T>(m: Record<string, T>, k: string) { const g = () => m[k] === 1; return g(); }
const r: Record<string, unknown> = { a: 1 };
for (const k of ['a', 'zz', 'constructor']) console.log(k, c<unknown>(r, k), d<unknown>(r, k), i<unknown>(r, k));` },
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
      for (const row of [...FIXED, ...INHERITED, ...KEPT, ...STOPS]) {
        test.concurrent(row.id, () => check(overlay ? { ...row, narrowingOverlay: true } : row, backend), 240_000);
      }
    });
  }
}
