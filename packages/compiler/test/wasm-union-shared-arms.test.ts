/* One object under two arms of a union (GH #1025; SEMANTICS.md S164;
 * src/ir/tuple-pairs.ts sharedArms, backend/wasm/unions.ts eq): a tuple and
 * the array it is, two tuple types over one array, a class and one below it.
 * Compared, they are one, everywhere a union is compared or is a key; copies
 * are not. Every row runs on both WasmGC lanes against Node. SECOND are
 * programs refused with their tuples as copies, which a second lowering
 * builds (frontend/lowering/tuple-arms.ts). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** A tuple and its array: the programs GH #1025 was found with. */
const FOUND: Record<string, string> = {
  "s-dir": `const t: [number, number] = [1, 2];
const s = new Set<number[] | [number, number] | string>();
const a: number[] = t;
s.add(t);
a.push(4);
s.add(a);
console.log(s.size, s.has(t), s.has(a));`,
  "s-dirmap": `const t: [number, number] = [1, 2];
const s = new Map<number[] | [number, number] | string, number>();
const a: number[] = t;
s.set(t, 1);
a.push(4);
s.set(a, 2);
console.log(s.size, s.get(t), s.get(a));`,
  "s-dirincl": `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(4);
const l: (number[] | [number, number] | string)[] = [t];
console.log(l.includes(a), l.indexOf(a), l.includes(t));`,
  "s-dirhas": `const t: [number, number] = [1, 2];
const s = new Set<number[] | [number, number] | string>();
const a: number[] = t;
s.add(t);
a.push(4);
console.log(s.has(a), s.delete(a), s.size);`,
  "s-new": `const t: [number, number] = [1, 2];
const s = new Set<number[] | [number, number] | string>();
const a: number[] | string = t;
s.add(t);
if (typeof a !== "string") { a.push(4);
s.add(a); } console.log(s.size, s.has(t), s.has(a));`,
  "s-newmap": `const t: [number, number] = [1, 2];
const s = new Map<number[] | [number, number] | string, number>();
const a: number[] | string = t;
s.set(t, 1);
if (typeof a !== "string") a.push(4);
s.set(a, 2);
console.log(s.size, s.get(t), s.get(a));`,
  "s-newincl": `const t: [number, number] = [1, 2];
const a: number[] | string = t;
if (typeof a !== "string") a.push(4);
const l: (number[] | [number, number] | string)[] = [t];
console.log(l.includes(a), l.indexOf(a), l.includes(t));`,
  "s-newopt": `const l0: ([number, number] | undefined)[] = [[1, 2], undefined];
const d: number[] = [];
const seen = new Set<number[] | [number, number]>();
for (const x of l0) { const r: number[] = x ?? d; seen.add(r);
if (x) seen.add(x); r.push(1); } console.log(seen.size);`,
  "w-set": `const t: [number, number] = [1, 2];
const s = new Set<number[] | [number, number]>();
const a: number[] = t;
s.add(t);
s.add(a);
console.log(s.size, s.has(t), s.has(a));`,
  "w-setfn": `const s = new Set<number[] | [number, number]>();
const f = (a: number[]): void => { s.add(a); };
const t: [number, number] = [1, 2];
s.add(t); f(t);
console.log(s.size);`,
  "w-setfnhas": `const s = new Set<number[] | [number, number]>();
const f = (a: number[]): boolean => s.has(a);
const t: [number, number] = [1, 2];
s.add(t);
console.log(f(t), f([1, 2]));`,
  "w-map": `const m = new Map<number[] | [number, number], string>();
const get = (a: number[]): string | undefined => m.get(a);
const t: [number, number] = [1, 2];
m.set(t, "x");
console.log(get(t));`,
  "w-literal": `const t: [number, number] = [1, 2];
const a: number[] = t;
const s = new Set<number[] | [number, number]>([t, a]);
console.log(s.size);`,
  "w-arrset": `const t: [number, number] = [1, 2];
const s = new Set<number[]>();
s.add(t);
s.add(t);
const a: number[] = t;
s.add(a);
console.log(s.size, s.has(t), s.has(a));`,
  "w-onlytuple": `const t: [number, number] = [1, 2];
const s = new Set<number[] | [number, number]>();
s.add(t);
s.add(t);
const sum = (a: number[]): number => a.reduce((p, q) => p + q, 0);
console.log(s.size, s.has(t), sum(t));`,
  "w-onlyarr": `const t: [number, number] = [1, 2];
const a: number[] = t;
const s = new Set<number[] | [number, number]>();
s.add(a);
s.add(a);
console.log(s.size, s.has(a), t.length);`,
  "w-eq": `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: number[] | [number, number] = t;
const v: number[] | [number, number] = a;
console.log(u === v, u === a);`,
  "w-neq": `const t: [number, number] = [1, 2];
const o: [number, number] = [1, 2];
const a: number[] = t;
const s = new Set<number[] | [number, number]>();
s.add(o);
s.add(a);
console.log(s.size, s.has(t), s.has(o));`,
  "e-fn": `type U = number[] | [number, number];
const same = (x: U, y: U): boolean => x === y;
const t: [number, number] = [1, 2];
const a: number[] = t;
console.log(same(t, a), same(t, t), same(a, a));`,
  "e-direct": `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: number[] | [number, number] = t;
console.log(u === a, u === t);`,
  "e-dyn": `const same = (x: unknown, y: unknown): boolean => x === y;
const t: [number, number] = [1, 2];
const a: number[] = t;
console.log(same(t, a));`,
  "e-find": `type U = number[] | [number, number];
const l: U[] = [];
const t: [number, number] = [1, 2];
const a: number[] = t;
l.push(t);
console.log(l.findIndex((x) => x === a), l.filter((x) => x !== a).length);`,
};

