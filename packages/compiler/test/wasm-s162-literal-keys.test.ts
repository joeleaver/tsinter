/* A key's TYPE is not its value (SEMANTICS.md S162, exprs/literal-key.ts).
 * TypeScript types `k` as 'a' from what it saw; by the time `m[k]` runs the
 * value may be another one. Each row, on both WasmGC lanes with the
 * narrowing overlay off and on:
 *
 *   right   equals Node: the real key is read, once, in Node's order, and
 *           answers for the field it names (or undefined), and the programs
 *           develop already got right stay right;
 *   stop    stops by name where Node's answer has no place, after Node's
 *           prefix;
 *   bytes   a key the program text proves keeps develop's code: the same
 *           binary as the plain field read, and an unproven one does not. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { checkAnswers } from "../src/frontend/lowering/exprs/other-key-answer.js";
import type { IrExpr, IrStmt, IrType } from "../src/ir/nodes.js";
import { check, type Row } from "./two-lane-rows.js";

/** `stale(v)` answers v while its type says 'a': a write through a looser
 * alias of the array the value comes from. */
const STALE = `const set = <T>(o: T[], v: T): void => { o[0] = v; }; const sl: 'a'[] = ['a'];
const stale = (v: string): 'a' => { set<string>(sl, v); return sl[0]!; };`;

/** `as<'c'>(v)` answers v while its type says 'c': a cast the type checker takes on trust. */
const AS = "const as = <K extends string>(v: string): K => v as K;";

/** GH #772: `m` holds undefined, `n` null (a value the checker takes for an `M`), `o` a record; `z`, `za`, `zb`
 * are keys the types below take for 'a'; `t` prints a callback's answer, or what it threw. */
const U772 = `type M = { a: number; b: number }; let m!: M; const n: M = null as any; const o: M = { a: 1, b: 2 };
const z: any = "zzz", za: any = "a", zb: any = "b";
const t = (f: () => unknown): void => { try { console.log(f()); } catch (e) { console.log(String(e)); } };`;

