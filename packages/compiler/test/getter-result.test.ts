/* GH #1262: a getter in an object literal that gives a function of another
 * type than the member's: an overloaded one was refused (SC2007), one with
 * fewer parameters ended the program at each read (SEMANTICS.md S122). Both
 * convert into the member's type, as the plain value `m: f` does
 * (lowering/exprs/getter-result.ts). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const UP = `function up(x: string): string;
function up(x: number): number;
function up(x: string | number): string | number { return typeof x === "string" ? x + "!" : x + 1; }
`;
const ONE = `${UP}interface One { m(x: string): string; readonly v: number }\n`;
const TWO = "interface Two { m(x: number, y: number): number; readonly v: number }\nconst f = (): number => 3;\n";

const BUILDS: Row[] = [
  {
    id: "overloaded",
    src: `${ONE}let n = 0;
const a: One = { get m() { n++; return up; }, v: 1 };
const p = a.m; console.log(p("a"), a.m("b"), n, a.m === a.m, a.m === up, n);
const key = "m";
const all: One[] = [{ get [key]() { return up; }, v: 2 }, { get "m"() { return up; }, v: 3 }, { get m() { return up; }, v: 4 } as One, { get m() { return up; }, v: 5 } satisfies One,
  { get m() { try { return up; } finally { console.log("finally"); } }, v: 6 }, { get m() { for (let i = 0; ; i++) if (i > 2) return up; }, v: 7 },
  { get m() { const g = () => { return 5; }; switch (g()) { case 5: return up; default: return (up); } }, v: 8 }, { get m(): typeof up { return up; }, v: 9 }];
for (const x of all) console.log(x.m("c"), x.v);
const nested: { inner: One } = { inner: { get m() { return up; }, v: 1 } }; console.log(nested.inner.m("d"));`,
  },
  {
    id: "overloaded-in-instances-of-a-generic",
    src: `${UP}interface Api<T> { m(x: string, y: T): string; readonly v: T }
function mk<T>(v: T): Api<T> { return { get m() { return up; }, v }; }
console.log(mk(3).m("a", 2), mk("s").m("b", "z"), mk(true).m("c", true));`,
  },
  {
    id: "overloaded-with-optional-parameters",
    src: `interface A { m(x?: string): string; k(x: string, y?: number): string }
function opt(): string; function opt(x: string): string; function opt(x = "none"): string { return x; }
const a: A = { get m() { return opt; }, get k() { return (opt); } };
console.log(a.m(), a.m("w"), a.k("x"), a.k("y", 2));`,
  },
  {
    id: "fewer-parameters",
    src: `${TWO}let n = 0;
const a: Two = { get m() { n++; return f; }, v: 1 };
const p = a.m; const { m: q } = a; console.log(p(1, 2), q(1, 2), a.m(1, 2), n, a.m === a.m, a.m === f, n);
const b: Two = { get m(): () => number { return f; }, v: 2 }; console.log(b.m(1, 2), b.m === f);`,
  },
  {
    id: "converted-parameters-and-results",
    src: `interface A { a(x: number): string | number; b(x: number, y: string): number; c(): number; d(x: number, y: number): number; e(x: number): unknown; g(x: any): number }
const wide = (x: string | number): string | number => x; const opt = (x?: number): number => x ?? -1;
function dflt(x: number = 7): number { return x; }
const a: A = { get a() { return wide; }, get b() { return opt; }, get c() { return opt; }, get d() { return dflt; }, get e() { return dflt; }, get g() { return (x: number) => x + 1; } };
console.log(a.a(2), a.b(3, "z"), a.c(), a.d(4, 5), a.e(6), a.g(7), a.b === opt);`,
  },
  {
    id: "a-new-function-each-time",
    src: `interface A { m(x: number): number }
let n = 0;
const a: A = { get m() { n++; const c = n; return () => c; } };
const p = a.m, q = a.m; console.log(p === q, p === p, p(0), q(0), a.m(9), n);`,
  },
  {
    id: "several-returns",
    src: `${TWO}const g = (x: number): number => x * 2;
let on = true;
const a: Two = { get m() { if (on) return f; return g; }, v: 1 };
const b: Two = { get m() { return on ? f : (g); }, v: 1 };
console.log(a.m(3, 4), b.m(3, 4), a.m === f); on = false; console.log(a.m(3, 4), b.m(3, 4), a.m === g, a.m === f);`,
  },
  {
    id: "throws",
    src: `${TWO}let on = true;
const a: Two = { get m() { if (on) throw new RangeError("no"); return f; }, v: 1 };
try { a.m(1, 2); } catch (e) { console.log((e as Error).message); }
on = false; console.log(a.m(1, 2));`,
  },
  {
    id: "async-generator-and-void",
    src: `interface A { m(x: number): Promise<number>; g(x: number): Generator<number>; w(x: number, y: number): void }
async function m(): Promise<number> { return 5; }
function* g(): Generator<number> { yield 1; yield 2; }
let n = 0; const w = (x: number): void => { n += x; };
const a: A = { get m() { return m; }, get g() { return g; }, get w() { return w; } };
a.w(4, 5); (async () => { console.log(await a.m(1), [...a.g(2)], n); })();`,
  },
  {
    id: "two-types-and-instances-of-a-generic",
    src: `interface Api<T> { m(x: T, y: number): T; readonly v: T }
const mk = <T>(v: T): Api<T> => ({ get m() { return () => v; }, v });
interface B { m(x: string): number } interface C { m(x: number, y: number): number }
const f = (): number => 4; const b: B = { get m() { return f; } }, c: C = { get m() { return f; } };
console.log(mk(3).m(1, 2), mk("s").m("a", 2), b.m("x"), c.m(1, 2), b.m === f);`,
  },
];

/** Built before, with a getter that is never read: each condition of the
 * conversion keeps one of them. */
