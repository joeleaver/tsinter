/* A tuple and its array type meeting through dynamic code (SEMANTICS.md
 * S115, S164; frontend tuple-open-pass.ts openViews, backend
 * record/tuple-views.ts): a view of either fits a slot of the other, and
 * both are one object. The slots are the results of ambient functions, the
 * shape of Playweft's pw_getVec3 (GH #727). Compared with Node on both
 * lanes (u3u4-rows.ts). */
import { defineRows, type Row } from "./u3u4-rows.js";

const ts = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, entry: "main.ts", src: `${src}\nexport {};`, ...more });
const RESIZED = /reading a whole tuple of 2 elements whose length an array alias changed .*S164/;

const ARRAY_AS_TUPLE: Row[] = [
  ts("V01 every reader of a tuple that is a plain array", `declare function vec(): [number, number, number];
(globalThis as any).vec = (): number[] => [1, 2, 3];
const v = vec();
v[0] = 9;
console.log(v, v.length, JSON.stringify(v), v[0], v[2]);
const [a, b, c] = v;
let s = 0;
for (const x of v) s += x;
v.forEach((x, i, all) => { s += x * i + all.length; });
console.log(a + b + c, s, [...v, 0], v.map((x) => x * 2), 2 in v);`),
  ts("V02 the array's owner sees the tuple's writes, and the other way", `declare function get(): [number, number];
const list: number[] = [4, 5];
(globalThis as any).get = (): number[] => list;
const t = get();
t[1] = 50;
console.log(list);
list[0] = 40;
console.log(t[0], t, get() === t);`),
  ts("V03 a tuple literal and an array in one slot", `declare function get(): [number, number];
(globalThis as any).get = (): number[] => [1, 2];
let t: [number, number] = [7, 8];
const show = (x: [number, number]): void => { x[0] += 1; console.log(x[0] + x[1], x); };
show(t);
t = get();
show(t);`),
  ts("V04 an array of another length: its own reads", `declare function get(): [number, number];
const list: number[] = [1, 2, 3];
(globalThis as any).get = (): number[] => list;
const t = get();
console.log(t.length, t[0], t[1]);
list.length = 1;
console.log(t.length, t[1]);`),
  ts("V05 an array of another length, printed", `declare function get(): [number, number];
(globalThis as any).get = (): number[] => [1, 2, 3];
const t = get();
console.log(t.length);
console.log(t);`, { fence: { text: RESIZED, stdout: "3\n" } }),
  ts("V06 null or an array", `declare function hit(k: number): [number, number] | null;
(globalThis as any).hit = (k: number): number[] | null => (k > 0 ? [k, k + 1] : null);
console.log(hit(0));
const h = hit(3);
if (h !== null) { h[1] = 9; console.log(h, h.length); }`),
  ts("V07 frozen as the array, written as the tuple", `"use strict";
declare function get(): [number, number];
const list: number[] = [1, 2];
(globalThis as any).get = (): number[] => list;
const t = get();
Object.freeze(list);
console.log(Object.isFrozen(t));
try { t[0] = 5; } catch (e) { console.log((e as Error).message); }
console.log(list);`),
  ts("V08 one Map key under both types", `declare function get(): [number, number];
const list: number[] = [1, 2];
(globalThis as any).get = (): number[] => list;
const m = new Map<readonly number[], string>();
m.set(list, "one");
console.log(m.get(get()), m.size);
const u = new Map<unknown, string>();
u.set(get(), "two");
console.log(u.get(list));`),
  ts("V09 a held copy goes stale", `declare function get(): [number, number];
const list: number[] = [1, 2];
(globalThis as any).get = (): number[] => list;
const t = get();
const wide: readonly (number | string)[] = list;
t[0] = 5;
console.log(wide[0]);`, { refused: /the slot would hold a COPY.*S125/ }),
];