const RIGHT: { id: string; src: string; overlayOnly?: true }[] = [
  // #694: a stale array element used as a key (`m[t]`, t read from `o.l[0]` after a call rewrote it)
  { id: "694", src: `type A = { n: number; l: 'a'[] }; type B = { n: number; l: 'b'[] };
const m = { a: 1 };
const isA = (o: A | B): o is A => (o.l[0] as string) === 'a';
const use = (o: A): void => { const t = o.l[0]!; console.log(t, m[t]); };
const change = (o: string[]): void => { o[0] = 'b'; };
const h = (x: A | B): void => { if (isA(x)) { change(x.l); use(x); } };
h({ n: 1, l: ['a'] });` },
  // #695: the key read after a type-guard argument replaced the value
  { id: "695", src: `type A = { n: number; l: 'a'[] }; type B = { n: number; l: 'b'[] }; type T = A | B;
const m = { a: 1 };
let g: T = { n: 1, l: ['a'] } as T;
const put = (): void => { g = { n: 2, l: ['b'] }; };
const test = (o: T, _: unknown): o is A => (o.l[0] as string) === 'a';
const use = (o: A): void => { const t = o.l[0]!; console.log(t, m[t]); };
if (test(g, (put(), g.n))) use(g);` },
  // PR f's case: `f(v: 'a')` reading `o[v]`, called with a value a call changed to 'b'
  { id: "f", src: `type K = 'a' | 'b';
const o = { a: 1, b: 2 };
const f = (v: 'a'): void => { console.log(o[v]); };
const main = (): void => {
  const box: { k: K } = { k: 'a' };
  const flip = (): void => { box.k = 'b'; };
  if (box.k === 'a') { flip(); f(box.k); }
};
main();` },
  // review group 2, 2a-assign
  { id: "2a-assign", src: `type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number }; type T = A | B;
const m = { a: 1 };
const use = (o: A): void => { const t = o.k; console.log(t, m[t]); };
const a = (): T => ({ k: 'a', n: 1 }); const b = (): T => ({ k: 'b', n: 2 }); const mb = (): T => ({ k: 'b', n: 3 });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
let x: T = a(); if (g.k === 'a') { put(); const c = g; x = c; use(x); }` },
  // review group 2, 2a-copy
  { id: "2a-copy", src: `type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number }; type T = A | B;
const m = { a: 1 };
const use = (o: A): void => { const t = o.k; console.log(t, m[t]); };
const a = (): T => ({ k: 'a', n: 1 }); const b = (): T => ({ k: 'b', n: 2 }); const mb = (): T => ({ k: 'b', n: 3 });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
if (g.k === 'a') { put(); const c = g; const x: T = c; use(x); }` },
  // review group 2, 2a-last
  { id: "2a-last", src: `type A = { n: number; l: 'a'[] }; type B = { n: number; l: 'b'[] }; type T = A | B;
const m = { a: 1 }; const isA = (o: T): o is A => (o.l[0] as string) === 'a';
const use = (o: A): void => { const t = o.l[0]!; console.log(t, m[t]); };
const a = (): T => ({ n: 1, l: ['a'] }) as T; const b = (): T => ({ n: 2, l: ['b'] }) as T; const mk = (): A => ({ n: 5, l: ['a'] });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
class C { last: T = a(); go(): void { if (isA(g)) { put(); const c = g; this.last = c; use(this.last); } } } new C().go();` },
  // review group 2, 2b
  { id: "2b", src: `type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number }; type T = A | B;
const m = { a: 1 };
const use = (o: A): void => { const t = o.k; console.log(t, m[t]); };
const a = (): T => ({ k: 'a', n: 1 }); const b = (): T => ({ k: 'b', n: 2 }); const mb = (): T => ({ k: 'b', n: 3 });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
const h: T = mb(); if (g.k === 'a') { put(); const kk = g.k; if (h.k === kk) use(h); }` },
  // review group 2, 2c-gen
  { id: "2c-gen", src: `type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number }; type T = A | B;
const m = { a: 1 };
const use = (o: A): void => { const t = o.k; console.log(t, m[t]); };
const a = (): T => ({ k: 'a', n: 1 }); const b = (): T => ({ k: 'b', n: 2 }); const mb = (): T => ({ k: 'b', n: 3 });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
function* f(): Generator<number> { if (g.k === 'a') { yield 1; use(g); } } const it = f(); it.next(); g = { k: 'b', n: 2 }; it.next();` },
  // review group 2, 2c-tla
  { id: "2c-tla", src: `type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number }; type T = A | B;
const m = { a: 1 };
const use = (o: A): void => { const t = o.k; console.log(t, m[t]); };
const a = (): T => ({ k: 'a', n: 1 }); const b = (): T => ({ k: 'b', n: 2 }); const mb = (): T => ({ k: 'b', n: 3 });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
const f = async (): Promise<void> => { if (g.k === 'a') { await null; use(g); } }; void f(); g = { k: 'b', n: 2 }; await null;
export {};` },
  // review group 2, 2d
  { id: "2d", src: `type A = { n: number; l: 'a'[] }; type B = { n: number; l: 'b'[] }; type T = A | B;
const m = { a: 1 }; const isA = (o: T): o is A => (o.l[0] as string) === 'a';
const use = (o: A): void => { const t = o.l[0]!; console.log(t, m[t]); };
const a = (): T => ({ n: 1, l: ['a'] }) as T; const b = (): T => ({ n: 2, l: ['b'] }) as T; const mk = (): A => ({ n: 5, l: ['a'] });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
const va = a(); const vb = b(); const sw = (v: T): void => { g = v; }; g = vb; const q = (): void => { console.log(g.l.length); sw(va); (() => { if (!isA(g)) throw 0; })(); sw(vb); use(g as A); }; q();` },
  // review group 2, 2e
  { id: "2e", src: `type A = { n: number; l: 'a'[] }; type B = { n: number; l: 'b'[] }; type T = A | B;
const m = { a: 1 }; const isA = (o: T): o is A => (o.l[0] as string) === 'a';
const use = (o: A): void => { const t = o.l[0]!; console.log(t, m[t]); };
const a = (): T => ({ n: 1, l: ['a'] }) as T; const b = (): T => ({ n: 2, l: ['b'] }) as T; const mk = (): A => ({ n: 5, l: ['a'] });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
if (isA(g)) { put(); const o: { t: A } | { t: B } = { t: g }; use(o.t); }` },
  // review group 2, 2f
  { id: "2f", src: `type A = { n: number; l: 'a'[] }; type B = { n: number; l: 'b'[] }; type T = A | B;
const m = { a: 1 }; const isA = (o: T): o is A => (o.l[0] as string) === 'a';
const use = (o: A): void => { const t = o.l[0]!; console.log(t, m[t]); };
const a = (): T => ({ n: 1, l: ['a'] }) as T; const b = (): T => ({ n: 2, l: ['b'] }) as T; const mk = (): A => ({ n: 5, l: ['a'] });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
const pm = (): void => { g.l = ['b']; }; if (isA(g)) { pm(); use(g); }` },
  // review group 2, 2f-W
  { id: "2f-W", src: `type A = { n: number; l: 'a'[] }; type B = { n: number; l: 'b'[] }; type T = A | B;
const m = { a: 1 }; const isA = (o: T): o is A => (o.l[0] as string) === 'a';
const use = (o: A): void => { const t = o.l[0]!; console.log(t, m[t]); };
const a = (): T => ({ n: 1, l: ['a'] }) as T; const b = (): T => ({ n: 2, l: ['b'] }) as T; const mk = (): A => ({ n: 5, l: ['a'] });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
type W = { s: A } | { s: B }; const o: W = { s: a() as A }; const pw = (): void => { (o as { s: T }).s = b(); }; const isW = (w: W): w is { s: A } => isA(w.s); if (isW(o)) { pw(); use(o.s); }` },
  // review group 2, #660 660-json
  { id: "660-json", src: `const m = { a: 1 };
type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; q: number };
let s: A | B = { k: 'a', n: 1 } as A | B;
const toV = (): void => { s = JSON.parse('{"k":"b","n":2,"q":3}') as A | B; };
const take = (o: A): void => { const t = o.k; console.log(t, m[t]); };
if (s.k === 'a') { toV(); take(s); }` },
  // a type parameter bound to literals: one instance per K, the key read (develop printed 1 1)
  { id: "generic", src: `${STALE}\nconst get = <K extends 'a' | 'b'>(m: { a: number; b: number }, k: K): number => m[k];\nconst m = { a: 1, b: 2 };\nconsole.log(get(m, stale('b')), get(m, 'b'));` },
  // GH #716: a rest of a class instance that may be a subclass's
  { id: "716-rest", src: `${STALE}\nclass B { n = 1; s = "bs"; t = "bt"; }\nclass D extends B { d = 2; }\nconst b: B = new D();\nconst { n, ...r } = b;\nconst j = (): string => "s";\nconst k = j() as "s";\nconsole.log(n, r[k]);` },
  // review group 2, #660 member (overlay on only: with it off, the stale
  // union narrowing stops by name first, S122, as on develop)
  { id: "660-member", overlayOnly: true, src: `const m = { a: 1 };
type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number; z: string };
let s: A | B = { k: 'a', n: 1, q: 1 } as A | B;
const toV = (): void => { s = { k: 'b', n: 1, z: '' }; };
if (s.k === 'a') { toV(); const t = s.k; console.log(t, m[t]); }` },
  // review group 2, #660 660-optional
  { id: "660-optional", src: `const m = { a: 1 };
type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; m?: string };
let s: A | B = { k: 'a', n: 1 } as A | B;
const v: { k: 'b'; n: number } = { k: 'b', n: 2 };
const toV = (): void => { s = v; };
const take = (o: A): void => { const t = o.k; console.log(t, m[t]); };
if (s.k === 'a') { toV(); take(s); }` },
  // review group 2, #660 660-shared
  { id: "660-shared", src: `const m = { a: 1 };
type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number };
let s: A | B = { k: 'a', n: 1 } as A | B;
const toV = (): void => { s = { k: 'b', n: 2 }; };
const take = (o: A): void => { const t = o.k; console.log(t, m[t]); };
if (s.k === 'a') { toV(); take(s); }` },
  // review group 2, #660 660-wider
  { id: "660-wider", src: `const m = { a: 1 };
type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number };
let s: A | B = { k: 'a', n: 1, q: 1 } as A | B;
const v = { k: 'b' as const, n: 2, q: 3 };
const toV = (): void => { s = v; };
const take = (o: A): void => { const t = o.k; console.log(t, m[t]); };
if (s.k === 'a') { toV(); take(s); }` },
  // right on develop: `(m: {a: number}, k: 'a') => m[k]` given `{a: 1, b: 2}`
  { id: "widthOk", src: `const full = { a: 1, b: 2 };
const f = (m: { a: number }, k: 'a'): void => { const r = m[k]; console.log(r); };
f(full, 'a');` },
  // right on develop: the other field has another type
  { id: "mixedOk", src: `const f = (m: { a: number; b: string }, k: 'a'): void => { const r = m[k]; console.log(r + 1); };
f({ a: 1, b: 'x' }, 'a');` },
  // receiver, then key, each once, in Node's order (a getter key counts its reads)
  { id: "order", src: `const set = <T>(o: T[], v: T): void => { o[0] = v; }; const sl: 'a'[] = ['a']; set<string>(sl, 'b'); const k = sl[0]!; let n = 0; const rec = (): { a: number; b: number } => { console.log('rec'); return { a: 1, b: 2 }; }; const q = { get k(): 'a' { n++; return k; } }; console.log(rec()[q.k], n); export {};` },
  // a key the record lacks reads undefined, and its uses see undefined
  { id: "missUse", src: `const set = <T>(o: T[], v: T): void => { o[0] = v; }; const sl: 'a'[] = ['a']; set<string>(sl, 'b'); const k = sl[0]!; const m = { a: 1 }; const r = m[k]; console.log(r, r === undefined, r + 1, typeof r); const s: number = m[k]; console.log([s], JSON.stringify({ s })); export {};` },
  // a computed key sets the field it really names, once, before the value; index-signature literals take the run-time key
  { id: "lit", src: `${STALE}
type O = { a?: number; b?: number; c: number };
let n = 0; const f = (): number => { n++; return 5; };
const k = stale('b'); const o: O = { [k]: f(), c: 2 }; console.log(o, n, Object.keys(o), JSON.stringify(o));
const k2 = stale('a'); const o2: O = { [k2]: f(), c: 2 }; console.log(o2, n);
const r: Record<string, number> = { [k]: 1, x: 2 }; console.log(r);
const r2: Record<string, number> = { ...r, [stale('q')]: 3 }; console.log(r2);` },
  // a template key: never a constant unless its parts are
  { id: "tpl", src: `${STALE}
const m = { 'x-a': 1, 'x-b': 2 }; const k = stale('b'); console.log(m[\`x-\${k}\`], m[\`x-\${k}\` as 'x-a']);` },
  // a union key's last arm is tested too; another key reads its own field or undefined
  { id: "union", src: `${STALE}
const m = { a: 1, b: 2, c: 3 }; const ab = (v: 'a' | 'b'): number => m[v]; console.log(ab('a'), ab(stale('c')), ab(stale('zz')));
const wr = (v: 'a' | 'b'): void => { m[v] = 8; }; wr(stale('c')); wr('b'); console.log(m);
const ni = (v: string): void => { (nx as number[])[0] = v.length; }; const nx: (0 | 1)[] = [0]; const t: [number, number, number] = [5, 6, 7]; ni('xx'); console.log(t[nx[0]!]);` },
  // keyed calls, plain and optional
  { id: "call", src: `${STALE}
const m = { a: (): number => 1, b: (): number => 2, s: 'x' }; const k = stale('b'); console.log(m[k](), m[stale('a')]()); const o: typeof m | undefined = m; console.log(o?.[k]());` },
  // 'in' with the real key, on records, index signatures and dynamic values
  { id: "in", src: `${STALE}
const k = stale('b'), k3 = stale('a'), k4 = stale('zz'); const m: { a: number; b?: number } = { a: 1, b: 2 }; const n: { a: number; b?: number } = { a: 1 };
console.log(k in m, k in n, k3 in n, k4 in m);
const d: Record<string, number> = { b: 2 }; console.log(k in d, k3 in d);
const j: unknown = JSON.parse('{"b":1}'); if (typeof j === 'object' && j !== null) console.log(k in j, k3 in j);` },
  // destructuring with a computed key: declarations, assignments, parameters, for-of
  { id: "destr", src: `${STALE}
const m = { a: 1, b: 2, s: 'x' }; const k = stale('b'), k3 = stale('a'), k4 = stale('zz');
const { [k]: x } = m; const { [k3]: y } = m; console.log(x, y);
const { [k4]: z = 7 } = m; console.log(z);
let w = 0; ({ [k]: w } = m); console.log(w); const q = { v: 0 }; ({ [k]: q.v } = m); console.log(q);
const fn = ({ [k]: p }: { a: number; b: number }): number => p; console.log(fn(m));
const r: Record<string, number> = { b: 9 }; const { [k]: e } = r; console.log(e);
for (const { [k]: g } of [m]) console.log(g);` },
  // a keyed write stores into the field the key names; receiver, key, value in order
  { id: "write", src: `${STALE}
const m = { a: 1, b: 2, s: 'x' }; const k = stale('b'); m[k] = 5; console.log(m);
const key = (): 'a' => { console.log('key'); return stale('b'); }; const rec = (): typeof m => { console.log('rec'); return m; }; const val = (): number => { console.log('val'); return 9; };
rec()[key()] = val(); console.log(m); console.log(m, rec()[key()]);
const r: Record<string, number> = {}; r[k] = 1; console.log(r);` },
  // a proven computed method name
  { id: "cls", src: `const k = 'a' as const; class C { [k](): number { return 1; } } console.log(new C().a());` },
  // computed class member names that hold their constant, in every position
  { id: "cls2", src: `${STALE}
const q = stale('a');
const C = class { [q](): number { return 3; } }; console.log(new C().a());
const arr = [class { [q](): number { return 4; } }]; console.log(arr.length);
class E extends class { [q](): number { return 5; } } {} console.log(new E().a());` },
  // a key that is not an identifier, on a width copy, right on develop
  { id: "arrkey", src: `const full = { a: 1, b: 2 }; const m: { a: number } = full; const ks: 'a'[] = ['a']; console.log(m[ks[0]!]);` },
  // the same with the read in an initializer
  { id: "arrkey2", src: `const full = { a: 1, b: 2 }; const m: { a: number } = full; const ks: 'a'[] = ['a']; const x = m[ks[0]!]; console.log(x);` },
  // a receiver that may be reassigned, and receivers that are not variables
  { id: "arrkey4", src: `${STALE}
const full = { a: 1, b: 2 }; let m: { a: number } = full; if (full.b > 5) m = { a: 3 }; const k = (): 'a' => stale('a'); console.log(m[k()]);
const h: { m: { a: number } } = { m: full }; console.log(h.m[k()], h.m[stale('a')]); const hs = [h.m]; console.log(hs[0]![k()]); const kk = stale('a'); console.log(hs[0]![kk]);` },
  // writes through receivers that are not variables
  { id: "wrkey", src: `${STALE}
const m: { a: number; b: number } = { a: 1, b: 2 }; const h = { m }; const k = stale('b'); const v = (): number => 4; h.m[k] = v(); console.log(m); m[k] = v(); h.m[k] = 3; console.log(m);` },
  // a write to another field of a record a dynamic value shares
  { id: "writecopy", src: `${STALE}
const m = { a: 1, b: 2 }; const j: unknown = m; const k = stale('b'); m[k] = 5; console.log(m, j, JSON.stringify(m));` },
  // a write to the field the key names, seen through dynamic aliases
  { id: "dynlit", src: `${STALE}
const m = { a: 1, b: 2 }; const j: unknown = m; const u: any = m; const k = stale('a'); m[k] = 5; console.log(m, j, u.b, JSON.stringify(m)); const arr: unknown[] = [m]; console.log(arr);` },
  // Every answer of the slow path at every result type a keyed read can have (fix 1 of PR h): the rows above read
  // only number and string fields. A key the type names as one field reads another field, an index entry, a
  // missing key or a dynamic value, each at the read's type.
  // the Playweft mesh helper (corpus 3145): a missing key read as `unknown`, a union-typed key over a parameter
  { id: "ans-unknown-miss", src: `type K = 'p' | 't' | 'n' | 'u';
const get = <A,>(parts: Partial<Record<K, unknown>>, key: K, mk: (v: unknown) => A): A => { const list = parts[key]; return mk(list); };
const m: Partial<Record<K, unknown>> = { p: [1, 2], t: 'x' };
for (const k of ['p', 't', 'n', 'u'] as K[]) console.log(get(m, k, (v) => [typeof v, v]));` },
  // the same as `any`
  { id: "ans-any-miss", src: `type K = 'p' | 't' | 'n';
const m: Partial<Record<K, any>> = { p: 1, t: 'x' };
const get = (parts: Partial<Record<K, any>>, key: K): any => parts[key];
for (const k of ['p', 't', 'n'] as K[]) console.log(get(m, k), typeof get(m, k));` },
  // another field's value and a missing key, read as `unknown` and `any`
  { id: "ans-dynamic", src: `${AS}
const m: { c?: unknown; d?: any; n: number; s: string; b: boolean; z: null; a: number[]; r: { x: number } } =
  { n: 1, s: 'x', b: true, z: null, a: [1], r: { x: 2 } };
for (const name of ['n', 's', 'b', 'z', 'a', 'r', 'zz', 'c', 'd']) {
  const u = m[as<'c'>(name)], y = m[as<'d'>(name)];
  console.log(name, typeof u, u, typeof y, y);
}
const a = m[as<'c'>('a')] as number[]; a.push(3); const r = m[as<'d'>('r')]; r.x = 9;
console.log(m.a, m.r, a === m.a, r === m.r);` },
  // a class instance read as `unknown`: the same instance
  { id: "ans-class", src: `${AS}
class C { v = 1; }
const m: { c?: unknown; i: C } = { i: new C() };
const i = m[as<'c'>('i')] as C; i.v = 7; console.log(m.i.v, i === m.i, typeof m[as<'c'>('i')], m[as<'c'>('zz')]);` },
  // a dynamic value read at another dynamic type, and a typed field's value into an `any` one
  { id: "ans-dyn-dyn", src: `${AS}
const m: { c?: unknown; d?: any } = { c: { q: [1] }, d: { q: 'w' } };
const u = m[as<'c'>('d')], y = m[as<'d'>('c')]; console.log(u, y, u === m.d, y === m.c);` },
  // unions with and without an undefined arm, optional fields, records, arrays and class instances
  { id: "ans-unions", src: `${AS}
class C { v = 1; }
const m: { u: string | number; n: number; s?: string; t: string; o?: { x: number }; p: { x: number }; l?: number[]; q: number[];
  c?: C; d: C } = { u: 'u', n: 2, t: 't', p: { x: 1 }, q: [1], d: new C() };
const z: { z: null; y: null } = { z: null, y: null }; console.log(z[as<'z'>('z')], z[as<'z'>('y')]);
console.log(m[as<'u'>('n')], m[as<'u'>('zz')], m[as<'s'>('t')], m[as<'s'>('zz')], m[as<'t'>('s')]);
console.log(m[as<'o'>('p')], m[as<'o'>('zz')], m[as<'l'>('q')], m[as<'l'>('zz')], m[as<'c'>('d')], m[as<'d'>('c')]);
const o = m[as<'o'>('p')]; if (o) o.x = 5; const l = m[as<'l'>('q')]; l?.push(2); console.log(m.p, m.q, o === m.p, l === m.q);` },
  // a generic record's fields, at T, T | undefined and T as an unknown
  { id: "ans-generic", src: `${AS}
const get = <T,>(m: { a?: T; b: T }, k: 'a'): T | undefined => m[k];
const at = <T,>(m: { a: T; b: T }, k: 'a'): T => m[k];
console.log(get({ b: 1 }, as<'a'>('b')), get({ b: 's' }, as<'a'>('zz')), at({ a: 1, b: 2 }, as<'a'>('b')));` },
  // an index signature's entries read as `unknown`, a declared field's value, and a missing key
  { id: "ans-index", src: `${AS}
interface I { a?: unknown; n: number; [k: string]: unknown }
const m: I = { n: 1, e: 'entry', f: [1] }; console.log(m[as<'a'>('e')], m[as<'a'>('f')], m[as<'a'>('n')], m[as<'a'>('zz')]);` },
  // writes of every kind of value into dynamic fields, and `in` on them
  { id: "ans-write", src: `${AS}
const m: { c?: unknown; d?: any; n: number; s: string } = { n: 1, s: 'x' };
m[as<'n'>('c')] = 5; m[as<'s'>('d')] = 'w'; m[as<'s'>('c')] = 'v'; console.log(m);
const y: unknown = [1]; const z: any = { q: 1 }; m[as<'c'>('d')] = y; m[as<'d'>('c')] = z; console.log(m, m.d === y, m.c === z);
console.log(as<'a'>('c') in m, as<'a'>('n') in m, as<'a'>('zz') in m);` },
  // Review of PR h, round 1. An element or property access is no proven key, whatever it names (blocker 1)
  { id: "rv-elem", src: `const a = "a";
const rec: { a: "a" } = { a: "a" }; const loose: { a: string } = rec; loose.a = "b";
const m = { a: 1, b: 2 }; console.log(m[rec[a]]);
const i = 0; const ks: "a"[] = ["a"]; (ks as string[])[0] = "b"; console.log(m[ks[i]!]);
const ka = "a"; const o2 = { ka } as { ka: "a" }; (o2 as { ka: string }).ka = "b"; console.log(m[o2.ka]);
const K = { A: "a" } as const; const L2: { A: string } = K; L2.A = "b"; console.log(m[K.A]);` },
  // a member of a const object literal nothing else holds is proven, and right
  { id: "rv-const-member", src: `const K = { A: "a", B: "b" } as const; const m = { a: 1, b: 2 }; console.log(m[K.A], m[K.B], typeof K);` },
  // an exact speculative exit keeps every key (JSON.parse into a type), and a key no copy dropped reads undefined (blocker 2)
  { id: "rv-exit", src: `${AS}
type M = { a: number };
const j: M = JSON.parse('{"a":1,"b":2}'); const e: M = JSON.parse('{"a":3}');
console.log(j[as<'a'>('b')], j[as<'a'>('zz')], e[as<'a'>('zz')], e[as<'a'>('a')]);
const full = { a: 1, b: 2 }; const m1: M = full; console.log(m1[as<'a'>('zz')], m1[as<'a'>('a')]);` },
  // a keyed write with an unproven key used as a value (blocker 3)
  { id: "rv-assign-value", src: `const m = { a: 1, b: 2, c: 3 };
const kv: { k: "a" } = { k: "a" }; const lk: { k: string } = kv; lk.k = "c";
console.log(m[kv.k] = 42, m.a, m.c);
function f(k: "a") { const x = (m[k] = 5); return x; } console.log(f("a"), m.a, f(kv.k), m.c);` },
  // the key is evaluated once where the receiver takes the direct path (blocker 4)
  { id: "rv-key-once", src: `const m = { a: 1, b: 2 }; let n = 0;
function key(): "a" { n++; return "b" as "a"; }
console.log(m[key()], n); console.log(m[key()] + m[key()], n);` },
  // `in` on a receiver that is no variable, read once after the key
  { id: "rv-in-literal", src: `${AS}
let n = 0; const r = (): { a: number } => { n++; return { a: 1 }; };
const kb = as<'a'>('b'), ka = as<'a'>('a'); console.log(kb in { a: 1 }, kb in { a: 1, b: 2 }, ka in { a: 1 }, kb in r(), n);` },
  // Review of PR h, round 2. `K.A` is no proven key where `K` is named in any other way: a shorthand property (blocker 1)
  { id: "rv2-shorthand", src: `const m = { a: 1, b: 2 };
const K = { A: "a" as "a" };
const L2 = { K } as { K: { A: string } }; L2.K.A = "b";
console.log("s", m[K.A]);` },
  { id: "rv2-shorthand-array", src: `const m = { a: 1, b: 2 };
const K = { A: "a" as "a" } as const;
const arr = [{ K }]; (arr[0]!.K as { A: string }).A = "b";
console.log("s2", m[K.A], m[K.A] + 1);` },
  { id: "rv2-shorthand-cast", src: `const m = { a: 1, b: 2 };
const K8 = { A: "a" as "a" }; const o8 = { K8 }; (o8.K8 as { A: string }).A = "b";
console.log("8", m[K8.A]);` },
  // the shorthand `{ K }` is the only other mention of K: the write through Object.values must still count
  { id: "rv3-shorthand-only", src: `const m = { a: 1, b: 2 };
const K = { A: "a" as "a" };
const o = { K };
for (const v of Object.values(o)) (v as { A: string }).A = "b";
console.log("s", m[K.A]);` },
  // an answer that would enter `unknown` as a copy is no reason to refuse the program: the key never reaches it (blocker 2)
  { id: "rv2-tuple-unknown-param", src: `type M = { t: [number, string]; u?: unknown }; const m: M = { t: [1, "x"], u: 5 }; function get(m: M, k: "u") { return m[k]; } const o: unknown = {}; console.log("f1", get(m, "u"), o === o, m.t[1]);` },
  { id: "rv2-tuple-unknown-let", src: `type M = { t: [number, string]; u?: unknown }; const m: M = { t: [1, "x"], u: 5 }; let k: "u" = "u"; const o: unknown = {}; console.log("f2", m[k], o === o, m.t[1]);` },
  { id: "rv2-record-unknown-same", src: `type M = { a: { x: number }; u?: unknown }; const m: M = { a: { x: 1 }, u: 5 }; function get(m: M, k: "u") { return m[k]; } const o: unknown = {}; console.log("f4", get(m, "u"), o === o);` },
  { id: "rv2-record-unknown-write", src: `type M = { a: { x: number }; u?: unknown }; const m: M = { a: { x: 1 }, u: 5 }; function get(m: M, k: "u") { return m[k]; } const o: any = { y: 1 }; o.y = 2; console.log("f6", get(m, "u"), o.y, m.a.x);` },
  // GH #772: a receiver holding undefined throws Node's TypeError naming the key the program holds, before any
  // compare of the key with a field: a key naming no field, the field the type names, and another field
  { id: "772-read", src: `${U772}
function f(k: "a"): void { t(() => m[k]); t(() => m?.[k]); t(() => n[k]); t(() => o[k]); }
f(z); f(za); f(zb);` },
  // the receiver read once, after the key, inside the helper (the key the type names is tested first there)
  { id: "772-read-call", src: `${U772}
const recv = (x: M): M => { console.log("recv"); return x; };
const key = (v: any): "a" => { console.log("key", v); return v; };
for (const v of [z, za, zb]) t(() => recv(m)[key(v)]);` },
  { id: "772-write", src: `${U772}
function f(k: "a"): void { t(() => { m[k] = 5; }); t(() => (m[k] = 6)); t(() => { n[k] = 7; }); }
f(z); f(za); f(zb); const g = (k: "a"): void => { o[k] = 8; }; g(za); g(zb); console.log(o);` },
  // Node's order: the receiver, the key, the value, then the throw; a key that throws throws first
  { id: "772-order", src: `${U772}
const recv = (x: M): M => { console.log("recv"); return x; };
const key = (v: any): "a" => { console.log("key", v); return v; };
const val = (): number => { console.log("val"); return 1; };
const boom = (): "a" => { throw new Error("key threw"); };
for (const v of [z, za]) { t(() => { recv(m)[key(v)] = val(); }); t(() => m[key(v)]); }
t(() => m[boom()]); t(() => { m[boom()] = val(); });` },
  { id: "772-in", src: `${U772}
function f(k: "a"): void { t(() => k in m); t(() => k in n); t(() => k in o); }
f(z); f(za); f(zb);` },
  // a union of literal keys, and a tuple index of a union of literals (a number key, spelled as Node does)
  { id: "772-union-keys", src: `${U772}
type T = [number, number]; let tu!: T;
function f(k: "a" | "b", i: 0 | 1): void {
  t(() => m[k]); t(() => { m[k] = 1; }); t(() => tu[i]); t(() => { tu[i] = 2; }); t(() => m?.[k]); t(() => tu?.[i]);
}
f(z, 7 as any); f(za, 0); f(zb, 1);` },
  // a record with an index signature beside its fields
  { id: "772-index", src: `${U772}
type X = { a: number; [k: string]: number }; let x!: X; const y: X = { a: 1 };
function f(k: "a"): void { t(() => x[k]); t(() => { x[k] = 2; }); t(() => k in x); t(() => y[k]); }
f(z); f(za); console.log(y);` },
  // GH #846: a write with a union-typed key, to a record that also comes from outside the program. The stop
  // for a key naming another field is made after the program's functions are collected, and was left out.
  { id: "846-tuple", src: `declare function str(): string[];
(globalThis as any).str = (): string[] => ["a", "b"];
const q: [string, string] = ["a", "b"];
class K { v: [string, string] = q; w: string[] = str(); set(i: 0 | 1, s: string): void { this.v[i] = s; } }
const k = new K(); k.set(1, "q"); console.log(k.v, k);
export {};` },
  { id: "846-mesh", src: `type Mesh = { normals?: Float32Array; uvs?: Float32Array; count: number };
declare function load(n: number): Mesh;
(globalThis as any).load = (n: number): Mesh => { const m: Mesh = { count: n }; return m; };
const floats = (n: number): Float32Array | undefined => (n === 3 ? new Float32Array([1, 2, 3]) : undefined);
const fill = (n: number): Mesh => {
  const mesh = load(n);
  for (const [key, each] of [["normals", 3], ["uvs", 2]] as const) {
    const got = floats(each);
    if (got !== undefined) mesh[key] = got;
  }
  return mesh;
};
const m = fill(1); console.log(m.normals?.length, m.normals?.[2], m.uvs === undefined, m.count);
export {};` },
  // GH #846: `j.n` is checked into an N (a copy) only by the lowering tried first; the one without that check
  // keeps the last write, so it is the one to use.
  { id: "846-spec-local", src: `const as = <K extends string>(v: string): K => v as K;
type N = { a: number; b: number; c: number }; type M = { n: N };
class S { total(x: N): number { return x.a + x.b + x.c; } }
const run = (): void => {
  const j = JSON.parse('{"n":{"a":1,"b":2,"c":3}}') as M;
  console.log(new S().total(j.n));
  const r: N = { a: 1, b: 2, c: 3 };
  r[as<'a' | 'b'>('c')] = 9;
  console.log(r.c);
};
run();
export {};` },
  { id: "846-spec-module", src: `const as = <K extends string>(v: string): K => v as K;
type N = { a: number; b: number; c: number }; type M = { n: N };
class S { total(x: N): number { return x.a + x.b + x.c; } }
const j = JSON.parse('{"n":{"a":1,"b":2,"c":3}}') as M;
console.log(new S().total(j.n));
const r: N = { a: 1, b: 2, c: 3 };
r[as<'a' | 'b'>('c')] = 9;
console.log(r.c);
export {};` },
  { id: "846-rest-round", src: `const as = <K extends string>(v: string): K => v as K;
type N = { a: number; b: number; c: number }; type M = { n: N };
class S { total(x: N): number { return x.a + x.b + x.c; } }
class B { id = 1; n: N = { a: 1, b: 2, c: 3 }; }
class D extends B { d = 2; }
const pick = (sub: boolean): B => (sub ? new D() : new B());
const { id, ...rest } = pick(false);
console.log(id, rest, new S().total(rest.n));
const r: N = { a: 1, b: 2, c: 3 };
r[as<'a' | 'b'>('c')] = 9;
console.log(r.c);
export {};` },
  // The same choice for the lowering that keeps a generic function in an `any` slot (GH #870).
  { id: "846-generic-value", src: `const as = <K extends string>(v: string): K => v as K;
type N = { a: number; b: number; c: number };
class S { total(x: N): number { return x.a + x.b + x.c; } }
const r: N = { a: 1, b: 2, c: 3 };
console.log(new S().total(r));
const h: { f: any; k: number } = { f: <T,>(x: T): number => new S().total(x as any), k: 1 };
console.log(h.k);
r[as<'a' | 'b'>('c')] = 9;
console.log(r.c);
export {};` },
];

