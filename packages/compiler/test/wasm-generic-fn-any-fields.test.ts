/* GH #870: a generic function in an `any` or `unknown` slot of a record
 * literal (a declared function, an arrow, a method) was left out of the
 * object, silently: `typeof o.a` was "undefined" and a call threw. In any
 * other `any` slot it was refused, and is.
 *
 * Such a field now takes one instance of the function, its type parameters
 * bound to the dynamic value (calls/generic-any-value.ts), in a program of
 * TypeScript files that holds every such function, or it is built as before
 * (calls/generic-lowering.ts, SEMANTICS.md S165).
 *
 * FIXED rows fail without the fix. KEPT rows built and matched Node before
 * it, most of them because they never read the field: they must stay so,
 * whatever the function's body holds. A KEPT row that compares something
 * with `typeof h.f === "function"` prints false where one is there and the
 * other missing. STOPS rows pass a value of another type than declared,
 * or have a JavaScript file and stop where they did before.
 * REFUSED rows were refused before the fix and stay so, with the same code
 * and words (GH #1009).
 *
 * The rows run without @types/node, but for those that say nodeTypes. With
 * it, a program that asserts deepStrictEqual of such a literal is built as
 * before (S165 (d)).
 *
 * Every row runs on both lanes, overlay off and on. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const C = "class C { q = 1; m() { return this.q; } }\n";
const ID = "function id<T>(x: T): T { return x; }\n";
/** The same, then a class with a field that holds a generic function. */
const FIELD = `${ID}const h: { f: any } = { f: id }; class K { a = <T,>(x: T): T => x; b = 1; }\n`;