/** A tuple and its array, in each place that compares. */
const PLACES: Record<string, string> = {
  "sweq": `type U = number[] | [number, number] | string;
const t: [number, number] = [1, 2];
const a: number[] = t;
const f = (u: U, v: U): number => { switch (u) { case v: return 1; default: return 0; } };
console.log(f(t, a), f(a, t), f([1, 2], a), Object.is(t as U, a as U));`,
  "setops": `type U = number[] | [number, number] | string;
const t: [number, number] = [1, 2];
const a: number[] = t;
const s1 = new Set<U>([t, "x"]), s2 = new Set<U>([a]);
console.log(s1.union(s2).size, s1.intersection(s2).size, s1.difference(s2).size, s1.symmetricDifference(s2).size, s2.isSubsetOf(s1), s1.isSupersetOf(s2), s1.isDisjointFrom(s2));`,
  "groupby": `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const g = Map.groupBy([1, 2, 3], (i): U => (i === 1 ? t : i === 2 ? a : [1, 2]));
console.log(g.size, g.get(a), g.get(t));`,
  "defprop-idx": `const t: [number, number] = [1, 2];
const a: number[] = t;
const o: { [k: string]: number[] | [number, number] } = {}; Object.defineProperty(o, "k", { value: t });
try { Object.defineProperty(o, "k", { value: a });
console.log("ok"); } catch { console.log("threw"); } try { Object.defineProperty(o, "k", { value: [1, 2] });
console.log("ok"); } catch { console.log("threw"); }`,
  "weak": `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const w = new WeakMap<U, number>();
w.set(t, 1);
const s = new WeakSet<U>();
s.add(t);
console.log(w.get(a), w.has(a), s.has(a), s.delete(a), s.has(t));`,
  "strict-two": `type U = string[] | [string, string];
const t: [string, string] = ["a", "b"];
const a: string[] = t;
const l: U[] = [a];
const o = { u: t as U };
console.log(l.indexOf(o.u), l.includes(o.u), l[0] === o.u, l[0] !== o.u);`,
  "boolpack": `type U = boolean[] | [boolean, boolean];
const t: [boolean, boolean] = [true, false];
const a: boolean[] = t;
const s = new Set<U>([t]);
a.push(true);
console.log(s.has(a), s.has(t), new Set<U>([a, t]).size);`,
  "gen": `type U = number[] | [number, number] | undefined;
const t: [number, number] = [1, 2];
const a: number[] = t;
function* g(): Generator<U> { yield t; yield a; }
const s = new Set<U>();
const eq = (x: U, y: U): boolean => x === y;
let last: U = undefined;
for (const x of g()) { console.log(eq(last, x)); last = x;
s.add(x); } console.log(s.size);`,
  "async": `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const main = async (): Promise<void> => { const p = async (k: boolean): Promise<U> => (k ? t : a);
const [x, y] = await Promise.all([p(true), p(false)]);
console.log(x === y, await Promise.race([p(true)]) === y); };
main();`,
  "as-ok": `import assert from "node:assert";
type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const f = (x: U, y: U): string => { try { assert.ok(x === y); assert(Object.is(x, y)); return "same"; } catch { return "differ"; } };
console.log(f(t, a), f(t, [1, 2]));`,
  "as-dyn": `import * as assert from "node:assert";
type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const u: U = t;
const v: U = a;
const f = (x: unknown, y: unknown): string => { try { assert.strictEqual(x, y); return "same"; } catch { return "differ"; } };
const g = (x: unknown, y: unknown): string => { try { assert.notStrictEqual(x, y); return "differ"; } catch { return "same"; } };
console.log(f(u, v), g(u, v));`,
  "two-lengths": `type U = readonly number[] | [number, number] | [number, number, number];
const t: [number, number] = [1, 2];
const q: [number, number, number] = [1, 2, 3];
const a: number[] = t;
const b: number[] = q;
const eq = (x: U, y: U): boolean => x === y;
console.log(eq(t, a), eq(q, b), eq(t, q), eq(a, b), eq(q, a), new Set<U>([t, q, a, b]).size);`,
  "units": `type U = string[] | [string, string] | null | undefined;
const t: [string, string] = ["a", "b"];
const a: string[] = t;
const eq = (x: U, y: U): boolean => x === y;
console.log(eq(t, a), eq(null, undefined), eq(t, null), eq(undefined, undefined), eq(a, t));`,
};

