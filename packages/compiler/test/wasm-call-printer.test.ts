/* GH #790 (closes #783): one printer, V8's CallPrinter
 * (lowering/calls/call-printer.ts), names the expression of every
 * TypeError that names one: "<x> is not a function", "<x> is not a
 * constructor", a call spread's "<x> is not iterable (cannot read property
 * undefined)" and an array spread's "<x> is not iterable". Each row equals
 * Node (spawned at test time) on both WasmGC lanes; the refusal rows pin
 * the one shape the printer does not print (a string holding a lone
 * surrogate), which stops the build, or in a JavaScript program the
 * statement, by name (SEMANTICS.md S018, S017).
 *
 *   ts-*  over `any` and typed slots in a TypeScript program;
 *   js-*  over checked-dynamic values in a JavaScript program. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const TS_PRE = `const t = (f: () => unknown): void => { try { f(); console.log("ok"); } catch (e) { console.log((e as Error).message); } };
const o: any = { a: { b: 1 }, f: undefined, n: null, g() { return undefined; }, h() { return 5; } };
let i: any = 1; const c: any = true;
`;

const JS_PRE = `"use strict";
const t = (f) => { try { f(); console.log("ok"); } catch (e) { console.log(e.message); } };
const o = JSON.parse('{"a":{"b":1},"n":null}'); o.f = undefined; o.g = function () { return undefined; }; o.h = function () { return 5; };
let i = JSON.parse("1"); const c = JSON.parse("true");
`;

const lines = (xs: string[]): string => xs.map((x) => `t(() => ${x});`).join("\n");

/** #783's table: Node's spelling where the source text differs. */
const ISSUE_783 = [
  "(o . a . b)(1)", "(o . a . b as any)(1)", "new o . a . b()", "o . a [\"b\"](1)", "o.a.b`x`", "o.f`x`", "((o as any).f)()",
];

/** Callee shapes CallPrinter prints from V8's AST: folded literals, n-ary
 * operations, "(intermediate value)" for what it does not print, escapes
 * cooked, a call inside the callee as `(...)`. */
const CALLEES = [
  "(c ? o.f : o.f)(1)", "(i++, o.f)()", "o[1 + 2]()", "o[\"a\\\"b\"]()", "o[\"\"]()", "o[i + 1]()", "o.g()()", "(o.f || o.n)()",
  "new (c ? o.f : o.f)()", "(o?.a).b()", "o?.a.b()", "o[c ? 1 : 2]()", "o.h`x``y`", "(i = o.f)()", "o[`k`]()", "o[0x10]()",
  "o[1e21]()", "o[-1]()", "o.a[o.n]()", "(o.f ?? o.n)()", "new o.a.b(1, 2)", "new (o.g())()", "o.g`x${i}`()",
];

/** The same over a JavaScript program's checked-dynamic values. */
const JS_CALLEES = [
  "(o . a . b)(1)", "o . a [\"b\"](1)", "((o).f)()", "(c ? o.f : o.f)(1)", "(i++, o.f)()", "o[1 + 2]()", "o[\"a\\\"b\"]()",
  "o[\"\"]()", "o[i + 1]()", "o.g()()", "(o.f || o.n)()", "(o?.a).b()", "o?.a.b()", "o[c ? 1 : 2]()", "(i = o.f)()",
];

/** Array spreads: GetIterator's text, a call as its callee alone. */
const ARRAY_SPREADS = ["[...o.f]", "[...o?.f]", "[...(o.f || o.n)]", "[...o.g()]", "[...o[1 + 2]]", "[...(c ? o.f : o.f)]", "[1, ...o.n]"];

