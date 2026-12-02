/* GH #171: an answer the narrowed type of a class union decides. The
 * checker narrows `g` to A, so `g === null` is false to it and the lowering
 * folds it, with every condition, branch and `typeof` built over it. A call
 * the checker did not track then sets `g` to null: Node answers from the
 * value, this tier stops by name where the narrowing is evaluated (SEMANTICS.md
 * S122) — never answers from the stale type. The same program with `g` left
 * alone equals Node. Every shape is a row on both lanes, nested to depth
 * three; the constructs are wasm-gh171-class-unions.test.ts.
 *
 * Only a class union's narrowings are kept so: ordinary union code beside a
 * class union (one that runs, or one in an `if` that never runs) folds as
 * on main and equals Node (the O rows), and a condition mixing the two keeps
 * only the class union's (the M rows).
 *
 * Every row equals Node (spawned at test time), or stops at the named fence
 * after printing Node's prefix, on both lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const MEMBER = /narrowed to one member of a union holds another member/;

const HEAD = `class A { x = 1; n = "n"; }
class B { x = 2; n = "m"; b = 1; }
type U = A | B | null | undefined;
const start = (): U => null;
let h = start();
let g = start();
function put(v: U): void { h = v; }
function putg(v: U): void { g = v; }
put(new A());
putg(new A());`;

/** Where `body` runs: `h` and `g` narrowed to A; `stale` sets `g` to null
 * behind the checker first. */
const program = (body: string, stale: boolean): string =>
  `${HEAD}\nif (h instanceof A && g instanceof A) { ${stale ? "putg(null); " : ""}${body} }`;

/** What the program with `g` replaced does: stops after printing this
 * prefix of Node's output, or equals Node ("node": a test this tier makes
 * at run time). The program with `g` kept always equals Node. */
type Stale = string;

/** [name, body, what the program with `g` replaced does]. */
const SHAPES: [name: string, body: string, stale: Stale][] = [
  ["a ternary in the arm of a ternary whose condition is not stale", `console.log(h === null ? "x" : g === null ? "T" : "F");`, ""],
  ["a ternary in the true arm, !==", `console.log(h !== null ? (g !== null ? "F" : "T") : "x");`, ""],
  ["a nested ternary initializing a const", `const r = h === null ? 0 : g === null ? 1 : 2; console.log(r);`, ""],
  ["a nested ternary as an if condition", `if (h === null ? false : g === null ? true : false) console.log("T"); else console.log("F");`, ""],
  ["a ternary as the condition of a ternary", `console.log((g === null ? true : false) ? "T" : "F");`, ""],
  // The narrowing runs, then only the chosen arm: its typeof is static.
  ["typeof of a ternary over the comparison", `console.log(typeof (g === null ? "s" : 1));`, ""],
  ["a ternary statement", `g === null ? console.log("T") : console.log("F");`, ""],
  ["an if condition", `if (g === null) console.log("T"); else console.log("F");`, ""],
  ["a while condition", `let i = 0; while (g === null) { if (++i > 2) break; } console.log(i);`, ""],
  ["a for condition", `let i = 0; for (; g !== null; i++) { if (i > 2) break; } console.log(i);`, ""],
  ["a do-while condition", `let i = 0; do { i++; } while (g === null && i < 3); console.log(i);`, ""],
  ["&& over the comparison", `console.log(g === null && "T");`, ""],
  ["|| over the comparison", `console.log(g !== null || "T");`, ""],
  ["?? over a ternary on the comparison", `console.log((g === null ? null : "F") ?? "T");`, ""],
  ["! of the comparison", `console.log(!(g !== null) ? "T" : "F");`, ""],
  ["== null", `console.log(g == null ? "T" : "F");`, ""],
  // A class slot can hold undefined here (S119), so it is tested.
  ["=== undefined after a write of undefined", `putg(undefined); console.log(g === undefined ? "T" : "F");`, "node"],
  ["a truth test", `console.log(!g ? "T" : "F");`, ""],
  ["typeof the narrowed value", `console.log(typeof g === "object" ? "T" : "F");`, ""],
  ["a switch on the comparison", `switch (g === null) { case true: console.log("T"); break; default: console.log("F"); }`, ""],
  ["a comma expression as a condition", `let i = 0; console.log((i++, g === null) ? "T" : "F", i);`, ""],
  ["a template literal holding a ternary", "console.log(`${g === null ? \"T\" : \"F\"}`);", ""],
  ["??= of a ternary on the comparison", `let r: string | null = null; r ??= g === null ? "T" : "F"; console.log(r);`, ""],
  ["a ternary in a closure called at once", `console.log(((): string => (g === null ? "T" : "F"))());`, ""],
  ["a stale comparison after a printed line", `console.log("before"); console.log(g === null ? "T" : "F");`, "before\n"],
  ["depth 3: ternaries in the false arms", `console.log(h === null ? "a" : h === undefined ? "b" : g === null ? "T" : "F");`, ""],
  ["depth 3: ternaries as conditions", `console.log(((g === null ? true : false) ? true : false) ? "T" : "F");`, ""],
  ["depth 3: ifs", `if (h !== null) { if (h !== undefined) { if (g === null) console.log("T"); else console.log("F"); } }`, ""],
  ["depth 3: a ternary condition of an if in a loop", `for (let i = 0; i < 1; i++) { if (h === null ? false : (g === null ? true : false) ? true : false) console.log("T"); else console.log("F"); }`, ""],
];