const FIXED: Row[] = [
  { id: "GAF-01 a declared function: its type, identity, name, length, print and calls", src: `function id<T>(x: T): T { return x; }
const o: { a: any } = { a: id }; const p: { a: any } = { a: id };
console.log(typeof o.a, o.a === p.a, o.a !== p.a, o.a === o.a, o.a.name, o.a.length, o.a, o);
const z = { k: 1 }; console.log(o.a(3), o.a("s"), o.a(z) === z, o.a() === undefined);` },
  { id: "GAF-02 an arrow", src: `const o: { a: any } = { a: <T,>(x: T): T => x };
const p = o.a;
console.log(typeof o.a, o.a === p, o.a.name, o.a.length, o.a, o, o.a(3), o.a("s"));` },
  { id: "GAF-03 a method", src: `const o: { a: any } = { a<T>(x: T, y: T): T { return y; } };
const p = o.a;
console.log(typeof o.a, o.a === p, o.a.name, o.a.length, o.a, o, o.a(3, 4), o.a("s", "t"));` },
  { id: "GAF-04 function expressions, anonymous and named", src: `const o: { a: any; b: any } = { a: function <T>(x: T): T { return x; }, b: function q<T>(x: T): T { return x; } };
console.log(typeof o.a, o.a.name, o.b.name, o.a.length, o, o.a(3), o.b("s"));` },
  { id: "GAF-05 all the forms in one array", src: `function id<T>(x: T): T { return x; }
const a: { a: any } = { a: id };
const b: { a: any } = { a: <T,>(x: T): T => x };
const c: { a: any } = { a<T>(x: T): T { return x; } };
const d: { a: any } = { a: function <T>(x: T): T { return x; } };
const e: { a: any } = { a: function q<T>(x: T): T { return x; } };
for (const o of [a, b, c, d, e]) { const z = { k: 1 }; console.log(typeof o.a, o.a === o.a, o.a.name, o.a.length, o.a(3), o.a("s"), o.a(z) === z, o.a(), o.a, o); }
console.log(b.a === a.a, c.a === a.a, a.a === a.a);` },
  { id: "GAF-06 the field is a key of the object", src: `function id<T>(x: T): T { return x; }
const o: { a: any; b: number } = { a: id, b: 1 };
console.log(Object.keys(o), "a" in o, JSON.stringify(o), Object.entries(o).length);
for (const k in o) console.log(k);` },
  { id: "GAF-07 a shorthand property", src: `function id<T>(x: T): T { return x; }
const o: { id: any } = { id };
console.log(typeof o.id);` },
  { id: "GAF-08 a nested literal", src: `function id<T>(x: T): T { return x; }
const o: { p: { a: any } } = { p: { a: id } };
console.log(typeof o.p.a);` },
  { id: "GAF-09 nested literals, one two deep", src: `function id<T>(x: T): T { return x; }
const o: { n: { a: any }; k: number } = { n: { a: id }, k: 3 };
const p: { n: { a: any; z: { y: any } }; k: number } = { n: { a: id, z: { y: id } }, k: 3 };
console.log(o, p, p.n.z.y === o.n.a, p.n.a(5)); console.log(JSON.stringify(o), JSON.stringify(p));` },
  { id: "GAF-10 literals in an array", src: `function id<T>(x: T): T { return x; }
const o: { xs: { a: any }[] } = { xs: [{ a: id }, { a: id }] };
console.log(o, o.xs[0]!.a(3), o.xs[0]!.a === o.xs[1]!.a);` },
  { id: "GAF-11 a generic member two literals down, alone", src: `function id<T>(x: T): T { return x; }
const p: { n: any; k: number } = { n: { z: { y: id } }, k: 3 };
console.log(p, typeof p.n.z.y);` },
  { id: "GAF-13 an optional field", src: `function id<T>(x: T): T { return x; }
const o: { a?: any } = { a: id };
console.log(typeof o.a);` },
  { id: "GAF-15 a computed key", src: `function id<T>(x: T): T { return x; }
const k = "a"; const o: { a: any } = { [k]: id };
console.log(typeof o.a);` },
  { id: "GAF-16 a returned literal", src: `function id<T>(x: T): T { return x; }
function f(): { a: any } { return { a: id }; }
console.log(typeof f().a);` },
  { id: "GAF-17 an argument literal", src: `function id<T>(x: T): T { return x; }
function f(g: { a: any }) { return typeof g.a; }
console.log(f({ a: id }));` },
  { id: "GAF-18 Object.assign", src: `function id<T>(x: T): T { return x; }
const o: { a: any } = { a: 1 }; Object.assign(o, { a: id });
console.log(typeof o.a);` },
  { id: "GAF-31 a generic const and its alias", src: `const arrow = <T,>(x: T): T => x; const al = arrow;
const o: { a: any } = { a: arrow }; const p: { a: any } = { a: al };
console.log(o.a === p.a, o.a.name, p.a(3), o);` },
  { id: "GAF-32 a constrained parameter given something else", src: `function n<T extends { n: number }>(x: T): T { return x; }
const o: { a: any } = { a: n };
const z = { n: 1, k: 2 }; console.log(o.a(z) === z, o.a(z)); console.log(o.a(5));` },
  { id: "GAF-33 defaults and rest parameters", src: `function d<T>(x: T, y: number = 4, ...r: T[]): string { return String(x) + y + r.length + r.join(); }
const o: { a: any } = { a: d };
const p: { a: any } = { a: <T,>(...r: T[]) => r.length };
console.log(o.a.length, o.a.name); console.log(o.a(1)); console.log(o.a(1, 2, 3, "k")); console.log(p.a(1, "2", 3), p.a.length, p.a());` },
  { id: "GAF-34 a default of the type parameter", src: `function d<T>(x: T, y: T = x): T[] { return [x, y]; }
const o: { a: any } = { a: d };
console.log(o.a.length, o.a.name); console.log(o.a(1)); console.log(o.a(1, "k"));` },
  { id: "GAF-35 async functions", src: `async function d<T>(x: T): Promise<T> { await null; return x; }
const o: { a: any; b: any } = { a: d, async b<T>(x: T): Promise<T> { return x; } };
console.log(o.a.length, o.a.name, o); o.a(3).then((v: any) => console.log(v)); o.b("q").then((v: any) => console.log(v));` },
  { id: "GAF-36 several type parameters; arrays and records written through", src: `function map<T, U>(x: T[], f: (t: T) => U): U[] { return x.map(f); }
function push<T>(x: T[], v: T): void { x.push(v); }
function set<T>(x: { a: T }, v: T): void { x.a = v; }
const o: { a: any; p: any; s: any } = { a: map, p: push, s: set };
console.log(o.a([3, 4], (q: any) => q + 1)); const a: any = [1]; o.p(a, "q"); console.log(a); const r: any = { a: 1 }; o.s(r, 7); console.log(r);` },
  { id: "GAF-37 a literal inside a generic function", src: `function outer<U>(u: U) { const o: { a: any; b: any } = { a: <T,>(x: T, y: U) => [x, y, u], b: id }; return o; }
function id<T>(x: T): T { return x; }
console.log(outer(1).a(2, 3), outer("a").a("b", "c"), outer(1).b === outer("x").b);` },
  { id: "GAF-38 a recursive function, also called typed", src: `function f<T>(n: number, x: T): T { return n > 0 ? f(n - 1, x) : x; }
const o: { a: any } = { a: f }; console.log(o.a(3, "q"), f(2, 3));` },
  { id: "GAF-39 a body that calls another generic function", src: `function id<T>(x: T): T { return x; }
function two<T>(x: T): T[] { return [id(x), id<T>(x)]; }
const o: { a: any } = { a: two }; console.log(o.a(3), o.a("q"));` },
  { id: "GAF-40 a body that throws", src: `const o: { a: any } = { a<T>(x: T): T { throw new Error("no " + String(x)); } };
try { o.a(3); } catch (e) { console.log((e as Error).message); }` },
  { id: "GAF-41 a literal in a generic class that captures this", src: `class G<U> { constructor(public u: U) {} mk() { const o: { a: any; b: number } = { a: <T,>(x: T): [T, U] => [x, this.u], b: 2 }; return o; } }
const x = new G("g").mk(); console.log(x.b); console.log(x.a(1), x.a.name);` },
  { id: "GAF-42 a literal per loop turn captures its own binding", src: `for (const k of [1, 2]) { const o: { a: any } = { a: <T,>(x: T) => [k, x] }; console.log(o.a("z")); }` },
  { id: "GAF-43 as an argument record", src: `function use(o: { a: any; b?: number }) { return o.b ?? typeof o.a; }
console.log(use({ a: <T,>(x: T) => x }), use({ a<T>(x: T) { return x; }, b: 1 }));` },
  { id: "GAF-44 a function-typed parameter: one identity", src: `function map<T, U>(x: T[], f: (t: T) => U): U[] { return x.map(f); }
const o: { a: any; b: any } = { a: map, b: <T,>(f: (x: T) => T, y: T): T => f(y) };
console.log(o.a.name, o.a.length, o.a === o.a, o.b.name, o.b.length, o); console.log(o.a([3, 4], (q: any) => q + 1), o.b((z: any) => z, 3));` },
  { id: "GAF-45 class instances in and out, from literals", src: `class Box<T> { v: T; constructor(v: T) { this.v = v; } }
const o: { a: any; b: any } = { a: <T,>(x: T): Box<T> => new Box(x), b<T>(b: Box<T>): T { return b.v; } };
console.log(o.a.name, o.b.name, o); const b = o.a(3); console.log(b.v, o.b(b), b instanceof Box);` },
  { id: "GAF-47 spread and rest of the holder", src: `function id<T>(x: T): T { return x; }
const o: { a: any; b: number } = { a: id, b: 1 };
const { b } = o; const { a, ...rest } = o; console.log(b, rest, { ...o, a: 3 }, JSON.stringify({ ...o }));
const s: { a: any; b: number } = { ...o, b: 5 }; console.log(s.b);` },
  { id: "GAF-49 a record in a Map", src: `function id<T>(x: T): T { return x; }
const m = new Map<string, { a: any; b: number }>(); m.set("k", { a: id, b: 1 }); console.log(m.get("k")!.b, m.get("k")!.a(3));` },
  { id: "GAF-54 deepStrictEqual of two literals with two functions", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; }
function id2<T>(x: T): T { return x; }
try { assert.deepStrictEqual({ a: id, b: 1 }, { a: id2, b: 1 }); console.log("same"); } catch { console.log("differ"); }` },
  { id: "GAF-55 deepStrictEqual of two functions", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; }
function id2<T>(x: T): T { return x; }
assert.deepStrictEqual({ a: id, in: [{ id }] }, { a: id, in: [{ id }] }); try { assert.deepStrictEqual({ a: id, b: 1 }, { a: id2, b: 1 }); console.log("same"); } catch { console.log("differ"); }` },
  { id: "GAF-57 one function in typed and any slots", src: `function id<T>(x: T): T { return x; }
const f: (x: number) => number = id; const g: (x: number) => number = id; const h: (x: string) => string = id;
const o: { a: any } = { a: id };
console.log(f === g, o.a === f, o.a === h, (f as any) === (h as any), f(1), h("s"), o.a(4), [f].includes(g), [f].indexOf(id), Object.is(f, g));
const m = new Set<(x: number) => number>([f, g]); console.log(m.size, m.has(id), [1, 2].map(f), [1, 2].map<number>(id));` },
  { id: "GAF-58 one rest and one void function in both", src: `function id<T>(x: T, ...r: T[]): number { return r.length; } function v<T>(x: T): void { console.log(x); }
const o: { a: any; v: any } = { a: id, v }; const f: (x: number, ...r: number[]) => number = id; const f4: (x: number) => void = v;
console.log(f(1, 2, 3), o.a(1, 2), o.a === f, o.v === f4); f4(9); o.v(8);` },
  { id: "GAF-59 a class result in both", src: `class K { n = 2; } function mk<T>(x: T): K { return new K(); }
const o: { k: any } = { k: mk }; const k: (x: number) => K = mk; console.log(k(1).n, o.k(1).n, o.k.name);` },
  { id: "GAF-60 a callback argument and an any field", src: `function id<T>(x: T): T { return x; }
const o: { a: any } = { a: id }; const xs = [3, 1].map(id); function ap(f: (x: string) => string) { return f("z"); } console.log(xs, ap(id), o.a(4), [1, 2].map<number>(id).length);` },
  { id: "GAF-61 shorthand members", src: `function id<T>(x: T): T { return x; }
const o: { id: any } = { id }; console.log(o.id(3), o.id.name, o); const p: { id: any; b: number } = { id, b: 1 }; console.log(p.id("s"), p.id === o.id, p);` },
  { id: "GAF-64 a class result: an any record is the typed one", src: `class K { n = 2; } function mk<T>(x: T): K { return new K(); }
const k: (x: number) => K = mk; const o: { mk: any } = { mk }; console.log(o.mk === k, k(1).n);` },
  { id: "GAF-65 rest, default, async and void functions in both", src: `import * as assert from "node:assert";
function id<T>(x: T, ...r: T[]): number { return r.length; } function d<T>(x: T, y: T = x): T { return y; } async function w<T>(x: T): Promise<T> { return x; } function v<T>(x: T): void { console.log(x); }
const o: { a: any; d: any; w: any; v: any } = { a: id, d, w, v }; const f: (x: number, ...r: number[]) => number = id; const f2: (x: number) => number = d; const f3: (x: string) => Promise<string> = w; const f4: (x: number) => void = v;
console.log(f(1, 2, 3), o.a(1, 2), o.a === f, f2(4), o.d(5), o.d === f2, o.w === f3, o.v === f4); f4(9); o.v(8); f3("q").then((x) => { console.log(x); }); assert.strictEqual(o.a, f); assert.deepStrictEqual({ q: o.v }, { q: f4 as any });` },
  { id: "GAF-66 a generic toJSON", src: `function id<T>(x: T): T { return x; }
console.log(JSON.stringify({ a: id, toJSON<T>(k: T) { return { k, z: 5 }; } }), JSON.stringify({ o: { toJSON: <T,>(k: T): T => k }, b: 1 }));` },
  { id: "GAF-67 an index signature of any", src: `function id<T>(x: T): T { return x; }
interface Reg { [k: string]: any } const reg: Reg = { a: id, b: 1 }; console.log(reg["b"], Object.keys(reg).length, "a" in reg);` },
  { id: "GAF-68 inspect of a literal", src: `import { inspect } from "node:util";
function id<T>(x: T): T { return x; }
console.log(inspect({ b: 1, a: id }));` },
  { id: "GAF-115 for-in over the literal itself", src: `function id<T>(x: T): T { return x; }
for (const k in { a: id, c: 1 }) console.log(k);` },
  { id: "GAF-116 a nested literal beside a class instance, called", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const c = new C(); const p: { a: any } = { a: id }; const o: { b: number; n: any } = { b: 1, n: { z: id, c } }; console.log(o.n.z(7), o.n.z === p.a, o.n.c === c, o.n.c.m());` },
  { id: "GAF-118 both arms of a conditional, called", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const g = (n: number): { h: any; c: C } => n ? { h: id, c: new C() } : { h: <T,>(x: T): T[] => [x], c: new C() }; console.log(g(1).h(3), g(0).h(3), g(1).h === g(2).h, g(0).c.m());` },
  { id: "GAF-119 the operand of &&, beside an array of class instances", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const f = (b: boolean): { z: any; a: { y: any; c: C }[] } | false => b && { z: id, a: [{ y: id, c: new C() }] };
const r = f(true); console.log(r === false ? 0 : r.a[0]!.c.m(), r === false ? 0 : r.z(7), f(false));` },
  { id: "GAF-120 a default taken by ?? and ||", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
type T1 = { z: any; c: C }; const f = (u?: T1): T1 => u ?? { z: id, c: new C() }; const g = (u?: T1): T1 => u || { z: id, c: new C() }; console.log(f().z(1), g().z(2), f(g()).c.m());` },
  { id: "GAF-121 a Set<object> member read back", src: `function id<T>(x: T): T { return x; }
const s = new Set<object>(); s.add({ a: id, b: 2 }); for (const v of s) { const x: any = v; console.log(x.a(3), x.a.name, x.b); }` },
  { id: "GAF-122 a function in both kinds of slot, beside a closure over a class", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { a: any } = { a: id }; const f: (c: C) => C = id; const g: any = f; const h = (c: C): number => c.q; const x: any = h;
console.log(g === o.a, o.a === f, x === o.a, new Set<any>([o.a, f, g, x]).size);` },
  { id: "GAF-123 the message of a failed deepStrictEqual", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; }
try { assert.deepStrictEqual({ a: id, b: 1 }, { a: id, b: 2 }); } catch (e) { console.log((e as Error).message); }` },
  { id: "GAF-140 a function read beside a literal in an array another function returns", src: `${ID}${C}const w: { a: any; n: number } = { a: id, n: 1 };
const mk: () => { run: any; c: C }[] = () => [{ run: id, c: new C() }];
console.log(typeof w.a, w.a(2), typeof mk);` },
  { id: "GAF-141 the same from another module", src: `import { mk } from "./m.ts";
${ID}const w: { a: any; n: number } = { a: id, n: 1 };
console.log(typeof w.a, w.a(2), typeof mk);`, files: { "m.ts": `function id2<T>(x: T): T { return x; }
${C}export const mk: () => { run: any; c: C }[] = () => [{ run: id2, c: new C() }];
` } },
  { id: "GAF-142 a literal an immediately called function returns", src: `${ID}const o: { a: any } = (() => ({ a: id }))(); console.log(typeof o.a, o.a(7));
const p: { a: any; n: number } = (function () { if (o.a(1) > 3) return { a: 1, n: 2 }; return { a: id, n: 1 }; })(); console.log(p.a === o.a, p);` },
  { id: "GAF-143 a literal in an array an arrow returns", src: `${ID}${C}const mk: () => { run: any; c: C }[] = () => [{ run: id, c: new C() }];
const o = mk()[0]!; console.log(typeof o.run, o.run(3), o.c.m());` },
  { id: "GAF-144 print of a literal nested beside a class instance", src: `${ID}${C}console.log({ b: 1, n: { z: id, c: new C() } });` },
  { id: "GAF-160 a key a declared type's literal gives undefined is there, one it leaves out is not", src: `${ID}type T = { h: any; k?: number; z?: string };
const o: T = { k: undefined, h: id }; const n: T = { h: 1, z: undefined }; const m: T = { h: 1 };
console.log(Object.keys(o), "k" in o, "z" in o, o.h(3), o, Object.keys(n), Object.keys(m), m);` },
  { id: "GAF-164 a class with a generic field, only called", src: `import { out } from "./m.ts"; ${ID}
const handlers: { id: any } = { id }; out.level = 3;
console.log(out.time("x", () => 4), out.time("y", () => "s"), out.level, handlers.id(5), Object.keys(handlers));`, files: { "m.ts": `class Output { level = 2; time = <T,>(label: string, fn: () => T): T => { console.log(label, this.level); return fn(); }; }
export const out = new Output();
` } },
  { id: "GAF-165 the same through a parameter, an inherited member, a generic class and a private one", src: `${FIELD}class L extends K { c = 2; }
class G<U> { a = <T,>(x: T): T => x; u: U; constructor(u: U) { this.u = u; } } class P { #a = <T,>(x: T): T => x; b(): number { return this.#a(6); } }
const use = (k: K): number => k.a(k.b); console.log(use(new K()), use(new L()), new L().c, new G("u").a(3), new G("u").u, new P().b(), h.f(1)); console.log([new K()].length, new K() instanceof K);` },
  { id: "GAF-166 print of a class whose generic members are methods, or private names", src: `${ID}const h: { f: any } = { f: id }; class K { b = 1; #a = <T,>(x: T): T => x; m<T>(x: T): T { return this.#a(x); } }
const k = new K(); console.log(k, [k], k.m(3), h.f(2));` },
  { id: "GAF-187 beside a void result that is a value, read", src: `${ID}const h: { a: any } = { a: id }; const o = { x: 1 }; const g: () => void = () => o;
const v: any = g(); console.log(h.a(1), v === 3, o.x);` },
];

