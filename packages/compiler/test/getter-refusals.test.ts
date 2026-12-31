/* GH #987: three lowerings that refuse an operand with effects take one
 * whose only effect is a getter (onlyRunsGetters, lowering/exprs/operands.ts):
 * the read runs once, at the place Node gives it, and only when Node runs it.
 * GRF-01 to GRF-03 have a plain-data twin of the same type beside the
 * getter. What could be silently wrong is still refused (REFUSED). */
import { describe, expect, test } from "vitest";
import { checkBuilds, checkFenced, checkRefuses, checkRow, type Row, runCrash, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("getter-refusals");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

/** `log` takes what ran; `show` prints it beside an answer and empties it. */
const LOG = `const log: string[] = [];
const show = (what: unknown): void => { console.log(what, log.splice(0).join()); };
const caught = (f: () => unknown): void => { try { show(f()); } catch (e) { show("threw " + (e as Error).message); } };
`;

const RUNS: Row[] = [
  row(
    "GRF-01 ?? whose default changes the type: the right only where the left is null or undefined, the left once",
    `${LOG}type G = { n: number; b: boolean; s: string | number };
const plain: G = { n: 5, b: false, s: "s" };
const g: G = { get n() { log.push("n"); return 5; }, get b() { log.push("b"); return false; }, get s() { log.push("s"); return "s"; } };
const bad: G = { get n(): number { log.push("n"); throw new Error("no n"); }, get b() { log.push("b"); return true; }, get s(): string { log.push("s"); throw new Error("no s"); } };
const lefts: (string | undefined)[] = ["", "x", undefined];
const next = (x: string | undefined): string | undefined => { log.push("left"); return x; };
const orNull = (x: string | undefined): string | null => x === undefined ? null : x;
function dflt(x: string | undefined, o: G): string | number { return x ?? o.n; }
for (const o of [plain, g, bad]) {
  for (const x of lefts) {
    caught(() => dflt(x, o));
    caught(() => x ?? o.b);
    caught(() => next(x) ?? o.s);
    caught(() => orNull(x) ?? o.n);
  }
}
let w: string | null = "w";
type V = { v: number };
const gw: V = { get v() { w = "again"; return 1; } };
const pw: V = { v: 1 };
function late(o: V): string | number { return w ?? o.v; }
for (const o of [pw, gw]) for (const start of ["w", null]) { w = start; console.log(late(o), w); }
`,
  ),
  row(
    "GRF-02 a conditional spread in an 'any' literal: the condition runs once, after the values before it",
    `${LOG}type G = { c: boolean; u: string | undefined; n: number };
const plain: G = { c: true, u: "u", n: 1 };
const g: G = { get c() { log.push("c"); return true; }, get u(): string | undefined { log.push("u"); return undefined; }, get n() { log.push("n"); return 1; } };
const bad: G = { get c(): boolean { log.push("c"); throw new Error("no c"); }, get u(): string | undefined { log.push("u"); return "u"; }, get n() { log.push("n"); return 1; } };
for (const o of [plain, g, bad]) {
  caught(() => { const r: any = { a: o.n, ...(o.c ? { b: o.n } : {}), z: o.n }; return JSON.stringify(r); });
  caught(() => { const r: any = { a: 1, ...(o.u !== undefined ? { b: 2 } : {}) }; return JSON.stringify(r); });
  caught(() => { const r: any = { ...(!o.c && o.u ? { b: 2 } : {}), a: 1 }; return JSON.stringify(r); });
  caught(() => { const r: any = { a: 1, ...(o.u ? {} : { b: 2 }) }; return JSON.stringify(r); });
}
`,
  ),
  row(
    "GRF-1366a a copy to an optional member carries the getter and setter: reads, keys, prints, a copy of the copy, a throw, a setter alone",
    `let kept = 3; let calls = 0;
type P = { v?: number; n?: number }; type O = { a?: P; z?: string };
const ro = () => ({ get v(): number { calls++; return kept; }, n: 1 });
const rw = () => ({ get v(): number { calls++; return kept; }, set v(x: number) { kept = x * 2; }, n: 1 });
const count = (what: string): void => { console.log(what, calls); calls = 0; };
const reads = (p: P): void => { const { v = 9 } = p; count(\`\${v} \${p.v ?? -1} \${p.v === undefined}\`); let r = "a"; r += p.v; count(r); };
const keys = (p: P): void => { const ks: string[] = []; for (const k in p) ks.push(k); count(\`\${ks} \${Object.keys(p)} \${"v" in p}\`); };
const prints = (p: P): void => { console.log(p, [p]); count("log"); const q = { ...p }; kept++; count(String(q.v)); };
const again = (p: { v?: number }): number | undefined => p.v;
const nested = (p: P): void => { const o: O = { a: p, z: "z" }; console.log(o); count(String(o.a!.v)); };
for (const f of [reads, keys, prints]) { f(ro()); f(rw()); }
count(String(again(ro()))); nested(ro());
const bad = () => ({ get v(): number { throw new Error("no v"); }, n: 1 });
const read = (p: P): string => { try { return String(p.v); } catch (e) { return (e as Error).message; } };
console.log(read(bad()));
const only = { set v(x: number) { kept += x; }, n: 1 };
const alone = (p: P): void => { console.log(p.v, "v" in p, p); p.v = 5; console.log(kept); };
alone(only);
`,
  ),
  row(
    "GRF-1366b a write to a carried setter runs it once and answers the value written, ??= reads once, a write to a getter alone is Node's TypeError",
    `type P = { v?: number; n?: number }; let got = 0; let reads = 0;
const both = { get v(): number { reads++; return got; }, set v(x: number) { got = x * 2; }, n: 1 };
const write = (p: P): void => { const r = (p.v = 5); console.log(r, got, reads); p.v ??= 6; console.log(got, reads, p.v); };
write(both);
const ro = { get v(): number { return 1; }, n: 1 };
const fails = (p: P): void => { try { p.v = 5; console.log("no"); } catch (e) { console.log((e as Error).message); } };
fails(ro);
`,
  ),
  row(
    "GRF-1366c one read in the source is one call: a test and a narrowed receiver, in a loop, after a throw; Object.values and entries read each member once, in key order",
    `let c = 0; type P = { l?: number[]; n?: number; v?: number };
const s = { get v(): number { c++; console.log("v"); return 1; }, n: 2, get l(): number[] { c++; if (c === 3) throw new Error("third"); return [c, c]; } };
const show = (what: unknown): void => { console.log(what, c); };
const f = (p: P): void => {
  for (let i = 0; i < 3; i++) { try { if (p.l !== undefined) show(p.l.length); if (p.l) show(p.l[0]); } catch (e) { show((e as Error).message); } }
  for (let i = 0; i < (p.l ? p.l.length : 0); i++) show(i);
  show(p.l ? p.l.map((x) => x + 1).length : 0);
  const next = (): number => { c += 10; return c; };
  const pair = [p.v ?? 0, next()]; show(pair);
  show(Object.values(p).length); for (const [k, x] of Object.entries(p)) if (x === 1) show(k);
};
f(s);
`,
  ),
  row(
    "GRF-1366d a copy that can become a dynamic value is what it was without a carried accessor: an emitter's listener, a timer's argument, a type guard over unknown",
    `import { EventEmitter } from "node:events";
type P = { v?: number; n?: number }; const s = { get v(): number { return 3; }, n: 1 };
const bus = new EventEmitter(); bus.on("go", (o: P) => { console.log("go", o.n); });
const isP = (u: unknown): u is P => typeof u === "object" && u !== null && "n" in u;
const f = (p: P): void => { bus.emit("go", p); const u: unknown = p; if (isP(u)) console.log(u.n); setTimeout((q: P) => { console.log(q.n); }, 0, p); };
f(s);
`,
  ),
  // Node warns of new Buffer (DEP0005), and no lane prints that.
  { ...row(
    "GRF-03 new Buffer of no string: the encoding's getter runs after the first argument, before the throw",
    `${LOG}type G = { enc: string; n: number };
const plain: G = { enc: "utf8", n: 42 };
const g: G = { get enc() { log.push("enc"); return "utf8"; }, get n() { log.push("n"); return 42; } };
const bad: G = { get enc(): string { log.push("enc"); throw new Error("no enc"); }, get n() { log.push("n"); return 42; } };
for (const o of [plain, g, bad]) {
  // @ts-ignore: a number is no string
  caught(() => new Buffer(o.n, o.enc).length);
  // @ts-ignore: null is no string
  caught(() => new Buffer(null, o.enc).length);
}
`,
  ), env: { NODE_NO_WARNINGS: "1" } },
];

/** SEMANTICS.md S169: the getter runs as in Node, and its body stops. The
 * prefix is what Node prints before the read. */
const M = `const m = JSON.parse('{"x":null}') as { x: unknown };\n`;
const stops = (type: string, value: string): string => `${M}type T = { v: ${type} };
const plain: T = { v: ${value} };
const g: T = { get v(): ${type} { const s = m.x as string; void s; return ${value}; } };
void plain;
console.log("before");
`;
const STOP = "expected string at $, got null";
const STOPS: { row: Row; prefix: string; child?: true }[] = [
  { row: row("GRF-04 Array.isArray of a getter that stops", `${stops("string", '"a"')}console.log(Array.isArray(g.v));`), prefix: "before\n" },
  { row: row("GRF-05 Object.is of a getter that stops", `${stops("string", '"a"')}console.log(Object.is(g.v, 1));`), prefix: "before\n" },
  { row: row("GRF-06 toFixed of a getter that stops", `${stops("undefined", "undefined")}console.log((1.5).toFixed(g.v));`), prefix: "before\n" },
  { row: row("GRF-07 sort by a getter that stops", `${stops("undefined", "undefined")}console.log([2, 1].sort(g.v));`), prefix: "before\n" },
  { row: row("GRF-08 %j of a getter that stops", `const Y = Symbol("q");\n${stops("symbol", "Y")}console.log("%j", g.v);`), prefix: "before\n" },
  { row: row("GRF-09 a ?? comes to a getter that stops", `${stops("number", "3")}function f(x?: string): string | number { return x ?? g.v; }
console.log(f("k")); console.log(f());`), prefix: "before\nk\n" },
  { row: row("GRF-10 a child's encoding from a getter that stops", `import { execSync } from "node:child_process";\n${stops('"utf8"', '"utf8"')}console.log(execSync("echo hi", { encoding: g.v }));`), prefix: "before\n", child: true },
];

/** SEMANTICS.md S170 (GH #224), a silent wrong answer: a function that
 * captures nothing is one object, however often it is evaluated. The error
 * at the end is runCrash's: it compares programs that an error ends. */
const SAME_FUNCTION = row("GRF-11 a function that captures nothing equals the one evaluated before it (S170)", `const mk = () => () => 4;
const o: { v: (() => number) | undefined } = { get v() { return () => 4; } };
const of = (n: number) => () => n;
console.log(mk() === mk(), o.v === o.v, of(4) === of(4));
const a = o.v;
switch (o.v) { case a: console.log("took a"); break; default: console.log("default"); }
throw new Error("end");
`);

/** What stays refused, as before: each of these, built, would silently
 * answer other than Node (its answer is in the name), and is one form with
 * one reason, so that no other refusal hides a missing guard.
 *   - A narrowed operand (GH #301): the getter answers the other member of
 *     the same layout the second time, or writes the variable tested.
 *   - An object or a function, where which one it is can be asked (S170). */
const SWITCH = "effectful case tests in a union-typed switch";
const NULLISH = "'??' where the default changes the result type";
const SPREAD = "conditional spreads with effectful conditions in an 'any'-typed object literal";
const NEW_BUFFER = "'new Buffer' is typed by @types/node but has no tsinter lowering yet";
const TURNS = `type R = { k: "a"; w: string } | { k: "b"; z: string };
const A: R = { k: "a", w: "W" };
const B: R = { k: "b", z: "Z" };
let n = 0;
let u: R = A as R;
const o: { r: R; s: number; c: boolean } = { get r(): R { return n++ === 0 ? A : B; }, get s() { return 1; }, get c() { u = B; return true; } };
const none = ((): number | undefined => undefined)();
`;
const FN = `const top = () => 4;
type H = (() => number) & { tag: string };
const o: { f: () => number; h: H; n: number; m: (() => number) | undefined } = { get f() { return () => 4; }, get h(): H { return Object.assign(top, { tag: "a" }); }, get n() { return 1; }, get m(): (() => number) | undefined { return () => 4; } };
const none = ((): string | undefined => undefined)();
`;
const REFUSED: { row: Row; by: string }[] = [
  { row: row("GRF-12 a ?? whose default is narrowed (Node: undefined)", `${TURNS}if (o.r.k === "a") console.log(none ?? o.r.w);`), by: NULLISH },
  { row: row("GRF-13 a ?? whose left is narrowed (Node: 1)", `${TURNS}type Q = { k: "a"; w: string | undefined } | { k: "b"; z: string | undefined };
let i = 0;
const q: { r: Q } = { get r(): Q { return i++ === 0 ? { k: "a", w: "W" } : { k: "b", z: "Z" }; } };
if (q.r.k === "a") console.log(q.r.w ?? o.s);`), by: NULLISH },
  { row: row("GRF-14 a ?? whose default is a function (Node: false)", `${FN}const a = none ?? o.f;
const b = none ?? o.f;
console.log(a === b);`), by: NULLISH },
  { row: row("GRF-15 a ?? whose default is a function with properties (Node: true)", `${FN}const a = none ?? o.h;
const b = none ?? o.h;
console.log(a === b);`), by: NULLISH },
  { row: row("GRF-16 a ?? whose left is a function (Node: false)", `${FN}const a = o.m ?? o.n;
const b = o.m ?? o.n;
console.log(a === b);`), by: NULLISH },
  { row: row("GRF-17 a ?? whose default compares functions (Node: false)", `${FN}console.log(none ?? (o.f === o.f));`), by: NULLISH },
  { row: row("GRF-18 a spread whose condition is narrowed (Node: no b)", `type R = { k: "a"; w: boolean } | { k: "b"; z: boolean };
let n = 0;
const o: { r: R } = { get r(): R { return n++ === 0 ? { k: "a", w: false } : { k: "b", z: true }; } };
if (o.r.k === "a") { const l: any = { a: 1, ...(o.r.w ? { b: 2 } : {}) }; console.log(JSON.stringify(l)); }`), by: SPREAD },
  { row: row("GRF-19 a spread before a narrowed value (Node: no d)", `${TURNS}if (u.k === "a") { const l: any = { a: 1, ...(o.c ? { b: 2 } : {}), d: u.w }; console.log(JSON.stringify(l)); }`), by: SPREAD },
  { row: row("GRF-20 a spread of a narrowed value (Node: no b)", `${TURNS}if (u.k === "a") { const l: any = { a: 1, ...(o.c ? { b: u.w } : {}) }; console.log(JSON.stringify(l)); }`), by: SPREAD },
  { row: row("GRF-21 a spread after a narrowed value (Node: no a)", `${TURNS}if (o.r.k === "a") { const l: any = { a: o.r.w, ...(o.c ? { b: 1 } : {}) }; console.log(JSON.stringify(l)); }`), by: SPREAD },
  { row: row("GRF-22 a spread whose condition compares functions (Node: no b)", `${FN}const l: any = { a: 1, ...(o.f === o.f ? { b: 2 } : {}) }; console.log(JSON.stringify(l));`), by: SPREAD },
  { row: row("GRF-23 new Buffer of a narrowed value (Node: Received undefined)", `type R = { k: "a"; w: number } | { k: "b"; z: number };
let n = 0;
const o: { r: R; e: string } = { get r(): R { return n++ === 0 ? { k: "a", w: 1 } : { k: "b", z: 2 }; }, get e() { return "utf8"; } };
if (o.r.k === "a") {
  // @ts-ignore: a number is no string
  try { new Buffer(o.r.w, o.e); } catch (x) { console.log((x as Error).message); }
}`), by: NEW_BUFFER },
  { row: row("GRF-24 new Buffer with a narrowed encoding (Node: cannot read 'e')", `type R = { k: "a"; w: { e: string } } | { k: "b"; z: { e: string } };
let n = 0;
const o: { r: R } = { get r(): R { return n++ === 0 ? { k: "a", w: { e: "utf8" } } : { k: "b", z: { get e() { console.log("ran"); return "utf8"; } } }; } };
if (o.r.k === "a") {
  // @ts-ignore: a number is no string
  try { new Buffer(5, o.r.w.e); } catch (x) { console.log((x as Error).message); }
}`), by: NEW_BUFFER },
  { row: row("GRF-25 a case that a getter answers (Node: new)", `const o: { v: (() => number) | undefined } = { get v() { return () => 4; } };
const x = o.v;
switch (x) { case o.v: console.log("same"); break; default: console.log("new"); }`), by: SWITCH },
];

describe("GH #987: a getter's read where an operand with effects is refused", () => {
  for (const r of RUNS) {
    test(r.id, { timeout: 240_000 }, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const { row: r, prefix, child } of STOPS) {
    test(r.id, { timeout: 240_000 }, async () => {
      if (child) await checkBuilds(scratch, r, "wasm"); // (that lane's host runs no children)
      else await checkFenced(scratch, r, "wasm", prefix, STOP);
      await checkFenced(scratch, r, "wasm-native", prefix, STOP);
    });
  }
  test(SAME_FUNCTION.id, { timeout: 240_000 }, async () => {
    for (const lane of ["wasm", "wasm-native"] as const) {
      const { node, got } = await runCrash(scratch, SAME_FUNCTION, lane);
      expect(node.stdout, "Node").toBe("false false false\ndefault\n");
      expect(got.stdout, lane).toBe("true true false\ntook a\n");
    }
  });
  for (const { row: r, by } of REFUSED) {
    test(r.id, { timeout: 240_000 }, async () => {
      for (const lane of ["wasm", "wasm-native"] as const) await checkRefuses(scratch, r, by, undefined, lane);
    });
  }
});
