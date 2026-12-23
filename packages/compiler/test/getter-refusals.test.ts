/* GH #987: a lowering that refuses an operand with effects takes one whose
 * only effect is a getter (onlyRunsGetters, lowering/exprs/operands.ts): the
 * read runs once, at the place Node gives it, and only when Node runs it.
 * Every program has a plain-data twin of the same type beside the getter. */
import { describe, test } from "vitest";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("getter-refusals");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

/** `log` takes what ran; `show` prints it beside an answer and empties it. */
const LOG = `const log: string[] = [];
const show = (what: unknown): void => { console.log(what, log.splice(0).join()); };
const caught = (f: () => unknown): void => { try { show(f()); } catch (e) { show("threw " + (e as Error).message); } };
`;

/** Three case values of one type: plain, logging, and throwing at `b`. */
const CASES = `${LOG}type G = { a: string; b: string | number; c: number };
const plain: G = { a: "a", b: "b", c: 3 };
const g: G = { get a() { log.push("a"); return "a"; }, get b() { log.push("b"); return "b"; }, get c() { log.push("c"); return 3; } };
const bad: G = { get a() { log.push("a"); return "a"; }, get b(): string | number { log.push("b"); throw new Error("no b"); }, get c() { log.push("c"); return 3; } };
const values: (string | number)[] = ["a", "b", 3, "z", 0];
`;

const RUNS: Row[] = [
  row(
    "GRF-01 switch over a union: tests run in order, each only if none before it matched",
    `${CASES}function pick(x: string | number, o: G): string {
  switch (x) {
    case o.a: return "is a";
    case o.b: return "is b";
    case o.c: return "is c";
    default: return "none";
  }
}
for (const o of [plain, g, bad]) for (const x of values) caught(() => pick(x, o));
for (const o of [plain, g]) {
  for (const x of values) {
    let n = 0;
    switch (x) {
      case "z": n = 1; break;
      case o.b: n = 2; break;
    }
    show(n);
  }
}
`,
  ),
  row(
    "GRF-02 switch over a union: default first, in the middle and last, alone and in a group with tests",
    `${CASES}function first(x: string | number, o: G): string {
  switch (x) { default: return "none"; case o.a: return "is a"; case o.b: return "is b"; }
}
function middle(x: string | number, o: G): string {
  switch (x) { case o.a: return "is a"; default: return "none"; case o.c: return "is c"; }
}
function before(x: string | number, o: G): string {
  switch (x) { case o.a: return "is a"; case o.b: default: return "none"; case o.c: return "is c"; }
}
function only(x: string | number, o: G): string {
  switch (x) { case o.a: case o.b: default: return "none"; }
}
for (const f of [first, middle, before, only]) for (const o of [plain, g, bad]) for (const x of values) caught(() => f(x, o));
`,
  ),
  row(
    "GRF-03 switch over a union: shared bodies, empty clauses, a nested switch, narrowing in the bodies, a loop left by return",
    `${CASES}function group(x: string | number, y: string | number, o: G): string {
  switch (x) {
    case "q": case o.b: case o.c: return "b or c";
    case o.a: {
      switch (y) { case o.c: return "never"; case o.a: return "a twice"; default: return "never"; }
    }
  }
  return "none";
}
for (const o of [plain, g, bad]) for (const x of values) caught(() => group(x, x, o));
function narrow(x: string | number | null, o: G): string {
  switch (x) {
    case null: return "null";
    case o.a: return "a " + x.length;
    case o.c: return "c " + x.toFixed(1);
    default: return "none " + typeof x;
  }
}
for (const o of [plain, g]) for (const x of [null, ...values]) caught(() => narrow(x, o));
function find(o: G): number {
  for (let i = 0; i < values.length; i++) { const x = values[i]!; switch (x) { case o.c: return i; } }
  return -1;
}
show(find(plain)); show(find(g));
const v0 = values[0]!;
switch (v0) { case g.b: }
show("empty body");
`,
  ),
  row(
    "GRF-04 switch over a union: the discriminant is read once and first, also where a test's getter writes it",
    `${LOG}type G = { v: string | number };
const plain: G = { v: "b" };
let x: string | number = "a";
const box: { x: string | number } = { x: "a" };
const g: G = { get v() { log.push("v"); x = 1; box.x = 1; return "b"; } };
const d: G = { get v() { log.push("d"); return "b"; } };
for (const o of [plain, g]) {
  x = "a" as string | number; box.x = "a" as string | number;
  switch (x) { case o.v: show("b"); break; case 1: show("one"); break; case "a": show("a"); break; default: show("none"); }
  x = "a" as string | number; box.x = "a" as string | number;
  switch (box.x) { case o.v: show("b"); break; case 1: show("one"); break; case "a": show("a"); break; default: show("none"); }
  x = "b" as string | number; box.x = "b" as string | number;
  switch (d.v) { case 1: show("one"); break; case o.v: show("same"); break; default: show("none"); }
  show(x); show(box.x);
}
`,
  ),
  row(
    "GRF-05 switch over a union: null, undefined boolean and literal-union tests",
    `${LOG}type E = "ea" | "eb";
type G = { n: null; u: undefined; b: boolean; e: E };
const plain: G = { n: null, u: undefined, b: true, e: "eb" };
const g: G = { get n() { log.push("n"); return null; }, get u() { log.push("u"); return undefined; }, get b() { log.push("b"); return true; }, get e(): E { log.push("e"); return "eb"; } };
const xs: (string | boolean | null | undefined)[] = ["s", true, false, null, undefined];
for (const o of [plain, g]) {
  for (const x of xs) {
    switch (x) { case o.b: show("true"); break; case o.n: show("null"); break; case o.u: show("undefined"); break; default: show("none"); }
  }
  for (const x of ["ea", "eb", 1] as (E | number)[]) {
    switch (x) { case 1: show("one"); break; case o.e: show("eb"); break; default: show("none"); }
  }
}
`,
  ),
  row(
    "GRF-06 ?? whose default changes the type: the right only where the left is null or undefined, the left once",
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
    "GRF-07 a conditional spread in an 'any' literal: the condition runs once, after the values before it",
    `${LOG}type G = { c: boolean; u: string | undefined; n: number };
const plain: G = { c: true, u: "u", n: 1 };
const g: G = { get c() { log.push("c"); return true; }, get u(): string | undefined { log.push("u"); return undefined; }, get n() { log.push("n"); return 1; } };
const bad: G = { get c(): boolean { log.push("c"); throw new Error("no c"); }, get u(): string | undefined { log.push("u"); return "u"; }, get n() { log.push("n"); return 1; } };
for (const o of [plain, g, bad]) {
  caught(() => { const r: any = { a: o.n, ...(o.c ? { b: o.n } : {}), z: o.n }; return JSON.stringify(r); });
  caught(() => { const r: any = { a: 1, ...(o.u !== undefined ? { b: 2 } : {}) }; return JSON.stringify(r); });
  caught(() => { const r: any = { ...(typeof o.u === "string" ? { b: 2 } : {}), a: 1 }; return JSON.stringify(r); });
  caught(() => { const r: any = { a: 1, ...(o.u ? {} : { b: 2 }) }; return JSON.stringify(r); });
}
`,
  ),
  // Node warns of new Buffer (DEP0005), and no lane prints that.
  { ...row(
    "GRF-08 new Buffer of no string: the encoding's getter runs after the first argument, before the throw",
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

describe("GH #987: a getter's read where an operand with effects is refused", () => {
  for (const r of RUNS) {
    test(r.id, { timeout: 240_000 }, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});
