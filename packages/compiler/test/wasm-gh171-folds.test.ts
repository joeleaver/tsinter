/* GH #171: an answer the narrowed type of a class union decides. The
 * checker narrows `g` to A, so `g === null` is false to it and the lowering
 * folds it, with every condition, branch and `typeof` built over it. A call
 * the checker did not track then sets `g` to null: Node answers from the
 * value, this tier stops by name where the narrowing is evaluated (SEMANTICS.md
 * S122) — never answers from the stale type. The same program with `g` left
 * alone equals Node. Every shape is a row on both lanes, nested to depth
 * three; the constructs are wasm-gh171-class-unions.test.ts.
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
 * prefix of Node's output, equals Node ("node": a test this tier makes at
 * run time), or (the program with `g` kept too) refuses the build. */
type Stale = string | RegExp;

/** [name, body, what the program with `g` replaced does]. */
const SHAPES: [name: string, body: string, stale: Stale][] = [
  ["a ternary in the arm of a ternary whose condition is not stale", `console.log(h === null ? "x" : g === null ? "T" : "F");`, ""],
  ["a ternary in the true arm, !==", `console.log(h !== null ? (g !== null ? "F" : "T") : "x");`, ""],
  ["a nested ternary initializing a const", `const r = h === null ? 0 : g === null ? 1 : 2; console.log(r);`, ""],
  ["a nested ternary as an if condition", `if (h === null ? false : g === null ? true : false) console.log("T"); else console.log("F");`, ""],
  ["a ternary as the condition of a ternary", `console.log((g === null ? true : false) ? "T" : "F");`, ""],
  // A ternary of two types is a union typeof does not take yet.
  ["typeof of a ternary over the comparison", `console.log(typeof (g === null ? "s" : 1));`, /SC1090/],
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

const ROWS: Row[] = [...FIRST, ...SHAPES.flatMap(([name, body, stale], i): Row[] => {
  const n = String(i + 1).padStart(2, "0");
  const refuses = stale instanceof RegExp ? { refuses: stale } : {};
  const fence = typeof stale === "string" && stale !== "node" ? { fence: { text: MEMBER, stdout: stale } } : {};
  return [
    { id: `GH171-F${n}s ${name}, the value replaced`, src: program(body, true), ...refuses, ...fence },
    { id: `GH171-F${n}k ${name}, the value kept`, src: program(body, false), ...refuses },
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
