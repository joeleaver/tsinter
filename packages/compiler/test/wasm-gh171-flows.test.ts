/* GH #171: what a class union narrowed behind the checker's back is used
 * for, every flow with a value that kept its class (equal to Node) and with
 * one that did not (a named stop). And the programs main compiled, or refused,
 * before #171: they hold no class-union construct, so they are compiled as
 * they were. Constructs and shapes: wasm-gh171-class-unions.test.ts. */
import { describe, expect, test } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const MEMBER = /narrowed to one member of a union holds another member/;

/** Each way a value leaves a narrowed binding: an expression statement over
 * `x`, narrowed to A, printing what it got. */
const FLOWS: [name: string, code: string][] = [
  ["||", "const c = x || other; console.log(c === x, c.a);"],
  ["&&", "const c = x && x; console.log(c.a);"],
  ["??", "const c = x ?? other; console.log(c.a);"],
  ["?:", "const c = yes() ? x : other; console.log(c instanceof A);"],
  ["array literal", "const l = [x]; console.log(l.length, l[0]!.a);"],
  ["object literal", "const o = { x }; console.log(o.x.a);"],
  ["inferred return", "x = first(); console.log(inferred().a);"],
  ["inferred type argument", "console.log(same(x).a);"],
  ["new with an inferred type argument", "console.log(new Cell(x).v.a);"],
  ["throw", "try { throw x; } catch (e) { console.log(e === other); }"],
  ["cast", "console.log((x as A).a);"],
  ["destructuring", "const { a } = x; console.log(a);"],
  ["destructuring assignment", "let a = 0; ({ a } = x); console.log(a);"],
  ["var", "var q = x; console.log(q.a);"],
  ["forward-captured const", "const g = (): number => fwd.a; const fwd = x; console.log(g());"],
  ["argument", "const f = (v: A): number => v.a; console.log(f(x));"],
  ["assignment", "let y: A = new A(); y = x; console.log(y.a);"],
  ["field write", "x.a = 4; console.log(x.a);"],
  ["update", "x.a++; console.log(x.a);"],
  ["method call", "console.log(x.m());"],
  ["template", "console.log(`${x.a} ${x.n}`);"],
];

const flowSrc = (type: string, test: string, put: string, code: string): string => `class A { readonly k = "a"; a = 1; n = 1; m(): string { return "ma"; } }
class B { readonly k = "b"; b = 2; n = 2; m(): string { return "mb"; } }
type U = ${type};
const yes = (): boolean => Math.random() < 2;
const first = (): U => new A();
let x: U = first();
const other = new A();
function same<T>(v: T): T { return v; }
class Cell<T> { constructor(public v: T) {} }
function put(): void { ${put} }
const inferred = () => { if (${test}) { put(); return x; } return other; };
if (${test}) { console.log("in"); put(); ${code} }`;

/** The flows that read nothing of A's own from a value that is no A any
 * more, and so print what Node prints. */
const FLOW_ROWS: Row[] = FLOWS.flatMap(([name, code], i): Row[] => {
  const id = String(i + 1).padStart(2, "0");
  return [
    { id: `GH171-F${id}a a narrowed class union that kept its class, into: ${name}`, src: flowSrc("A | B | null", "x instanceof A", "other.n++;", code) },
    {
      id: `GH171-F${id}b a narrowed class union another function replaced, into: ${name}`,
      src: flowSrc("A | B", `x.k === "a"`, "x = new B();", code),
      fence: { text: MEMBER, stdout: "in\n" },
    },
  ];
});

/** Programs that build and run without #171's constructs, for which nothing
 * may change: equal to Node here because of that. */
