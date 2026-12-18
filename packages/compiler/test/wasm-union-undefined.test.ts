/* SEMANTICS.md S119: a union-typed slot with no undefined arm that holds
 * undefined all the same (an element past the end, a hole, a missing key,
 * a lying `!`). Each row equals Node on both WasmGC lanes, with the
 * narrowing overlay and without, and reads the value from an `(A | B)[]`
 * and from an `A[] | B[]`:
 *
 *   typeof-*   `typeof v === '…'`, its negation, switches and narrowings;
 *   member-*   a member, discriminant or keyed read, a write, a call and
 *              `in`: Node's catchable TypeError, after the same effects;
 *   destr-*    an object pattern over one: V8's own text;
 *   of-*       a loop that meets a hole;
 *   text-*     the text of one is "undefined". */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `type R = { n: number; a: number; s: string; k: 'r'; v: number };
type Q = { n: number; b: string; s: string; k: 'q'; v: string };
const R1: R = { n: 1, a: 5, s: 'r', k: 'r', v: 1 }, Q1: Q = { n: 3, b: 'z', s: 'q', k: 'q', v: 'q' };
const m: (R | Q)[] = [R1, Q1];
const rq = (i: number): R[] | Q[] => { if (i > 0) return [R1]; return [Q1]; };
const ms: (number | string)[] = [1, 'a']; ms[3] = 'z';
const ns = (i: number): number[] | string[] => { if (i > 0) return [1]; return ['a']; };
const t = (f: () => unknown): void => { try { console.log(f()); } catch (e) { console.log((e as Error).name, (e as Error).message); } };
const ix = (i: number): number => { console.log('ix', i); return i; };
`;