const ROWS: Row[] = [
  { id: "ts-issue-783", src: TS_PRE + lines(ISSUE_783) },
  { id: "ts-callees", src: TS_PRE + lines(CALLEES) },
  { id: "ts-array-spreads", src: TS_PRE + lines(ARRAY_SPREADS) },
  {
    // Typed slots holding undefined (S119 (a)): the function value's call,
    // a call spread and an array spread name the slot as V8 does.
    id: "ts-typed-slots",
    src: `const t = (f: () => unknown): void => { try { f(); console.log("ok"); } catch (e) { console.log((e as Error).message); } };
const fs: (() => void)[] = [];
type R = { f?: () => void; xs?: number[] };
const r: R = {}; const i = 2;
const xs: number[][] = [];
const k = (...a: number[]): number => a.length;
${lines(["fs[1 + 2]()", "fs[0x10]()", "fs[i + 1]()", "r.f!()", "(r.f as () => void)()", "fs[i]!()", "Math.max(...xs[1 + 2])",
    "k(...xs[i + 1])", "k(...r.xs!)", "[...xs[1 + 2]]", "[...r.xs!]", "[...(r.xs as number[])]", "[1, ...xs[i * 2]]"])}`,
  },
  {
    // Empty and boundary callees: an empty key, literals and an empty
    // object as the callee.
    id: "ts-boundary",
    src: TS_PRE + lines(["o[\"\"]()", "({} as any)()", "([] as any)()", "([1, , 2] as any)()", "(1 as any)()", "(\"\" as any)()",
      "(null as any)()", "(undefined as any)()", "((1 + 2) as any)()", "(!0 as any)()", "o.a.b()"]),
  },
  { id: "js-callees", entry: "main.js", src: JS_PRE + lines(JS_CALLEES) },
  { id: "js-array-spreads", entry: "main.js", src: JS_PRE + lines(ARRAY_SPREADS) },
  {
    // Call spreads: the source as V8 prints it in the nullish text, the
    // callee in "<f> is not a function".
    id: "js-call-spreads",
    entry: "main.js",
    src: `${JS_PRE}const fv = (...a) => a; const box = JSON.parse("[0]"); box[0] = fv; const gd = box[0]; const nf = JSON.parse("[5]")[0];
${lines(["fv(...o.f)", "fv(...o?.f)", "fv(...o[1 + 2])", "fv(...(c ? o.f : o.f))", "fv(...o.g())", "fv(...o[\"a\\\"b\"])", "fv(1, ...o.n)",
    "gd(...o.f)", "gd(...(i++, o.f))", "gd(...o.g())", "nf(...[1])", "(c ? nf : nf)(...[1])", "(i++, nf)(...[1])", "box[0 + 0](...o?.f)"])}`,
  },
  {
    // The one shape the printer does not print stops the build by name,
    // whatever reaches it: a call, a `new`, a tag (S018) ...
    id: "ts-unprinted-callee",
    src: String.raw`const o: any = {}; o["\uD800"]();`,
    refuses: /SC1090/,
    refusesText: /a callee V8's TypeError names in a form this tier does not print.*S018/,
  },
  { id: "ts-unprinted-new", src: String.raw`const o: any = {}; new o["\uD800"]();`, refuses: /SC1090/, refusesText: /S018/ },
  { id: "ts-unprinted-tag", src: String.raw`const o: any = {}; o.a["\uD800"]` + "`x`;", refuses: /SC1090/, refusesText: /S018/ },
  {
    // ... and an array spread of it (S017).
    id: "ts-unprinted-array-spread",
    src: String.raw`const o: any = {}; console.log([...o["\uD800"]]);`,
    refuses: /SC1090/,
    refusesText: /an array spread whose source .* does not print.*S017/,
  },
  {
    // A JavaScript program defers the refusal to the statement (S122): it
    // builds, runs up to the call, and stops there by name.
    id: "js-unprinted-callee",
    entry: "main.js",
    src: String.raw`const o = JSON.parse("{}"); console.log(1); try { o["\uD800"](); } catch { console.log(2); }`,
    fence: { text: /a callee V8's TypeError names in a form this tier does not print.*S018.*\[SC1090 at .*main\.js:1\]/, stdout: "1\n" },
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`V8's CallPrinter spelling of callees and spread sources (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