/** The stop's text, naming the read at `line` of the program: a helper
 * shared by several reads names the one that called it. */
const stop = (what: RegExp, line: number): RegExp => new RegExp(`^tsinter: unsupported: ${what.source} \\(the key's type names one value, but the program holds another — SEMANTICS\\.md S162\\) \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`);

// Each stop follows a read of the same kind on an earlier line that does not stop.
const STOPS: { id: string; src: string; stdout: string; what: RegExp; line: number }[] = [
  // the field the key names does not fit the read's type
  { id: "unfit", src: `${STALE}\nconst m = { a: 1, s: 'x' }; console.log(m[stale('a')]);\nconsole.log(m[stale('s')]);`, stdout: "1\n", line: 4, what: /a keyed read with a key naming the field 's', which does not fit the type of the read/ },
  // a copy into a narrower type left the key behind
  { id: "width", src: `${STALE}\nconst full = { a: 1, b: 2 }; const m: { a: number } = full; console.log(m[stale('a')]);\nconsole.log(m[stale('b')]);`, stdout: "1\n", line: 4, what: /a keyed read with a key this record may have lost in a copy \(S125\)/ },
  { id: "width-arg", src: `${STALE}\nconst full = { a: 1, b: 2 }; const k = stale('b'); const f = (m: { a: number }): void => { console.log(m[k]); }; f(full);`, stdout: "", line: 3, what: /a keyed read with a key this record may have lost in a copy \(S125\)/ },
  // a dynamic value's keys beyond the type are dropped by the copy into it (GH issue: keep them); develop answered undefined
  { id: "json-param", src: `${AS}\ntype M = { a: number };\nconst f = (m: M): void => { console.log(m[as<'a'>('a')]);\n  console.log(m[as<'a'>('b')]); };\nf(JSON.parse('{"a":1,"b":2}'));`, stdout: "1\n", line: 4, what: /a keyed read with a key this record may have lost in a copy \(S125\)/ },
  // a name on Object.prototype the record does not own
  { id: "proto", src: `${STALE}\nconst m = { a: 1 }; console.log(m[stale('a')]);\nconsole.log(typeof m[stale('toString')]);`, stdout: "1\n", line: 4, what: /a keyed read with a key naming an Object.prototype member the record does not own/ },
  // a write whose key names no field the value fits
  { id: "write", src: `${STALE}\nconst m = { a: 1, s: 'x' }; m[stale('a')] = 2; console.log(m);\nm[stale('s')] = 5; console.log(m);`, stdout: "{ a: 2, s: 'x' }\n", line: 4, what: /a keyed write with a key that names no field of the record the value fits/ },
  // GH #846: a write to another field of a record that also comes from outside the program
  { id: "846-write", src: `const as = <K extends string>(v: string): K => v as K;\ntype N = { a: number; b: number; c: number }; type M = { n: N };\nclass S { total(x: N): number { return x.a + x.b + x.c; } }\nconst f = (m: N): void => {\n  m[as<'a' | 'b'>('b')] = 5; console.log(m.b);\n  m[as<'a' | 'b'>('c')] = 6; console.log(m.c);\n};\nf(JSON.parse('{"a":1,"b":2,"c":3}'));\nexport {};`, stdout: "5\n", line: 6, what: /a keyed write to another field of a record the program copies \(S125\)/ },
  { id: "846-write-tuple", src: `type T = [number, number, number];\nconst at = (i: number): 0 | 1 => i as 0 | 1;\nconst f = (t: T): void => {\n  t[at(1)] = 5; console.log(t[1]);\n  t[at(2)] = 6; console.log(t[2]);\n};\nf(JSON.parse('[1,2,3]'));\nexport {};`, stdout: "5\n", line: 5, what: /a keyed write to another field of a record the program copies \(S125\)/ },
  // a computed key the literal's type has no place for
  { id: "literal", src: `${STALE}\nconst k = stale('a'), q = stale('b'); console.log({ [k]: 1 });\nconsole.log({ [q]: 1 });`, stdout: "{ a: 1 }\n", line: 4, what: /a computed property name whose value is not 'a'/ },
  // a rest pattern built around the constant
  { id: "rest", src: `${STALE}\nconst m = { a: 1, b: 2 }; const k = stale('a'), q = stale('b'); { const { [k]: x, ...rest } = m; console.log(x, rest); }\nconst { [q]: x, ...rest } = m; console.log(x, rest);`, stdout: "1 { b: 2 }\n", line: 4, what: /a computed key of a destructuring pattern whose value is not 'a'/ },
  // a class built around the member's name
  { id: "716-rest", src: `${STALE}\nclass B { n = 1; s = "bs"; t = "bt"; }\nclass D extends B { d = 2; }\nconst b: B = new D();\nconst { n, ...r } = b;\nconst j = (): string => "d";\nconst k = j() as "s";\nconsole.log(n, r[(() => "s")() as "s"]);\nconsole.log(r[k]);`, stdout: "1 bs\n", line: 10, what: /a keyed read with a key this record may have lost in a copy \(S125\)/ },
  { id: "class", src: `${STALE}\nconst p = stale('a'); class C { [p](): number { return 1; } } console.log(new C().a());\nconst q = stale('b'); class D { [q](): number { return 2; } } try { console.log(new D().a()); } catch { console.log("none"); }`, stdout: "1\n", line: 4, what: /a computed class member name whose value is not 'a'/ },
  // a key holding undefined names the field 'undefined': the stop names its text, not the raw key
  { id: "undef-key", src: `${STALE}\nconst m = { a: 1, undefined: 'x' }; console.log(m[stale('a')]);\nconsole.log(m[stale(undefined as unknown as string)]);`, stdout: "1\n", line: 4, what: /a keyed read with a key naming the field 'undefined', which does not fit the type of the read/ },
  // every name on Object.prototype (in-proto.ts OBJECT_PROTO_NAMES), each read with an unproven key
  ...["constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString"].map((name) => (
    { id: `proto-${name}`, src: `${STALE}\nconst m = { a: 1 }; console.log(m[stale('a')]);\nconsole.log(typeof m[stale('${name}')]);`, stdout: "1\n", line: 4, what: /a keyed read with a key naming an Object.prototype member the record does not own/ })),
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const on = (r: Row): Row => (overlay ? { ...r, narrowingOverlay: true } : r);
    describe(`S162 keys (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const r of RIGHT) if (overlay || !r.overlayOnly) test(`right: ${r.id}`, () => check(on({ id: r.id, src: r.src }), backend), 120_000);
      for (const r of STOPS) {
        test(`stop: ${r.id}`, () => check(on({ id: `stop-${r.id}`, src: r.src, fence: { text: stop(r.what, r.line), stdout: r.stdout } }), backend), 120_000);
      }
    });
  }
}

/** GH #773: an index signature whose value is a union is read at that
 * union with the undefined arm (a key the record may not have): the value
 * re-tags into it. That read used to stop the build (SC9001). `k(want,
 * real)` answers `real` while its type says `want`. */
const K773 = `${AS}\nconst k = <W extends string>(_: W, real: string): W => as<W>(real);
type M = { a: number; [k: string]: number | string | boolean };
const m: M = { a: 1, z: 'q', n: 7, b: true };`;
const UNCHECKED = JSON.stringify({ compilerOptions: { strict: true, noUncheckedIndexedAccess: true } });
const GH773: Row[] = [
  // the issue's read, then each other key a key typed 'z' or 'a' may hold, through `as` and other consumers
  { id: "773-stale", src: `${K773}
console.log(m[k('z', 'z')], m[k('z', 'z')] as string, "s" + (m[k('z', 'z')] as string));
console.log(m[k('z', 'a')] as number, m[k('z', 'b')] as boolean, m[k('z', 'n')], m[k('z', 'none')]);
console.log(m[k('a', 'a')], m[k('a', 'n')], m[k('a', 'none')]);
const any_: any = m[k('z', 'n')] as number; console.log(any_);
const kz = k('zz', 'z'); if (kz in m) console.log("in", m[kz]); console.log(k('zz', 'none') in m, k('a', 'b') in m);
let kv = 'z'; const kf = (): string => 'b'; console.log(m[kv] as string, m[kf()] as boolean);
m.z = 5; console.log(m[k('z', 'z')], m[kv]);` },
  // a declared field whose union is part of the index value's
  { id: "773-field-union", src: `${K773}
type D = { a: number | string; [k: string]: number | string | boolean };
const d: D = { a: 's', t: true }; for (const key of ['a', 't', 'none']) console.log(d[key]);
console.log(d[k('zz', 'a')], d[k('zz', 't')], d[k('a', 'a')]);` },
  // under noUncheckedIndexedAccess every overflow read is the undefined-armed union
  { id: "773-unchecked", tsconfig: UNCHECKED, src: `${K773}
type D = { a: number | string; [k: string]: number | string | boolean };
const d: D = { a: 's', t: true };
let kv = 'z'; console.log(m.z, m.nope, m[kv], m[k('z', 'n')], m['q'] ?? 'dflt', d.t, d.nope);
for (const key of ['a', 't', 'none']) console.log(d[key]);` },
  // the issue's program: the asserted number slot cannot hold 'q', so it stops by name (no SC9001)
  { id: "773-number-slot", src: `${K773}\nconst n: number = m[k('z', 'z')] as number;\nconsole.log(n);`,
    fence: { text: /a 'string' value is not representable in the target union .*\[SC1090 at a narrowed value's conversion\]$/, stdout: "" } },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`GH #773 union index values (${backend})`, () => {
    for (const r of GH773) test(r.id, () => check(r, backend), 120_000);
  });
}