const KEPT: Row[] = [
  { id: "GAF-71 a generator never read", src: `function* d<T>(x: T): Generator<T> { yield x; }
const o: { a: any; b: number } = { a: d, b: 1 };
console.log(o.b);` },
  { id: "GAF-72 a library function never read", src: `const o: { a: any; b: number } = { a: structuredClone, b: 1 };
console.log(o.b, JSON.stringify(o));` },
  { id: "GAF-73 records in an array", src: `function id<T>(x: T): T { return x; }
interface P { a: any; b: number; f: (x: number) => number }
function mk(b: number): P { return { a: id, b, f: (x) => x + b }; }
const ps: P[] = [mk(1), mk(2)]; ps.push({ a: id, b: 3, f: (x) => x });
let t = 0; for (const p of ps) { t += p.f(p.b); p.b++; } console.log(t, ps.length, ps.map((p) => p.b).join());` },
  { id: "GAF-74 a record in a class", src: `function id<T>(x: T): T { return x; }
class C { constructor(private o: { a: any; b: number }) {} get b() { return this.o.b; } set(n: number) { this.o.b = n; } }
const c = new C({ a: id, b: 2 }); c.set(4); console.log(c.b);` },
  { id: "GAF-75 deepStrictEqual of two holders", src: `import { deepStrictEqual } from "node:assert";
function id<T>(x: T): T { return x; }
const o: { a: any; b: number } = { a: id, b: 1 }; const q: { a: any; b: number } = { a: id, b: 1 };
deepStrictEqual(o, q); console.log("eq");` },
  { id: "GAF-76 a union of records", src: `function id<T>(x: T): T { return x; }
type A = { t: "x"; a: any } | { t: "y"; n: number };
const xs: A[] = [{ t: "x", a: id }, { t: "y", n: 3 }]; for (const x of xs) { if (x.t === "y") console.log(x.n); else console.log(x.t); }` },
  { id: "GAF-77 freezing the holder", src: `function id<T>(x: T): T { return x; }
const o: { a: any; b: number } = { a: id, b: 1 }; const c = structuredClone({ b: o.b }); console.log(c, Object.isFrozen(Object.freeze(o)));` },
  { id: "GAF-78 a body the backend refuses", src: `function f<T extends { foo?: any; e: any }>(x: T): any { label: for (const q of [1]) { x.foo?.(3); break label; } return x.e?.["k"]?.(1, ...[2]); }
const o: { a: any; b: number } = { a: f, b: 1 }; console.log(o.b);` },
  { id: "GAF-79 a body over node:http and Proxy", src: `import * as http from "node:http";
function f<T>(x: T): any { const s = http.createServer((q, r) => { r.end(String(x)); }); s.listen(0); return new Proxy({}, {}); }
const o: { a: any; b: number } = { a: f, b: 1 }; console.log(o.b);` },
  { id: "GAF-80 a body of unsupported forms", src: `function f<T extends any[]>(x: T): any { const [a, , ...b] = x; class Q { z: T = x; } with_(x); return [a, b, new Q().z, new Intl.NumberFormat("de").format(3), new WeakRef({}), eval("1")]; }
function with_<T>(x: T): asserts x is T { }
const o: { a: any; b: number } = { a: f, b: 1 }; console.log(o.b);` },
  { id: "GAF-81 an arrow the backend refuses", src: `const o: { a: any; b: number } = { a: <T extends { foo?: any }>(x: T): any => x.foo?.(3), b: 1 }; console.log(o.b);` },
  { id: "GAF-82 a mixin", src: `function dec<T extends new (...a: any[]) => object>(c: T) { return class extends c { z = 1; }; }
const o: { a: any; b: number } = { a: dec, b: 1 }; console.log(o.b);` },
  { id: "GAF-83 an async generator", src: `const o: { a: any; b: number } = { a: async function* <T>(x: T) { yield x; }, b: 1 }; console.log(o.b);` },
  { id: "GAF-84 overloads", src: `function ov(x: number): number; function ov(x: string): string; function ov(x: any): any { return x; }
const o: { a: any } = { a: ov };
console.log(typeof o.a);` },
  { id: "GAF-85 generic overloads", src: `function g(x: string): string; function g<T>(x: T): T; function g(x: any): any { return x; }
function h<T>(x: T): T; function h<T>(x: T, y: T): T[]; function h(x: any, y?: any): any { return y === undefined ? x : [x, y]; }
const o: { a: any; b: any } = { a: g, b: h }; console.log(o.a(3), o.a.name, o.b(1, 2), o, o.b.length);` },
  { id: "GAF-86 a JavaScript generator", entry: "main.js", src: `/** @template T @param {T} x @returns {Generator<T>} */
function* gen(x) { yield x; }
/** @type {{a: any, b: number}} */
const o = { a: gen, b: 1 };
console.log(o.b); const p = { gen, q: 2 }; console.log(p.q);` },
  { id: "GAF-87 a JavaScript @template function", entry: "main.js", src: `/** @template T @param {T} x @returns {T} */
function id(x) { return x; }
/** @type {{a: any}} */
const o = { a: id };
console.log(typeof o.a);` },
  { id: "GAF-88 notDeepStrictEqual of different functions beside a Map", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; } function no<T>(x: T): T { return x; }
assert.notDeepStrictEqual({ a: id, n: 1, m: new Map([[1, 2]]) }, { a: no, n: 2, m: new Map([[1, 2]]) }); console.log("ok");` },
  { id: "GAF-89 the same, functions missing or in place", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; } function no<T>(x: T): T { return x; }
try { assert.deepStrictEqual({ a: id, n: 1, m: new Map([[1, 2]]) }, { a: no, n: 2, m: new Map([[1, 2]]) }); } catch (e) { console.log(e instanceof Error); } assert.notDeepStrictEqual({ a: id, m: new Map([[1, 2]]) }, { m: new Map([[1, 3]]) }); assert.notDeepStrictEqual([{ a: <T,>(x: T): T => x, m: new Map([[1, 2]]) }], [{ a: id, m: new Map([[1, 3]]) }]); console.log("ok");` },
  { id: "GAF-90 deepStrictEqual of one function under two names beside a Map", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; } const h = id; const k = h;
