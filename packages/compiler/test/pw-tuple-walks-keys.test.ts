/* Playweft boundSet blockers, PR 2: the callback methods on tuple receivers
 * as live per-position walks (containers/tuple-hofs.ts), the plain readers
 * on mutable tuples, the readonly-tuple test by the checker's tuple target
 * (containers/tuple-receivers.ts), and record indexing by a union of
 * literal keys (exprs/record-union-key.ts). Every run row matches Node on
 * the wasm and wasm-native lanes; each mutates the receiver from inside a
 * callback, or reads the result's key order, so a snapshot or a wrong
 * branch shows in the output. The refusal rows pin the forms that stay
 * refused by name. */
import { describe, test } from "vitest";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("pw-tuple-walks-keys");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUNS: Row[] = [
  row(
    "PWT-01 a type guard narrows a readonly tuple to a mutable one; every and some on it (physics.ts:73)",
    `type P = [number, number, number];
const isP = (v: unknown): v is P => Array.isArray(v) && v.length === 3;
const box = (size: readonly [number, number, number]): string => {
  if (!isP(size) || !size.every((n) => n > 0)) return "no";
  return size.some((n) => n > 2) ? "big" : "small";
};
console.log(box([1, 2, 3]), box([1, -2, 3]), box([1, 1, 1]));
`,
  ),
  row(
    "PWT-02 every and some read each position live and stop at the answer",
    `const t: [number, number, number] = [1, 2, 3];
const seen: string[] = [];
console.log(t.every((v, i) => { seen.push(i + ":" + v); if (i === 0) t[2] = 30; return v > 0; }), seen.join(","));
console.log(t.every((v) => v < 2), t.some((v) => v > 25), t.some((v) => v > 99));
const calls: number[] = [];
console.log(t.some((v, i) => { calls.push(i); t[2] = -1; return i === 1; }), calls, t);
const z: [number, number] = [0, 5];
console.log(z.every((v) => v), z.some((v) => String(v).length - 1));
const pos = (n: number): boolean => n > 0;
console.log(t.every(pos), z.some(pos));
`,
  ),
  row(
    "PWT-03 find, findIndex, findLast and findLastIndex walk in their order and see earlier callbacks' writes",
    `const t: [number, number, number] = [1, 2, 3];
console.log(t.find((v, i) => { if (i === 0) t[1] = 20; return v > 10; }), t.find((v) => v > 99));
console.log(t.findIndex((v) => v === 3), t.findIndex((v) => v === 4));
const order: number[] = [];
console.log(t.findLast((v, i) => { order.push(i); if (i === 2) t[0] = 7; return v > 5; }), order);
console.log(t.findLastIndex((v) => v === 7), t.findLastIndex((v) => v < 0));
const m: [number, string] = [1, "a"];
console.log(m.find((x) => typeof x === "string"), m.findIndex((x) => x === "a"), m.every((x) => x !== undefined));
`,
  ),
  row(
    "PWT-04 forEach and filter read live; forEach answers undefined; filter keeps the value its callback saw",
    `const t: [number, number, number] = [1, 2, 3];
t.forEach((v, i) => { if (i === 0) t[1] = 20; console.log("fe", v, i); });
const r = t.forEach((v) => v * 2);
console.log(r);
console.log(t.filter((v, i) => { if (i === 0) t[2] = 0; return v > 0; }), t);
const words: [string, string] = ["ab", "c"];
console.log(words.filter((w, i) => { words[1] = "zz"; return w.length > 1 && i >= 0; }), words);
const m: [number, string] = [1, "x"];
console.log(m.filter((x) => typeof x === "number"));
`,
  ),
  row(
    "PWT-06b flatMap flattens a tuple result per position, reading the receiver live (GH #553)",
    `const t: [number, number] = [1, 2];
console.log(t.flatMap((x, i): [number, number] => { if (i === 0) t[1] = 5; return [x, x * 10]; }));
const m: [number, string] = [1, "a"];
console.log(m.flatMap((x): readonly [string, number] => [String(x), 0]));
`,
  ),
  row(
    "PWT-05 reduce and reduceRight, with and without an initial value, read live",
    `const t: [number, number, number] = [1, 2, 3];
console.log(t.reduce((a, v) => a + v), t.reduce((a, v, i) => a + v * i, 100), t.reduceRight((a, v) => a + "," + v, "s"));
console.log(t.reduce((a, v, i) => { if (i === 1) t[2] = 9; return a + v; }));
console.log(t.reduceRight((a, v, i) => { if (i === 2) t[0] = 50; return a - v; }));
const acc = t.reduce((a: number[], v) => { a.push(v); return a; }, []);
console.log(acc, t.reduce((a, v, i, arr) => a + arr.length + v, 0));
const m: [number, string] = [1, "x"];
console.log(m.reduce<string>((a, x) => a + String(x), ">"));
const fns: [() => number, () => number] = [() => 1, () => 2];
console.log(fns.reduce((a, f) => a + f(), 0));
`,
  ),
  row(
    "PWT-06 flatMap flattens an array result one level and pushes any other; map still reads live",
    `const t: [number, number, number] = [1, 2, 3];
console.log(t.flatMap((v, i) => { if (i === 0) t[2] = 9; return [v, v * 10]; }), t.flatMap((v) => v + 1));
console.log(t.map((v, i) => { t[2] = 30; return v + i; }));
const words: [string, string] = ["ab", "c"];
console.log(words.flatMap((w) => w.split("")), words.map((w) => w.toUpperCase()));
`,
  ),
  row(
    "PWT-07 a readonly tuple behind an alias reads as readonly; plain readers on mutable tuples",
    `type RP = readonly [number, number];
const rp: RP = [4, 5];
console.log(rp.every((v) => v > 3), rp.indexOf(5), rp.join("-"), rp.includes(4), rp.map((v) => v * 2), rp.at(-1));
const s: [string, string, string] = ["a", "b", "c"];
const k = "b";
console.log(s.join("+"), s.indexOf(k), s.includes("z"), s.at(0), s.concat(["d"]), s.slice(1));
const n: [number, number] = [1, 2];
console.log(n.join(), n.includes(2), n.indexOf(3), n.at(-1), n.concat([3]));
`,
  ),
  row(
    "PWT-07b plain readers on a mutable tuple take record fields as arguments: a data field read runs no code (GH #712)",
    `const s: [string, string] = ["a", "b"];
const o = { k: "a" };
type P = { at: number; name: string };
const p: P = { at: 1, name: "b" };
console.log(s.indexOf(o.k), s.includes(p.name), s.at(p.at), s.indexOf(p.name));
`,
  ),
  row(
    "PWT-07c a readonly tuple's callbacks and plain readers see writes made through a mutable alias (GH #712)",
    `const m: [number, number] = [1, 2];
const r: readonly [number, number] = m;
r.forEach((v, i) => { if (i === 0) m[1] = 9; console.log("fe", v); });
console.log(r.map((v, i) => { if (i === 0) m[1] = 4; return v; }), r.some((v) => v === 4), r.reduce((a, v) => a + v, 0));
m[0] = 5;
console.log(r.includes(5), r.indexOf(4), r.join("-"), r.at(0), r.concat([7]));
const g = <T extends readonly number[]>(t: T): number => t.reduce((a, v) => { m[1] = 20; return a + v; }, 0);
console.log(g(r), g(m));
`,
  ),
  row(
    "PWT-07d plain readers read the tuple after their arguments run: a getter or call argument that writes it is seen (GH #712)",
    `const s: [string, string] = ["a", "b"];
type O = { k: string };
const g: O = { get k() { s[0] = "k"; return "k"; } };
console.log(s.indexOf(g.k), s);
const m: [number, number, number] = [1, 2, 3];
const r: readonly [number, number, number] = m;
let n = 0;
function w(i: 0 | 1 | 2, v: number): number { if (i === 0) m[0] = v; else if (i === 1) m[1] = v; else m[2] = v; n++; return v; }
console.log(r.includes(w(0, 10)), r.indexOf(w(1, 20)), r.at(w(2, 30) - 31), r.join(String(w(0, 5))), r.concat([w(1, 6)], w(2, 7)), m, n);
interface Holder { v: number }
class Writes implements Holder { get v(): number { m[0] = 77; return 77; } }
const viaInterface: Holder = new Writes();
console.log(r.includes(viaInterface.v));
m[0] = 1;
console.log(m.indexOf(new Writes().v));
type Lazy = { v: number };
const lazy: Lazy = { get v() { m[1] = m[1] + 10; return 1; } };
console.log(r.includes(lazy.v), r.slice(lazy.v), m);
const box: { t: [number, number] } = { t: [1, 2] };
function recv(): [number, number] { console.log("recv"); return box.t; }
console.log(recv().includes((console.log("arg"), 2)));
const none: [number, number][] = [];
try { console.log(none[0].includes((console.log("not run"), 1))); } catch (e) { console.log((e as Error).message); }
`,
  ),
  row(
    "PWT-07e a generic argument whose constraint declares a data member may still be bound to a getter (review of GH #712)",
    `const m: [number, number] = [1, 2];
const r: readonly [number, number] = m;
class K { v = 1; }
function f<T extends K>(x: T): number { return m.indexOf(x.v); }
console.log(f(new K()));
console.log(f({ get v() { m[0] = 7; return 7; } }), m);
const o = { v: 1 };
function f2<T extends typeof o>(x: T): number { return m.indexOf(x.v); }
console.log(f2(o), f2({ get v() { m[0] = 8; return 8; } }), m);
function g<T extends typeof o>(x: T): boolean { return r.includes(x.v); }
console.log(g(o), g({ get v() { m[1] = 9; return 9; } }), m);
function h<T extends K>(x: T): boolean { return r.includes(x.v); }
console.log(h(new K()), h({ get v() { m[0] = 6; return 6; } }), m);
`,
  ),
  row(
    "PWT-07f arguments that read host and library members: process.platform against an as-const list, Math.PI, Number.MAX_SAFE_INTEGER",
    `const OSES = ["linux", "darwin", "win32"] as const;
console.log(OSES.includes(process.platform as "linux"));
const PIS = [3, Math.PI] as const;
console.log(PIS.includes(Math.PI), PIS.indexOf(Number.MAX_SAFE_INTEGER as 3));
`,
  ),
  row(
    "PWT-07g a tuple cast to an array type is read after the method's arguments run (GH #766)",
    `const t: [number, number] = [1, 2];
const o = { get v() { t[0] = 9; return 9; } };
console.log((t as readonly number[]).includes(o.v), t[0]);
const u: [number, number] = [1, 2];
let k = 0;
function bump(): number { u[1] = 50 + k++; return 51; }
console.log((u as readonly number[]).indexOf(bump()), (u as number[]).join(String(bump())), u);
`,
  ),
  row(
    "PWT-07h a let receiver reassigned by an argument: the method reads the tuple the receiver evaluated to, not the new one",
    `let t: [number, number, number] = [1, 2, 3];
function re(): number { t = [7, 8, 9]; return 0; }
console.log(t.slice(re()), t);
let u: [number, number, number] = [1, 2, 3];
const o = { get v() { u = [4, 5, 6]; return 1; } };
console.log(u.slice(o.v), u);
let c: [number, number] = [1, 2];
function rc(): number { c = [3, 4]; return 9; }
console.log(c.concat([rc()]), c.includes((c = [5, 6], 1)), c.indexOf((c = [7, 8], 5)), c);
`,
  ),
  row(
    "PWT-08 a flatMap callback returning a tuple with an optional position flattens the positions it has (GH #613)",
    `const t: [number, number] = [1, 2];
console.log(t.flatMap((x): [number, number?] => [x]));
console.log(t.flatMap((x): [number, number?] => (x > 1 ? [x, x] : [x])));
`,
  ),
  row(
    "PWK-01 a literal-union key writes a mixed-field record (physics.ts:144)",
    `interface Q { solid: boolean; step: number; snap: number; slope: number; exclude?: number }
const out: Q = { solid: false, step: 0, snap: 0, slope: 45 };
const opts: { readonly [k: string]: unknown } = { step: 2, snap: 3, exclude: 7 };
for (const k of ["step", "snap"] as const) {
  const v = opts[k];
  if (typeof v === "number") out[k] = v;
}
console.log(out.step, out.snap, JSON.stringify(out));
`,
  ),
  row(
    "PWK-02 an optional field written by key takes Node's place in the key order",
    `interface Q { solid: boolean; step: number; snap: number; slope: number; exclude?: number }
const o2: Q = { solid: true, step: 1, snap: 1, slope: 0 };
for (const k of ["exclude", "slope"] as const) o2[k] = 9;
console.log(JSON.stringify(o2), Object.keys(o2));
const o3: Q = { exclude: 1, solid: true, step: 1, snap: 1, slope: 0 };
const which: "exclude" | "step" = Math.random() > 2 ? "step" : "exclude";
o3[which] = 5;
console.log(JSON.stringify(o3), o3);
interface R { a: string; b?: number; c?: number }
const r: R = { a: "x" };
for (const k of ["c", "b"] as const) r[k] ??= 4;
console.log(JSON.stringify(r));
`,
  ),
  row(
    "PWK-03 a literal-union key reads the named field at the union of their types",
    `interface Q { solid: boolean; step: number; exclude?: number }
const q: Q = { solid: false, step: 2 };
const rk: "solid" | "step" = Math.random() > 2 ? "step" : "solid";
const got = q[rk];
console.log(got, typeof got);
const kk: "step" | "exclude" = Math.random() > 2 ? "exclude" : "step";
console.log(q[kk]);
const ks: (keyof Q)[] = ["solid", "step", "exclude"];
for (const k of ks) console.log(k, q[k]);
`,
  ),
  row(
    "PWK-04 the receiver, the key and the value evaluate once, in that order",
    `interface Q { solid: boolean; step: number; snap: number }
const out: Q = { solid: true, step: 1, snap: 2 };
const log: string[] = [];
const rec = (): Q => { log.push("recv"); return out; };
const key = (): "step" | "snap" => { log.push("key"); return "snap"; };
const val = (): number => { log.push("val"); return 11; };
rec()[key()] = val();
console.log(log.join(","), out.snap, out.step, rec()[key()], log.length);
let o: Q = { solid: false, step: 3, snap: 4 };
const o2: Q = { solid: true, step: 30, snap: 40 };
const kk: "step" | "solid" = Math.random() > 2 ? "solid" : "step";
console.log(o[(o = o2, kk)], o.step);
`,
  ),
  row(
    "PWK-05 number-literal keys, and a key bound through a generic instance",
    `interface N { 0: string; 1: number; name: string }
const n: N = { 0: "zero", 1: 1, name: "n" };
const i: 0 | 1 = Math.random() > 2 ? 0 : 1;
console.log(n[i]);
const j: 0 | 1 = Math.random() > 2 ? 1 : 0;
const m: { 0: number; 1: number; tag: string } = { 0: 1, 1: 2, tag: "t" };
m[j] = 7;
console.log(JSON.stringify(m));
interface Q { solid: boolean; step: number; snap: number }
const out: Q = { solid: true, step: 1, snap: 2 };
function setNum<K extends "step" | "snap">(q: Q, k: K, v: number): void { q[k] = v; }
setNum(out, Math.random() > 2 ? "step" : "snap", 42);
console.log(out.snap, out.step);
`,
  ),
  row(
    "PWT-F1 a map result cast to a tuple fills it, wherever the cast stands (GH #1318)",
    `type P3 = [number, number, number];
type S2 = readonly [a: string, b: string];
interface Box { min: P3; max: P3 }
const dbl = (x: number): number => x * 2;
const at = (d: number): P3 => [d * 1.4, d + 0.6, 2];
const way = [...Array(3).keys()].map((i) => at(i).map(Math.round) as P3);
const ret = (p: P3): P3 => p.map((x, i) => x * 10 + i) as P3;
const pair = <T, U>(p: [T, T], f: (x: T) => U): [U, U] => p.map((x) => f(x)) as [U, U];
const t: P3 = [1, 2, 3];
const u = t.map(dbl) as P3;
const box: Box = { min: (u.map(dbl) as P3), max: t.map(dbl) as unknown as P3 };
box.min = (box.min.map(dbl) as P3).map((x) => x + 1) as P3;
u[0] = 50;
console.log(way, JSON.stringify(way), ret(t), box, u, u.length, u === t, t);
const names = [7, 8].map((n) => "n" + n) as [string, string] satisfies S2;
const [x, y] = names;
console.log(x, y, names, [0, 1, 2].map((k, i, all) => (5 >> k) & all.length) as P3);
console.log(pair([1, 2], (n) => n + 1), pair(["a", "bb"], (s) => s.length)[1]);
const none: number[] = [];
try {
  const w = t.map((v, i) => { console.log("call", v); if (i === 1) throw new Error("stop"); t[1] = 20; return none[0]!; }) as P3;
  console.log(w);
} catch (e) {
  console.log((e as Error).message, t);
}
function total(l: readonly number[]): number { let n = 0; for (const v of l) n += v; return n; }
console.log(total(t), total(ret(t)));
`,
  ),
  row(
    "PWT-F2 a list under a tuple type is read, written and measured as the list it is (GH #1318)",
    `type P2 = [string, string];
const lies = (x: string[]): x is P2 => x.length > 0;
const f = (s: string): void => {
  const xs = s.split("=");
  console.log((xs as P2)[1], (xs as P2).length);
  if (!lies(xs)) return;
  for (let i = 0; i < x2(xs); i++) console.log(i, xs[i]);
  xs[1] = "w";
  xs[0] += "!";
  console.log(xs[0], xs[1], xs.length, xs);
};
const x2 = (l: string[]): number => l.length;
f("k=v");
f("k");
f("a=b=c");
const [k, v] = "k".split("=") as P2;
console.log(k, v, "k".split("=") as P2);
`,
  ),
  // Compiled, the list would have these two run into the resized tuple, which
  // stops the program (S115).
  row(
    "PWT-F3 a program that builds without a list under a tuple type runs as if it were not compiled (GH #1318)",
    `const t: [number, number] = [1, 2];
const xs = ["k", "v"];
const o: { f: any } = { f: <T,>(q: T) => { const s = (xs as [string, string])[0]; const y: any = t; y.pop(); return s; } };
if (o.f) o.f(1);
console.log("end");
`,
  ),
  row(
    "PWT-F4 the same for the length of a missing list (GH #1318, GH #1385)",
    `const t: [number, number] = [1, 2];
const g = (k: number): string[] | undefined => (k ? ["k", "v"] : undefined);
try { const n: number = (g(0) as [string, string]).length; void n; } catch { const y: any = t; y.pop(); }
console.log("end");
`,
  ),
];

