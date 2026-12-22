/* GH #937: a `let` without a value in a loop body kept the previous turn's
 * value when its slot was a reference (string, object, array, function,
 * union). Node starts it as `undefined` every turn. What an empty slot then
 * answers, kind by kind: wasm-gh937-empty-slots.test.ts. */
import { type Row, rowsAsNode } from "./gh937-rows.js";

const ROWS: Row[] = [
  {
    id: "GH937-01 every read of an empty string",
    src: `type R = { a: number };
class F { f: string = "init"; }
class C { v: number; constructor(v: number) { this.v = v; } hi(): string { return "hi" + this.v; } }
function show(x: unknown): void { console.log("passed", x); }
function ps(x: string): void { console.log("passedS", x); }
function reads(): void {
  for (let i = 0; i < 2; i++) {
    let s!: string; if (i === 0) s = "a";
    console.log(i, s === undefined, !s, typeof s, s ?? "x", s?.length, s, \`\${s}\`, "c" + s);
    show(s); ps(s);
    const arr: string[] = []; arr.push(s); console.log(arr);
    const lit = [s, "z"]; console.log(lit);
    const o: { f: string } = { f: s }; console.log(o);
    o.f = s; console.log(o.f);
    console.log(s == null, s === "a", s < "b", JSON.stringify([s]));
  }
  for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "a"; s ??= "n" + i; console.log("??=", s); }
}
reads();`,
  },
  {
    id: "GH937-02 objects, containers, functions, unions",
    src: `type R = { a: number };
class F { f: string = "init"; }
class C { v: number; constructor(v: number) { this.v = v; } hi(): string { return "hi" + this.v; } }
function show(x: unknown): void { console.log("passed", x); }
function ps(x: string): void { console.log("passedS", x); }
function reads(): void {
  for (let i = 0; i < 2; i++) { let o!: R; if (i === 0) o = { a: 1 }; console.log("obj", i, o, o === undefined, !o, typeof o, o?.a); show(o); }
  for (let i = 0; i < 2; i++) { let c!: C; if (i === 0) c = new C(1); console.log("cls", i, c, c?.v, c?.hi(), typeof c); }
  for (let i = 0; i < 2; i++) { let a!: number[]; if (i === 0) a = [1]; console.log("arr", i, a, a?.length, !a, typeof a); }
  for (let i = 0; i < 2; i++) { let m!: Map<string, number>; if (i === 0) m = new Map(); console.log("map", i, m, m?.size, !m, typeof m); }
  for (let i = 0; i < 2; i++) { let st!: Set<number>; if (i === 0) st = new Set([1]); console.log("set", i, st, st?.size, typeof st); }
  for (let i = 0; i < 2; i++) { let f!: () => string; if (i === 0) f = () => "f"; console.log("fn", i, typeof f, !f, f?.(), f === undefined); }
  for (let i = 0; i < 2; i++) { let u: string | number; if (i === 0) u = "a"; console.log("union", i, u!, u! === undefined, !u!, typeof u!, u! ?? "x", \`\${u!}\`); show(u!); const l = [u!]; console.log(l); }
  for (let i = 0; i < 2; i++) { let u!: R | C; if (i === 0) u = new C(2); console.log("union2", i, u, typeof u, u === undefined, u instanceof C); }
  for (let i = 0; i < 2; i++) { let n!: string | null; if (i === 0) n = null; console.log("nullu", i, n, n === null, n === undefined); }
  for (let i = 0; i < 2; i++) { let r!: RegExp; if (i === 0) r = /a/; console.log("re", i, r); }
  for (let i = 0; i < 2; i++) { let y!: symbol; if (i === 0) y = Symbol("q"); console.log("sym", i, typeof y, y === undefined); }
  for (let i = 0; i < 2; i++) { let g!: bigint; if (i === 0) g = 5n; console.log("big", i, g, typeof g); }
  for (let i = 0; i < 2; i++) { let t!: [string, number]; if (i === 0) t = ["a", 1]; console.log("tup", i, t); }
  for (let i = 0; i < 2; i++) { let b!: Uint8Array; if (i === 0) b = new Uint8Array(2); console.log("bytes", i, b?.length); }
  for (let i = 0; i < 2; i++) { let e!: Error; if (i === 0) e = new Error("m"); console.log("err", i, e?.message); }
}
reads();`,
  },
  {
    id: "GH937-03 a string handed to built-ins",
    src: `for (let i = 0; i < 2; i++) {
  let s!: string; if (i === 0) s = "a";
  console.log(1, "xundefined".includes(s), "xaundefined".indexOf(s), "xaundefined".split(s));
  console.log(2, Number(s), parseInt(s), parseFloat(s), String(s), s + "");
  const m = new Map<string, number>(); m.set(s, 1); console.log(3, m, m.get(s), m.has(s), new Set([s]));
  const o: Record<string, number> = {}; o[s] = 2; console.log(4, o, o[s]);
  console.log(5, new Error(s).message, /undef/.test(s), "a".concat(s), [s, "b"].join("-"), "xa".replace("x", s));
  console.log(6, "a".startsWith(s), "a".localeCompare(s), "a" === s, s != "a", encodeURIComponent(s), "5".padStart(3, s));
}
for (let i = 0; i < 2; i++) {
  let a!: number[]; if (i === 0) a = [1];
  console.log(7, [a], JSON.stringify({ a }), Array.isArray(a), a == null);
}`,
  },
  {
    id: "GH937-04 loop forms, callbacks, a for initializer, var and outer lets",
    src: `type R = { a: number };
class F { f: string = "init"; }
class C { v: number; constructor(v: number) { this.v = v; } hi(): string { return "hi" + this.v; } }
function show(x: unknown): void { console.log("passed", x); }
function ps(x: string): void { console.log("passedS", x); }
function flat(): void {
  for (let i = 0; i < 3; i++) {
    let s!: string; if (i === 0) s = "abc";
    if (s !== undefined) { let h = 0; for (let k = 0; k < s.length; k++) h += s.charCodeAt(k); console.log("flat", i, h); } else console.log("flat", i, s);
  }
  for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) { s = ""; for (let k = 0; k < 4; k++) s += "q"; } console.log("acc", i, s); }
}
function ret(): string { let out = ""; for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) { s = "a"; continue; } return s; } return out; }
function loops(): void {
  let k = 0; while (k < 2) { let s!: string; if (k === 0) s = "a"; console.log("while", k, s); k++; }
  k = 0; do { let s!: string; if (k === 0) s = "a"; console.log("do", k, s); k++; } while (k < 2);
  for (const x of [0, 1]) { let s!: string; if (x === 0) s = "a"; console.log("forof", s); }
  for (const x of "ab") { let s!: string; if (x === "a") s = "a"; console.log("forofstr", s); }
  for (const x of new Set([0, 1])) { let s!: string; if (x === 0) s = "a"; console.log("forofset", s); }
  for (const x in { p: 1, q: 2 }) { let s!: string; if (x === "p") s = "a"; console.log("forin", s); }
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { let s!: string; if (j === 0) s = "a" + i; console.log("nest", s); }
  outer: for (let i = 0; i < 3; i++) { let s!: string; for (;;) { if (i === 0) { s = "a"; continue outer; } break; } console.log("label", i, s); }
  for (let i = 0; i < 2; i++) { switch (i) { default: let s!: string; if (i === 0) s = "a"; console.log("switch", i, s); } }
  for (let i = 0; i < 2; i++) { { let s!: string; if (i === 0) s = "a"; console.log("block", i, s); } }
  for (let i = 0; i < 2; i++) { try { let s!: string; if (i === 0) s = "a"; console.log("try", i, s); } finally {} }
  for (let i = 0, p: string; i < 2; i++) { if (i === 0) p = "kept"; console.log("forinit", i, p!); }
  for (let j = 0; j < 2; j++) for (let i = 0, p: string; i < 2; i++) { if (i === 0 && j === 0) p = "kept"; console.log("forinit2", i, p!); }
  let outer2!: string; for (let i = 0; i < 2; i++) { if (i === 0) outer2 = "o"; console.log("outside", outer2); }
  for (let i = 0; i < 2; i++) { var v: string; if (i === 0) v = "v"; console.log("var", v!); }
  for (let i = 0; i < 2; i++) { let a!: string, b!: R; if (i === 0) { a = "a"; b = { a: 1 }; } console.log("multi", a, b); }
  for (let i = 0; i < 2; i++) { let s!: string; const c = () => s; if (i === 0) s = "a"; console.log("closure", i, c()); }
  for (let i = 0; i < 2; i++) { const k = new F(); if (i === 0) k.f = "set"; console.log("field", k.f); }
  [0, 1].forEach((x) => { let s!: string; if (x === 0) s = "a"; console.log("forEach", s); });
  console.log([0, 1].map((x) => { let s!: string; if (x === 0) s = "a"; return s; }));
  [0, 1].forEach(function (x) { let o!: R; if (x === 0) o = { a: 1 }; console.log("forEachFn", o); });
  [0, 1].forEach(((x) => { let u: string | number; if (x === 0) u = 1; console.log("forEachU", u!); }));
}
flat(); console.log("ret", ret()); loops();`,
  },
  {
    id: "GH937-05 generators and async functions",
    src: `function* gen(): Generator<string> {
  for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "a"; yield "g " + s; console.log("after", s); }
  for (let i = 0; i < 2; i++) { let u: string | number; if (i === 0) u = 3; yield "g " + u!; }
}
async function one(): Promise<number> { return 1; }
async function main(): Promise<void> {
  for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "a"; await one(); console.log("async", i, s); }
  for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "a"; const c = () => s; await one(); console.log("asyncclo", i, c()); }
  for (let i = 0; i < 2; i++) { let u: string | number; await one(); if (i === 0) u = "a"; await one(); console.log("asyncu", i, u!); }
}
for (const x of gen()) console.log(x);
main();`,
  },
  {
    id: "GH937-06 at module level",
    src: `type R = { a: number };
class F { f: string = "init"; }
class C { v: number; constructor(v: number) { this.v = v; } hi(): string { return "hi" + this.v; } }
function show(x: unknown): void { console.log("passed", x); }
function ps(x: string): void { console.log("passedS", x); }
for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "a"; console.log("top", i, s); }
for (let i = 0; i < 2; i++) { let u: string | number; if (i === 0) u = "a"; console.log("topu", i, u!); }
for (let i = 0; i < 2; i++) { let o!: R; if (i === 0) o = { a: 1 }; const g = () => o; console.log("topc", i, g()); }`,
  },
  {
    id: "GH937-07 a method call or property read throws as Node",
    src: `type R = { a: number; hi(): string };
function t(f: () => void): void { try { f(); console.log("no throw"); } catch (e) { console.log((e as Error).name, (e as Error).message); } }
t(() => { for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "a"; console.log(s.toUpperCase()); } });
t(() => { for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "a"; console.log(s.length); } });
t(() => { for (let i = 0; i < 2; i++) { let o!: R; if (i === 0) o = { a: 1, hi: () => "h" }; console.log(o.a); } });
t(() => { for (let i = 0; i < 2; i++) { let o!: R; if (i === 0) o = { a: 1, hi: () => "h" }; console.log(o.hi()); } });
t(() => { for (let i = 0; i < 2; i++) { let a!: number[]; if (i === 0) a = [1]; console.log(a[0]); } });
t(() => { for (let i = 0; i < 2; i++) { let a!: number[]; if (i === 0) a = [1]; a.push(2); console.log(a); } });
t(() => { for (let i = 0; i < 2; i++) { let f!: () => void; if (i === 0) f = () => console.log("f"); f(); } });
t(() => { for (let i = 0; i < 2; i++) { let u: string | number; if (i === 0) u = "a"; console.log(u!.toString()); } });`,
  },
  {
    id: "GH937-08 a read behind a suppressed error",
    src: `for (let i = 0; i < 2; i++) {
  let s: string;
  if (i === 0) s = "a";
  // @ts-ignore
  console.log(i, s);
}`,
  },
  {
    id: "GH937-09 a callback that runs for every element, named or wrapped",
    src: `const two = [0, 1];
function named(i: number): void { let s!: string; if (i === 0) s = "n"; console.log("named", i, s); }
const held = (i: number): void => { let o!: { a: number }; if (i === 0) o = { a: 1 }; console.log("held", i, o); };
function body(): void {
  two.forEach(named); two.forEach(held);
  two.forEach(((i: number) => { let s!: string; if (i === 0) s = "as"; console.log(i, s); }) as (i: number) => void);
  two.forEach(((i: number) => { let s!: string; if (i === 0) s = "sat"; console.log(i, s); }) satisfies (i: number) => void);
  two.forEach(((i: number) => { let s!: string; if (i === 0) s = "bang"; console.log(i, s); })!);
  console.log(two.filter((i) => { let s!: string; if (i === 0) s = "f"; return s === undefined; }), two.some((i) => { let s!: string; if (i === 0) s = "f"; return s === undefined; }));
  console.log(two.reduce((t, i) => { let a!: number[]; if (i === 0) a = [1]; return t + String(a) + ";"; }, ""));
  two.forEach((i) => { var v!: string; if (i === 0) v = "v"; console.log("var", i, v); });
  for (const i of two) named(i);
}
body(); two.forEach(named); two.forEach(held);`,
  },
  {
    id: "GH937-10 a read TypeScript accepts without the exclamation mark",
    src: `function body(): void {
  for (let i = 0; i < 2; i++) { let s: string; if (i === 0) s = "a"; [1].forEach(() => console.log(i, s)); }
  for (let i = 0; i < 2; i++) { let s: string; if (i === 0) s = "a"; console.log([1].map(() => s), [1].some(() => !s), [1].filter(() => s === undefined), [1].reduce((t) => t + s, "r")); }
  for (let i = 0; i < 2; i++) { let o: { a: number }; if (i === 0) o = { a: 1 }; [1].forEach(() => console.log(i, o)); }
  for (let i = 0; i < 2; i++) { let s: string; s ??= "n" + i; console.log(s); }
  for (let i = 0; i < 2; i++) { let s: string; const f = (): void => { s ??= "m" + i; }; const g = (): string => s; f(); f(); console.log(g()); }
}
body();
for (let i = 0; i < 2; i++) { let s: string; if (i === 0) s = "a"; [1].forEach(() => console.log(i, s)); }`,
  },
  {
    id: "GH937-11 what keeps its value, and what the compiler declares itself",
    src: `const two = [0, 1];
var top!: string;
for (const i of two) { if (i === 0) top = "t"; console.log(top); }
function body(): void {
  for (const i of two) { var v!: string; if (i === 0) v = "keep"; console.log("var", i, v); }
  let o!: string; two.forEach((i) => { if (i === 0) o = "out"; console.log("outer", o); });
  const fs: (() => string)[] = [];
  for (const i of two) { let s!: string; fs.push(() => s); if (i === 0) s = "late"; }
  console.log(fs.map((f) => f()));
  for (const i of two) { let f: (n: number) => number; f = (n) => (n < 2 ? 1 : n * f(n - 1)); console.log("self", f(5 + i)); }
  for (const i of two) { try { const g = (): number => late; if (i === 1) console.log(g()); const late = i; console.log("tdz", g()); } catch (e) { console.log((e as Error).name); } }
  for (const [a = "d", { b } = { b: 2 }] of [["x", { b: 1 }], [undefined, undefined]] as [string?, { b: number }?][]) console.log("pattern", a, b);
}
body();`,
  },
];

rowsAsNode("GH #937: a `let` without a value starts undefined every turn", ROWS);