/** GH #1317: `k in r` for a key whose type names no literal, over a record without an index signature. */
const K1317 = `const SIZES = { small: 1, large: 2 }; type Size = keyof typeof SIZES;
const isSize = (s: string): s is Size => s in SIZES;`;
const GH1317: Row[] = [
  // the issue's guard, a frozen table, optional and deleted fields, number and `any` keys, accessors, a missing key
  { id: "1317-answers", src: `${K1317}
for (const s of ["small", "huge", "large"]) console.log(s, isSize(s) ? SIZES[s] : "-");
const frozen = Object.freeze({ a: 1 }); console.log(["a", "b"].filter((k) => k in frozen));
const o: { a?: number; b: number | undefined } = { b: undefined }; const ks = ["a", "b", "c"];
console.log(ks.map((k) => k in o)); o.a = undefined; console.log(ks.map((k) => k in o)); delete o.a; console.log(ks.map((k) => k in o));
const n = { 1: "x", "1.5": "y", "01": "z", undefined: 0, null: 0, get toString() { console.log("read"); return ""; } };
for (const k of [1, 1.5, 2, NaN]) console.log(k, k in n);
const none: string[] = []; const any: any[] = [1, "01", null, undefined, true, "toString", [1.5]];
console.log(none[0]! in n, none[0]! in o, any.map((k) => k in n));` },
  // the key, then the record, then the key's text; a missing record is Node's TypeError
  { id: "1317-order", src: `const say = <T,>(s: string, v: T): T => { console.log(s); return v; };
const key: any = { toString() { console.log("text"); return "a"; } };
console.log(say("key", key) in say("record", { a: 1 }), say("key", "z") in say("record", { a: 1 }));
let k = "a"; const move = (): { a: number } => { k = "z"; return { a: 1 }; }; console.log(k in move(), k in move());
const gone: { a: number }[] = [];
for (const q of ["a", "toString"]) try { console.log(q in gone[0]!); } catch (e) { console.log(String(e)); }
class C { n = 1; } const keys: any[] = [1.5, null, undefined, key, {}, [1], new C(), new RangeError("r")];
for (const q of keys) try { console.log(q in gone[0]!); } catch (e) { console.log(String(e)); }` },
  // a class instance is named in that TypeError as Node names its class, not by the compiler's own name for it;
  // so is a frozen one (a toString field counts once it is defined), and a static `name` wins over the place's in `.name`
  { id: "1317-class-names", src: `class G<T> { constructor(public v: T) {} } class Sub extends G<number> {} const V = class { n = 1; }; const W = class Inner { n = 1; };
const o = { "a-b": class { n = 1; }, ["c"]: class { n = 1; } }; class S { static name = "Q"; n = 1; } class T { toString() { return "t"; } }
const gone: { a: number }[] = [];
const keys: any[] = [new G(1), new G("s"), new Sub(1), new V(), new W(), new o["a-b"](), new o.c(), new S(), new T()];
const at = (q: any): void => { try { console.log(q in gone[0]!); } catch (e) { console.log((e as Error).message); } };
for (const q of keys) at(q);
function held(x: S): void { at(x); } held(new S());
const Late = class extends S { m = 2; }; const LateText = class extends S { toString() { return "l"; } }; held(new Late()); held(new LateText());
class E<T> extends Error { constructor(public v: T) { super("m"); } }
console.log((new E(1) as any).constructor === (new E("s") as any).constructor);
const more = { "a-b": class { n = 1; toString() { return "x"; } }, "c-d": class { static get name() { return ""; } } };
const cold = new more["a-b"](); Object.freeze(cold); try { cold.n = 2; } catch (e) { console.log((e as Error).message); }
class Up { n = 1; constructor() { Object.freeze(this); try { this.n = 2; } catch (e) { console.log((e as Error).message); } } } class Down extends Up { toString = () => "d"; }
try { new Down(); } catch (e) { console.log((e as Error).message); } console.log(JSON.stringify(more["c-d"].name));` },
  // before the stop: a `constructor` of a frozen instance's own that is no function takes the class's name out of the message, as in Node
  { id: "1317-inherited", src: `${K1317}\nimport { Null, Text } from "./m.js"; const a = new Null(); Object.freeze(a); try { a.n = 2; } catch (e) { console.log((e as Error).message); }
const b = new Text(); Object.freeze(b); try { b.n = 2; } catch (e) { console.log((e as Error).message); }
console.log(isSize("large"));\nconsole.log(isSize("toString"));`,
    files: { "m.js": `const o = { "a-b": class { constructor() { this.n = 1; this.constructor = null; } } }; export const Null = o["a-b"];
class B { constructor() { this.n = 1; this.constructor = "x"; } } export class Text extends B {}\n` },
    fence: { text: /^tsinter: unsupported: 'in' with a key naming an Object\.prototype member the record does not own \(Node answers true .* SEMANTICS\.md S015\) \[SC1090 at [^\]]*main\.ts:2\]$/, stdout: `${"Cannot assign to read only property 'n' of object '[object Object]'\n".repeat(2)}true\n` } },
  { id: "1317-narrower", src: `const wide = { a: 1, b: 2 }; const has = (r: { a: number }, k: string): boolean => k in r;\nconsole.log(has(wide, "a"));\nconsole.log(has(wide, "b"));`,
    fence: { text: /^tsinter: unsupported: 'in' with a key this record may have lost in a copy \(SEMANTICS\.md S125\) \[SC1090 at [^\]]*main\.ts:1\]$/, stdout: "true\n" } },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`GH #1317 any key in a record (${backend})`, () => {
    for (const r of GH1317) test(r.id, () => check(r, backend), 120_000);
  });
}

