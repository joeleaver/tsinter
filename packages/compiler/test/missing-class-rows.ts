/* GH #1199 (SEMANTICS.md S119): a missing generator, class value, record,
 * tuple, codec and weak target. Each row is a rule: Node's text, the operands
 * that run before it, and that a value which is there still works. The last is
 * about where a loop's one test stands (backend/shared/missing/once.ts). */
import type { Row } from "./two-lane-rows.js";

const HEAD = `const arg = <T>(s: string, v: T): T => { console.log("arg " + s); return v; };
const miss = <T>(): T => { const l: T[] = []; return l[0]!; };
const t = (name: string, f: () => unknown): void => { try { console.log(name, f()); } catch (e) { console.log(name, String(e)); } finally { console.log("fin"); } };
`;
const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: HEAD + src, ...more });

export const CLASSES: Row[] = [
  row("generator", `type G = Generator<number, number, number>; type I = Generator<number, void, void>; let g0: G, i0: I; const noG = (): G => g0, noI = (): I => i0;
function* gen(): G { const a = yield 1; console.log("sent", a); return 9; }
function* count(): I { yield 1; yield 2; }
const next = (g: G): unknown => { g.next(0); return g.next(arg("n", 5)).value; }, all = (g: I): number => { let n = 0; for (const v of g) n += v; return n; };
function* over(g: I, a: number[]): I { try { yield 0; yield* a; yield* g; } finally { console.log("inner fin"); } }
class C { constructor(private g: I) {} [Symbol.iterator](): I { console.log("open"); return this.g; } }
t("next", () => next(gen())); t("missing next", () => next(noG())); t("return", () => noG().return(arg("r", 1)));
t("for", () => all(count())); t("missing for", () => all(noI())); t("spread", () => { const g = noI(); return [arg("a", 0), ...g].length; });
t("yield*", () => all(over(count(), [2, 3]))); t("missing yield*", () => all(over(noI(), [2]))); t("missing list", () => all(over(count(), miss<number[]>())));
t("iterator", () => { for (const v of new C(noI())) console.log(v); return 0; });
t("zero times", () => { const g = noG(); for (let i = 0; i < 0; i++) g.next(i); return "none"; });
t("reassigned", () => { let g: G = gen(); for (let i = 0; i < 3; i++) { console.log(g.next(i).value); if (i === 1) g = noG(); } return 0; });`),
  row("class value", `class K { static s = 1; static f = (x: number): number => x + 1; static m(x: number): number { return x * 2; } v: number; constructor(v: number) { this.v = v; } }
type T = typeof K; const none = (): T => { console.log("class"); return miss<T>(); };
const make = (k: T): number => new k(arg("v", 3)).v, is = (k: T, v: K): boolean => v instanceof k;
const read = (k: T): number => k.s, call = (k: T): number => k.m(arg("x", 2)), held = (k: T): number => k.f(arg("x", 2)), write = (k: T): number => { k.s = arg("w", 7); return K.s; };
for (const [name, f] of [["new", make], ["read", read], ["call", call], ["held", held], ["write", write]] as [string, (k: T) => number][]) { t(name, () => f(K)); t("missing " + name, () => f(none())); }
t("instanceof", () => is(K, new K(1))); t("missing instanceof", () => is(none(), new K(1))); class D {} class E extends D {} const kin = (k: typeof E, v: D): boolean => v instanceof k; t("kin", () => [kin(E, new E()), kin(E, new D())]); t("missing kin", () => kin(miss<typeof E>(), new D())); t("untouched", () => K.s);
const called = (k: T): string => k.name; t("name", () => called(K)); t("missing name", () => called(none()));`),
  row("record, tuple and list", `type R = Record<string, number>; type P = [number, string]; const u = miss<P>(), k = arg("k", "z");
const get = (r: R): number => r[arg("key", k)]!, set = (r: R): number => { r[arg("key", k)] = arg("v", 1); return r[k]!; }, dot = (r: R): number => { r.a = arg("v", 2); return r.a; };
t("read", () => get({ z: 4 })); t("missing read", () => get(miss<R>())); t("write", () => set({})); t("missing write", () => set(miss<R>())); t("missing dot write", () => dot(miss<R>()));
const len = (p: P): number => { let n = 0; for (let i = 0; i < p.length; i++) n += i; return n + p.length; };
t("length", () => len([1, "a"])); t("missing length", () => len(u)); const o: { p: P } = { p: u }, f = (): P => u; let x = 0;
t("name", () => { const [a] = u; return a; }); t("call", () => { const [a] = f(); return a; }); t("field", () => { const [a] = o.p; return a; }); t("empty", () => { const [] = u; return 0; });
t("nested", () => { const { p: [a] } = o; return a; }); t("parameter", () => (([a]: P): number => a)(u)); t("assigned", () => { [x] = u; return x; });
t("for head", () => { for (const [a] of [u]) console.log(a); return 0; }); let xs = 0; t("list assigned", () => { [xs] = list; return xs; });
t("for", () => { for (const v of u) console.log(v); return 0; });
const list = miss<number[]>(), s = miss<string>(); t("unshift", () => { const a = [1]; a.unshift(...list); return a; }); t("lastIndexOf", () => "an undefined".lastIndexOf(s));`),
  row("record whose writes keep order or attributes", `interface M { a: number; [k: string]: number } interface O { a?: number; b?: number } type R = Record<string, number>;
const fixed: R = { q: 1 }; Object.defineProperty(fixed, "q", { value: 2, writable: false });
const define = (r: R): number => { Object.defineProperty(r, arg("k", "h"), { value: arg("v", 1), writable: arg("w", true) }); return r.h!; };
t("define", () => define({})); t("missing define", () => define(miss<R>()));
const key = (r: R): number => { r[arg("k", "q")] = arg("v", 1); return r.q!; }, dot = (r: R): number => { r.q = arg("v", 1); return r.q; };
const keys = (m: M): string => Object.keys(m).join() + m.a;
const mixedKey = (m: M): string => { m[arg("k", "z")] = arg("v", 1); return keys(m); }, mixedDot = (m: M): string => { m.z = arg("v", 2); return keys(m); }, field = (m: M): string => { m["a"] = arg("v", 3); return keys(m); }, optional = (o: O): number => { o["a"] = arg("v", 4); return o.a; };
t("key", () => key({})); t("fixed key", () => key(fixed)); t("missing key", () => key(miss<R>())); t("dot", () => dot({})); t("fixed dot", () => dot(fixed)); t("missing dot", () => dot(miss<R>()));
for (const [name, f] of [["key", mixedKey], ["dot", mixedDot], ["field", field]] as [string, (m: M) => string][]) { t("mixed " + name, () => f({ a: 1 })); t("missing mixed " + name, () => f(miss<M>())); }
t("optional", () => optional({ b: 1 })); t("missing optional", () => optional(miss<O>()));`),
  row("codec, promise and weak", `interface O { a: number } const o: O = { a: 1 }; const wm = new WeakMap<O, number>(), either = new WeakMap<O | symbol, number>(), ws = new WeakSet<O>(), fr = new FinalizationRegistry<{ n: number }>(() => {});
t("encode", () => miss<TextEncoder>().encode(arg("s", "x"))); t("decode", () => miss<TextDecoder>().decode(arg("b", new Uint8Array(1)))); t("decode nothing", () => miss<TextDecoder>().decode()); t("text", () => new TextDecoder().decode(new TextEncoder().encode("h\\u00e9")));
t("promise", () => { void new Promise<number>(miss<(r: (v: number) => void) => void>()); return 0; });
t("map", () => wm.set(miss<O>(), arg("v", 1)).get(o)); t("symbol or object", () => either.set(miss<O | symbol>(), arg("v", 1)).get(o)); t("set", () => ws.add(miss<O>()).has(o)); t("there", () => wm.set(o, 2).get(o));
t("weak ref", () => new WeakRef<O>(miss<O>())); t("deref", () => miss<WeakRef<O>>().deref()); t("register", () => { fr.register(miss<O>(), { n: arg("held", 2) }); return 0; });`),
  row("tuple or record in a loop, tested once", `type P = [number, number, number]; type R = Record<string, number>; const p: P = [1, 2, 3], up = miss<P>(), ur = miss<R>(), ks = ["a", "b", "c"];
const both = (name: string, f: (p: P) => unknown): void => { t(name, () => f(p)); t("missing " + name, () => f(up)); };
both("bound", (p) => { let s = 0; for (let i = 0; i < p.length; i++) s += p[i]!; return s; });
both("inner bound", (p) => { let s = 0; for (let k = 0; k < 2; k++) { console.log(k); for (let i = 0; i < p.length; i++) s += k ^ i; } return s; });
both("after a call", (p) => { let s = 0; for (let i = 0; arg("i", i) < p.length; i++) s++; return s; });
both("zero times", (p) => { let s = 0; for (let k = 0; k < 0; k++) s += p.length; return s; });
both("start seen", (p) => { let i = 9; try { for (i = 0; i < p.length; i++); } catch (e) { console.log(String(e)); } return i; });
both("too early", (p) => { const g = (): number => { let s = 0; for (let i = first; i < p.length; i++) s++; return s; }; if (ks.length === 3) return g(); const first = 1; return first; });
both("changed", (p) => { let s = 0; for (let i = 0; i < p.length; i++) { s++; if (i === 1) p = up; } return s; });
both("changed by a closure", (p) => { const drop = (): void => { p = up; }; let s = 0; for (let i = 0; i < p.length; i++) { s++; if (i === 1) drop(); } return s; });
both("left early", (p) => { let s = 0; out: for (let k = 0; k < 3; k++) { if (k === 1) break out; try { s += p.length; } finally { console.log("fin", k); } } return s; });
class H { p: P = [4, 5, 6]; } const held = (h: H): number => { let s = 0; for (let i = 0; i < h.p.length; i++) { s++; if (i === 1) h.p = up; } return s; }; t("field changed", () => held(new H()));
const mk = (): R => ({ a: 1, b: 2 }), each = (name: string, f: (r: R) => unknown): void => { t(name, () => f(mk())); t("missing " + name, () => f(ur)); };
each("read by a key", (r) => { let s = 0; for (const k of ks) { console.log(k); if (k !== "c") s += r[k]!; } return s; });
each("written by a key", (r) => { for (const k of ks) r[arg("k", k)] = arg("v", 1); return Object.keys(r); });
each("dropped by the key", (r) => { const o = r; for (let i = 0; i < 2; i++) r[(r = ur, "a")] = 5; return o.a; });`),
  // Variables that surely hold a value are read untested (frontend/lowering/
  // exprs/surely-there.ts). Read too early, or not checked, they throw.
  row("constant, there or read too early", `import { early, lists, reads } from "./b.ts"; type P = [number, number]; const miss1 = miss<P>(); const held: (() => unknown)[] = [];
export const p: P = [1, 2]; export const r: Record<string, P> = { x: [3, 4] }; early("after"); for (const [n, f] of reads) t(n, f);
function before(): number { const [a] = later; return a + later.length + byKey["k"]!; } t("called before", before);
class Block { static { t("static block", () => later.length); t("static block", () => { byKey["k"] = 5; return byKey["k"]; }); } } held.push(() => later.length, () => byKey["k"], before);
for (const f of held) t("closure before", f); const first = (): number => { t("own initializer", () => later.length); return 6; };
const later: P = [first(), 7]; const byKey: Record<string, number> = { k: 8 }; for (const f of held) t("closure after", f);
const local = (): void => { t("local before", use); const q: P = [1, 2]; t("local after", use); function use(): number { const [a, b] = q; return a + b + q.length; } }; local();
const checked = (q0: P): string => { const q = q0; if (q) { const [a, b] = q; return "there " + (a + b + q.length); } return "none"; }; t("checked", () => checked([1, 2]) + checked(miss1));
const unchecked = (q0: P): number => { const q = q0!; if (q || lists) { const [a] = q; return a; } return 0; }; t("not checked", () => unchecked(miss1)); t("cast", () => { const q = miss1 as P; return q.length; });
t("cleared", () => { let q: P = [1, 2]; const clear = (): void => { q = miss1; }; if (q) { clear(); const [a] = q; return a; } return 0; });`, { files: { "b.ts": `import { p, r } from "./main.ts"; export const lists = true;
export const reads: [string, () => unknown][] = [["length", () => p.length], ["pattern", () => { const [a, b] = p; return a + b; }], ["read", () => r["x"]!.length], ["write", () => { r["y"] = [5, 6]; return r["y"]; }]];
export const early = (when: string): void => { for (const [n, f] of reads) try { console.log(when, n, f()); } catch (e) { console.log(when, n, String(e)); } };
early("cycle");` } }),
  row("constant of a namespace, read before its line", `namespace N { export const use = (): unknown => q.find((x) => x > 3); try { console.log(use()); } catch (e) { console.log(String(e)); } export const q: number[] = [3, 4]; }
t("after", () => N.use());`),
  row("constant compared with a parameter named undefined", `type Q = number[]; const find = (undefined: Q | null): unknown => { const q = miss<Q>(); if (q !== undefined) return q.find((x) => x > 3); return 0; };
t("shadowed", () => find(null));`),
  row("constant read above its line under a comment", `try {
// @ts-ignore
console.log(q.find((x) => x > 3)); } catch { console.log("early"); }
const q: number[] = [3, 4]; t("after", () => q.find((x) => x > 3));`),
  // (Node's is a ReferenceError: the dead-zone checks don't follow that name.)
  row("constant read through a class expression's own name, before its line", `const K = class Inner { static s(): number { return q.length; } static r = ((): number => { try { return Inner.s(); } catch { console.log("early"); return 0; } })(); };
const q: [number, number] = [2, 3]; t("after", () => K.s());`),
  row("a tuple's length with a default that is not needed", `type P = [number, number]; const len = (p: P, c: boolean): unknown => { const q = p; return q.length ?? c; };
t("there", () => len([1, 2], true)); t("missing", () => len(miss<P>(), true));`),
];