assert.deepStrictEqual({ a: id, m: new Map([[1, 2]]) }, { a: h, m: new Map([[1, 2]]) }); assert.deepStrictEqual({ a: k, m: new Map([[1, 2]]) }, { a: h, m: new Map([[1, 2]]) }); console.log("ok");` },
  { id: "GAF-91 a shorthand member never read", src: `function id<T>(x: T): T { return x; }
const s = { id, b: 1 }; console.log(s.b);` },
  { id: "GAF-92 JSON.stringify of a literal", src: `function id<T>(x: T): T { return x; }
console.log(JSON.stringify({ a: id, b: 1 }), JSON.stringify([{ a: id }, { b: 2 }]));` },
  { id: "GAF-93 JSON.stringify of nested literals", src: `function id<T>(x: T): T { return x; }
console.log(JSON.stringify({ q: { a: id, z: 1 } }, null, 1)); console.log(JSON.stringify([{ c<T>(x: T) { return x; }, d: 1 }, { d: 2 }]));` },
  { id: "GAF-94 beside a getter", src: `function id<T>(x: T): T { return x; }
const p: { b: number; a: any } = { a: id, get b() { return 3; } }; console.log(p.b);` },
  { id: "GAF-95 an optional field beside a getter", src: `function id<T>(x: T): T { return x; }