const REFUSALS: { row: Row; expected: string }[] = [
  {
    row: row("PWT-R1 a thisArg stays refused", `const t: [number, number] = [1, 2];\nconsole.log(t.every((v) => v > 0, null));\n`),
    expected: "'.every with 2 arguments'",
  },
  {
    row: row(
      "PWT-R2 a callback that writes through the array parameter stays refused (GH #122)",
      `const t: [number, number] = [1, 2];\nconsole.log(t.some((v, i, arr) => { arr[0] = 3; return v > 0; }));\n`,
    ),
    expected: "'[number, number].some with a callback that takes the array'",
  },
  {
    row: row(
      "PWT-R3 a reduce callback that keeps the array parameter stays refused (GH #122)",
      `const t: [number, number] = [1, 2];\nconst keep: number[][] = [];\nconsole.log(t.reduce((a, v, i, arr) => { keep.push(arr); return a + v; }, 0));\n`,
    ),
    expected: "'[number, number].reduce with a callback that takes the array'",
  },
  {
    row: row(
      "PWT-R5 join on a mutable tuple of objects stays refused (a toString could write the tuple)",
      `class C { constructor(public n: number) {} toString(): string { return "c"; } }\nconst t: [C, C] = [new C(1), new C(2)];\nconsole.log(t.join(","));\n`,
    ),
    expected: "'[C, C].join'",
  },
  {
    row: row(
      "PWK-R1 a literal-union key on a mixed-field record with a get/set accessor stays refused",
      `interface Q { solid: boolean; step: number; snap: number }\nconst q: Q = { solid: true, get step() { return 1; }, set step(v: number) { console.log(v); }, snap: 2 };\nconst k: "step" | "snap" = Math.random() > 2 ? "step" : "snap";\nq[k] = 3;\nconsole.log(q.snap);\n`,
    ),
    expected: "SC1090 dynamic keyed writes to records without an index signature",
  },
  {
    row: row(
      "PWK-R2 a literal-union key naming fields of incompatible types refuses the value by name",
      `interface Q { solid: boolean; step: number }\nconst q: Q = { solid: true, step: 1 };\nconst k: "solid" | "step" = Math.random() > 2 ? "solid" : "step";\nconst v: unknown = 3;\nq[k] = v as never;\nconsole.log(q);\n`,
    ),
    expected: "SC1090 'number' values where 'boolean' is expected",
  },
  ...([
    ["R1 the program resizes such a tuple through an array", "const l: number[] = t;\nconst u = t.map((x) => { l.length = 1; return x; }) as P3;", "SC2002"],
    ["R2 the callback gets the array", "const u = t.map((x, i, all) => { all.pop(); return x; }) as P3;", "with a callback that takes the array"],
    ["R3 the callback takes more than its type says", "const g = (x: number, i = 5): number => x + i;\nconst f: (x: number) => number = g;\nconst u = t.map(f) as P3;", "SC2002"],
    ["R4 the callback is a function out of a list", "const fs: ((x: number) => number)[] = [(x) => x];\nconst u = t.map(fs[0]!) as P3;", "SC2002"],
    ["R5 an unknown function gets the array", "const fs: ((l: number[]) => void)[] = [(l) => { l.pop(); }];\nconst u = t.map((x) => { fs[0]!(t); return x; }) as P3;", "SC2002"],
    ["R6 the tuple is a copy of a list out of an any", "const q = [1, 2, 3];\nconst h = (a: any): P3 => a;\nconst u = h(q).map((x) => { q.pop(); return x; }) as P3;", "SC2002"],
    ["R7 a list", "const u = [...t].map((x) => x) as P3;", "SC2002"],
    ["R8 a literal with a spread", "const u = [...[1, 2], 3].map((x) => x) as P3;", "SC2002"],
    ["R9 the tuple is parsed from JSON, and something else keeps it", "let keep: any;\nconst h = (): P3 => (keep = JSON.parse(\"[1,2,3]\"));\nconst u = h().map((x) => { keep.pop(); return x; }) as P3;", "SC2002"],
    ["R10 a copy of the tuple under another type is resized", "const w: [number | string, number, number] = t;\nconst l: (number | string)[] = w;\nconst u = t.map((x) => { l.pop(); return x; }) as P3;", "SC2002"],
  ] as const).map(([id, src, expected]) => ({
    row: row(`PWT-F${id}: a map result cast to a tuple is refused (GH #1318)`, `type P3 = [number, number, number];\nconst t: P3 = [1, 2, 3];\n${src}\nconsole.log(u);\n`),
    expected,
  })),
];

describe("tuple walks and literal-union record keys (Playweft boundSet, PR 2)", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
});