/** The first rows (review round 1), with `h` itself replaced. */
const FIRST: Row[] = [
  {
    id: "GH171-70 a stale narrowed class union compared with null in a ternary condition",
    src: `class A { x = 1; n = "n"; }
class B { x = 2; n = "m"; b = 1; }
type U = A | B | null | undefined;
const start = (): U => null;
let h = start();
function put(v: U): void { h = v; }
put(new A());
if (h instanceof A) { put(null); console.log(h === null ? "T" : "F"); }`,
    fence: { text: MEMBER, stdout: "" },
  },
  {
    id: "GH171-71 the same comparison in a ternary used as a statement",
    src: `class A { x = 1; n = "n"; }
class B { x = 2; n = "m"; b = 1; }
type U = A | B | null | undefined;
const start = (): U => null;
let h = start();
function put(v: U): void { h = v; }
put(new A());
if (h instanceof A) { put(null); h === null ? console.log("T") : console.log("F"); }`,
    fence: { text: MEMBER, stdout: "" },
  },
  {
    id: "GH171-72 the same comparison, !==, in a ternary inside a closure called at once",
    src: `class A { x = 1; n = "n"; }
class B { x = 2; n = "m"; b = 1; }
type U = A | B | null | undefined;
const start = (): U => null;
let h = start();
function put(v: U): void { h = v; }
put(new A());
if (h instanceof A) { put(null); const t = ((): number => (h !== null ? 1 : 2))(); console.log(t); }`,
    fence: { text: MEMBER, stdout: "" },
  },
  {
    id: "GH171-73 the same comparison in a ternary inside a while condition",
    src: `class A { x = 1; n = "n"; }
class B { x = 2; n = "m"; b = 1; }
type U = A | B | null | undefined;
const start = (): U => null;
let h = start();
function put(v: U): void { h = v; }
put(new A());
let i = 0;
if (h instanceof A) { put(null); while ((h === null ? 3 : 1) > i) i++; console.log(i); }`,
    fence: { text: MEMBER, stdout: "" },
  },
  {
    id: "GH171-74 a ternary on a narrowed class union that kept its class equals Node",
    src: `class A { x = 1; n = "n"; }
class B { x = 2; n = "m"; b = 1; }
type U = A | B | null | undefined;
const start = (): U => null;
let h = start();
function put(v: U): void { h = v; }
put(new A());
if (h instanceof A) { console.log(h === null ? "T" : "F", h !== null ? h.x : 0); h === null ? console.log("T") : console.log("F"); }`,
  },
];

/** A class union only some narrowings are checked for: the program's
 * class union, used where it runs or in an `if` that never runs. */