const UNREAD: Row[] = [
  {
    id: "unread-parameter-that-does-not-convert",
    src: `class P { constructor(readonly x: number) {} m(): number { return 1; } }
const f = (p: P): string => "p" + p.x;
interface A { m(p: { readonly x: number; m(): number }): string; readonly v: number }
const a: A = { get m() { return f; }, v: 1 };
console.log(a.v);`,
  },
  {
    id: "unread-rest-parameters",
    src: `interface A { m(...xs: number[]): number; k(x: number, y: number): number; readonly v: number }
const f = (): number => 3, g = (...xs: number[]): number => xs.length;
const a: A = { get m() { return f; }, get k() { return g; }, v: 1 };
console.log(a.v);`,
  },
  {
    id: "unread-function-of-an-overloaded-member",
    src: `${UP}interface Over { get(x: string): string; get(x: number): number } interface A { m(x: string | number): string | number; readonly v: number }
const over: Over = { get get() { return up; } };
const a: A = { get m() { return up; }, v: 1 };
console.log(over.get("a"), over.get(1), a.v);`,
  },
  {
    id: "javascript",
    entry: "main.js",
    src: `import { up } from "./lib.ts";\n/** @type {import("./lib.ts").One} */\nconst a = { get m() { return up; }, v: 1 };\nconsole.log(a.v, a.m("a"));`,
    files: { "lib.ts": `${UP.replace(/^function/gm, "export function")}export interface One { get m(): (x: string) => string; readonly v: number }` },
  },
];

const STILL: Row[] = [
  // Converted, each would print undefined where Node prints 3 (GH #686).
  {
    id: "a-result-the-member-drops",
    src: `interface A { m(x: number): void; readonly v: number }
const f = (): number => 3;
const a: A = { get m() { return f; }, v: 1 };
console.log(a.v); const v: unknown = a.m(1); console.log(v);`,
    fence: { stdout: "1\n", text: /the result cannot convert to '\(number\) => void'/ },
  },
  {
    id: "a-function-without-a-result",
    src: `interface A { m(x: number): unknown; readonly v: number }
const f = (): void => {};
const a: A = { get m() { return f; }, v: 1 };
console.log(a.v); a.m(1);`,
    fence: { stdout: "1\n", text: /invoked through a '\(\) => \(number\) => / },
  },
  // Here the member's argument would not reach the function (GH #1088), or its
  // result not the caller.
  ...Object.entries({
    "declared-variable": ["const f: () => number = (x?: number) => x ?? 0;", "get m() { return f; }"],
    "variable-that-changes": ["let f = () => 1; const g: (x?: number) => number = (x) => x ?? 0; f = g;", "get m() { return f; }"],
    "declared-getter": ["const f = (x?: number) => x ?? 0;", "get m(): () => number { return f; }"],
    "one-of-two-returns": ["const f: () => number = (x?: number) => x ?? 0; const g = () => 1;", "get m() { if (Math.random() > 2) return g; return f; }"],
    "function-of-one-overload": ["function f(): number; function f(x?: number): number { return x ?? 0; }", "get m() { return f; }"],
  }).map(([id, [f, getter]]): Row => ({
    id: `lost-argument-${id}`,
    src: `interface A { m(x: number): number; readonly v: number }\n${f}\nconst a: A = { ${getter}, v: 1 };\nconsole.log(a.v); console.log(a.m(5));`,
    fence: { stdout: "1\n", text: /the result cannot convert to '\(number\) => number'/ },
  })),
  {
    id: "lost-result-declared-getter",
    src: `interface A { m(x: number): void; readonly v: number }
const f = (): number => 3;
const a: A = { get m(): () => void { return f; }, v: 1 };
console.log(a.v); const v: unknown = a.m(1); console.log(v);`,
    fence: { stdout: "1\n", text: /the result cannot convert to '\(number\) => void'/ },
  },
  {
    id: "an-overloaded-result-the-member-drops",
    src: `${UP}interface A { m(x: string): void }\nconst a: A = { get m() { return up; } };\nconst v: unknown = a.m("a"); console.log(v);`,
    refuses: /SC2007/,
  },
  { id: "a-choice-of-overloaded-functions", src: `${ONE}const dn = up; const a: One = { get m() { return Math.random() > 2 ? dn : up; }, v: 1 };\nconsole.log(a.m("a"));`, refuses: /SC2007/ },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a getter that gives a function of another type than the member's (${backend})`, () => {
    for (const row of [...BUILDS, ...UNREAD, ...STILL]) test(row.id, () => check(row, backend), 120_000);
  });
}