const TUPLE_AS_ARRAY: Row[] = [
  ts("V10 a closed tuple in an array slot", `declare function get(): number[];
const held: [number, number] = [1, 2];
(globalThis as any).get = (): [number, number] => held;
const a = get();
a[0] = 7;
console.log(held, held[0], a.length);
a.push(3);
console.log(held.length, a, a.indexOf(3));
console.log((a as unknown) === (held as unknown));`),
  ts("V11 a fresh tuple in an array slot", `declare function get(): number[];
(globalThis as any).get = (): [number, number] => [3, 1];
const a = get();
a.sort((x, y) => x - y);
console.log(a, a.length);`),
  ts("V12 packed elements", `declare function get(): boolean[];
const held: [boolean, boolean] = [true, false];
(globalThis as any).get = (): [boolean, boolean] => held;
const a = get();
a[1] = true;
console.log(held, a.every((x) => x));`),
  ts("V13 tuples of two lengths behind one array type", `declare function get(k: number): number[];
const two: [number, number] = [1, 2];
const three: [number, number, number] = [1, 2, 3];
(globalThis as any).get = (k: number): [number, number] | [number, number, number] => (k === 2 ? two : three);
get(2)[0] = 20;
get(3)[2] = 30;
console.log(two, three, get(2).length + get(3).length);`),
];