const CLASS_UNION_RUN = `class A { x = 1; }
class B { y = 2; }
const pick = (n: number): A | B => (n > 0 ? new A() : new B());
const cu = pick(Number(process.argv.length));
console.log(cu instanceof A ? "A" : "B");`;
const CLASS_UNION_DEAD = `class A { x = 1; }
class B { y = 2; }
if (process.argv.length < 0) { const cu: A | B = process.argv.length > 5 ? new A() : new B(); console.log(cu instanceof A ? "A" : "B"); }`;

/** Ordinary union code: each narrowing is of a union of no classes, which
 * the emitter never checks, so it stays the pure read main makes and the
 * folds over it (and the re-reads behind them) are main's, beside a class
 * union or not (SEMANTICS.md S122). [name, program]. */
const ORDINARY: [name: string, src: string][] = [
  ["== null on a union field read through a narrowed record", `interface R { v: number | null | undefined }
function f(o: R | null) { if (o) { return o.v == null ? "nullish" : "val"; } return "none"; }
console.log(f({ v: 1 }), f({ v: null }), f({ v: undefined }), f(null));`],
  ["object spread of an optional field of a narrowed record", `interface R { a: number }
interface H { r?: R }
function f(h: H | null) { if (h) { const c = { ...h.r }; return JSON.stringify(c); } return "none"; }
console.log(f({ r: { a: 1 } }), f({}), f(null));`],
  ["switch on a union field of a narrowed record", `interface R { v: number | string }
function f(o: R | undefined) { if (o) { switch (o.v) { case 1: return "one"; case "s": return "ess"; default: return "other"; } } return "none"; }
console.log(f({ v: 1 }), f({ v: "s" }), f({ v: 3 }), f(undefined));`],
  ["a statically decided typeof of a union field of a narrowed record", `interface R { v: number | string }
function f(o: R | null) { if (o) { return typeof o.v === "symbol" ? "sym" : "nosym"; } return "none"; }
console.log(f({ v: 1 }), f(null));`],
];

const ORDINARY_ROWS: Row[] = ORDINARY.flatMap(([name, src], i): Row[] => {
  const n = String(i + 1).padStart(2, "0");
  return [
    { id: `GH171-O${n}r ${name}, beside a class union that runs, equals Node`, src: `${CLASS_UNION_RUN}\n${src}` },
    { id: `GH171-O${n}d ${name}, beside a class union in an if that never runs, equals Node`, src: `${CLASS_UNION_DEAD}\n${src}` },
  ];
});

/** A class-union narrowing and an ordinary union's in one condition: the
 * ordinary one folds as on main, the class-union one still runs. */
const mixed = (cond: string, stale: boolean): string => `${HEAD}
interface R { v: number | string }
const o: R | null = Number(process.argv.length) > 0 ? { v: 1 } : null;
if (h instanceof A && g instanceof A && o) { ${stale ? "putg(null); " : ""}console.log(${cond} ? "T" : "F"); }`;

const MIXED: [name: string, cond: string][] = [
  ["the class union's comparison first", `g === null || typeof o.v === "symbol"`],
  ["the ordinary union's typeof first", `typeof o.v === "symbol" || g === null`],
  ["both under typeof of a ternary", `typeof (g === null ? "s" : o.v) === "string"`],
];

const MIXED_ROWS: Row[] = MIXED.flatMap(([name, cond], i): Row[] => {
  const n = String(i + 1).padStart(2, "0");
  return [
    { id: `GH171-M${n}s ${name}, the class union replaced`, src: mixed(cond, true), fence: { text: MEMBER, stdout: "" } },
    { id: `GH171-M${n}k ${name}, the class union kept, equals Node`, src: mixed(cond, false) },
  ];
});

const ROWS: Row[] = [...FIRST, ...ORDINARY_ROWS, ...MIXED_ROWS, ...SHAPES.flatMap(([name, body, stale], i): Row[] => {
  const n = String(i + 1).padStart(2, "0");
  const fence = stale !== "node" ? { fence: { text: MEMBER, stdout: stale } } : {};
  return [
    { id: `GH171-F${n}s ${name}, the value replaced`, src: program(body, true), ...fence },
    { id: `GH171-F${n}k ${name}, the value kept`, src: program(body, false) },
  ];
})];

describe("GH #171: answers a narrowed class union's type decides (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("GH #171: answers a narrowed class union's type decides (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
