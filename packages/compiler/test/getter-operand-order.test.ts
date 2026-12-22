/* GH #778: the read of a dual member (types/dual-members.ts), a data field
 * some literal supplies with a getter, is a call: an operand before it is
 * read first, and no fold drops or repeats it (mayRunGetter and
 * holdGetterRead, lowering/exprs/operands.ts). The refusals at the end are
 * the folds that would skip the getter or run it twice. */
import { describe, test } from "vitest";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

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
];

const HEAD = `interface T { k: "a"; o: { n?: number } }
let runs = 0;
const x: T = { get k(): "a" { runs++; return "a"; }, get o(): { n?: number } { runs++; return {}; } };
`;

const REFUSES: { row: Row; expected: string }[] = [
  {
    row: row("GOO-R1 a computed key a getter answers", `${HEAD}console.log({ [x.k]: 1 }, runs);\n`),
    expected: "SC1090 computed property keys",
  },
  {
    row: row("GOO-R2 an `in` key a getter answers", `${HEAD}const r: { a: number } = { a: 1 };\nconsole.log(x.k in r, runs);\n`),
    expected: "SC1090 'in' with computed (non-literal) keys",
  },
  {
    row: row("GOO-R3 `??=` on a field of a getter's answer, in the bracket spelling", `${HEAD}x["o"].n ??= 1;\nconsole.log(runs);\n`),
    expected: "SC1090 '??=' on non-variable targets",
  },
  {
    row: row(
      "GOO-R4 an execSync optional input a getter answers",
      `import { execSync } from "node:child_process";
interface I { input: string | undefined }
let runs = 0;
const x: I = { get input(): string | undefined { runs++; return "in"; } };
console.log(execSync("cat", { encoding: "utf8", input: x.input }), runs);
`,
    ),
    expected: "with a computed optional input",
  },
];

describe("GH #778: a getter's read keeps its place among the operands", () => {
  for (const r of RUNS) {
    test(r.id, { timeout: 240_000 }, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const { row: r, expected } of REFUSES) {
    test(r.id, { timeout: 120_000 }, async () => {
      await checkRefuses(scratch, r, expected);
      await checkRefuses(scratch, r, expected, undefined, "wasm-native");
    });
  }
});