const ROWS: Row[] = ([
  {
    id: "typeof-undefined",
    src: `const v = ns(1)[5]; console.log(v === undefined, typeof v === 'undefined', typeof v !== 'undefined', 'undefined' === typeof v);
const w = ns(1)[5]!; console.log(typeof w === 'undefined', typeof w !== 'undefined');
const x = ns(0)[0]!; console.log(typeof x === 'undefined', typeof x !== 'undefined');
for (const i of [0, 1, 2, 3, 9]) { const v = ms[i]!; const u = ms[i]; console.log(typeof v === 'undefined', typeof v !== 'undefined', typeof u === 'undefined', typeof u !== 'undefined', typeof v); }`,
  },
  {
    id: "typeof-other-strings",
    src: `for (const i of [0, 1, 2, 9]) { const v = ms[i]!; console.log(typeof v === 'number', typeof v === 'string', typeof v !== 'string', typeof v === 'object', typeof v !== 'object'); }
for (const r of [m[0]!, m[9]!, rq(1)[0]!, rq(1)[9]!]) console.log(typeof r === 'object', typeof r !== 'object', typeof r === 'undefined', typeof r);`,
  },
  {
    id: "typeof-effects-once",
    src: `console.log(typeof ms[ix(9)]! === 'undefined', typeof ms[ix(0)]! !== 'undefined', typeof ns(1)[ix(4)]! === 'undefined');
console.log(typeof m[ix(9)]! === 'object', typeof m[ix(0)]! === 'object', typeof rq(0)[ix(1)]! !== 'object');`,
  },
  {
    id: "typeof-switch",
    src: `const g = (v: number | string): string => { switch (typeof v) { case 'undefined': return 'U'; case 'number': return 'N'; case 'string': return 'S'; default: return 'D'; } };
console.log(g(ms[9]!), g(ms[2]!), g(ms[0]!), g(ms[1]!), g(ns(1)[7]!), g(ns(0)[0]!));
const h = (r: R | Q): string => { switch (typeof r) { case 'object': return r.s; default: return 'none'; } };
console.log(h(m[0]!), h(m[9]!), h(rq(0)[9]!));`,
  },
  {
    id: "typeof-narrowing",
    src: `for (const v of [ms[9], ms[1], ms[0], ns(1)[4], ns(0)[0]]) { if (typeof v === 'undefined') console.log('none', v); else console.log(typeof v === 'number' ? v + 1 : v.length); }
const g = (v: R | Q): string => { if (typeof v !== 'object') throw new TypeError('bad ' + typeof v); return v.s; };
t(() => g(m[0]!)); t(() => g(m[9]!)); t(() => g(rq(1)[2]!));
let i = 0; while (typeof ms[i]! !== 'undefined') i++; console.log(i);`,
  },
  {
    id: "typeof-null-arm",
    src: `const a: (R | null)[] = [R1, null];
for (const i of [0, 1, 7]) { const u = a[i] as R | null; console.log(typeof u === 'undefined', typeof u === 'object', typeof u !== 'object', u === null); }`,
  },
  {
    id: "typeof-undefined-arm",
    src: `const a: (number | undefined | string)[] = [1, undefined]; a[4] = 's';
for (const i of [0, 1, 2, 4, 8]) { const v = a[i]; console.log(typeof v === 'undefined', typeof v !== 'undefined', typeof v, v == null); }
for (const v of a) console.log(typeof v === 'undefined', typeof v !== 'undefined', typeof v, v == null, v ?? 'd');`,
  },
  {
    id: "typeof-record-index",
    src: `const d: Record<string, number | string> = { a: 1 };
const p = (k: string): void => { const v = d[k]; console.log(typeof v === 'undefined', typeof v !== 'undefined'); }; p('a'); p('zz');`,
  },
  {
    id: "member-common",
    src: `t(() => m[5]!.n); t(() => m[0]!.n); t(() => rq(1)[9]!.n); t(() => rq(1)[0]!.n); t(() => rq(0)[1]!.s.length);
const x = m[5]!, y = rq(0)[5]!; t(() => x.s); t(() => y.s); t(() => m[9]!['n']); t(() => rq(0)[9]!['s']);
t(() => { try { return m[9]!.n; } finally { console.log('fin'); } });`,
  },
  {
    id: "member-discriminant",
    src: `t(() => rq(1)[5]!.k); t(() => m[5]!.k); t(() => m[5]!.k === 'r'); t(() => rq(0)[5]!.k !== 'r');
const g = (x: R | Q): string => { if (x.k === 'r') return 'r' + x.a; return 'q' + x.b; };
const h = (x: R | Q): string => { switch (x.k) { case 'r': return 'r' + x.a; case 'q': return 'q' + x.b; } };
for (const x of [m[0]!, m[1]!, m[9]!, rq(1)[9]!]) { t(() => g(x)); t(() => h(x)); }`,
  },
  {
    id: "member-differing-types",
    src: `t(() => m[9]!.v); t(() => m[0]!.v); t(() => rq(0)[9]!.v); t(() => rq(0)[0]!.v); t(() => m[9]!['v']);
t(() => { m[9]!.v; return 'unused'; });`,
  },
  {
    id: "member-runtime-key",
    src: `const k = (s: 'n' | 'v'): 'n' | 'v' => { console.log('key', s); return s; };
t(() => m[ix(0)]![k('v')]); t(() => m[ix(9)]![k('v')]); t(() => rq(1)[ix(9)]![k('n')]);`,
  },
  {
    id: "member-nullish-arms",
    src: `const g = (x: R | Q | null | undefined): void => { t(() => x!.n); t(() => x!.v); t(() => x!['n']); t(() => (x as R | Q).n); t(() => x!.k === 'r'); };
g(null); g(undefined); g(m[9]!); g(m[0]!);
const h = (x: R | Q | null): unknown => x!.n; t(() => h(null)); t(() => h(rq(1)[9]!)); t(() => h(m[1]!));`,
  },
  {
    id: "member-chain-tail",
    src: `type O = { l: (R | Q)[]; u: R | Q }; const os: (O | undefined)[] = [{ l: m, u: R1 }, undefined];
t(() => os[0]?.l[9]!.v); t(() => os[0]?.l[0]!.v); t(() => os[1]?.l[9]!.v); t(() => (os[1]?.l[9])!.v); t(() => os[1]?.u!.v); t(() => (os[1]?.u)!.v);`,
  },
  {
    id: "member-asserted",
    src: `for (const x of [null, undefined, R1, Q1] as (R | Q | null | undefined)[]) { t(() => x!.v); t(() => (x as R | Q).v); t(() => (<R | Q>x).n); t(() => ((x!)).v); t(() => (x as R | Q)['v']); }
type D = { v: number } | { v: string }; function f(x: D | undefined): string { try { return String(x!.v); } catch (e) { return (e as Error).message; } } console.log(f({ v: 1 }), f({ v: "s" }), f(undefined));`,
  },
  {
    id: "member-map-get",
    src: `const mp = new Map<string, R | Q>([['a', R1]]); t(() => mp.get("b")!.v); t(() => mp.get('a')!.v); t(() => mp.get('b')!.n); t(() => mp.get('b')!.k); t(() => mp.get('b')!['v']);
const x = mp.get('b')!; t(() => x.v); t(() => (mp.get('b') as R | Q).v);`,
  },
  {
    // `!` does not end a chain, parentheses do; past a `?.` that passed, a nullish step throws
    id: "member-chain-assertion",
    src: `type O = { b?: R | Q; c: R | Q | null };
for (const a of [undefined, null, { c: null }, { b: R1, c: Q1 }] as (O | null | undefined)[]) {
  t(() => a?.b!.v); t(() => (a?.b!).v); t(() => a?.b!.n); t(() => (a?.b)!.v); t(() => a?.c!.v); t(() => (a?.c!).v); t(() => (a?.b as R | Q).v); t(() => a!.c!.n); t(() => a?.b!.k === 'r');
}
type N = { b?: { c?: R | Q } }; for (const a of [undefined, {}, { b: {} }, { b: { c: Q1 } }] as (N | undefined)[]) { t(() => a?.b?.c!.v); t(() => (a?.b?.c!).v); t(() => a?.b!.c!.v); t(() => a!.b?.c!['n']); }
class W { constructor(public r: R | Q | undefined) {} g(): R | Q | undefined { return this.r; } } for (const w of [undefined, new W(undefined), new W(Q1)] as (W | undefined)[]) { t(() => w?.g()!.v); t(() => (w?.g()!).v); t(() => w?.r!.n); }`,
  },
  {
    id: "member-satisfies",
    src: `type D = { v: number } | { v: string }; type O = { b?: D };
function f(a: O | undefined): string { try { return String(a?.b!.v); } catch (e) { return (e as Error).message; } }
console.log(f(undefined), "|", f({}), "|", f({ b: { v: 's' } }));
function g(x: D | undefined | null): string { try { return String((x! satisfies D).v); } catch (e) { return (e as Error).message; } }
console.log(g(undefined), g(null), g({ v: 1 }));
for (const a of [undefined, {}, { b: { v: 2 } }] as (O | undefined)[]) { t(() => (a?.b! satisfies D).v); t(() => ((a?.b as D) satisfies D)['v']); }`,
  },
  {
    // an assertion's undefined that went on through another expression
    id: "member-hidden-flows",
    src: `const g = (x: R | Q | undefined, c: boolean): void => { let y: R | Q; t(() => (c ? x! : x!).v); t(() => (c ? x! : R1).n); t(() => (y = x!).v); }; g(undefined, true); g(Q1, true);
const h = (x: R | Q | undefined): R | Q => x!; t(() => h(undefined).v); t(() => h(R1).v);
const w = async (x: R | Q | undefined): Promise<void> => { try { console.log((await Promise.resolve(x!)).v); } catch (e) { console.log((e as Error).message); } }; void w(undefined);`,
  },
  {
    // The checker drops null and undefined from a `let` on assignment, and the
    // value comes to hold one all the same: the element was missing, or a
    // closure assigned it since. `.v` is a number on one arm, a string on the other.
    id: "member-narrowed-since",
    src: `const u = (x: R | Q | undefined, i: number): unknown => { x = m[i]!; return x.v; }; for (const i of [0, 1, 9]) t(() => u(undefined, i));
const n = (x: R | Q | null, i: number): unknown => { x = m[i]!; return x.v; }; for (const i of [0, 1, 9]) t(() => n(null, i));
t(() => { let x: R | Q | undefined = m[0]!; const clear = (): void => { x = undefined; }; clear(); return x.v; });
t(() => { let x: R | Q | null = m[1]!; const clear = (): void => { x = null; }; clear(); return x.v; });
t(() => { let x: R | Q | null | undefined = m[1]!; const clear = (): void => { x = null; }; clear(); return x.v; });
t(() => { let x: R | Q | null | undefined = m[1]!; const clear = (): void => { x = undefined; }; clear(); return x['v']; });
type W = { [k: string]: string }; type Z = { [k: string]: number }; const w: W = { a: 'x' }, z: Z = { a: 4 };
const key = (s: string): string => s + '', wz: (W | Z)[] = [w, z];
for (const to of [w, z, null, undefined]) t(() => { let x: W | Z | null | undefined = wz[0]!; const set = (): void => { x = to; }; set(); return x[key('a')]; });`,
  },
  {
    id: "member-chain-longer",
    src: `type D = { v: number } | { v: string }; type N = { b: D | null }; type O = { b?: { c: D } };
for (const a of [undefined, { b: null }, { b: { v: 1 } }] as (N | undefined)[]) { t(() => a?.b!.v); t(() => (a?.b!).v); }
for (const a of [undefined, {}, { b: { c: { v: 1 } } }] as (O | undefined)[]) { t(() => a?.b!.c.v); t(() => (a?.b!).c.v); t(() => a?.b!['c'].v); }
class W { constructor(public r: R | Q | undefined) {} m(): R | Q | undefined { return this.r; } } type M = { w?: W; ws: W[] };
for (const a of [undefined, { ws: [] }, { w: new W(undefined), ws: [new W(undefined)] }, { w: new W(Q1), ws: [new W(R1)] }] as (M | undefined)[]) { t(() => a?.w!.m()!.v); t(() => a?.ws[0]!.m()!.n); }
type L = { l?: (R | Q)[]; s?: string[]; u?: string }; for (const a of [undefined, {}, { l: [R1], s: ['q'], u: 'uu' }] as (L | undefined)[]) { t(() => a?.l![0]!.v); t(() => a?.l![7]!.v); t(() => a?.s![ix(0)]); t(() => a?.u!.toUpperCase()); }
type F = { k: 'a'; f: () => number }; type G = { k: 'b'; f: () => number }; type U = { u?: F | G }; for (const a of [undefined, {}, { u: { k: 'a', f: () => 4 } }] as (U | undefined)[]) { t(() => a?.u!.f()); t(() => (a?.u!).f()); }`,
  },
  {
    id: "member-write",
    src: `t(() => { m[ix(9)]!.n = ix(3); return 'w'; }); t(() => { rq(1)[9]!.n = 3; return 'w'; });
t(() => { const x = m[9]!; x.s = 'w'; return 'w'; }); t(() => { m[0]!.n = 8; return R1.n; });`,
  },
  {
    id: "member-call",
    src: `type F = { k: 'a'; f: () => number }; type G = { k: 'b'; f: () => number }; const o: (F | G)[] = [{ k: 'a', f: () => 4 }]; t(() => o[0]!.f()); t(() => o[9]!.f());
class P { n = 1; go(): number { return 1; } } class A extends P { a = 1; } class B extends P { b = 1; go(): number { return 2; } }
const c: (A | B)[] = [new A(), new B()]; t(() => c[1]!.go()); t(() => c[9]!.go()); t(() => c[9]!.n);
const d = (i: number): A[] | B[] => { if (i > 0) return [new A()]; return [new B()]; }; t(() => d(0)[0]!.go()); t(() => d(0)[9]!.go()); t(() => d(1)[9]!.n);`,
  },
  {
    id: "member-in",
    src: `t(() => 'a' in m[9]!); t(() => 'a' in m[0]!); t(() => 'n' in m[9]!); t(() => 'n' in m[1]!); t(() => 'a' in rq(1)[9]!); t(() => 'n' in rq(1)[ix(9)]!);
const g = (x: R | Q): unknown => { if ('a' in x) return x.a; return x.b; }; t(() => g(m[0]!)); t(() => g(m[1]!)); t(() => g(m[9]!)); t(() => g(rq(0)[9]!));
type X = { z: 1; a: number }; const u: (R | Q | X)[] = [R1, Q1, { z: 1, a: 2 }]; for (const i of [0, 1, 2, 9]) { const x = u[i]!; t(() => 'a' in x); t(() => 'nope' in x); }`,
  },
  {
    id: "member-async-generator",
    src: `function* g(): Generator<number> { yield 1; yield m[9]!.n; } t(() => { for (const v of g()) console.log(v); return 1; });
const h = async (): Promise<unknown> => { await null; return rq(1)[9]!.v; };
const main = async (): Promise<void> => { try { await h(); } catch (e) { console.log((e as Error).message); } }; void main();`,
  },
  {
    id: "destr-declaration",
    src: `t(() => { const { n } = m[9]!; return n; }); t(() => { const x = m[9]!; const { n: p, s } = x; return p + s; }); t(() => { const x = rq(1)[9]!; const { n } = x; return n; });
t(() => { const { n = 2 } = m[9]!; return n; }); t(() => { const { n } = m[0]!; return n; });`,
  },
  {
    id: "destr-parameter",
    src: `const g = ({ n }: R | Q): number => n; t(() => g(m[9]!)); t(() => g(rq(0)[9]!)); t(() => g(m[1]!));
const h = ({ n = 4 }: R | Q): number => n; t(() => h(m[9]!)); t(() => h(m[0]!));`,
  },
  {
    id: "of-hole",
    src: `const h: R[] = [R1]; h[2] = R1; const hq = (i: number): R[] | Q[] => { if (i > 0) return h; return [Q1]; };
t(() => { for (const r of hq(1)) console.log(r.n); return 'done'; }); t(() => { for (const { n } of hq(1)) console.log(n); return 'done'; });
const z = hq(1); t(() => { for (const { n: p, s } of z) console.log(p, s); return 'done'; });
const g: (R | Q)[] = [R1]; g[2] = Q1; t(() => { for (const r of g) console.log(r.n); return 'done'; }); t(() => { for (const { n } of g) console.log(n); return 'done'; });
for (const r of g) console.log(typeof r === 'undefined', typeof r === 'object');`,
  },
  {
    id: "text-of-missing",
    src: "for (const x of [m[0]!, m[9]!, rq(1)[9]!]) { console.log(String(x), `${x}`, '' + x); }\nfor (const v of [ms[9]!, ms[0]!, ns(0)[9]!]) console.log(String(v), `<${v}>`);",
  },
] satisfies Row[]).map((r) => ({ ...r, src: PRE + r.src }));

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`undefined in a union-typed slot (${backend})`, () => {
    for (const row of [...ROWS, ...ROWS.map((r) => ({ ...r, id: `${r.id}-overlay`, narrowingOverlay: true as const }))]) {
      test(row.id, () => check(row, backend), 120_000);
    }
  });
}
