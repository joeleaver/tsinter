/* `r.n` on `number | A | B` once a test has ruled the number out (GH
 * #1133): the records the checker left all have the field, and the arms it
 * ruled out are not asked for it (exprs/field-read.ts armsRuledOut). Rows
 * that equal Node, the stop where the checker was wrong, the forms that
 * stay refused, programs that built before, and the read in code that only
 * some of a program's lowerings hold (frontend/lowering/lowering-rounds.ts),
 * on both WasmGC lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const AB = `interface A { n: number }
interface B { n: number; s: string }
type U = number | A | B;
const a: A = { n: 1 }, b: B = { n: 2, s: "x" };`;

const KINDS = `interface A { k: "a"; n: number }
interface B { k: "b"; n: number; s: string }
interface C { k: "c"; q: string }
const a: A = { k: "a", n: 1 }, b: B = { k: "b", n: 2, s: "x" }, c: C = { k: "c", q: "q" };`;

/** Refused until GH #1133. */
const READS: Row[] = [
  {
    id: "the-issue",
    src: `interface A { readonly n: number }
interface B { readonly n: number; readonly s: string }
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
const b: B = { n: 2, s: "x" };
console.log(read({ n: 1 }), read(b), read(3));`,
  },
  {
    id: "ways-to-rule-it-out",
    src: `${AB}
const isNum = (r: U): r is number => typeof r === "number";
function rec(r: U): asserts r is A | B { if (typeof r === "number") throw new Error("a number"); }
const ways: ((r: U) => unknown)[] = [
  (r) => (typeof r !== "number" ? r.n : r),
  (r) => (typeof r === "object" ? r.n : r),
  (r) => { if (typeof r === "number") return r; return r.n; },
  (r) => { if (typeof r === "number") { return r; } else { return r.n; } },
  (r) => { switch (typeof r) { case "number": return r; default: return r.n; } },
  (r) => typeof r !== "number" && r.n,
  (r) => typeof r === "number" || r.n,
  (r) => (isNum(r) ? r : r.n),
  (r) => (typeof r === "number" ? r : r!.n),
  (r) => (typeof r === "number" ? r : r?.n),
  (r) => { try { rec(r); return r.n; } catch (e) { return (e as Error).message; } },
];
for (const w of ways) console.log(w(a), w(b), w(3));`,
  },
  {
    id: "other-arms-ruled-out",
    src: `${AB}
class K { q = 7; }
const s = (r: string | A | B) => (typeof r === "string" ? r : r.n);
const many = (r: number | string | boolean | A | B) => (typeof r === "object" ? r.n : r);
const big = (r: bigint | A | B) => (typeof r === "bigint" ? 0 : r.n);
const fn = (r: (() => number) | A | B) => (typeof r === "function" ? r() : r.n);
const arr = (r: number[] | A | B) => (Array.isArray(r) ? r.length : r.n);
const cls = (r: K | A | B) => (r instanceof K ? r.q : r.n);
const undef = (r: undefined | number | A | B) => (r === undefined || typeof r === "number" ? r : r.n);
const nul = (r: null | number | A | B) => (typeof r === "object" ? r?.n : r);
console.log(s(a), s("t"), many(b), many("t"), many(false), big(a), big(5n), fn(b), fn(() => 9));
console.log(arr(a), arr([3]), cls(b), cls(new K()), undef(a), undef(undefined), undef(3), nul(b), nul(null), nul(3));`,
  },
  {
    id: "a-record-ruled-out-by-its-kind",
    src: `${KINDS}
const kind = (r: number | A | B | C) => (typeof r === "number" ? "num" : r.k);
const read = (r: number | A | B | C) => (typeof r === "number" ? r : r.k === "c" ? r.q : r.n);
const pick = (r: A | B | C) => ("q" in r ? r.q : r.n);
for (const r of [a, b, c, 3]) console.log(kind(r), read(r));
console.log(pick(a), pick(b), pick(c));`,
  },
  {
    id: "field-types",
    src: `type Two<X, Y> = number | { n: X } | { n: Y; s: string };
const opt = (r: number | { n?: number } | { n: number; s: string }) => (typeof r === "number" ? r : r.n);
const mix = (r: Two<number, string>) => (typeof r === "number" ? r : r.n);
const nul = (r: Two<number[], null>) => (typeof r === "number" ? r : r.n);
const len = (r: Two<string, string>) => (typeof r === "number" ? r : r.n.length);
const deep = (r: Two<{ v: number }, { v: number }>) => (typeof r === "number" ? r : r.n.v);
const key = (r: number | Record<string, number> | { n: number; s: string }) => (typeof r === "number" ? r : r.n);
console.log(opt({}), opt({ n: 1 }), opt({ n: 2, s: "" }), mix({ n: 1 }), mix({ n: "one", s: "" }));
console.log(nul({ n: [1] }), nul({ n: null, s: "" }), len({ n: "ab" }), deep({ n: { v: 4 } }), deep({ n: { v: 5 }, s: "" }));
console.log(key({ n: 5 }), key({}), key({ n: 6, s: "" }));`,
  },
  {
    // `null` alone is stored with undefined: the arms ruled out, which have
    // no such field, do not make the answer one that may be undefined.
    id: "a-field-that-is-null-in-one-record",
    src: `type R = { rows: number[]; on: boolean } | { rows: null; on: boolean };
const get = (r: string | R): number[] | null => (typeof r === "string" ? null : r.rows);
const has = (r: string | R) => { if (typeof r === "string") return r; const rows: number[] | null = r.rows; const o: { v: number[] | null } = { v: r.rows }; const l: (number[] | null)[] = [r.rows]; return [rows, o, l, rows === r.rows]; };
const x: R = { rows: [1], on: true }, y: R = { rows: null, on: false };
console.log(get(x) === x.rows, get(x), get(y), get("s"), has(x), has(y), has("s"));`,
  },
  {
    id: "the-field-itself-not-a-copy",
    src: `interface X { n: number[] }
interface Y { n: number[]; s: string }
const read = (r: string | X | Y) => (typeof r === "string" ? [] : r.n);
const y: Y = { n: [1], s: "" };
read(y).push(2);
console.log(y.n, read(y) === y.n);`,
  },
  {
    id: "getter-runs-once-per-read",
    src: `interface A { readonly n: number }
interface B { readonly n: number; s: string }
let c = 0;
const a: A = { get n() { c++; return 10 + c; } }, b: B = { n: 2, s: "x" };
const read = (r: number | A | B) => (typeof r === "number" ? r : r.n);
console.log(read(a), read(a), read(b), read(3), c);`,
  },
  {
    id: "receiver-evaluated-once",
    src: `${AB}
let c = 0;
const f = (x: U): U => { c++; console.log("f"); return x; };
console.log((f(b) as A | B).n, (f(a) as A | B).n, c);`,
  },
  {
    id: "receivers",
    src: `${AB}
class H { r: U = b; get() { return typeof this.r === "number" ? this.r : this.r.n; } }
const o: { r: U } = { r: a };
const xs: U[] = [a, b, 3];
let last: U = 3;
if (typeof o.r !== "number") console.log(new H().get(), o.r.n);
for (const x of xs) { last = x; if (typeof last !== "number") console.log(last.n); }
console.log(xs.map((r) => (typeof r === "number" ? r : r.n)));
const gone = xs[9];
try { if (typeof gone !== "number") console.log(gone.n); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    id: "replaced-by-another-record-or-nothing",
    src: `${AB}
let r = b as U | undefined;
const set = (x: U | undefined) => { r = x; };
if (r !== undefined && typeof r !== "number") {
  console.log(r.n); set(a); console.log(r.n); set(undefined);
  try { console.log(r.n); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
}`,
  },
];

/** The tuple is refused as a copy, and shared in a second lowering
 * (tuple-arms.ts). */
const TUPLE = `const pair: [number, number] = [1, 2], other: number[] = [9, 8];
const pick = (t: [number, number] | undefined): number[] => { const r: number[] = t ?? other; r[0] = r[0]! + 10; return r; };`;
/** Of an ambient global, whose use crosses in a second lowering
 * (ambient-union-rounds.ts). */
const AMBIENT = { "g.d.ts": "declare function f(x: unknown): { n: number } | number;\n" };
const DEFINED = `(globalThis as unknown as Record<string, unknown>).f = (x: number): number => x + 1;`;
/** A declaration: lowered only where something that is lowered calls it. */
const READ = `function read(r: U) { return typeof r === "number" ? r : r.n; }`;

/** Every way the program is lowered holds the read, so none ever built: it
 * compiles in all of them. */
const EVERY_LOWERING: Row[] = [
  {
    id: "beside-a-generic-function-in-an-any-field",
    src: `${AB}
${READ}
const o: { f: any } = { f: <T,>(x: T): T => x };
console.log(read(b), typeof o.f, o.f(3), o.f("s"));`,
  },
  {
    id: "there-and-in-the-generic-function",
    src: `${AB}
${READ}
let cur = b as U;
const o: { f: any } = { f: <T,>(x: T) => [x, typeof cur === "number" ? cur : cur.n] };
console.log(read(a), o.f("s")); cur = 7; console.log(o.f(1));`,
  },
  {
    id: "beside-a-tuple-to-share",
    src: `${AB}
${READ}
${TUPLE}
console.log(read(b), pick(pair), pick(undefined), pair, other);`,
  },
  {
    id: "beside-an-ambient-union",
    files: AMBIENT,
    src: `/// <reference path="./g.d.ts" />
${AB}
${READ}
${DEFINED}
console.log(read(b), f(read(a)));`,
  },
  {
    id: "beside-a-default-to-keep",
    src: `${AB}
${READ}
type T = [number, number];
const l: T[] = [], d: number[] = [0];
const z: number[] = (l[0] as T | undefined) ?? d;
console.log(read(b), z === d, z);`,
  },
];

/** Only a lowering after the first holds the read. The first one builds, and
 * is the program, as when the read was refused. */
const LATER_LOWERING: Row[] = [
  {
    // Its field is left out, as a function that holds a refused use is.
    id: "only-in-a-generic-function-not-called",
    src: `${AB}
let cur = b as U; const put = (x: U) => { cur = x; };
const o: { f: any; k: number } = { f: <T,>(t: T) => { if (typeof cur !== "number") { put(4); return cur.n; } return 0; }, k: 1 };
if (o.f) o.f(1);
console.log(o.k);`,
  },
  {
    id: "only-in-the-argument-of-an-ambient-function",
    files: AMBIENT,
    src: `/// <reference path="./g.d.ts" />
${AB}
${READ}
${DEFINED}
console.log("start"); console.log(f(read(b)));`,
    fence: { text: /using the ambient global 'f' here once the global object defines it/, stdout: "start\n" },
  },
  {
    id: "only-in-the-argument-of-a-missing-one",
    files: AMBIENT,
    src: `/// <reference path="./g.d.ts" />
${AB}
${READ}
try { console.log(f(read(b))); } catch (e) { console.log((e as Error).name, (e as Error).message); }`,
  },
  {
    // The overlay widens `r` past a call; refused so, the read is put back.
    id: "only-in-what-the-overlay-widened",
    narrowingOverlay: true,
    src: `${AB}
let r = b as U; const put = (x: U): void => { r = x; };
function go(): void { if (typeof r !== "number") { put(a); const q = r; console.log(typeof q === "number" ? q : q.n); put(4); const z = r; console.log(typeof z === "number" ? "num" : z.n); } }
go();`,
    fence: { text: /a 'number' value is not representable in the target union/, stdout: "1\n" },
  },
];

const REPLACED = /'.*' was narrowed to 'A \| B'.*SC1100/;

/** The checker was wrong and the value has no such field: Node reads
 * undefined, and the program stops by name (SEMANTICS.md S122). */
const WRONG: Row[] = [
  {
    id: "replaced-by-a-number",
    src: `${AB}
let r = b as U;
const set = (x: U) => { r = x; };
if (typeof r !== "number") { console.log(r.n); set(7); try { console.log(r.n); } catch { console.log("caught"); } }`,
    fence: { text: REPLACED, stdout: "2\n" },
  },
  {
    // E's record has the layout of A's.
    id: "replaced-by-a-record-of-the-same-layout",
    src: `${KINDS}
interface E { k: "e"; m: number }
let r = a as A | B | E;
const set = (x: A | B | E) => { r = x; };
if (r.k !== "e") { console.log(r.n); set({ k: "e", m: 77 }); console.log(r.n); }`,
    fence: { text: REPLACED, stdout: "1\n" },
  },
  {
    id: "a-cast-that-lies",
    src: `${AB}
const read = (r: U) => (r as A | B).n;
console.log(read(a), read(b));
console.log(read(3));`,
    fence: { text: REPLACED, stdout: "1 2\n" },
  },
];

const refused = (id: string, body: string, refusesText: RegExp, pre = AB): Row => ({ id, src: `${pre}\n${body}`, refuses: /^SC\d+/, refusesText });

const REFUSED: Row[] = [
  refused("number-not-ruled-out", `const read = (r: U) =>\n  // @ts-ignore\n  r.n;\nconsole.log(read(a), read(3));`, /reading 'n' on a union-typed value/),
  refused("a-field-one-record-lacks", `const read = (r: U) => typeof r === "number" ? "" :\n  // @ts-ignore\n  r.s;\nconsole.log(read(b), read(3));`, /reading 's' on a union-typed value/),
  refused("a-string-left", `const read = (r: number | string | { length: number }) => (typeof r === "number" ? r : r.length);\nconsole.log(read("abc"), read({ length: 5 }));`, /reading 'length' on a union-typed value/),
  refused("one-class-beside-a-record", `class K { n = 1; }\nconst read = (r: number | K | B) => (typeof r === "number" ? r : r.n);\nconsole.log(read(new K()), read(b));`, /reading 'n' on a union-typed value/),
  refused("element-access", `const read = (r: U) => (typeof r === "number" ? r : r["n"]);\nconsole.log(read(a), read(b));`, /element access/),
  refused("destructuring", `const read = (r: U) => { if (typeof r === "number") return r; const { n } = r; return n; };\nconsole.log(read(a), read(b));`, /object destructuring/),
  refused("a-write", `const put = (r: U) => { if (typeof r !== "number") r.n = 9; };\nput(a); console.log(a.n);`, /writes to a record union's member/),
];

const JS = `/** @typedef {{ n: number }} A */
/** @typedef {{ n: number, s: string }} B */
/** @type {B} */ const b = { n: 2, s: "x" };
/** @param {number | A | B} r */
function read(r) { if (typeof r === "number") return r; return r.n; }`;

/** Programs that built before GH #1133, and still do. */
const CONTROLS: Row[] = [
  {
    // The first lowering meets the read and is refused, but for its tuples as
    // copies: with them shared it builds, and nothing is lifted.
    id: "refused-with-tuples-copied-built-with-them-shared",
    nodeTypes: true,
    src: `interface A { n: number }
interface B { n: number; s?: string }
type U = number | A | B;
const raw: any = JSON.parse(process.argv.length > 50 ? "5" : '{"n":7}');
type P = [number, number];
const get = (k: number): P | undefined => (k > 0 ? [k, 2] : undefined);
const pick = (xs: number[], v: any): any => (xs.push(1), v);
const h = pick(get(process.argv.length) ?? [3], raw) as U;
if (typeof h !== "number") h.n = 9;
console.log(typeof h === "number" ? h : h.n, raw.n, h === raw);`,
  },
  { id: "js-read-not-reached", entry: "main.js", src: `${JS}\nconsole.log(read(3), b.n);` },
  { id: "js-never-called", entry: "main.js", src: `${JS}\nconsole.log(b.n);` },
  { id: "js-after-exit", entry: "main.js", nodeTypes: true, src: `${JS}\nconsole.log(b.n);\nprocess.exit(0);\nconsole.log(read(b));` },
  {
    id: "js-read-reached-stops",
    entry: "main.js",
    src: `${JS}\nconsole.log(read(3));\nconsole.log(read(b));`,
    fence: { text: /reading 'n' on a union-typed value.*SC1090/, stdout: "3\n" },
  },
  { id: "ts-never-called", src: `${AB}\nexport function read(r: U) { return typeof r === "number" ? r : r.n; }\nconsole.log("a");` },
  {
    id: "classes-one-record-and-plain-unions",
    src: `${AB}
class K { constructor(public n: number) {} }
class M { constructor(public n: number, public s: string) {} }
const cls = (r: number | K | M) => (typeof r === "number" ? r : r.n);
const mixed = (r: number | K | M | { n: number; z: 1 }) => (typeof r === "number" ? r : r.n);
const one = (r: number | B) => (typeof r === "number" ? r : r.n);
const plain = (r: A | B) => r.n;
const undef = (r: undefined | A | B) => (r === undefined ? 0 : r.n);
console.log(cls(new K(1)), cls(new M(2, "")), cls(3), mixed({ n: 9, z: 1 }), one(b), one(4), plain(a), plain(b), undef(b), undef(undefined));`,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a field of the records a test left (${backend})`, () => {
    for (const row of [...READS, ...EVERY_LOWERING, ...LATER_LOWERING, ...WRONG, ...REFUSED, ...CONTROLS]) test(row.id, () => check(row, backend), 120_000);
  });
}
