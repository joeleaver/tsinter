/* GH #171: a use that the un-narrowed type supports reads the un-narrowed
 * value (frontend/lowering/lower-unnarrowed.ts, SEMANTICS.md S122). The
 * matrix (unnarrowed-matrix.ts) runs every such use after every way the value
 * changes behind the checker's back, against Node, and every use that does
 * need the narrowed arm, which stops by name; ROWS are the shapes it does
 * not generate. On both lanes. */
import { describe, expect, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";
import { FAMILIES, NEEDS, PLACES, program, USES, WAYS } from "./unnarrowed-matrix.js";

const STOP = /narrowed to one member of a union holds another member|narrowed or asserted to class '\w+' is an instance of another class/;

const matrix: Row[] = FAMILIES.flatMap((f) => PLACES.flatMap((place) => WAYS.map((way) => ({
  id: `${f.name}-${place.name}-${way.name} uses`,
  src: program(f, place, way, way.name === "none" ? [...USES, ...NEEDS] : USES),
}))));

const needs: Row[] = FAMILIES.flatMap((f) => PLACES.filter((p) => p.name === "local" || p.name === "this").flatMap((place) =>
  NEEDS.map((use) => ({
    id: `${f.name}-${place.name}-call-${use.name} stops`,
    src: program(f, place, WAYS.find((w) => w.name === "call")!, [use]),
    fence: { text: STOP, stdout: `${use.name}\n` },
  }))));

const ROWS: Row[] = [
  {
    id: "U01 a null arm answers Node's TypeErrors",
    src: `class A { n = 1; m() { return "A"; } } class B { n = 2; m() { return "B"; } }
const st: { s: A | B | null } = { s: new A() }; const put = (v: A | B | null) => { st.s = v; };
const eff = (): number => { console.log("eff"); return 1; };
if (st.s instanceof A) { put(new B()); console.log(st.s.n, st.s.m(), st.s === null); put(null); console.log(st.s === null, !st.s, typeof st.s);
 try { console.log(st.s.n); } catch (e) { console.log((e as Error).message); }
 try { console.log(st.s.m()); } catch (e) { console.log((e as Error).message); }
 try { st.s.n = eff(); } catch (e) { console.log((e as Error).message); } }`,
  },
  {
    id: "U02 an undefined arm: method arguments run first",
    src: `class A { n = 1; m(k: number) { return "A" + k; } } class B { n = 2; m(k: number) { return "B" + k; } }
const st: { s?: A | B } = { s: new A() }; const put = (v: A | B | undefined) => { st.s = v; };
const eff = (): number => { console.log("eff"); return 1; };
if (st.s instanceof A) { put(undefined);
 try { console.log(st.s.n); } catch (e) { console.log((e as Error).message); }
 try { console.log(st.s.m(eff())); } catch (e) { console.log((e as Error).message); }
 if (st.s) console.log("y"); else console.log("n"); }`,
  },
  {
    id: "U03 a field of a field, destructured",
    src: `class A { n = 1; k = "a" as const; } class B { n = 2; k = "b" as const; }
class H { s: A | B = new A(); } class M { m = new H(); put() { this.m.s = new B(); } go() { if (this.m.s.k === "a") { this.put(); console.log(this.m.s.n, this.m.s.k); this.m.s.n = 7; console.log(this.m.s.n, this.m.s instanceof A); const { s } = this.m; console.log(s.n); } } }
new M().go();`,
  },
  {
    id: "U04 an abstract base as the slot; virtual calls",
    src: `abstract class Shape { abstract area(): number; name = "s"; } class C1 extends Shape { r = 1; area() { return this.r; } } class C2 extends Shape { r = 2; area() { return this.r * 10; } }
const take = (s: Shape) => s.area(); let x: C1 | C2 = new C1() as C1 | C2; const put = () => { x = new C2(); };
if (x instanceof C1) { put(); console.log(x.area(), x.name, take(x)); const s: Shape = x; console.log(s.area()); const c = x; console.log(c.area(), take(c)); }`,
  },
  {
    id: "U05 Error descendants",
    src: `class E1 extends Error { code = 1; } class E2 extends Error { code = 2; }
let x: Error = new E1("a"); const put = () => { x = new E2("b"); };
if (x instanceof E1) { put(); console.log(x.message, x.name, x instanceof E1, x === x, \`\${x instanceof E2}\`); const c = x; console.log(c.message); }`,
  },
  {
    id: "U06 a widened slot captured and reassigned",
    src: `class A { n = 1; a = 5; } class B { n = 2; b = 6; }
let x: A | B = new A() as A | B; const put = () => { x = new B(); };
if (x instanceof A) { let c = x; const g = () => c.n; const h = () => { c = new A(); c.a = 9; }; put(); console.log(g(), c.a); h(); console.log(c.a, g()); }`,
  },
  {
    id: "U07 a switch inside a stale switch",
    src: `class A { readonly k = "a"; a = 1; n = 1; } class B { readonly k = "b"; b = 2; n = 2; }
let x: A | B = new A() as A | B; const put = () => { x = new B(); };
switch (x.k) { case "a": put(); switch (x.k as string) { case "a": console.log("a"); break; case "b": console.log("b"); } console.log(x.n); break; case "b": console.log("no"); }`,
  },
  {
    id: "U08 iterating a member",
    src: `class A { n = 1; l = [1]; } class B { n = 2; l = [2, 3]; }
let x: A | B = new A() as A | B; const put = () => { x = new B(); };
if (x instanceof A) { put(); for (const v of x.l) console.log(v); console.log(x.l[1], x.l.length); }`,
  },
  {
    id: "U09 a copy stored to a field",
    src: `class A { n = 1; } class B { n = 2; }
class P { x: A | B; y: A | B; constructor(v: A | B) { this.x = v; if (v instanceof A) { const c = v; this.y = c; } else this.y = v; } }
const p = new P(new B()); console.log(p.y.n, p.y === p.x);`,
  },
  {
    id: "U10 a destructured record",
    src: `type R = {k:"a";n:number;a:number} | {k:"b";n:number;b:number};
let r: R = {k:"a",n:1,a:1} as R; const put = () => { r = {k:"b",n:2,b:2}; };
if (r.k === "a") { put(); const {n} = r; console.log(n); }`,
  },
  {
    id: "U11 a destructured class instance, nested",
    src: `class A { n = 1; s = { q: 1 }; } class B { n = 2; s = { q: 2 }; }
let x: A | B | null = new A() as A | B | null; const put = (v: A | B | null) => { x = v; };
if (x instanceof A) { put(new B()); const { n, s: { q } } = x; console.log(n, q); }`,
  },
  {
    id: "U12 ?. over null and undefined arms",
    src: `class A { n = 1; m() { return "A"; } } class B { n = 2; m() { return "B"; } }
let x: A | B | null | undefined = new A() as A | B | null | undefined; const put = (v: A | B | null | undefined) => { x = v; };
if (x instanceof A) { put(new B()); console.log(x?.n, x?.m()); put(null); console.log(x?.n, x?.m()); put(undefined); console.log(x?.n, x?.m()); }`,
  },
  {
    id: "U13 ?. of a subclass of an optional base",
    src: `class B0 { n = 1; m() { return "b"; } } class D1 extends B0 { a = 1; m() { return "1"; } } class D2 extends B0 { a = 2; m() { return "2"; } }
let x: B0 | undefined = new D1(); const put = () => { x = new D2(); };
if (x instanceof D1) { put(); console.log(x?.n); }`,
  },
  {
    id: "U14 ?. method of the same",
    src: `class B0 { n = 1; m() { return "b"; } } class D1 extends B0 { a = 1; m() { return "1"; } } class D2 extends B0 { a = 2; m() { return "2"; } }
let x: B0 | undefined = new D1(); const put = () => { x = new D2(); };
if (x instanceof D1) { put(); console.log(x?.m()); }`,
  },
  {
    id: "U15 ?. of a plain base",
    src: `class B0 { n = 1; m() { return "b"; } } class D1 extends B0 { a = 1; m() { return "1"; } } class D2 extends B0 { a = 2; m() { return "2"; } }
let x: B0 = new D1(); const put = () => { x = new D2(); };
if (x instanceof D1) { put(); console.log(x?.n, x?.m()); }`,
  },
  {
    id: "U16 a discriminant optional in one arm",
    src: `class A { readonly kind = "a"; p = 1; }
class C { kind?: "c"; r = true; }
function f(u: A | C): string { if (u.kind === "a") return "a" + u.p; if (u.kind === "c") return "c" + u.r; return "u" + u.r; }
const c = new C(); c.kind = "c";
console.log(f(new A()), f(new C()), f(c));`,
  },
  {
    id: "U17 a destructured source that turned null",
    src: `class A { n = 1; } class B { n = 2; }
let x: A | B | null = new A() as A | B | null; const put = (v: A | B | null) => { x = v; };
if (x instanceof A) { put(null); try { const { n: z } = x; console.log(z); } catch (e) { console.log((e as Error).message); } }`,
  },
  {
    id: "U18 the run-time class answers instanceof on unknown",
    src: `class Base { n = 1; } class D1 extends Base { a = 1; } class D2 extends Base { b = 2; }
class L { a = 1; } class M { b = 2; }
const ask = (v: unknown): void => { console.log(v instanceof Base, v instanceof D1, v instanceof D2, v instanceof L, v instanceof M); };
for (const v of [new Base(), new D1(), new D2()]) ask(v);
ask(new L()); ask(new M()); ask(1); ask(null);`,
  },
  // A use left as a stop: what it makes has no un-narrowed form.
  {
    id: "U19 a spread copies the narrowed shape stops",
    src: `type R = {k:"a";n:number;a:number} | {k:"b";n:number;b:number};
let r: R = {k:"a",n:1,a:1} as R; const put = () => { r = {k:"b",n:2,b:2}; };
if (r.k === "a") { put(); console.log({...r}); }`,
    fence: { text: STOP, stdout: "" },
  },
  {
    id: "U20 \"in\" where a field may be absent stops",
    src: `type R = {k:"a";n:number;a?:number} | {k:"b";n:number;b?:number};
let r: R = {k:"a",n:1,a:1} as R; const put = () => { r = {k:"b",n:2,b:2}; };
if (r.k === "a") { put(); console.log("b" in r); }`,
    fence: { text: STOP, stdout: "" },
  },
  {
    id: "U21 a value || keeps stops",
    src: `class B0 { n = 1; } class D1 extends B0 { a = 1; } class D2 extends B0 { a = 2; }
let x: B0 = new D1(); const put = () => { x = new D2(); };
if (x instanceof D1) { put(); const c = x || null; console.log(c === x); }`,
    fence: { text: STOP, stdout: "" },
  },
  {
    id: "U22 a value a conditional keeps stops",
    src: `class B0 { n = 1; } class D1 extends B0 { a = 1; } class D2 extends B0 { a = 2; }
let x: B0 = new D1(); const put = () => { x = new D2(); };
if (x instanceof D1) { put(); const c = Math.random() > 2 ? null : x; console.log(c === x); }`,
    fence: { text: STOP, stdout: "" },
  },
  {
    id: "U23 an inferred return type stops",
    src: `class B0 { n = 1; } class D1 extends B0 { a = 1; } class D2 extends B0 { a = 2; }
let x: B0 = new D1(); const put = () => { x = new D2(); };
const g = () => { if (x instanceof D1) { put(); return x; } return null; };
console.log(g()?.n);`,
    fence: { text: STOP, stdout: "" },
  },
  {
    id: "U24 an un-annotated array literal stops",
    src: `class B0 { n = 1; } class D1 extends B0 { a = 1; } class D2 extends B0 { a = 2; }
let x: B0 = new D1(); const put = () => { x = new D2(); };
if (x instanceof D1) { put(); const c = [x]; console.log(c[0]!.n); }`,
    fence: { text: STOP, stdout: "" },
  },
  {
    id: "U25 a member whose type differs per class logs, and stops under arithmetic",
    src: `class A { v = 1; } class B { v = "s"; }
let x: A | B = new A() as A | B; const put = () => { x = new B(); };
if (x instanceof A) { console.log(x.v + 1); put(); console.log(x.v); console.log(x.v * 2); }`,
    fence: { text: STOP, stdout: "2\ns\n" },
  },
  {
    id: "U26 a method whose signature differs per class stops",
    src: `class A { m(p: number): number { return p; } } class B { m(p: number, q = "s"): string { return p + q; } }
let x: A | B = new A() as A | B; const put = () => { x = new B(); };
if (x instanceof A) { console.log(x.m(1)); put(); console.log(x.m(1)); }`,
    fence: { text: STOP, stdout: "1\n" },
  },
];

test("the matrix covers what it claims", () => {
  expect(matrix).toHaveLength(72);
  for (const row of matrix) expect(row.src).toContain("main()");
});

describe.each(["wasm", "wasm-native"] as const)("GH #171: un-narrowed uses (%s lane vs Node)", (lane) => {
  test.for([...matrix, ...needs, ...ROWS].map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, lane);
  }, 600_000);
});