/** The hash is the object's: it changes after it became a key, or before. */
const CHANGED: Record<string, string> = {
  "after": `type U = number[] | [number, number] | string;
const t: [number, number] = [1, 2];
const a: number[] = t;
const m = new Map<U, string>([[t, "t"]]);
for (let i = 0; i < 40; i++) m.set([i], "x" + i);
a.push(3);
console.log(m.get(a), m.has(t), m.size);
a.length = 0;
console.log(m.get(a), m.get(t));
m.delete(a);
console.log(m.size, m.has(t));
a.push(9);
m.set(a, "again");
console.log(m.get(t), a);`,
  "before": `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const s = new Set<U>();
s.add(t);
t[1] = 7;
const a: number[] = t;
a.reverse();
console.log(s.has(a), s.size, [...s][0] === a);`,
  "class": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D | number;
const d = new D();
const b: B = d;
const m = new Map<U, string>([[b, "b"]]);
for (let i = 0; i < 40; i++) m.set(new D(), "x");
d.x = 9;
d.y = 8;
console.log(m.get(d), m.has(b), m.size, m.delete(d), m.has(b), m.size);`,
  "error": `class A extends Error { a = 1; }
class C extends A { c = 2; }
type U = Error | A | C;
const c = new C("c");
const a: A = c;
const e: Error = c;
const s = new Set<U>([e]);
c.message = "changed";
console.log(s.has(c), s.has(a), s.size, s.delete(a), s.size);
const m = new Map<U, string>();
m.set(a, "a");
m.set(e, "e");
m.set(c, "c");
console.log(m.size, m.get(a), [...m.keys()][0] === c);`,
};

/** Unions inside unions, and two different unions compared. */
const UNIONS: Record<string, string> = {
  "nested-arr": `type I = number[] | [number, number];
type U = I | string | undefined;
const t: [number, number] = [1, 2];
const a: number[] = t;
const i: I = t;
const j: I = a;
const x: U = i;
const y: U = j;
const s = new Set<U>([i, j, undefined]);
const l: U[] = [x];
console.log(s.size, l.includes(j), l.indexOf(a), Object.is(x, y));`,
  "nested-list": `type I = number[] | [number, number];
type O = I[] | [I, I];
const t: [number, number] = [1, 2];
const a: number[] = t;
const p: [I, I] = [t, a];
const l: I[] = p;
const ll: O[] = [l];
const o: O = p;
const eq = (x: O, y: O): boolean => x === y;
console.log(eq(l, p), ll.includes(o), ll.indexOf(o), new Set<O>([l, p]).size, p[0] === p[1], l[0] === p[1]);`,
  "nested-tupofun": `type I = number | string;
type U = I[] | [I, I] | null;
const t: [I, I] = [1, "a"];
const a: I[] = t;
const s = new Set<U>([t]);
const eq = (x: U, y: U): boolean => x === y;
const b: I[] = [1, "a"];
console.log(eq(a, t), eq(b, t));
a.push("z");
s.add(a);
console.log(s.size, s.has(b));`,
  "nested-map": `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const m = new Map<U, Map<U, string>>();
m.set(t, new Map<U, string>([[a, "in"]]));
a.push(3);
console.log(m.get(a)?.get(t), m.get(t)?.size);`,
  "diff-cls": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | string;
type V = D | number | undefined;
const d = new D();
const b: B = d;
const f = (x: U, y: V): boolean => x === y;
const g = (x: U, y: V): boolean => x !== y;
console.log(f(b, d), f(d, d), g(b, d), f("a", 1), f(new B(), d));`,
  "diff-cls2": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D | string;
type V = B | D | undefined;
const d = new D();
const b: B = d;
const f = (x: U, y: V): boolean => x === y;
console.log(f(b, d), f(d, b), f(b, b), f("a", undefined), f(new B(), d));`,
  "diff-rec": `class B { x = 1; }
class D extends B { y = 2; }
type R = { r: number };
type U = B | R;
type V = D | R | null;
const d = new D();
const r: R = { r: 1 };
const f = (x: U, y: V): boolean => x === y;
console.log(f(d, d), f(r, r), f(r, null), f(r, { r: 1 }));`,
};

/** Two tuple types over one array: dynamic code hands it to slots of both. */
const EITHER: Record<string, string> = {
  "either-two": `type P = [number, number];
type Q = [number, number, number];
type U = P | Q;
declare function two(): P;
declare function three(): Q;
const list: number[] = [1, 2, 3];
(globalThis as any).two = (): number[] => list;
(globalThis as any).three = (): number[] => list;
const p = two(), q = three();
const eq = (x: U, y: U): boolean => x === y;
const l: U[] = [p];
const m = new Map<U, string>([[p, "p"]]);
console.log(eq(p, q), eq(q, p), eq(p, [1, 2, 3]), new Set<U>([p, q]).size, l.includes(q), l.indexOf(q), m.get(q));`,
  "either-three": `type P = [number, number];
type Q = [number, number, number];
type U = P | Q | number[] | string;
declare function two(): P;
declare function three(): Q;
const list: number[] = [1, 2, 3];
(globalThis as any).two = (): number[] => list;
(globalThis as any).three = (): number[] => list;
const p = two(), q = three();
const s = new Set<U>([p]);
list.push(4);
s.add(q);
s.add(list);
console.log(s.size, s.has(list), s.delete(q), s.size);`,
  "either-other": `type P = [number, number];
type Q = [number, number, number];
type U = P | Q;
declare function two(): P;
declare function three(): Q;
const l2: number[] = [1, 2], l3: number[] = [1, 2, 3];
(globalThis as any).two = (): number[] => l2;
(globalThis as any).three = (): number[] => l3;
const p = two(), q = three();
const eq = (x: U, y: U): boolean => x === y;
console.log(eq(p, q), eq(p, two()), eq(q, [1, 2, 3]), new Set<U>([p, q, two(), three()]).size);`,
  "either-plain": `type P = [number, number];
type U = P | number[];
declare function two(): P;
const list: number[] = [1, 2];
(globalThis as any).two = (): number[] => list;
const eq = (x: U, y: U): boolean => x === y;
const t: P = [1, 2];
console.log(eq(two(), list), eq(list, two()), eq(t, list), eq(t, two()), Object.is(two() as U, list as U));`,
  "either-two-after": `type P = [number, number];
type Q = [number, number, number];
type U = P | Q | null;
declare function two(): P;
declare function three(): Q;
const list: number[] = [1, 2];
(globalThis as any).two = (): number[] => list;
(globalThis as any).three = (): number[] => list;
const s = new Set<U>([two()]);
const k = new Map<U, number>([[three(), 1]]);
list.push(3);
console.log(s.has(three()), k.get(two()));`,
  "either-switch": `type P = [number, number];
type Q = [number, number, number];
type U = P | Q | "x";
const is = (x: U, y: U): boolean => Object.is(x, y);
declare function two(): P;
declare function three(): Q;
const list: number[] = [1, 2];
(globalThis as any).two = (): number[] => list;
(globalThis as any).three = (): number[] => list;
const f = (u: U, v: U): string => { switch (u) { case "x": return "x"; case v: return "hit"; default: return "miss"; } };
console.log(f(two(), three()), f("x", two()), f(two(), [1, 2]), is(two(), three()));
const g = Map.groupBy([1, 2], (i): U => (i === 1 ? two() : three()));
console.log(g.size, new Set<U>([two()]).union(new Set<U>([three()])).size);`,
};

/** A class and one below it: instances, errors, class values. `cu`: with an
 * `instanceof`, where a box is made under the most derived arm (S122). */
const CLASSES: Record<string, string> = {
  "cls-eq": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D | string;
const d = new D();
const b: B = d;
const u: U = d;
const v: U = b;
const s = new Set<U>();
s.add(u);
s.add(v);
const l: U[] = [u];
const w = (x: U): string => { switch (x) { case v: return "hit"; default: return "miss"; } };
console.log(u === v, s.size, l.includes(v), l.indexOf(b), Object.is(u, v), w(u));`,
  "cls-map": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D | string;
const mk = (): D => new D();
const d = mk();
const b: B = d;
const m = new Map<U, number>();
m.set(d, 1);
m.set(b, 2);
console.log(m.size, m.get(d), m.get(b));`,
  "cls-many": `class B { x = 1; }
class D extends B { y = 2; }
class E extends D { z = 3; }
class F extends B { q = 1; }
type U = B | D | F | string;
const e = new E();
const b: B = e;
const d: D = e;
const f = new F();
const g: B = f;
const s = new Set<U>([e, b, d, f, g, new F()]);
console.log(s.size, s.has(b), s.has(d), s.has(g), s.has(new B()));`,
  "cls-mid": `class A { a = 1; }
class B extends A { b = 1; }
class C extends B { c = 1; }
type U = A | C | null;
const c = new C();
const b: B = c;
const a: A = b;
const eq = (x: U, y: U): boolean => x === y;
const s = new Set<U>([c, a, b, null, null]);
console.log(eq(c, a), eq(a, b), eq(null, c), s.size, s.has(new B()));`,
  "cls-sib": `class A { a = 1; }
class B { a = 1; }
type U = A | B;
const a = new A(), b = new B();
const s = new Set<U>([a, b, a, b]);
const eq = (x: U, y: U): boolean => x === y;
console.log(s.size, eq(a, b), eq(b, b), [a, b].length);`,
  "setops-cls": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D;
const d = new D();
const b: B = d;
const s1 = new Set<U>([d, new D()]), s2 = new Set<U>([b]);
console.log(s1.union(s2).size, s1.intersection(s2).size, s1.difference(s2).size, s1.symmetricDifference(s2).size, s2.isSubsetOf(s1), s1.isSupersetOf(s2), s1.isDisjointFrom(s2));`,
  "weak-cls": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D;
const d = new D();
const b: B = d;
const w = new WeakMap<U, number>();
w.set(d, 1);
const s = new WeakSet<U>();
s.add(b);
console.log(w.get(b), s.has(d), s.has(new D()));`,
  "err-plain": `type U = Error | RangeError | string;
const r = new RangeError("r");
const e: Error = r;
const s = new Set<U>([r, e]);
const m = new Map<U, number>([[r, 1]]);
const l: U[] = [r];
const eq = (x: U, y: U): boolean => x === y;
const f = (x: U, y: U): string => { switch (x) { case y: return "hit"; default: return "miss"; } };
console.log(s.size, m.get(e), l.includes(e), l.indexOf(e), eq(r, e), eq(new Error("r"), r), f(e, r));`,
  "err-own": `class M extends Error { k = 1; }
type U = Error | M | TypeError;
const m = new M("a");
const e: Error = m;
const t = new TypeError("t");
const u: Error = t;
const s = new Set<U>([m, e, t, u]);
const l: U[] = [m];
console.log(s.size, l.includes(e), l.indexOf(u));`,
  "clsval-set": `class B { x = 1; }
class D extends B { y = 2; }
type U = typeof B | typeof D | string;
const b: typeof B = D;
const s = new Set<U>();
s.add(D);
s.add(b);
const l: U[] = [D];
console.log(s.size, l.includes(b));`,
  "clsval-plain": `class B { x = 1; }
class D extends B { y = 2; }
type V = typeof B | typeof D | null;
const b: typeof B = D;
const l: V[] = [D];
const m = new Map<V, number>([[D, 1]]);
m.set(b, 2);
const eq = (x: V, y: V): boolean => x === y;
console.log(m.size, m.get(D), l.includes(b), l.indexOf(b), l.includes(B), eq(b, D), eq(B, D), Object.is(b as V, D as V));`,
  "cu-inst": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D | string;
const d = new D();
const b: B = d;
const n = (u: U): string => typeof u === "string" ? u : u instanceof D ? "D" + u.y : "B" + u.x;
const s = new Set<U>([d, b]);
const l: U[] = [d];
const eq = (x: U, y: U): boolean => x === y;
console.log(n(d), n(b), s.size, s.has(b), l.includes(b), eq(b, d), eq(new B(), d), Object.is(b as U, d as U));`,
  "cu-err": `class M extends Error { k = 1; }
type U = Error | M | TypeError;
const m = new M("a");
const e: Error = m;
const t = new TypeError("t");
const u: Error = t;
const n = (x: U): string => x instanceof M ? "M" + x.k : x instanceof TypeError ? "T" : "E";
const s = new Set<U>([m, e, t, u]);
const l: U[] = [m];
const eq = (x: U, y: U): boolean => x === y;
console.log(n(m), n(e), n(u), s.size, l.includes(e), l.indexOf(u), eq(m, e), eq(t, u), eq(e, u));`,
  "cu-val": `class B { x = 1; static k = 1; }
class D extends B { y = 2; }
type V = typeof B | typeof D;
type U = B | D;
const n = (u: U): string => u instanceof D ? "D" : "B";
const b: typeof B = D;
const s = new Set<V>([D, b, B]);
const l: V[] = [D];
const eq = (x: V, y: V): boolean => x === y;
console.log(n(new D()), s.size, l.includes(b), l.indexOf(b), eq(b, D), eq(B, D), Object.is(b as V, D as V));`,
  "cu-val2": `class B { x = 1; }
class D extends B { y = 2; }
type V = typeof B | typeof D | null;
type U = B | D | string;
const n = (u: U): string => typeof u === "string" ? u : u instanceof D ? "D" : "B";
const b: typeof B = D;
const s = new Set<V>([D, b, B]);
console.log(n(new D()), s.size, s.has(b));`,
  "race-cls": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D | string;
const d = new D();
const b: B = d;
const n = (u: U): string => typeof u === "string" ? u : u instanceof D ? "D" : "B";
const main = async (): Promise<void> => { const p = async (k: boolean): Promise<U> => (k ? d : b);
const x = await p(true), y = await Promise.race([p(false)]);
console.log(n(x), n(y), x === y, new Set<U>([x, y]).size); };
main();`,
  "generic": `class Box<T> { constructor(public v: T) {} }
class NB extends Box<number> { k = 1; }
type U = Box<number> | NB | string;
const n = new NB(1);
const b: Box<number> = n;
const eq = (x: U, y: U): boolean => x === y;
console.log(eq(n, b), new Set<U>([n, b]).size);`,
  "emitter": `import { EventEmitter } from "node:events";
class E extends EventEmitter { k = 1; }
type U = EventEmitter | E | string;
const e = new E();
const b: EventEmitter = e;
const eq = (x: U, y: U): boolean => x === y;
console.log(eq(e, b), new Set<U>([e, b]).size, ([e] as U[]).includes(b));`,
};

/** Copies are other objects. */
const COPIES: Record<string, string> = {
  "spread": `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const c: number[] = [...t];
const d: number[] = t.slice();
const e = a.concat([]);
const u: U = t;
console.log(u === (c as U), u === (d as U), u === (e as U), new Set<U>([t, a, c, d, e]).size);`,
  "copies": `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const c: number[] = [...t];
const d: number[] = t.slice();
const e = a.concat([]);
const g = structuredClone(t);
const eq = (x: U, y: U): boolean => x === y;
const l: U[] = [t];
console.log(eq(t, c), eq(t, d), eq(e, t), eq(t, g), new Set<U>([t, a, c, d, e, g]).size, l.includes(c), l.indexOf(d), eq(t, a));`,
  "copies-cls": `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D | string;
const d = new D();
const b: B = new D();
const eq = (x: U, y: U): boolean => x === y;
console.log(eq(d, b), new Set<U>([d, b]).size, ([d] as U[]).includes(b));`,
};

/** A tuple and its array, shared by a `??` that is refused with copies. */
const HEAD = `type P = [number, number]; type U = number[] | P | string;
const keep: P = [2, 1]; const none: number[] = [9]; const mk = (c: boolean): P | undefined => c ? keep : undefined;
const arr: number[] = mk(true) ?? none; arr[0] = 5;
`;

/** Built by a second lowering: refused before these comparisons were right. */
const SECOND: Record<string, string> = {
  set: `const s = new Set<U>([keep]); s.add(arr); console.log(s.size, s.has(arr), s.delete(arr), s.size);`,
  map: `const m = new Map<U, string>(); m.set(keep, "t"); console.log(m.get(arr), m.has(arr)); m.set(arr, "a"); console.log(m.size, m.get(keep));`,
  weakset: `const s = new WeakSet<number[] | P>(); s.add(keep); console.log(s.has(arr));`,
  weakmap: `const s = new WeakMap<number[] | P, number>(); s.set(keep, 1); console.log(s.get(arr));`,
  union: `const a = new Set<U>([keep]), b = new Set<U>([arr]); console.log(a.union(b).size, a.intersection(b).size, a.difference(b).size, a.isSubsetOf(b), a.isDisjointFrom(b));`,
  groupby: `const l: U[] = [keep, arr]; const m = Map.groupBy(l, (x): U => x); console.log(m.size);`,
  includes: `const l: U[] = [keep]; console.log(l.includes(arr), l.indexOf(arr));`,
  tuplelist: `const l: [U, U] = [keep, "x"]; console.log(l.includes(arr), l.indexOf(arr));`,
  eq: `const f = (x: U, y: U): boolean => x === y; console.log(f(keep, arr), f(arr, keep));`,
  ne: `const f = (x: U, y: U): boolean => x !== y; console.log(f(keep, arr));`,
  eqplain: `const f = (x: U): boolean => x === keep; console.log(f(keep), f(arr));`,
  eqarr: `const f = (x: U): boolean => x === arr; console.log(f(keep), f(arr));`,
  switch: `const f = (x: U): string => { switch (x) { case "a": return "a"; case keep: return "keep"; default: return "other"; } }; console.log(f(keep), f(arr));`,
  objectis: `const f = (x: U, y: U): boolean => Object.is(x, y); console.log(f(keep, arr));`,
  filter: `const l: U[] = [keep, arr, keep]; console.log(l.filter((x, i) => l.indexOf(x) === i).length);`,
  uniq: `const l: U[] = [keep, arr, keep]; console.log([...new Set(l)].length);`,
  find: `const l: U[] = [keep]; console.log(l.findIndex((x) => x === arr), l.some((x) => x === arr));`,
  generic: `const has = <T,>(l: T[], x: T): boolean => l.includes(x); console.log(has<U>([keep], arr));`,
  opt: `const f = (x?: number[] | P, y?: number[] | P): boolean => x === y; console.log(f(keep, arr), f());`,
  record: `const o: { a: U; b: U } = { a: keep, b: arr }; console.log(o.a === o.b);`,
  class: `class C { constructor(readonly u: U) {} same(o: C): boolean { return this.u === o.u; } } console.log(new C(keep).same(new C(arr)));`,
  defprop: `const o: { [k: string]: number[] | P } = {}; Object.defineProperty(o, "k", { value: keep }); try { Object.defineProperty(o, "k", { value: arr }); console.log("ok"); } catch { console.log("threw"); }`,
  assignvalue: `let r: number[] = [0]; const q = (r = none.length > 0 ? keep : []); console.log(q === r);`,
  direct: `const t: P = [1, 2]; const a: number[] = t; const u: number[] | P = t; const v: number[] | P = a; console.log(u === v, u === a, u !== v, u !== a);`,
  directset: `const t: P = [1, 2]; const a: number[] = t; console.log(new Set<number[] | P>([t, a]).size);`,
  directfn: `const t: P = [1, 2]; const s = new Set<number[] | P>([t]); const m = new Map<number[] | P, number>([[t, 1]]); const f = (a: number[]): string => s.has(a) + " " + m.get(a); console.log(f(t));`,
};

const rows = (kind: string, programs: Record<string, string>): Row[] =>
  Object.entries(programs).map(([name, src]) => ({ id: `${kind}-${name}`, src, ...(src.includes("node:") ? { nodeTypes: true as const } : {}) }));

/** Comparisons with no lowering for such unions stay refused by name. */
const REFUSED: Row[] = [
  { id: "strictEqual", src: `import * as assert from "node:assert";
type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const f = (x: U, y: U): string => { try { assert.strictEqual(x, y); return "same"; } catch { return "differ"; } };
console.log(f(t, a));`, nodeTypes: true, refuses: /SC2020/ },
  { id: "notStrictEqual", src: `import * as assert from "node:assert";
type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const f = (x: U, y: U): string => { try { assert.notStrictEqual(x, y); return "differ"; } catch { return "same"; } };
console.log(f(t, a));`, nodeTypes: true, refuses: /SC2020/ },
  { id: "strictEqual-class", src: `import * as assert from "node:assert";
class B { x = 1; }
class D extends B { y = 2; }
type U = B | D;
const d = new D();
const b: B = d;
const f = (x: U, y: U): string => { try { assert.strictEqual(x, y); return "same"; } catch { return "differ"; } };
console.log(f(d, b));`, nodeTypes: true, refuses: /SC2020/ },
  { id: "notStrictEqual-class", src: `import * as assert from "node:assert";
class B { x = 1; }
class D extends B { y = 2; }
type U = B | D;
const d = new D();
const b: B = d;
const f = (x: U, y: U): string => { try { assert.notStrictEqual(x, y); return "differ"; } catch { return "same"; } };
console.log(f(d, b));`, nodeTypes: true, refuses: /SC2020/ },
  { id: "strictEqual-one-side", src: `import * as assert from "node:assert";
type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const f = (x: U): string => { try { assert.strictEqual(x, a); return "same"; } catch { return "differ"; } };
console.log(f(t));`, nodeTypes: true, refuses: /SC2020/ },
  { id: "lastIndexOf", src: `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const l: U[] = [t];
console.log(l.lastIndexOf(a));`, refuses: /SC2020/ },
  { id: "lastIndexOf-class", src: `class B { x = 1; }
class D extends B { y = 2; }
type U = B | D | string;
const d = new D();
const b: B = d;
const l: U[] = [d, "a"];
console.log(l.lastIndexOf(b));`, refuses: /SC2020/ },
  { id: "loose", src: `type U = number[] | [number, number];
const t: [number, number] = [1, 2];
const a: number[] = t;
const u: U = t;
const v: U = a;
console.log(u == v, u != v);`, refuses: /SC1040/ },
  { id: "different-unions-of-arrays", src: `type U = number[] | [number, number];
type V = U | string;
const t: [number, number] = [1, 2];
const a: number[] = t;
const f = (x: U, y: V): boolean => x === y;
console.log(f(t, a), f(a, t), f(t, "s"));`, refuses: /SC1090/ },
];

describe.each(["wasm", "wasm-native"] as const)("one object under two arms (%s)", (backend) => {
  for (const row of [
    ...rows("found", FOUND), ...rows("place", PLACES), ...rows("changed", CHANGED), ...rows("unions", UNIONS),
    ...rows("either", EITHER), ...rows("class", CLASSES), ...rows("copy", COPIES), ...rows("second", SECOND).map((r) => ({ ...r, src: HEAD + r.src })), ...REFUSED,
  ]) test(row.id, { timeout: 120_000 }, () => check(row, backend));
});