const AS_BEFORE: Row[] = [
  {
    id: "GH171-40 a class union narrowed by assignment and replaced behind the checker: not checked without #171's constructs",
    src: `class A { n = 1; a = 1; }
class B { n = 2; b = 2; }
let x: A | B = new A();
const put = (): void => { x = new B(); };
x = new A();
put();
const l = [x];
console.log(l.length, l[0]!.n, (x || null) !== null);`,
  },
  {
    id: "GH171-41 a construct in a function nothing calls changes nothing",
    src: `class A { n = 1; a = 1; }
class B { n = 2; b = 2; }
let x: A | B = new A();
const put = (): void => { x = new B(); };
function unused(v: A | B): string { return v instanceof A ? "A" : "B"; }
x = new A();
put();
const l = [x];
console.log(l[0]!.n);`,
  },
  {
    id: "GH171-55 a shared field read over a class union in a function nothing calls changes nothing",
    src: `class A { readonly k = "a"; n = 1; }
class B { readonly k = "b"; n = 2; }
let x: A | B = new A();
const put = (): void => { x = new B(); };
function unused(v: A | B): string { return v.k; }
class Unused { m(v: A | B): string { return v.k; } }
x = new A();
put();
const l = [x];
console.log(l[0]!.n);`,
  },
  {
    id: "GH171-64 a descendant the checker ruled out stops at the conversion, as it did",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { l = 4; }
class Other { o = 7; }
const bs: Base[] = [new Base()];
const pick = (): Base | Other => bs[0]!;
let u: Base | Leaf | Other = pick();
const put = (): void => { u = new Leaf(); };
const show = (v: Base | Other): number => 1;
u = pick();
put();
console.log(show(u));`,
    fence: { text: /a 'Leaf' value is not representable in the target union/, stdout: "" },
  },
  {
    id: "GH171-42 a union with one class keeps its refusal of instanceof",
    src: `class A { a = 1; }
const f = (v: A | number): boolean => v instanceof A;
console.log(f(new A()), f(1));`,
    refuses: /SC1090/,
  },
  {
    id: "GH171-48 a null test of an assignment-narrowed class union that kept its value",
    src: `class A { n = 1; }
class B { n = 2; }
const go = (v: A | B | null): void => { if (v !== null) console.log("some"); };
let x: A | B | null = new A();
console.log(x === null, x !== null);
go(x);`,
  },
  {
    id: "GH171-43 a plain class slot narrowed to a descendant and replaced by another: a re-test and an inherited field",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
class D2 extends Base { e = 2; }
let x: Base = new D1();
const put = (): void => { x = new D2(); };
if (x instanceof D1) { put(); console.log(x instanceof D2, x.n); }`,
  },
  {
    id: "GH171-44 the same beside a class union's test elsewhere in the program",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
class D2 extends Base { e = 2; }
class O { o = 3; }
const f = (v: D1 | O): string => (v instanceof D1 ? "D1" : "O");
let x: Base = new D1();
const put = (): void => { x = new D2(); };
if (x instanceof D1) { put(); console.log(x instanceof D2, x.n, f(new O())); }`,
  },
  {
    id: "GH171-45 records: a narrowing lost to a call, the shared discriminant read again",
    src: `class A { a = 1; }
class B { b = 1; }
const f = (v: A | B): string => (v instanceof A ? "A" : "B");
type R = { k: "a"; x: number } | { k: "b"; y: number };
let r: R = { k: "a", x: 1 } as R;
function put(): void { r = { k: "b", y: 2 }; }
if (r.k === "a") { console.log(r.x, f(new B())); put(); console.log((r as R).k === "b"); }`,
  },
  {
    id: "GH171-46 JavaScript keeps its refusal of instanceof over a class union",
    entry: "main.mjs",
    src: `class A { constructor() { this.a = 1; } }
class B { constructor() { this.b = 2; } }
/** @param {A | B} v */
function f(v) { return v instanceof A; }
console.log(f(new A()), f(new B()));`,
    fence: { text: /'instanceof' on values other than class instances/, stdout: "" },
  },
  {
    id: "GH171-47 a type parameter bounded by a class union, only ever one class (GH #291's shape with two is refused)",
    src: `class A { a = 1; }
class B { b = 2; }
function f<T extends A | B>(v: T): string { return v instanceof A ? "A" : "B"; }
console.log(f(new A()));`,
  },
];

const ALL = [...FLOW_ROWS, ...AS_BEFORE];

describe("GH #171: class-union flows (wasm lane vs Node)", () => {
  test.for(ALL.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("GH #171: class-union flows (wasm-native lane vs Node)", () => {
  test.for(ALL.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});

/** Refused as before, in the same words. `backend`: the WasmGC lane, or the
 * legacy one, whose unions box a class as its static type names it. */
const REFUSED: { id: string; src: string; says: RegExp; backend?: "c" }[] = [
  {
    id: "GH171-52 a member only the classes themselves declare is not called through their base",
    src: `class Base { n = 1; }
class A extends Base { m(): string { return "A"; } }
class B extends Base { m(): string { return "B"; } }
const f = (v: A | B): string => v.m();
console.log(f(new A()), f(new B()));`,
    says: /^method calls like 'v\.m'/,
  },
  {
    id: "GH171-58 a member read where null is still admitted keeps its refusal",
    src: `class A { n = 1; }
class B { n = 2; }
const f = (v: A | B | null): number => {
  // @ts-ignore
  return v.n;
};
console.log(f(new A()), f(new B()));`,
    says: /^reading 'n' on a union-typed value/,
  },
  {
    id: "GH171-59 a class union passed, unchecked by tsc, where some arms do not belong keeps its refusal",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { l = 4; }
class Other { n = 7; l = 8; }
const g = (b: Base): number => b.n;
// @ts-ignore
const f = (v: Leaf | Leaf2 | Other): number => g(v);
console.log(f(new Leaf()), f(new Other()));`,
    says: /^union types must match exactly: expected 'Base', got 'Leaf \| Leaf2 \| Other'/,
  },
  {
    id: "GH171-60 a write to a member the common base lacks keeps its refusal",
    src: `class Base { n = 1; }
class A extends Base { k = 1; }
class B extends Base { k = 2; }
const f = (v: A | B): number => { v.k = 5; return v.n; };
console.log(f(new A()), f(new B()));`,
    says: /^assignment to non-variables/,
  },
  {
    id: "GH171-61 instanceof a class that extends a builtin, beside a builtin arm, keeps its refusal",
    src: `class A { a = 1; }
class B { b = 2; }
class L extends Error { z = 1; }
const f = (v: A | B | number[]): boolean => v instanceof L;
console.log(f(new A()), f([1]));`,
    says: /^'instanceof' on values other than class instances/,
  },
  {
    id: "GH171-65 instanceof a class union on the legacy lanes",
    src: `class A { a = 1; }
class B { b = 2; }
const f = (v: A | B): boolean => v instanceof A;
console.log(f(new A()), f(new B()));`,
    says: /^'instanceof' on values other than class instances/,
    backend: "c",
  },
];

describe("GH #171: kept refusals (wasm lane and legacy)", () => {
  test.for(REFUSED.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const dir = mkdtempSync(join(tmpdir(), "gh171-refused-"));
    const entry = join(dir, "main.ts");
    writeFileSync(entry, row.src);
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: row.backend ?? "wasm" });
    expect(res.ok ? [] : res.diagnostics.map((x) => x.message)).toEqual([expect.stringMatching(row.says)]);
  });
});
