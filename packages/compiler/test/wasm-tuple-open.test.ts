/* A tuple in an array slot of its own element type is that array
 * (SEMANTICS.md S164; frontend tuple-open-pass.ts, backend
 * record/tuple-open.ts): one object under both types, compared with Node
 * byte for byte on the wasm and wasm-native lanes (u3u4-rows.ts). Once the
 * array's length changes, a reader of the whole tuple stops by name; the
 * copies that stay are S125's to refuse. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { deserializeModule } from "../src/ir/serialize.js";
import { defineRows, type Row } from "./u3u4-rows.js";

const ts = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, entry: "main.ts", src: `${src}\nexport {};`, ...more });
const STOPPED = /reading a whole tuple of 2 elements whose length an array alias changed .*S164/;
const stops = (id: string, src: string, stdout = "", text = STOPPED): Row => ts(id, src, { fence: { text, stdout } });
const refuses = (id: string, src: string): Row => ts(id, src, { refused: /the slot would hold a COPY.*S125/ });

const ONE_OBJECT: Row[] = [
  ts("T01 the length after a push, read through the tuple and through a call", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
console.log(t.length, a.length);
console.log(t[0], t[1]);
function mk(): [number, number] { console.log("mk"); return t; }
console.log(mk().length);`),
  ts("T02 the length and a position past the end after a shrink", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.length = 1;
console.log(t.length);
console.log(t[1]);
console.log(t[1] === undefined, t[0]);`),
  ts("T03 a loop over the tuple ends where the shrunk array does", `const t: [number, number] = [1, 2];
const a: number[] = t;
for (const x of t) { console.log(x);
a.pop(); }`),
  ts("T04 a length changed and changed back", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.pop();
a.push(6);
t[1] = 5;
console.log(a, t, t.length);`),
  ts("T05 a position chosen at run time, ++ and += on positions", `const t: [number, number] = [1, 2];
const a: number[] = t;
const k: 0 | 1 = Math.random() > 2 ? 0 : 1;
a.pop();
console.log(t[k]);
a.push(4);
t[k] = 8;
console.log(a[1]);
t[0]++;
t[1] += 2;
console.log(a);`),
  ts("T06 the array handed to a tuple method's callback is the tuple", `const t: [number, number] = [1, 2];
const a: number[] = t;
const r = t.map((x, i, all) => { if (i === 1) a.push(5); return all.length; });
console.log(r);`),
  ts("T07 a tuple nothing opens keeps its constant length", `const t: [number, number] = [1, 2];
const r = t.map((x, i, all) => all.length + x);
console.log(r, 1 in t, "3" in t);`),
  ts("T08 `in` and reduce over an opened tuple", `const t: [number, number] = [1, 2];
const a: number[] = t;
a[0] = 4;
console.log("0" in t, 5 in t);
console.log(t.reduce((p, c, i, all) => p + c * all.length, 0));`),
  ts("T09 splice, fill and copyWithin through the array", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.splice(0, 2, 8, 9);
console.log(t, t[0]);
a.splice(0, 1);
console.log(t[0], t[1]);
a.fill(3);
a.copyWithin(0, 0);
console.log(t.length);`),
  ts("T10 a freeze of the tuple holds for the array", `const t: [number, number] = [1, 2];
const a: number[] = t; Object.freeze(t);
try { a[0] = 9; } catch (e) { console.log((e as Error).message); } console.log(a, Object.isFrozen(a));`),
  ts("T11 a freeze of the array holds for the tuple", `const t: [number, number] = [1, 2];
const a: number[] = t; Object.freeze(a);
try { t[0] = 9; } catch (e) { console.log((e as Error).message); } console.log(t, Object.isFrozen(t));`),
  ts("T12 a tuple frozen before it opens", `const t: [number, number] = [1, 2]; Object.freeze(t);
const a: number[] = t;
try { a.push(1); } catch (e) { console.log((e as Error).message); } console.log(a, Object.isSealed(a));`),
  ts("T13 a sealed array", `const t: [number, number] = [1, 2];
const a: number[] = t; Object.seal(a);
t[0] = 9;
try { a.push(3); } catch (e) { console.log((e as Error).message); } try { a.pop(); } catch (e) { console.log((e as Error).message); } console.log(t, a, Object.isSealed(t), Object.isFrozen(t));`),
  ts("T14 a freeze through a read-only parameter", `function lock(xs: readonly number[]): void { Object.freeze(xs); } const t: [number, number] = [1, 2]; lock(t);
try { t[1] = 9; } catch (e) { console.log((e as Error).message); } console.log(t[1]);`),
  ts("T15 a freeze of one of two tuples of an element type", `const t: [number, number] = [1, 2];
const t3: [number, number, number] = [1, 2, 3];
const a: number[] = t;
const b: number[] = t3; Object.freeze(t);
try { b[0] = 4;
a[0] = 4; } catch (e) { console.log((e as Error).message); } t3[1] = 7;
console.log(a, b, t3, Object.isFrozen(t3), Object.isFrozen(b), Object.isFrozen(a));`),
  ts("T16 preventExtensions", `const t: [number, number] = [1, 2];
const a: number[] = t; Object.preventExtensions(t);
try { a[2] = 1; } catch (e) { console.log((e as Error).message); } a[1] = 4;
console.log(t, Object.isExtensible(a));`),
  ts("T17 a frozen tuple refuses sort and length", `const t: [number, number] = [1, 2];
const a: number[] = t; Object.freeze(t);
try { a.sort(); } catch (e) { console.log((e as Error).message); } try { a.length = 0; } catch (e) { console.log((e as Error).message); } console.log(t);`),
  ts("T18 a freeze from dynamic code", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: any = t; Object.freeze(u);
try { a[0] = 3; } catch (e) { console.log((e as Error).message); } console.log(t, Object.isFrozen(a));`),
  ts("T19 a named member of the tuple, printed through the array", `interface X extends Array<number> { tag?: string } const t: [number, number] & { tag?: string } = [1, 2]; t.tag = "q";
const a: number[] = t;
console.log(a, t.tag);`),
  ts("T20 a named member set through the array", `type T = [number, number] & { tag?: string };
const t: T = [1, 2];
const a: number[] & { tag?: string } = t;
a.tag = "z";
console.log(t.tag, t, a);`),
  ts("T21 one key of a WeakMap and a Set", `const m = new WeakMap<object, string>();
const t: [number, number] = [1, 2];
const a: number[] = t; m.set(t, "x");
console.log(m.get(a));
const s = new Set<object>([a]);
console.log(s.has(t), (t as unknown) === a);`),
  ts("T22 callbacks in a list", `const cbs: ((xs: number[]) => void)[] = [(xs) => { xs[0] = 100; }, (xs) => { xs.reverse(); }];
const t: [number, number] = [1, 2];
for (const cb of cbs) cb(t);
console.log(t, t[0]);`),
  ts("T23 a Map's value", `const m = new Map<string, number[]>();
const t: [number, number] = [1, 2]; m.set("a", t); m.get("a")![0] = 9;
console.log(t, m);
t[1] = 4;
for (const v of m.values()) console.log(v, v === (t as number[]));`),
  ts("T24 a field written through a closure", `const o: { xs: number[] } = { xs: [] };
const t: [number, number] = [1, 2]; o.xs = t;
const f = () => { t[0] = 77; return o.xs[0]; };
console.log(f(), o);`),
  ts("T25 an element of a list of arrays", `const t: [number, number] = [1, 2];
const xs: number[][] = [t]; xs[0]![0] = 4;
console.log(t, xs);
const ys: number[][] = []; ys.push(t); ys[0]![1] = 6;
console.log(t);`),
  ts("T26 an async function", `async function f(xs: number[]): Promise<number[]> { await null; xs[0] = 3; return xs; } const t: [number, number] = [1, 2];
const p = f(t);
t[1] = 9; p.then((r) => console.log(r, t, r === (t as number[])));`),
  ts("T27 a generator", `function* g(xs: number[]) { yield xs; xs[0] = 5; yield xs; } const t: [number, number] = [1, 2];
for (const v of g(t)) console.log(v, t);`),
  ts("T28 swaps through both names", `const t: [number, number] = [1, 2];
let a: number[] = [0]; a = t;
const sw = () => { [a[0], a[1]] = [a[1]!, a[0]!]; }; sw();
console.log(t); [t[0], t[1]] = [t[1], t[0]];
console.log(a);`),
  ts("T29 class fields and a static list", `interface N { kids: number[] } class B implements N { static all: number[][] = []; kids: number[]; constructor(k: number[]) { this.kids = k; B.all.push(k); } } const t: [number, number] = [1, 2];
const b = new B(t);
t[0] = 6;
console.log(b, B.all); B.all[0]![1] = 0;
console.log(t);`),
  ts("T30 a field read by destructuring, its record spread", `const q: { p: [number, number] } = { p: [1, 2] };
const { p } = q;
const xs: number[] = p;
const copy = { ...q }; xs[0] = 4;
console.log(copy, q); q.p = [7, 8];
console.log(xs, copy.p[0]);`),
  ts("T31 a tuple variable reassigned", `let t: [number, number] = [1, 2];
const a: number[] = t; t = [5, 6];
a[0] = 9;
console.log(t, a);
const b: number[] = t; b[1] = 0;
console.log(t);
const k = t; b[0] = -1;
console.log(k);`),
  ts("T32 copies the program asks for stay copies", `const t: [number, number] = [1, 2];
const a: number[] = t;
const q: [number, number] = [a[0]!, a[1]!];
a[0] = 5;
console.log(q, t);
const c = t.slice();
a[1] = 9;
console.log(c, t.concat(c), t.indexOf(9), t.some((x) => x > 8));`),
  ts("T33 a dynamic view of the tuple", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: any = t; u[0] = 5;
console.log(a, t);
a[1] = 6;
console.log(u);`),
  ts("T34 a dynamic view of the array", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: any = a; u[0] = 5;
console.log(a, t);
t[1] = 6;
console.log(u); u.push(3);
console.log(t.length);`),
  ts("T35 both as unknown, compared", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: unknown = a;
const v: unknown = t;
console.log(u === v);
if (Array.isArray(u)) { u[0] = 9; } console.log(t);`),
  ts("T36 through a dynamic function and back", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: any = a;
const f: any = (z: any) => { z[0] = 50; return z; };
const r = f(t);
console.log(r === u, a);
const back = r as number[]; back[1] = 60;
console.log(t);`),
  ts("T37 `any` elements written through the array", `const t: [any, any] = [{ q: 1 }, 2];
const a: any[] = t;
const o = a[0]; o.q = 5;
t[1] = o; o.q = 6;
console.log(t, a, t[0] === a[1]);`),
  ts("T38 `unknown` elements checked out and written", `type U = [unknown, unknown];
const t: U = [{ q: [1] }, 2];
const a: unknown[] = t;
const v = a[0] as { q: number[] }; v.q.push(2);
console.log(t);
t[0] = { q: [9] };
const w = a[0] as { q: number[] }; w.q.push(3);
console.log(a, t);`),
  ts("T39 union elements", `const t: [number | string, number | string] = [1, "a"];
const a: (number | string)[] = t;
a[0] = "q";
t[1] = 5;
console.log(a, t);
for (const x of t) console.log(typeof x);
a.pop();
console.log(t[1], t.length);`),
  ts("T40 object elements sorted, found and filtered", `const t: [{ n: number }, { n: number }] = [{ n: 1 }, { n: 2 }];
const a: { n: number }[] = t;
a.sort((x, y) => y.n - x.n);
console.log(t, t[0].n);
const f = a.find((x) => x.n === 1)!; f.n = 50;
console.log(t);
const c = a.filter((x) => x.n > 3); c[0]!.n = 1;
console.log(t);`),
  ts("T41 function elements", `const fs: [() => number, () => number] = [() => 1, () => 2];
const a: (() => number)[] = fs;
a[0] = () => 9;
console.log(fs[0](), fs[1]());
a.pop();
try { console.log(fs[1]()); } catch (e) { console.log((e as Error).message); }`),
  ts("T42 an object element popped, read by its position", `const os: [{ n: number }, { n: number }] = [{ n: 1 }, { n: 2 }];
const a: { n: number }[] = os;
a.pop();
try { console.log(os[1].n); } catch (e) { console.log((e as Error).message); }`),
  ts("T43 booleans and strings", `const t: [boolean, boolean] = [true, false];
const a: boolean[] = t;
a[1] = true;
console.log(t, t[1]);
const s: [string, string] = ["a", "b"];
const b: string[] = s; b[0] += "!";
console.log(s);`),
  ts("T44 tuples in a tuple", `const t: [[number, number], [number, number]] = [[1, 2], [3, 4]];
const a: [number, number][] = t;
const b: number[] = a[0]!; b[0] = 7;
a[1]![1] = 8;
console.log(t);`),
  ts("T45 bigint, string and boolean positions past the end", `const t: [bigint, bigint] = [1n, 2n];
const a: bigint[] = t;
a[0] = 5n;
console.log(t);
a.length = 1;
console.log(t[1]);
const s: [string, string] = ["a", "b"];
const b: string[] = s; b.pop();
console.log(s[1], s[1] ?? "dflt");
const w: [boolean, boolean] = [true, true];
const c: boolean[] = w; c.pop();
console.log(w[1], typeof w[1]);`),
  ts("T46 a number position past the end", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.pop();
const n: number = t[1];
console.log(n + 1, n, \`\${n}\`, Number.isNaN(n), n === undefined, [n]);`),
  ts("T47 the runtime's own string arrays beside an opened tuple", `const t: [string, string] = ["b,c", "a"];
const a: string[] = t;
a[1] = "z";
const p: string[] = t[0].split(","); p.push(...a);
console.log(p.sort(), p.join("|"), process.argv.length > 1, Object.keys({ q: 1 }), "a-b".match(/(\\w)-(\\w)/)!.slice(1), [...new Set(p)]);`),
  ts("T48 an opened tuple through any, unknown and an Error", `const t: [number, number] = [2, 1];
const a: number[] = t;
a[0] = 7;
const u: any = a;
const v = u as number[]; v[1] = 3;
console.log(t, v === a);
const w: unknown = { k: a };
const z = (w as { k: number[] }).k;
console.log(z);
const e = new Error("x"); (e as any).data = a;
console.log((e as any).data === (a as any));`),
  ts("T49 an unknown[] slot beside a number[] slot", `const t: [number, number] = [1, 2];
const w: unknown[] = t;
const a: number[] = t;
a[0] = 7;
console.log(w, t); w[1] = 8;
console.log(a);`),
  ts("T79 a named member only the tuple has", `type T = [number, number] & { tag?: string };
const t: T = [1, 2]; t.tag = "x";
const a: number[] = t;
a[0] = 3;
console.log(t.tag, t[0]);`),
  ts("T80 the length of a union that may hold the tuple", `const t: [string, string] = ["a", "b"];
const a: string[] = t;
a.push("c");
function f(u: number[] | [string, string]) { console.log(u.length); } f(t); f([1]);`),
  ts("T81 the keys of a tuple with a named member, after a push", `type T = [number, number] & { tag?: string };
const t: T = [1, 2]; t.tag = "x";
const a: number[] = t;
a.push(3);
console.log(Object.keys(t));`),
  ts("T82 the length read through a static field and a getter", `const t: [number, number] = [1, 2];
const w: { k: readonly number[] } = { k: t };
const a = w.k as number[];
a.push(1);
class Z { static t: [number, number] = t; get g(): [number, number] { return Z.t; } } console.log(Z.t.length, new Z().g.length, (t).length, t!.length);`),
  ts("T83 the length as a loop's bound", `const t: [number, number] = [1, 2];
const a: number[] = t;
const g = () => t.length;
let i = 0;
while (i < t.length) { if (i === 1 && a.length < 4) a.push(i); i++; } console.log(i, g());`),
];

const LENGTH_CHANGED: Row[] = [
  stops("T50 printing", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
console.log(t);`),
  stops("T51 a loop the array outgrows", `const t: [number, number] = [1, 2];
const a: number[] = t;
let n = 0;
for (const x of t) { if (n++ === 1) a.push(9);
console.log(x);
if (n > 4) break; }`, "1\n2\n"),
  stops("T52 destructuring", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
const [x, y] = t;
console.log(x, y);`),
  stops("T53 JSON", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
console.log(JSON.stringify(t));`),
  stops("T54 a spread", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
console.log([...t]);`),
  stops("T55 map", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
const c = t.map((x) => x * 2);
console.log(c);`),
  stops("T56 join", `const t: [string, string] = ["a", "b"];
const a: string[] = t;
a.push("c");
console.log(t.join("-"));`),
  stops("T57 includes", `const t: [string, string] = ["a", "b"];
const a: string[] = t;
a.push("c");
console.log(t.includes("c"), t.indexOf("c"));`),
  stops("T58 `in`", `const t: [string, string] = ["a", "b"];
const a: string[] = t;
a.push("c");
console.log(2 in t, "2" in t);`),
  stops("T59 structuredClone", `const t: [string, string] = ["a", "b"];
const a: string[] = t;
a.push("c");
console.log(structuredClone(t));`),
  stops("T60 a Map entry", `const t: [string, string] = ["a", "b"];
const a: string[] = t;
a.push("c");
const m = new Map([t]);
console.log(m);`),
  stops("T61 an empty tuple printed past the depth limit", `const t: [string, string] = ["a", "b"];
const a: string[] = t;
a.length = 0;
console.log({ x: { y: { z: t } } });
console.log({ x: { y: { z: { t } } } });`),
  stops("T62 isFrozen of an emptied tuple", `const t: [string, string] = ["a", "b"];
const a: string[] = t;
a.length = 0; Object.preventExtensions(t);
console.log(Object.isFrozen(t));`),
  stops("T63 a copy into a wider array", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
const u: readonly (number | string)[] = t;
console.log(u.length, u);`),
  stops("T64 a dynamic read past the tuple's arity", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
const u: any = t;
console.log(u.length);
console.log(u[2]);`, "3\n"),
  stops("T65 a loop in dynamic code", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
const u: any = t;
for (const x of u) console.log(x);`),
  stops("T66 JSON and keys of a dynamic copy", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(4);
const u: any = { t };
console.log(JSON.stringify(u), Object.keys(u.t));`),
  stops("T67 a rest pattern", `const t: [number, number] = [1, 2];
const a: number[] = t;
const [x, ...r] = t;
a[1] = 5;
console.log(x, r);
a.push(1);
const [y, ...q] = t;
console.log(y, q);`, "1 [ 2 ]\n"),
  stops("T68 a destructured parameter", `function f([x, y]: [number, number]) { return x + y; } const t: [number, number] = [1, 2];
const a: number[] = t;
a[0] = 5;
console.log(f(t));
a.pop();
console.log(f(t));`, "7\n"),
  stops("T69 a tuple in a Map, printed", `const t: [number, number] = [1, 2];
const a: number[] = t;
const m = new Map<string, [number, number]>([["k", t]]);
a[0] = 9;
console.log(m.get("k"));
a.push(2);
console.log(m.get("k")!.length);
console.log(m);`, "[ 9, 2 ]\n3\n"),
  stops("T70 a write past the end of a shrunk array", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.pop();
t[1] = 5;
console.log(a);`, "", /writing position 1 of a tuple an array alias made shorter .*S164/),
  stops("T80 a number index past the tuple's type", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.push(3);
for (let i = 0; i < 3; i++) console.log(t[i]);`, "1\n2\n"),
  stops("T81 a number index writes a position the array lost", `const t: [number, number] = [1, 2];
const a: number[] = t;
a.pop();
for (let i = 0; i < 2; i++) { console.log(t[i]); t[i] = 5; }`, "1\nundefined\n", /writing position 1 of a tuple an array alias made shorter .*S164/),
  stops("T82 a write at a number that is no position", `const t: [number, number] = [1, 2];
for (let i = 1; i < 3; i++) { t[i] += 5; console.log(t[i]); }`, "7\n", /a write to a tuple at an index that is none of its positions.*S162/),
];

const COPIES: Row[] = [
  refuses("T71 the array copied, the tuple written", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: readonly (number | string)[] = a;
t[0] = 5;
console.log(u[0], u);`),
  refuses("T72 the tuple copied, the array written", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: readonly (number | string)[] = t;
a[0] = 5;
console.log(u[0], u);`),
  refuses("T73 the array's copy compared with the tuple", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: readonly (number | string)[] = a;
console.log((u as unknown) === t);`),
  refuses("T76 tuples in a list of arrays", `const t: [[number, number], [number, number]] = [[1, 2], [3, 4]];
const a: number[][] = t;
a[0]![0] = 7;
console.log(t);`),
  refuses("T77 a tuple field in a wider record", `interface Q { p: [number, number]; } const q: Q = { p: [1, 2] };
const wide: { p: number[] } = q; wide.p[0] = 3;
console.log(q);`),
  refuses("T78 a read-only tuple written through a cast", `const t = [1, 2] as const;
const r: readonly (number | string)[] = t;
const a: readonly number[] = t; (a as number[])[0] = 5;
console.log(r, t);`),
  refuses("T84 a tuple's copy opened, then compared with the original", `const src: [number, number] = [1, 2];
const c: readonly [number | string, number | string] = src;
const arr: readonly (number | string)[] = c;
console.log((arr as unknown) === (src as unknown));`),
  refuses("T85 the array copied, the tuple written in a function", `const t: [number, number] = [1, 2];
const a: number[] = t;
const r: readonly (number | string)[] = a;
function w(): void { t[0] = 5; } w();
console.log(r[0]);`),
  refuses("T86 class fields: the array copied, the tuple written", `class H { t: [number, number] = [1, 2]; a: number[] = this.t; } const h = new H();
const r: readonly (number | string)[] = h.a; h.t[0] = 5;
console.log(r[0]);`),
];

defineRows("S164 one object", ONE_OBJECT);
defineRows("S164 the length changed", LENGTH_CHANGED);
defineRows("S164 a union's array arm, where a copy would be refused", [
  ts("T74 the array arm of a union, written", `const t: [number, number] = [1, 2];
const u: number[] | string = t;
if (typeof u !== "string") { u[0] = 4; } console.log(t);`),
  ts("T75 a union arm in a field", `const t: [number, number] = [1, 2];
const a: number[] = t;
const u: { k: number[] | string } = { k: t };
a[0] = 5;
console.log(u);`),
]);
defineRows("S164 the copies that stay", COPIES);

/** The tuple shapes of `src` that are laid out as arrays, by their `opens`. */
async function opening(src: string): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-tuple-open-"));
  try {
    const entry = join(dir, "main.ts");
    writeFileSync(entry, `${src}\nexport {};\n`);
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true });
    if (!res.ok || res.irPath === undefined) throw new Error("refused");
    return (deserializeModule(readFileSync(res.irPath, "utf8")).records ?? []).flatMap((r) => r.opens ?? []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("S164 which shapes open", () => {
  test("a tuple that is only spread keeps its own layout", async () => {
    expect(await opening("const t: [number, number] = [1, 2];\nconst b: number[] = [0, ...(t as readonly number[])];\nconsole.log(b, t);")).toEqual([]);
  });
  test("a tuple pushed by spread keeps its own layout", async () => {
    expect(await opening("const t: [number, number] = [1, 2];\nconst b: number[] = [0];\nb.push(...(t as readonly number[]));\nconsole.log(b, t);")).toEqual([]);
  });
  test("a tuple held as an array opens", async () => {
    expect(await opening("const t: [number, number] = [1, 2];\nconst a: number[] = t;\na[0] = 3;\nconsole.log(t);")).toEqual(["tuple"]);
  });
});