const BOTH: Row[] = [
  ts("V20 there and back, one object", `type V = [number, number, number];
declare function asT(k: number): V;
declare function asA(): number[];
const held: V = [1, 2, 3];
const list: number[] = [4, 5, 6];
(globalThis as any).asT = (k: number): number[] => (k === 0 ? held : list);
(globalThis as any).asA = (): V => held;
const a = asA();
a[0] = 7;
const t = asT(0);
t[1] = 8;
asT(1)[2] = 60;
console.log(held, a, list, t === held, asT(1).length);`),
  ts("V21 a tuple of one length held in a slot of another; its freeze then stops the shorter", `declare function get(): [number, number];
const three: [number, number, number] = [1, 2, 3];
const arr: number[] = three;
(globalThis as any).get = (): number[] => arr;
const t = get();
t[1] = 20;
console.log(three, t.length);
Object.freeze(three);
try { arr[0] = 9; } catch (e) { console.log((e as Error).message); }
t[0] = 9;`, { fence: { text: RESIZED, stdout: "[ 1, 20, 3 ] 3\nCannot assign to read only property '0' of object '[object Array]'\n" } }),
  ts("V22 a copy of the longer one, while dynamic code can write the array", `declare function get(): [number, number];
const three: [number, number, number] = [1, 2, 3];
const arr: number[] = three;
(globalThis as any).get = (): number[] => arr;
const t = get();
const wide: readonly [number | string, number | string, number | string] = three;
t[1] = 20;
console.log(wide[1]);`, { refused: /the slot would hold a COPY.*S125/ }),
  ts("V23 a tuple of another length is no array's view", `declare function get(): [number, number];
const three: [number, number, number] = [1, 2, 3];
(globalThis as any).get = (): [number, number, number] => three;
console.log("before");
console.log(get().length);`, { fence: { text: /Cannot store object into a '\[number, number\]' slot .*S115/, stdout: "before\n" } }),
  ts("V24 read-only, string, record and one-element tuples; generic, class, record, union, Map and `any` holders", `declare function ro(): readonly [number, number];
declare function str(): [string, string];
declare function one(): [number];
declare function recs(): [{ x: number }, { x: number }];
(globalThis as any).ro = (): number[] => [1, 2];
(globalThis as any).str = (): string[] => ["a", "b"];
(globalThis as any).one = (): number[] => [];
(globalThis as any).recs = (): { x: number }[] => [{ x: 1 }, { x: 2 }];
const r = ro(); console.log(r, r[1], r.includes(2), r.slice(1));
const s = str(); s[0] += "z"; console.log(s, s.join("-"));
const o = one(); console.log(o.length, o[0]);
const q = recs(); q[1].x = 9; console.log(q, q[0].x);
function gen<T>(v: readonly [T, T]): T[] { return [v[1], v[0]]; }
console.log(gen(ro()), gen(str()));
class K { v: [string, string] = str(); set(s: string): void { this.v[1] = s; } }
const k = new K(); k.set("q"); console.log(k.v, k);
const box: { t: [string, string] } = { t: str() }; box.t[0] = "w"; console.log(box, structuredClone(box));
const u: [string, string] | string = Math.random() > 2 ? "no" : str(); console.log(u, Array.isArray(u));
const any: any = str(); console.log(any.length, any[0], any);
const cp: string[] = [...str()]; console.log(cp);
const m = new Map<string, readonly [number, number]>([["a", ro()], ["b", [5, 6]]]);
for (const [key, [x, y]] of m) console.log(key, x + y);`),
  ts("V25 optional and rest tuples", `declare function opt(): [number, number?];
declare function rest(): [number, ...number[]];
(globalThis as any).opt = (): number[] => [1];
(globalThis as any).rest = (): number[] => [1, 2, 3];
console.log(rest());
console.log(opt());`),
  ts("V26 a member's result and a cast of the same array", `type V = [number, number];
declare const reg: { get(): V; all: any };
const store: number[] = [1, 2];
(globalThis as any).reg = { get: (): number[] => store, all: store };
const v = reg.get();
v[0] = 4;
const x = reg.all as V;
x[1] = 7;
console.log(store, x === v);
const back = (reg as any).all as number[];
back.push(5);
console.log(store.length, v.length);`),
  ts("V27 a list of arrays is no list of tuples", `declare function nested(): [number, number][];
(globalThis as any).nested = (): number[][] => [[1, 2]];
console.log("before");
console.log(nested()[0]![1]);`, { fence: { text: /Cannot store object into a '\[number, number\]\[\]' slot .*S115/, stdout: "before\n" } }),
  ts("V28 frozen under one length, written under another", `declare function get(): [number, number];
const three: [number, number, number] = [1, 2, 3];
const arr: number[] = three;
(globalThis as any).get = (): number[] => arr;
const freeze = (x: [number, number]): void => { Object.freeze(x); };
freeze(get());
try { three[2] = 9; } catch (e) { console.log((e as Error).message); }
console.log(Object.isFrozen(three), three);`),
  ts("V29 one Map key under both lengths", `declare function get(): [number, number];
const three: [number, number, number] = [1, 2, 3];
const arr: number[] = three;
(globalThis as any).get = (): number[] => arr;
const seen = new Set<unknown>([three]);
const w = new Map<[number, number], number>([[get(), 1]]);
console.log(seen.has(get()), w.has(get()), (get() as unknown) === (three as unknown));`),
  ts("V30 an array, a longer tuple and a literal held as the tuple, then taken as an array", `type V = [number, number];
declare function get(): V;
declare function back(): number[];
const list: number[] = [1, 2];
(globalThis as any).get = (): number[] => list;
const t: V = get();
(globalThis as any).back = (): V => t;
const b = back();
b.push(3);
console.log(list, b === list);
const three: [number, number, number] = [7, 8, 9];
const arr: number[] = three;
(globalThis as any).get = (): number[] => arr;
const u: V = get();
(globalThis as any).back = (): V => u;
const c = back();
c[0] = 70;
console.log(three, c.length);
(globalThis as any).get = (): V => [5, 6];
const w = get();
(globalThis as any).back = (): V => w;
back().push(1);
console.log(w.length, back());`),
];

defineRows("S164 an array in a tuple's slot, through dynamic code", ARRAY_AS_TUPLE);
defineRows("S164 a tuple in an array's slot, through dynamic code", TUPLE_AS_ARRAY);
defineRows("S164 both ways through dynamic code", BOTH);
