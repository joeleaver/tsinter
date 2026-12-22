/* GH #778: the read of a dual member (types/dual-members.ts), a data field
 * some literal supplies with a getter, is a call: an operand before it is
 * read first, and no fold drops or repeats it (mayRunGetter and
 * holdGetterRead, lowering/exprs/operands.ts), and a write whose value may
 * run one holds its receiver and key first (holdWriteOperands,
 * lowering/exprs/operand-hold.ts). */
import { describe, test } from "vitest";
import { checkBuilds, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("getter-operand-order");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUNS: Row[] = [
  row(
    "GOO-01 GH #778: a getter that writes an array, after the array in one console.log",
    `const arr: number[] = [1, 2];
type R = { v: number };
const plain: R = { v: 1 };
const x: R = { get v() { arr.push(99); return 5; } };
console.log(plain.v);
console.log(arr, x.v);
`,
  ),
  row(
    "GOO-02 a getter in the middle and last operand, writing an array, a record, a tuple and a variable: console.log, function, method and constructor calls, template, binary, array and object literals",
    `const arr: number[] = [1, 2];
type Rec = { n: number };
type Tup = [number, string];
const rec: Rec = { n: 0 };
const tup: Tup = [0, "a"];
let cap = 0;
let runs = 0;
type G = { a: number; r: number; t: number; c: number; u: string | undefined; o: Rec; tt: Tup; un: number | string; b: boolean };
const g: G = {
  get a() { runs++; arr.push(7); return arr.length; },
  get r() { runs++; rec.n++; return rec.n; },
  get t() { runs++; tup[0]++; return tup[0]; },
  get c() { runs++; cap++; return cap; },
  get u(): string | undefined { runs++; return "u" + runs; },
  get o() { runs++; return { n: runs }; },
  get tt(): Tup { runs++; return [runs, "tt"]; },
  get un(): number | string { runs++; return runs % 2 ? runs : "s" + runs; },
  get b() { runs++; return true; },
};
console.log("log", rec, g.r, rec, g.r);
console.log("log", tup, g.t, tup);
console.log("log", cap, g.c, cap);
console.log("log %s %d", cap, g.c, rec, g.r);
function f(p: number, q: number, r: number): string { return p + "," + q + "," + r; }
function h(p: number[], q: number, r: number): string { return p.length + "," + q + "," + r; }
console.log(f(cap, g.c, cap), f(rec.n, g.r, rec.n), f(tup[0], g.t, tup[0]), f(arr.length, g.a, arr.length), h(arr, g.a, arr.length));
class K { s: string; constructor(p: number, q: number, r: number) { this.s = f(p, q, r); } m(p: number, q: number, r: number) { return f(p, q, r); } }
const k = new K(cap, g.c, cap);
console.log(k.s, k.m(cap, g.c, cap), k.m(rec.n, rec.n, g.r));
console.log(\`\${cap} \${g.c} \${cap} \${rec.n} \${g.r} \${arr} \${g.a}\`);
console.log(cap + g.c, cap * g.c + cap, rec.n - g.r, "" + arr + g.a, cap === g.c, cap < g.c);
console.log([cap, g.c, cap], { p: cap, q: g.c, r: cap }, [rec.n, g.r], [...arr, g.a, arr.length]);
`,
  ),
  row(
    "GOO-03 a getter's read is neither dropped nor repeated by a fold: typeof, nullish tests, in, slice, switch, isArray, instanceof, Object.is, conditions",
    `const arr: number[] = [1, 2];
type Rec = { n: number };
type Tup = [number, string];
const rec: Rec = { n: 0 };
const tup: Tup = [0, "a"];
let cap = 0;
let runs = 0;
type G = { a: number; r: number; t: number; c: number; u: string | undefined; o: Rec; tt: Tup; un: number | string; b: boolean };
const g: G = {
  get a() { runs++; arr.push(7); return arr.length; },
  get r() { runs++; rec.n++; return rec.n; },
  get t() { runs++; tup[0]++; return tup[0]; },
  get c() { runs++; cap++; return cap; },
  get u(): string | undefined { runs++; return "u" + runs; },
  get o() { runs++; return { n: runs }; },
  get tt(): Tup { runs++; return [runs, "tt"]; },
  get un(): number | string { runs++; return runs % 2 ? runs : "s" + runs; },
  get b() { runs++; return true; },
};
class K { s = 1; }
runs = 0;
console.log(typeof g.a, runs, typeof g.un, runs, typeof g.u, runs);
void g.a; g.a; console.log(runs);
console.log(g.u === undefined, runs, g.u == null, runs, g.u ?? "d", runs, g.u?.length, runs);
console.log("n" in g.o, runs, g.tt.slice(0), runs, g.tt.length, runs);
switch (g.un) { case "q": console.log("q"); break; case 3: console.log(3); break; default: console.log("def"); }
console.log(runs, Array.isArray(g.tt), runs, g.o instanceof K, runs, Object.keys(g.o), runs, Object.is(g.a, g.a), runs);
console.log(g.b ? 1 : 2, runs, g.a && g.b, runs, !g.b, runs, g.a > 0 || g.b, runs);
console.log(Object.assign({ n: 1 }, g.o), runs, Object.hasOwn(g.o, "n"), runs, String(g.a), runs, Object.freeze(g.o), runs);
console.log([3, 1, 2].slice(0, g.a).length, "abc".indexOf("b", g.a), [1].concat(g.a), runs);
`,
  ),
  row(
    "GOO-04 the same reads over a plain literal and one with getters: spreads, == null, typeof, a unit console argument, %j, isArray, isView, for-of, switch, writes",
    `let runs = 0;
type O = { n: number; m: string };
type L1 = { k: "a"; o: O; un: number | string | undefined; nn: number | null | undefined; u: undefined; arr: number[]; tt: [number, number]; su: string | number[]; sy: symbol; oo: O | undefined; bx: number | string | boolean };
const S = Symbol("s");
const g: L1 = {
  get k(): "a" { runs++; return "a"; }, get o() { runs++; return { n: runs, m: "m" }; },
  get un(): number | string | undefined { runs++; return runs % 2 ? runs : "s"; },
  get nn(): number | null | undefined { runs++; return runs % 3 === 0 ? null : runs % 3 === 1 ? undefined : runs; },
  get u(): undefined { runs++; return undefined; }, get arr() { runs++; return [runs, 1]; },
  get tt(): [number, number] { runs++; return [runs, 2]; }, get su(): string | number[] { runs++; return runs % 2 ? "x" : [runs]; },
  get sy() { runs++; return S; }, get oo(): O | undefined { runs++; return runs % 2 ? { n: runs, m: "q" } : undefined; },
  get bx(): number | string | boolean { runs++; return runs % 2 ? runs : "b"; },
};
const p: L1 = { k: "a", o: { n: 1, m: "p" }, un: 3, nn: null, u: undefined, arr: [1], tt: [1, 2], su: "s", sy: S, oo: { n: 4, m: "z" }, bx: true };
for (const x of [p, g]) {
  runs = 0;
  console.log({ ...x.o }, runs);
  console.log({ ...x.o, n: 7 }, runs);
  const dflt = { n: 0, m: "d" };
  console.log({ ...dflt, ...x.o }, runs);
  console.log({ ...dflt, ...x.oo }, runs, { ...dflt, ...x.oo }, runs);
  console.log(x.nn == null, runs, x.nn != null, runs, x.nn == null, runs);
  console.log(typeof x.un === "number", runs, typeof x.bx === "object", runs, typeof x.su === "string", runs, typeof x.bx !== "string", runs);
  console.log(x.u, runs); console.log("%s %j", x.u, x.sy, runs);
  console.log(Array.isArray(x.su), runs, Array.isArray(x.arr), runs, Array.isArray(x.o), runs, ArrayBuffer.isView(x.arr), runs);
  for (const e of x.arr) console.log(e, runs);
  for (const e of x.tt) console.log(e, runs);
  for (const [i, e] of x.arr.entries()) console.log(i, e, runs);
  const r: { a: number } = { a: 1 };
  console.log(r[x.k], runs, runs);
  switch (x.un) { case 3: console.log("three", runs); break; case "s": console.log("s", runs); break; default: console.log("d", runs); }
  switch (x.k) { case "a": console.log("A", runs); }
  x.o.m = "w"; console.log(runs); x.arr[0] = 4; x.arr.push(1); console.log(runs);
  console.log(x.tt.length, runs, x.arr.length, runs, x.tt.slice(1), runs, x.o.m.length, runs, \`\${x.o.n}\${x.o.m}\`, runs);
  console.log("n" in x.o, runs, Object.keys(x.o), runs, Object.entries(x.o), runs, x.arr.map((v) => v + 1), runs, JSON.stringify(x.o), runs);
}
`,
  ),
  row(
    "GOO-05 a getter's answer as a spread source runs in the spread's place; brand and presence tests over it",
    `type O = { n: number; m?: string };
type T = { o: O; q: O | undefined; c: K; e: { x?: number }; w: O | null };
let runs = 0;
class K { #p = 1; static has(x: T): boolean { return #p in x.c; } }
const kk = new K(); const ee: { x?: number } = {};
const g: T = {
  get o(): O { runs++; return { n: runs }; },
  get q(): O | undefined { runs++; return runs % 2 ? { n: runs, m: "q" } : undefined; },
  get c() { runs++; return kk; }, get e(): { x?: number } { runs++; return ee; }, get w(): O | null { runs++; return runs % 2 ? null : { n: runs }; },
};
class Box { t: T; constructor(t: T) { this.t = t; } }
const b = new Box(g);
let cap = 10;
function eff(): number { return cap++; }
const z = { a: eff(), ...g.o, k: eff(), l: runs };
console.log(z, cap, runs);
const base = { n: 0, m: "base" };
const y: O = { ...base, ...g.o };
console.log(y, Object.keys(y), runs);
const w = { ...g.o, ...g.q, l: runs };
console.log(w, runs);
const w2 = { ...g.o, ...g.q, l: runs };
console.log(w2, runs);
const v = { ...g.o, ...g.o, n: eff() };
console.log(v, runs);
console.log(K.has(g), runs, g.c instanceof K, runs);
console.log(b.t.o.n, runs, [b.t.o.n, runs], typeof b.t.o.n, runs, b.t.w === null, runs, b.t.w == null, runs, b.t.w?.n, runs);
if (g.q !== undefined) console.log("defined", runs); else console.log("undef", runs);
const { ...rest } = g.o; console.log(rest, runs);
console.log(JSON.stringify({ ...g.o, m: "after" }), runs);
`,
  ),
  row(
    "GOO-06 an assignment target is evaluated before a getter on the right that reassigns its binding, a class's getter included",
    `type O = { n: number }; type T = { r: number };
const first: O = { n: 1 }; const second: O = { n: 2 }; let o = first;
const g: T = { get r() { o = second; return 7; } };
o.n = g.r; console.log(first, second);
function f() { o = first; return 9; }
o = second; o.n = f(); console.log(first, second);
class C { get r() { o = second; return 11; } } const c = new C();
o = first; o.n = c.r; console.log(first, second);
let xs = [1, 2]; const ys = [3, 4]; let i = 0;
const h: { v: number; w: number } = { get v() { xs = ys; return 5; }, get w() { i = 1; return 6; } };
const keep = xs; xs[0] = h["v"]; console.log(keep, ys); xs[i] = h.w; console.log(ys, i);
xs = keep; i = 0; xs[i] += h.w; console.log(xs, i);
o = first; o.n += g.r; console.log(first, second);
let s: { a?: number } = {}; const s2: { a?: number } = {}; const s1 = s;
const q: { v: number } = { get v() { s = s2; return 3; } };
s.a = q.v; console.log(s1, s2);
`,
  ),
  row(
    "GOO-07 getters that reassign the bindings the operands around them read: array, string, Map and Object methods, format specifiers, comparisons",
    `let xs = [3, 1, 2]; const orig = xs; let str = "abc"; let key = "k"; let o: { n: number; m?: number } = { n: 1 }; const o1 = o;
let mp = new Map<string, number>(); const m1 = mp;
const g: { v: number; s: string; o: { n: number; m?: number }; f: boolean; a: number[]; u: number | undefined } = {
  get v() { xs = [9]; str = "zz"; key = "changed"; o = { n: 50 }; mp = new Map(); return 1; },
  get s() { str = "yy"; key = "s"; return "b"; }, get o(): { n: number; m?: number } { o = { n: 60 }; xs = [8, 8]; return { n: 5 }; },
  get f() { xs = [0]; return true; }, get a() { xs = [7]; return [1]; }, get u(): number | undefined { xs = [6]; o = { n: 70 }; return undefined; },
};
function reset(): void { xs = orig; str = "abc"; key = "k"; o = o1; mp = m1; }
console.log(xs.includes(g.v), xs); reset();
console.log(xs.indexOf(g.v), xs.at(g.v)); reset();
xs.push(g.v); console.log(orig, xs); reset();
console.log(xs.splice(g.v, g.v, g.v), orig, xs); reset();
console.log(str.indexOf(g.s), str); reset();
console.log(str.padEnd(6, g.s), str.slice(g.v), str); reset();
mp.set(key, g.v); console.log(m1, mp); reset();
console.log(Object.assign(o, g.o), o1, o); reset();
console.log(Object.is(o, g.o), o === g.o, xs[g.v], xs); reset();
console.log([...xs, ...g.a, ...xs], [xs, g.v, xs], { ...o, k: g.v, z: o.n }); reset();
console.log(xs.concat(g.a), xs, xs.length + g.v, \`\${str}\${g.s}\${str}\`); reset();
console.log(o.n, g.u ?? o.n, g.u === undefined ? o.n : 0, xs.length, str + g.s + str, Math.max(xs.length, g.v, xs.length)); reset();
console.log("%s %d %j %O", str, g.v, o, xs, str); reset();
console.log([o.n, typeof g.v, o.n, typeof g.u === "number", o.n, g.u == null, xs.length]); reset();
console.log(o.n < g.v, str < g.s, str === g.s, xs.join(g.s), String(g.v), xs.slice(g.v, xs.length)); reset();
`,
  ),
  row(
    "GOO-08 the target of an assignment is evaluated before a getter the right side reads through a const key: a field, an element, an optional field, a keyed record, a pattern target",
    `type O = { n: number };
const first: O = { n: 1 }; const second: O = { n: 2 }; let o = first;
const h: { r: number } = { get r() { o = second; return 7; } };
const key = "r";
o.n = h[key];
console.log("A", first.n, second.n);
o = first; first.n = 1; second.n = 2;
o.n = h.r;
console.log("B", first.n, second.n);
o = first; first.n = 1; second.n = 2;
o.n += h[key];
console.log("C", first.n, second.n);
const xs: number[] = [0]; const ys: number[] = [0]; let zs = xs;
const a: { r: number } = { get r() { zs = ys; return 8; } };
zs[0] = a[key];
console.log("E", xs, ys);
o = first; first.n = 1; second.n = 2;
({ r: o.n } = h);
console.log("F", first.n, second.n);
type P = { n: number; m?: number };
const pf: P = { n: 1 }; const ps: P = { n: 2 }; let p = pf;
const b: { r: number } = { get r() { p = ps; return 7; } };
p.m = b[key];
console.log("G", pf, ps);
p = pf; p["n"] = b.r;
console.log("H", pf, ps);
let i = 0; const js = [0, 0]; const c: { r: number } = { get r() { i = 1; return 9; } };
js[i] = c[key]; console.log("I", js);
const mm: Record<string, number> = {}; let k2 = "x"; const e: { r: number } = { get r() { k2 = "y"; return 3; } };
mm[k2] = e[key]; console.log("J", mm);
`,
  ),
  row(
    "GOO-09 the same for compound and logical updates, tuples, length, statics and an assignment used as a value, with the key bound, a template, destructured or read through a call",
    `const xs = [1, 2, 3], ys = [10, 20, 30]; let zs = xs; let i = 0; let n = 0;
const h: { r: number; k: string; l: number } = { get r() { n++; zs = ys; i = 2; return 7; }, get k() { n++; return "b"; }, get l() { n++; zs = ys; return 1; } };
const key = "r", t = \`r\` as const;
zs[i] += h[key]; console.log(xs, ys, n); zs = xs; i = 0;
zs[i] = h[t]; console.log(xs, ys, n); zs = xs; i = 0;
zs[i] ??= h[key]; console.log(xs, ys, n); zs = xs; i = 0;
const { [key]: d } = h; zs[1] = d; console.log(xs, ys, n); zs = xs; i = 0;
const via = () => h; zs[i] = via()[key]; console.log(xs, ys, n); zs = xs; i = 0;
zs.length = h.l; console.log(xs, ys, n); zs = xs; i = 0;
const t1: [number, string] = [1, "a"], t2: [number, string] = [2, "b"]; let tt = t1;
const g: { r: number } = { get r() { tt = t2; return 9; } };
tt[0] = g[key]; console.log(t1, t2); tt = t1; tt[0] += g[key]; console.log(t1, t2);
const rec: Record<string, number> = { a: 1, b: 2 }; rec[h.k] = h.r; console.log(rec, n);
rec[h.k] += h.r; console.log(rec, n); rec[h.k]++; console.log(rec, n);
zs = xs; i = 0; const val = (zs[i] = h.r); console.log(val, xs, ys, n);
const m1 = { n: 1 }, m2 = { n: 2 }; let m = m1; const e: { r: number } = { get r() { m = m2; return 4; } };
const v2 = (m.n = e.r); console.log(v2, m1, m2); m = m1; m.n = 3 * e.r + (e.r > 1 ? e.r : 0); console.log(m1, m2);
const st: { s: string } = { s: "z" }, st2: { s: string } = { s: "y" }; let sv = st; const f: { r: string } = { get r() { sv = st2; return "R"; } };
sv.s = \`\${f.r}!\`; console.log(st, st2); sv = st; sv.s += f.r; console.log(st, st2);
class K { static q = 1; q = 1 } const ka = new K(), kb = new K(); let kk = ka; const kg: { r: number } = { get r() { kk = kb; return 6; } };
K.q = kg[key]; kk = ka; kk.q = kg[key]; console.log(K.q, ka, kb); kk = ka; kk.q += kg[key]; console.log(ka, kb); kk = ka; kk.q *= kg.r; console.log(ka, kb);
`,
  ),
  row(
    "GOO-10 a receiver nothing rebinds is not copied to a local: a setter-only parameter takes a wider accessor object (S125)",
    `let av = 1; const acc = { b: 2, get x() { return av; }, set x(v: number) { av = v; } };
type W = { set x(v: number) }; class C { t = 0; get v() { this.t++; return 5 + this.t; } } const c = new C();
function put(p: W): void { p.x = c.v; }
function re(p: W): void { p.x = c.v; p = { set x(v: number) { console.log("s", v); } }; p.x = c.v; }
function deep(w: { pt: W }): void { w.pt.x = c.v; }
function el(w: W[]): void { w[0]!.x = c.v; }
class H { pt: W; constructor(p: W) { this.pt = p; } go(): void { this.pt.x = c.v; } }
put(acc); console.log(av, c.t); re(acc); console.log(av, c.t); deep({ pt: acc }); console.log(av, c.t);
el([acc]); console.log(av, c.t); new H(acc).go(); console.log(av, c.t);
let pn = 1; const pt = { get x() { return pn; }, set x(v: number) { pn = v; } };
function bump(q: { get x(): number; set x(v: number) }): number { q.x = q.x + 10; q.x += 1; return q.x; }
console.log(bump(pt), pn);
`,
  ),
  row(
    "GOO-11 `??=` whose target or value a getter answers: the receiver and the key are read once, before the value",
    `type I = { n?: number; m?: number };
let n = 0; const a: I = {}, b: I = {}; let o = a;
const g: { r: number; k: string; q: I; s: string } = { get r() { n++; o = b; return 5; }, get k() { n++; return "n"; }, get q() { n++; return a; }, get s() { n++; return "zz"; } };
o.n ??= g.r; console.log(a, b, n); o = a; o["m"] ??= g["r"]; console.log(a, b, n);
const gq: { q: I } = { get q() { n++; return b; } }; const pq: { q: I } = { q: a };
pq["q"].m ??= 1; console.log(a, n);
interface T { k: "a"; o: { n?: number } }
const x: T = { get k(): "a" { n++; return "a"; }, get o(): { n?: number } { n++; return {}; } };
const y: T = { k: "a", o: {} };
x["o"].n ??= 1; console.log(n); y["o"].n ??= 2; y.o["n"] ??= 3; console.log(y, n);
const r: Record<string, number> = {}; const kg: { k: string } = { get k() { n++; return "kk"; } };
r[kg.k] ??= 3; console.log(r, n); r[kg.k] ??= 4; console.log(r, n);
`,
  ),
  row(
    "GOO-12 a key a getter answers is evaluated once: computed literal keys, `in`, keyed reads, writes, updates and patterns, and the same over plain data",
    `let n = 0; const g: { r: number; s: string } = { get r() { n++; return 5; }, get s() { n++; return "zz"; } };
const x: { k: string } = { k: "a" }; const xg: { k: string } = { get k() { n++; return "kk"; } };
const r: Record<string, number> = { zz: 1 };
console.log({ [x.k]: 1 }, { [xg.k]: 2, [g.s]: 3 }, n); console.log(x.k in r, xg.k in r, g.s in r, n);
console.log(r[g.s], n); r[xg.k] = g.r; console.log(r, n);
delete r[g.s]; console.log(r, n);
{
let n = 0; const xg: { k: "a" | "b" } = { get k(): "a" | "b" { n++; return "b"; } }; const p: { k: "a" | "b" } = { k: "a" };
const o = { a: 1, b: 2 }; console.log(o[xg.k], o[p.k], n); o[xg.k] = 7; o[p.k] = 8; o[xg.k] += 1; console.log(o, n);

const lit: { k: "a" } = { get k(): "a" { n++; return "a"; } }; console.log(o[lit.k], lit.k in o, { [lit.k]: 1 }, n); o[lit.k] = 3; o[lit.k]++; const { [lit.k]: y } = o; console.log(o, y, n);
}
`,
  ),
];

/** Real children: wasm-native runs it, the wasm lane (whose test host has
 * none) checks that it builds. */
const CHILD: Row = row(
  "GOO-13 execSync and execFileSync read each option a getter answers once, in the order written, and plain data of the same types",
  `import { execSync, execFileSync } from "node:child_process";
const log: string[] = [];
type O = { c: string; i: string | undefined; j: string; cwd: string; tm: number; mb: number; enc: "utf8" };
const o: O = {
  get c() { log.push("c"); return "cat; pwd"; }, get i() { log.push("i"); return "in\\n"; }, get j() { log.push("j"); return "jj\\n"; },
  get cwd() { log.push("cwd"); return "/"; }, get tm() { log.push("tm"); return 5000; }, get mb() { log.push("mb"); return 100000; }, get enc(): "utf8" { log.push("enc"); return "utf8"; } };
const plain: O = { c: "cat", i: undefined, j: "pj", cwd: "/", tm: 1000, mb: 1000, enc: "utf8" };
console.log(execSync(o.c, { timeout: o.tm, input: o.i, encoding: o.enc, cwd: o.cwd, maxBuffer: o.mb }));
console.log(log.splice(0).join());
console.log(execFileSync("cat", [], { input: o.j, encoding: "utf8" })); console.log(log.splice(0).join());
console.log(execSync(plain.c, { input: plain.j, encoding: "utf8" }), execSync("echo e", { input: plain.i, encoding: "utf8" }));
interface EO { cwd?: string; encoding: "utf8"; input?: string; maxBuffer?: number; stdio?: "pipe"; timeout?: number; windowsHide?: boolean }
interface I { opts: EO; input: string | undefined }
const x: I = { opts: { encoding: "utf8", input: "plain" }, input: "p2" };
const g: I = { get opts(): EO { log.push("opts"); return { encoding: "utf8", input: "got" }; }, get input() { log.push("input"); return "gi"; } };
for (const v of [x, g]) {
  console.log(execSync("cat", v.opts), log.splice(0).join());
  console.log(execSync("cat", { encoding: "utf8", input: v.input }), log.splice(0).join());
}
`,
);

describe("GH #778: a getter's read keeps its place among the operands", () => {
  for (const r of RUNS) {
    test(r.id, { timeout: 240_000 }, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  test(`${CHILD.id} (wasm-native)`, { timeout: 240_000 }, () => checkRow(scratch, CHILD, "wasm-native"));
  test(`${CHILD.id} builds on wasm`, { timeout: 240_000 }, () => checkBuilds(scratch, CHILD, "wasm"));
});