const scratch = mkdtempSync(join(tmpdir(), "tsinter-s162-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Each program in its own directory under one name: a wasm-native executable's symbol table names
 * the C file it was built from, so programs named apart differ by that name alone whenever the
 * executable is not reused from the cache (SCRIPTC_NO_CACHE=1, as the landing run sets). */
async function binary(id: string, src: string, backend: "wasm" | "wasm-native"): Promise<Buffer> {
  const dir = join(scratch, `${id}-${backend}`);
  mkdirSync(dir);
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "main.out"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${id}: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  return readFileSync(res.binaryPath!);
}

/** Keys the text proves, beside the same program reading the field. */
const DECLS = "const m = { a: 1, b: 2 }; enum E { A = 'a' } const k = 'a'; const kk = k; const t = `${k}`; let w: 'a' = 'a'; w = 'a'; const K = { A: 'a' } as const;";
const PROVEN = [
  ["a literal, a const, a const of a const, an enum member, a template of a const", "m['a'], m[k], m[kk], m[E.A], m[t], m[`a`]", "m.a, m.a, m.a, m.a, m.a, m.a"],
  ["a cast and parentheses answer their operand", "m[(k as 'a')], m[k!]", "m.a, m.a"],
  ["a member of a const object literal only read through members", "m[K.A]", "m.a"],
] as const;

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`S162 proven keys keep their bytes (${backend})`, () => {
    PROVEN.forEach(([what, keyed, plain], i) => {
      test(what, async () => {
        const a = await binary(`p${i}`, `${DECLS}\nconsole.log(${keyed}, w);`, backend);
        const b = await binary(`q${i}`, `${DECLS}\nconsole.log(${plain}, w);`, backend);
        expect(a.equals(b)).toBe(true);
      }, 120_000);
    });
    test("a `let` is not proven: its read is compared", async () => {
      const a = await binary("u", `${DECLS}\nconsole.log(m[w], w);`, backend);
      const b = await binary("v", `${DECLS}\nconsole.log(m.a, w);`, backend);
      expect(a.equals(b)).toBe(false);
    }, 120_000);
  });
}