const p: { b: number; a?: any } = { a: id, get b() { return 3; } }; console.log(p.b);` },
  { id: "GAF-96 the assertions over literals", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; }
assert.deepStrictEqual({ a: id, b: 1 }, { a: id, b: 1 }); assert.notDeepStrictEqual({ a: id, b: 1 }, { a: id, b: 2 }); assert.ok({ a: id }); console.log(1);` },
  { id: "GAF-97 deepStrictEqual with a typed holder", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; }
const o = { a: id, b: 1 }; assert.deepStrictEqual({ a: id, b: 1 }, o); console.log("ok");` },
  { id: "GAF-98 deepStrictEqual with nested holders", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; }
const o = { a: id, b: 1 }; assert.deepStrictEqual({ a: id, b: 1 }, o); assert.deepStrictEqual({ q: o, z: id }, { q: { a: id, b: 1 }, z: id }); assert.deepStrictEqual([o], [o]); console.log("ok");` },
  { id: "GAF-99 deepStrictEqual beside a Map", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; }
const m = new Map<number, number>(); const f = (x: { a: any; b: number }) => { assert.deepStrictEqual(x, { a: id, b: 1 }); }; f({ a: id, b: 1 }); assert.deepStrictEqual({ m, a: id }, { m, a: id }); console.log("ok");` },
  { id: "GAF-100 Object.keys around a nested literal", src: `function id<T>(x: T): T { return x; }
console.log(Object.keys({ b: 1, c: { a: id } }), Object.assign({}, { a: id, b: 1 }).b, Object.freeze({ a: id, b: 3 }).b); console.error({ b: 1 });` },
  { id: "GAF-101 an emitted payload", src: `import { EventEmitter } from "node:events";
function id<T>(x: T): T { return x; }
const e = new EventEmitter(); e.on("x", (o: { b: number }) => console.log(o.b)); e.emit("x", { a: id, b: 1 });` },
  { id: "GAF-102 util.format %j", src: `import { format } from "node:util";
function id<T>(x: T): T { return x; }
console.log(format("%j", { a: id, b: 1 }), format("%d", 3));` },
  { id: "GAF-103 %j of a computed key", src: `function id<T>(x: T): T { return x; }
const k = "zz"; console.log("%j", { [k]: 1, a: id });` },
  { id: "GAF-104 Object.is, a computed key and a spread", src: `function id<T>(x: T): T { return x; }
const k = "zz"; const w = { h: 1, i: "s" }; let n = 0; const o = { [k]: 1, a: id, ...w, n: n++, f() { return 1; } }; console.log(n, Object.is({ a: id }, 1), JSON.stringify({ [k]: 1, a: id, ...w }));` },
  { id: "GAF-105 Object.assign", src: `function id<T>(x: T): T { return x; }
const o: any = {}; Object.defineProperty(o, "x", { value: 3, enumerable: true }); console.log(o.x); const w = Object.assign({ z: 1 }, { a: id, b: 1 }, { c: { a: id, n: 2 } }); console.log(w.b, w.c.n, JSON.stringify(w));` },
  { id: "GAF-106 array methods over literals", src: `function id<T>(x: T): T { return x; }