// The slow path checks each answer against the read's type where the helper is made: one with no conversion
// (the 3145 crash was jsval's undefined built as a marshal of a bare unit) stops by name, never reaches the validator.
describe("S162 the helper checks its answers", () => {
  const loc = { file: "main.ts", start: 0, end: 1 };
  const U: IrType = { kind: "undefinedT" };
  const J: IrType = { kind: "jsval" };
  const D: IrType = { kind: "dyn" };
  const ret = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
  const unit: IrExpr = { kind: "unitLit", unit: "undefined", type: U, loc };
  const fence = expect.objectContaining({ kind: "runtimeFence", code: "SC1090", message: expect.stringMatching(/a keyed read with a key whose answer has no conversion to the type of the read .*S162/), line: expect.objectContaining({ value: 7 }) });
  test("answers that do not fit stop by name, at any depth", () => {
    const body: IrStmt[] = [
      ret({ kind: "jsMarshal", value: unit, type: J, loc }),
      { kind: "if", cond: { kind: "boolLit", value: true, type: { kind: "bool" }, loc }, then: [ret(unit)], else_: [ret({ kind: "numLit", value: 1, type: { kind: "f64" }, loc })], loc },
      { kind: "block", body: [ret({ kind: "dynFrom", value: unit, type: D, loc })], loc },
      ret({ kind: "jsOp", op: "undefLit", args: [], type: J, loc }),
    ];
    checkAnswers(body, J, loc, { kind: "numLit", value: 7, type: { kind: "f64" }, loc }, "a keyed read with");
    expect(body[0]).toEqual(fence);
    expect((body[1] as IrStmt & { kind: "if" }).then[0]).toEqual(fence);
    expect((body[1] as IrStmt & { kind: "if" }).else_![0]).toEqual(fence);
    expect((body[2] as IrStmt & { kind: "block" }).body[0]).toEqual(fence);
    expect(body[3]).toEqual(ret({ kind: "jsOp", op: "undefLit", args: [], type: J, loc }));
  });
});