const c = structuredClone({ b: 1, d: { e: 2 } }); console.log(c.d.e); const xs = [{ a: id, b: 1 }]; xs.push({ a: id, b: 2 }); console.log(xs.length, xs.at(-1)!.b, xs.includes({ a: id, b: 1 }), xs.indexOf({ a: id, b: 2 }));` },
  { id: "GAF-107 a table asserted to a record type", src: `type H = { run: any; name: string }; const table = { a: { run<T>(x: T) { return x; }, name: "A" }, b: { run: <T extends string>(x: T) => x.length, name: "B" } } as Record<string, H>; for (const k of Object.keys(table)) console.log(table[k]!.name); console.log(JSON.stringify(table));` },
  { id: "GAF-124 closures of one factory beside a function in both kinds of slot", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { a: any; b: number } = { a: id, b: 1 }; const f: (n: number) => number = id;
const mk = () => (c: C): number => c.q; const x: any = mk(); const y: any = mk();
console.log(o.b, f(2), x === y, x === x);` },
  { id: "GAF-125 such closures as Set members and Map keys", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { a: any; b: number } = { a: id, b: 1 }; const f: (n: number) => number = id;
const mk = () => (c: C): number => c.q; const x: any = mk(); const y: any = mk();
const s = new Set<any>([x, y, x]); const m = new Map<any, number>([[x, 1], [y, 2]]); console.log(o.b, f(2), s.size, m.get(x), m.get(y));` },
  { id: "GAF-126 properties set on such closures", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { a: any; b: number } = { a: id, b: 1 }; const f: (n: number) => number = id;
const mk = () => (c: C): number => c.q; const x: any = mk(); const y: any = mk();
x.tag = 1; console.log(o.b, f(2), x.tag, y.tag);` },
  { id: "GAF-127 notDeepStrictEqual of such closures", src: `import * as assert from "node:assert";
function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { a: any; b: number } = { a: id, b: 1 }; const f: (n: number) => number = id;
const mk = () => (c: C): number => c.q; const x: any = mk(); const y: any = mk();
assert.notDeepStrictEqual([x], [y]); console.log(o.b, f(2));` },
  { id: "GAF-128 a nested literal with a class instance", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { b: number; n: any } = { b: 1, n: { z: id, c: new C() } }; console.log(o.b, o.n.c.m());` },
  { id: "GAF-129 a nested literal with a class instance, never read", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { b: number; n: any } = { b: 1, n: { z: id, c: new C() } }; console.log(o.b);` },
  { id: "GAF-130 a nested literal with a class instance in an array", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { b: number; n: any } = { b: 1, n: [{ z: id, c: new C() }] }; console.log(o.b, o.n[0].c.m());` },
  { id: "GAF-131 a nested literal with a callback over a class", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { b: number; n: any } = { b: 1, n: { z: id, f: (c: C): number => c.q } }; console.log(o.b, o.n.f(new C()));` },
  { id: "GAF-132 a nested slot that is fully typed", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { n: { z: any; c: C }; k: number } = { n: { z: id, c: new C() }, k: 2 }; console.log(o.n.c.m(), o.k);` },
  { id: "GAF-133 a table of literals with a factory of a class", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const t: Record<string, { a: any; mk: () => C }> = { p: { a: id, mk: () => new C() } }; console.log(t["p"]!.mk().m());` },
  { id: "GAF-134 one arm of a conditional result", src: `function id<T>(x: T): T { return x; }
const g = (n: number): { h: any; c: number } => n ? { h: id, c: 1 } : { h: null, c: 2 }; console.log(g(1).c, g(0).c);` },
  { id: "GAF-135 one arm of a conditional result, beside a class instance", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const g = (n: number): { h: any; c: C } => n ? { h: id, c: new C() } : { h: 1, c: new C() }; console.log(g(1).c.m(), g(0).c.m());` },
  { id: "GAF-136 a conditional over a union", src: `function id<T>(x: T): T { return x; }
type R = { h: any; c?: number } | string; const f = (b: boolean): R => b ? { h: id, c: 2 } : "s"; const r = f(true); console.log(typeof r === "string" ? r : r.c);` },
  { id: "GAF-137 Set<object> and WeakSet members", src: `function id<T>(x: T): T { return x; }
const s = new Set<object>(); s.add({ a: id, b: 2 }); s.add({ a: id, b: 2 }); const w = new WeakSet<object>(); w.add({ a: <T,>(x: T): T => x }); console.log(s.size);` },
  { id: "GAF-138 Map<object> and WeakMap keys", src: `function id<T>(x: T): T { return x; }
const m = new Map<object, string>(); m.set({ a: id, b: 2 }, "v"); const w = new WeakMap<object, number>(); w.set({ a: id }, 1); console.log(m.size, [...m.values()]);` },
  { id: "GAF-139 a literal an immediately called function returns", src: `function id<T>(x: T): T { return x; }
class C { q = 1; m() { return this.q; } }
const o: { z: any; c: C } = (() => ({ z: id, c: new C() }))(); console.log(o.c.m());` },
  { id: "GAF-147 a guarded call of a function with no dynamic instance", src: `function g<T>(x: T): Map<string, T> { return new Map([["a", x]]); }
const o: { a: any; b: number } = { a: g, b: 1 }; if (o.a) o.a(1); console.log(o.b);` },
  { id: "GAF-148 a call of it in a try", src: `const o: { a: any } = { *a<T>(x: T): Generator<T> { throw new Error("no"); } };
try { for (const v of o.a(1)) console.log(v); } catch { console.log("caught"); }` },
  { id: "GAF-149 one function in two literals, one of them spread", src: `${ID}const s = { a: id }; const p: { a: any } = { ...s }; const q: { a: any } = { a: id }; console.log(p.a === q.a);` },
  { id: "GAF-150 a method that reads arguments", src: `function use(o: { a: any; b: number }) { return o.b; }
console.log(use({ a<T>(x: T) { return arguments.length; }, b: 1 }));` },
  { id: "GAF-151 deepStrictEqual of the same function beside a Map", src: `import * as assert from "node:assert";
${ID}const m = new Map<number, number>([[1, 2]]);
assert.deepStrictEqual({ a: id, m, in: [{ id }] }, { a: id, m, in: [{ id }] }); console.log("same");` },
  { id: "GAF-152 JSON text of an assigned literal", src: `${ID}console.log(JSON.stringify(Object.assign({}, { a: id, q: 1 })));` },
  { id: "GAF-153 literals with functions that do not lower, unread", src: `const o: { a: any; b: number } = { a: <T, K extends keyof T>(x: T, k: K): T[K] => x[k], b: 1 };
const p: { a: any; b: number } = { a: structuredClone, b: 2 }; console.log(o.b, p.b, JSON.stringify(o));` },
  { id: "GAF-161 the same in a conditional's arm", src: `${ID}type T = { h: any; k: number | undefined };
function f(b: boolean): T { return b ? { h: id, k: undefined } : { h: null, k: 2 }; }
console.log(Object.keys(f(true)).includes("k"), "k" in f(true), f(false).k);` },
  { id: "GAF-183 a guarded call of a function one of whose parameters takes no dynamic value", src: `class K { q = 1; } function f<T>(x: T, k: K, m: Map<K, K>): T { return x; }
const o: { a: any; b: number } = { a: f, b: 1 }; console.log(o.b); if (o.a) o.a(1, new K());` },
  { id: "GAF-154 a literal printed at its own type: both functions are missing, as before", src: `import { inspect } from "node:util";
${FIELD}const s = { a: id, n: 1 }; console.log(inspect(s).includes("a:") === (typeof h.f === "function"));` },
  { id: "GAF-156 the same, exported and printed by another module", src: `import { s } from "./m.ts"; import { inspect } from "node:util";
${FIELD}console.log(inspect(s).includes("a:") === (typeof h.f === "function"));`, files: { "m.ts": `${ID}export const s = { a: id, n: 1 };
` } },
  { id: "GAF-167 an instance printed without its generic field", src: `import { inspect } from "node:util";
${FIELD}console.log(inspect(new K()).includes("a:") === (typeof h.f === "function"));` },
  { id: "GAF-171 an inherited one, in a subclass's print", src: `import { inspect } from "node:util";
${FIELD}class L extends K { c = 2; } console.log(inspect(new L()).includes("a:") === (typeof h.f === "function"));` },
  { id: "GAF-179 an instance's keys, listed through an any", src: `${FIELD}const v: any = new K(); console.log(Object.keys(v).includes("a") === (typeof h.f === "function"));` },
  { id: "GAF-180 a subclass's, listed through its base", src: `${ID}const h: { f: any } = { f: id }; class B { b = 1; } class K extends B { a = <T,>(x: T): T => x; } const k: B = new K(); const v: any = k; console.log(Object.keys(v).includes("a") === (typeof h.f === "function"));` },
  { id: "GAF-181 the rest of an instance", src: `${FIELD}const { b, ...rest } = new K(); console.log(b, Object.keys(rest).includes("a") === (typeof h.f === "function"));` },
  { id: "GAF-182 an instance copied into a record, whose keys are listed", src: `${FIELD}const r: { b: number } = new K(); console.log(Object.keys(r).includes("a") === (typeof h.f === "function"));` },
  { id: "GAF-184 what Object.assign answers, at a type that names the function", src: `${ID}const h: { f: any } = { f: id }; const w = Object.assign({ b: 1 }, { a: id }); console.log(Object.keys(w).includes("a") === (typeof h.f === "function"));` },
  { id: "GAF-185 util.inspect of a generic function with members of its own", src: `import { inspect } from "node:util"; ${ID}function g<T>(x: T): T { return x; } g.b = 1; const h: { f: any } = { f: id }; console.log(inspect(g).includes("b: 1") === (typeof h.f === "function"));` },
  { id: "GAF-186 no generic function, a void result read", src: `let n = 0; const f: any = 1; const g: () => void = () => { n++; }; const v: any = g(); console.log(v, n, typeof f);` },
  // Both instances of f stop at one place, its parameter (S129): the stops
  // of the two lowerings are the same, and only f's missing instance tells.
  { id: "GAF-216 a parameter of a type only @types/node has, in a function a typed slot holds too", nodeTypes: true, src: `import type { SQLInputValue } from "node:sqlite";
${ID}function f<T>(x: T, h: SQLInputValue): T { return x; } function other(): void { const g: (x: number, h: string) => number = f; console.log(g(1, "s")); }
function show(o: { a: any; k: number }): void { console.log("shown", o.k); }
console.log("a"); show({ a: f, k: 3 }); console.log("b"); if (process.argv.length > 90) other();` },
  { id: "GAF-217 the same in a variable", nodeTypes: true, src: `import type { SQLInputValue } from "node:sqlite";
${ID}function f<T>(x: T, h: SQLInputValue): T { return x; } function other(): void { const g: (x: number, h: string) => number = f; console.log(g(1, "s")); }
const o: { a: any; k: number } = { a: f, k: 3 }; console.log(o.k); if (process.argv.length > 90) other();` },
];

/** The refusal of a JavaScript statement is a stop where it runs. */
const UNPINNED_STOP = /generic functions as values without a pinned concrete signature/;

const STOPS: Row[] = [
  { id: "GAF-114 a constrained read of another type", fence: { text: /expected number, got string/, stdout: "3\n" }, src: `function n<T extends { n: number }>(x: T): number { return x.n; }
const o: { a: any } = { a: n };
console.log(o.a({ n: 3 })); console.log(o.a({ n: "s" }));` },
  { id: "GAF-162 a guarded call with a wrongly typed argument, which matched Node while the function was missing", fence: { text: /expected number at \$\[1\], got string \[SC1100\]/, stdout: "1\n" }, src: `function f<T>(x: T, k: number): T { return x; }
const o: { a: any } = { a: f }; console.log(1);
if (o.a) o.a(1, "s");` },
  { id: "GAF-163 the same call of a function that is not generic stops with the same words, as it did before", fence: { text: /expected number at \$\[1\], got string \[SC1100\]/, stdout: "1\n" }, src: `function f(x: any, k: number): any { return x; }
const o: { a: any } = { a: f }; console.log(1);
if (o.a) o.a(1, "s");` },
  { id: "GAF-158 JavaScript: a comparison with the function, beside a literal that holds it", entry: "main.js", fence: { text: UNPINNED_STOP, stdout: "" }, src: `/** @template T @param {T} x @returns {T} */
function id(x) { return x; }
/** @type {{a: any}} */
const o = { a: id };
console.log(typeof o.a, o.a(3)); console.log(o.a === id);` },
  { id: "GAF-209 JavaScript: a call of the field stops as before", entry: "main.js", fence: { text: UNPINNED_STOP, stdout: "function\n" }, src: `/** @template T @param {T} x @returns {T} */
function id(x) { return x; }
/** @type {{a: any}} */
const o = { a: id };
console.log(typeof o.a); console.log(o.a(3));` },
  { id: "GAF-210 JavaScript: one beside a void result", entry: "main.js", fence: { text: UNPINNED_STOP, stdout: "" }, src: `/** @template T @param {T} x @returns {T} */
function id(x) { return x; }
const ob = { x: 1 };
/** @type {() => void} */
const g = () => ob;
/** @type {{a: any}} */
const o = { a: id };
console.log(o.a(1));
/** @type {any} */
const v = g();
console.log(v);` },
  { id: "GAF-211 JavaScript: a variable that holds the function, beside a void result", entry: "main.js", fence: { text: UNPINNED_STOP, stdout: "" }, src: `/** @template T @param {T} x @returns {T} */
function id(x) { return x; }
const ob = { x: 1 };
/** @type {() => void} */
const g = () => ob;
/** @type {any} */
const f = id;
/** @type {any} */
const v = g();
console.log(f(1), v);` },
  { id: "GAF-212 JavaScript: an argument, a function with a Map parameter, beside a void result", entry: "main.js", fence: { text: UNPINNED_STOP, stdout: "" }, src: `/** @template T @param {T} x @param {Map<string, number>} m @returns {T} */
function id(x, m) { return x; }
const ob = { x: 1 };
/** @type {() => void} */
const g = () => ob;
/** @param {any} h @returns {string} */
function take(h) { return typeof h; }
console.log(take(id));
/** @type {any} */
const v = g();
console.log(v);` },
  { id: "GAF-213 JavaScript: the same with a Promise parameter", entry: "main.js", fence: { text: UNPINNED_STOP, stdout: "" }, src: `/** @template T @param {T} x @param {Promise<number>} m @returns {T} */
function id(x, m) { return x; }
const ob = { x: 1 };
/** @type {() => void} */
const g = () => ob;
/** @param {any} h @returns {string} */
function take(h) { return typeof h; }
console.log(take(id));
/** @type {any} */
const v = g();
console.log(v);` },
  { id: "GAF-214 JavaScript: the same with a Map result", entry: "main.js", fence: { text: UNPINNED_STOP, stdout: "" }, src: `/** @template T @param {T} x @returns {Map<string, number>} */
function id(x) { return new Map(); }
const ob = { x: 1 };
/** @type {() => void} */
const g = () => ob;
/** @param {any} h @returns {string} */
function take(h) { return typeof h; }
console.log(take(id));
/** @type {any} */
const v = g();
console.log(v);` },
  { id: "GAF-215 TypeScript that imports such a JavaScript module", fence: { text: UNPINNED_STOP, stdout: "" }, src: `import "./m.js"; ${ID}const o: { a: any } = { a: id }; console.log(typeof o.a);`, files: { "m.js": `/** @template T @param {T} x @param {Map<string, number>} m @returns {T} */
function id(x, m) { return x; }
const ob = { x: 1 };
/** @type {() => void} */
const g = () => ob;
/** @param {any} h @returns {string} */
function take(h) { return typeof h; }
console.log(take(id));
/** @type {any} */
const v = g();
console.log(v);
` } },
];

/** What develop says of a generic function in an `any` slot. */
const UNPINNED = /^generic functions as values without a pinned concrete signature \(annotate the destination/;
const refused = (id: string, src: string, says = UNPINNED): Row => ({ id, refuses: /^SC1090( SC1090)*$/, refusesWith: says, src: `${ID}${src}` });
/** A void result that is a value in Node and undefined here (GH #686), read
 * beside such a slot. */
const besideVoid = (id: string, src: string): Row =>
  refused(id, `const gf: any = id;\nconst o = { x: 1 }; const g: () => void = () => o;\n${src}\nconsole.log(typeof gf);`);

const REFUSED: Row[] = [
  refused("GAF-190 a binding", `const f: any = id; console.log(f(1));`),
  refused("GAF-191 an arrow in a binding", `const f: any = <T,>(x: T): T => x; console.log(f(1), id(2));`),
  refused("GAF-192 an unknown field", `const o: { a: unknown } = { a: id }; console.log(typeof o.a);`),
  refused("GAF-193 a literal in an any binding", `const o: any = { a: id }; console.log(o.a(1));`),
  refused("GAF-194 an array element", `const o: any[] = [id]; console.log(typeof o[0]);`),
  refused("GAF-195 a class field", `class C { a: any = id; } console.log(typeof new C().a);`),
  refused("GAF-196 a function result", `function f(): any { return id; } console.log(typeof f());`),
  refused("GAF-197 an argument", `function f(g: any) { return typeof g; } console.log(f(id));`),
  refused("GAF-198 an assignment to a field", `const o: { a: any } = { a: 1 }; o.a = id; console.log(typeof o.a);`),
  refused("GAF-199 a comparison with an any", `const o: { a: any } = { a: id }; console.log(o.a === id);`),
  refused("GAF-200 a generic static method", `class C { static m<T>(x: T): T { return x; } } const o: { a: any } = { a: C.m }; console.log(typeof o.a, id(1));`, /^generic-function-valued properties with computed initializers \('a' has no record slot/),
  besideVoid("GAF-201 a void result in a template literal", `console.log(\`v=\${g()}\`);`),
  besideVoid("GAF-202 one that was awaited", `async function h(): Promise<void> { return g(); } async function main(): Promise<void> { console.log(\`v=\${await h()}\`); } main();`),
  besideVoid("GAF-203 one of a method", `class K { n = 1; m(): void { return o as any; } } console.log(\`v=\${new K().m()}\`);`),
  besideVoid("GAF-204 a void function passed to a dynamic function through a type", `const r: (cb: () => void) => any = ((cb: any) => cb()) as any; const v = r(g); console.log(v);`),
  besideVoid("GAF-205 one passed to a generic function through an any", `function run<T>(cb: () => T): T { return cb(); } const d: any = run; const r: (cb: () => void) => any = d; console.log(r(g));`),
  besideVoid("GAF-206 an error with a void method in an any", `class E extends Error { m(): void { return o as any; } }
const d: any = new E("a"); console.log(d.m());`),
  besideVoid("GAF-207 one thrown", `class E extends Error { m(): void { return o as any; } }
try { throw new E("a"); } catch (e: any) { console.log(e.m()); }`),
  besideVoid("GAF-208 one a promise rejects with", `class E extends Error { m(): void { return o as any; } }
Promise.reject(new E("a")).catch((e: any) => { console.log(e.m()); });`),
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    describe(`GH #870 generic functions in any slots: ${backend}${overlay ? ", overlay" : ""}`, () => {
      for (const row of [...FIXED, ...KEPT, ...STOPS, ...REFUSED]) {
        test.concurrent(row.id, () => check(overlay ? { ...row, narrowingOverlay: true } : row, backend), 240_000);
      }
    });
  }
}
