/* GH #171: unions of two or more classes, and the ways narrowing one can go
 * wrong. (The constructs that work are corpus program 2965-class-unions.ts.)
 * A write the checker did not track leaves a value of another class where a
 * class was expected: Node reads on with `undefined`, this tier ends the
 * program by name (SEMANTICS.md S122), and never reads the other class's
 * field that happens to sit at the same offset. The ways a narrowed value is
 * used, and the programs that compiled before #171, are in
 * wasm-gh171-flows.test.ts.
 *
 * Every row equals Node (spawned at test time), stops at the named fence
 * after printing Node's prefix, or refuses the build, on both lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const MEMBER = /narrowed to one member of a union holds another member/;
const DOWNCAST = (name: string): RegExp => new RegExp(`narrowed or asserted to class '${name}' is an instance of another class`);

const ROWS: Row[] = [
  {
    id: "GH171-01 a called function replaces the narrowed arm with a class of the same layout",
    src: `class A { constructor(public x: number) {} }
class B { constructor(public y: number) {} }
const first = (): A | B => new A(1);
let u = first();
function put(): void { u = new B(2); }
if (u instanceof A) { console.log(u.x); put(); console.log(u.x); }`,
    fence: { text: MEMBER, stdout: "1\n" },
  },
  {
    id: "GH171-02 the same with two descendants of one base, the base arm narrowed",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
class D2 extends Base { e = 2; }
class Other { o = 1; }
let u: Base | Other = new D1();
function put(): void { u = new D2(); }
if (u instanceof D1) { console.log(u.d); put(); console.log(u.d); }`,
    fence: { text: DOWNCAST("D1"), stdout: "1\n" },
  },
  {
    id: "GH171-07 a closure sees the write, the narrowing outside it does not hold inside",
    src: `class A { constructor(public x: number) {} }
class B { constructor(public y: number) {} }
let u: A | B = new A(1);
const peek = (): string => (u instanceof A ? "A" + u.x : "B" + u.y);
if (u instanceof A) { console.log(peek()); u = new B(2); console.log(peek(), u.y); }`,
  },
  {
    id: "GH171-10 a discriminant read past the end of an array of classes, through a try/finally",
    src: `class A { readonly k = "a"; }
class B { readonly k = "b"; }
const xs: (A | B)[] = [new B()];
function kind(v: A | B): string { return v.k; }
function outer(i: number): string { try { return kind(xs[i]!); } finally { console.log("finally", i); } }
try { console.log(outer(0)); console.log(outer(1)); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    id: "GH171-12 a let its own declaration narrowed, replaced by a function, then only passed to a test: stops (Node answers)",
    src: `class A { a = 1; }
class B { b = 2; }
const show = (v: A | B): string => (v instanceof A ? "A" + v.a : "B" + v.b);
let slot: A | B = new A();
function flip(): void { slot = new B(); }
console.log(show(slot));
flip();
console.log(show(slot));`,
    fence: { text: MEMBER, stdout: "A1\n" },
  },
  {
    id: "GH171-13 the discriminant read is the only thing in the callee that throws: its caller still unwinds",
    src: `class A { readonly k = "a"; }
class B { readonly k = "b"; }
const xs: (A | B)[] = [new B()];
function kind(v: A | B): string { return v.k; }
function show(v: A | B): string { const s = kind(v); console.log("after kind"); return s; }
for (const i of [0, 4]) { const v = xs[i]!; try { console.log(show(v)); } catch (e) { console.log((e as Error).message); } }`,
  },
  {
    id: "GH171-33 undefined rides through a downcast to a class with no arm: Node's TypeError",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { m = 4; }
class Other { o = 7; }
const bs: Base[] = [new Leaf()];
const first = (): Base | Other => bs[0]!;
let u = first();
const put = (): void => { u = bs[5]!; };
try { if (u instanceof Leaf) { console.log(u.l); put(); console.log(u.l); } } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }`,
  },
  {
    id: "GH171-34 undefined wrapped into a union that lists a class and its descendant",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { m = 4; }
class Other { o = 7; }
const bs: Base[] = [new Leaf()];
const f = (v: Base | Leaf | Other): string => (v instanceof Leaf ? "leaf" : v instanceof Base ? "base" : v instanceof Other ? "other" : "none");
console.log(f(bs[0]!), f(bs[5]!));`,
  },
  {
    id: "GH171-35 a closure answering a class where one answering the union is expected",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { m = 4; }
class Other { o = 7; }
const b: Base = new Leaf();
const name = (v: Base | Leaf | Other): string => (v instanceof Leaf ? "leaf" : v instanceof Base ? "base" : "other");
const mk = (): Base => b;
const fs: (() => Base | Leaf | Other)[] = [mk, () => new Other()];
for (const f of fs) console.log(name(f()));`,
  },
  {
    id: "GH171-36 a union that lists both, narrowed by assignment to one without the descendant: its value is still the descendant",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { m = 4; }
class Other { o = 7; }
const b: Base = new Leaf();
const make = (): Base | Other => b;
let u: Base | Leaf | Other = make();
const show = (v: Base | Other): string => (v instanceof Base ? "b" + v.n : "o");
const wide = (v: Base | Other | string): string => (typeof v === "string" ? v : show(v));
console.log(show(u), wide(u));`,
  },
  {
    id: "GH171-37 widening into a wider union is a construct too: an assignment-narrowed value elsewhere is checked",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { m = 4; }
class Other { o = 7; }
const f = (v: Leaf | Leaf2): Base | string => v;
console.log(f(new Leaf()) === "x");
let x: Leaf | Leaf2 = new Leaf();
const put = (): void => { x = new Leaf2(); };
x = new Leaf();
put();
const l = [x];
console.log(l[0]!.n);`,
    fence: { text: MEMBER, stdout: "false\n" },
  },
  {
    id: "GH171-38 the rest of a union, widened into a union of their base: what the checker ruled out stops, what it did not passes",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { m = 4; }
class Other { o = 7; }
const first = (): Leaf | Leaf2 | Other => new Leaf();
let x = first();
const put = (v: Leaf | Leaf2 | Other): void => { x = v; };
const f = (v: Base | string): number | string => (typeof v === "string" ? v : v.n);
if (!(x instanceof Other)) { console.log(f(x)); put(new Leaf2()); console.log(f(x)); put(new Other()); console.log(f(x)); }`,
    fence: { text: /./, stdout: "1\n1\n" },
  },
  {
    id: "GH171-39 optional chaining over a nullable class union keeps its refusal",
    src: `class A { readonly k = "a"; n = 1; }
class B { readonly k = "b"; n = 2; }
const f = (v: A | B | null | undefined): string => String(v?.k) + String(v?.n);
console.log(f(new A()), f(new B()), f(null), f(undefined));`,
    refuses: /SC1090/,
  },
  {
    id: "GH171-50 narrowed to either of two descendants of one arm",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { m = 4; }
class Other { o = 7; }
const f = (v: Base | Other): number => { if (v instanceof Leaf || v instanceof Leaf2) return v.n; return -1; };
console.log(f(new Leaf()), f(new Leaf2()), f(new Base()), f(new Other()));`,
  },
  {
    id: "GH171-51 a class union with a record arm keeps its refusal of instanceof",
    src: `class A { a = 1; }
class B { b = 2; }
const f = (v: A | B | { r: number }): boolean => v instanceof A;
console.log(f(new A()), f({ r: 1 }));`,
    refuses: /SC1090/,
  },
  {
    id: "GH171-53 instanceof evaluates its operand once, also where no arm can answer true",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { m = 4; }
class Other { o = 7; }
class Stranger { s = 1; }
let runs = 0;
const next = (): Leaf | Leaf2 | Other => { runs++; return new Leaf(); };
console.log(next() instanceof Base, runs, next() instanceof Other, runs, next() instanceof Stranger, runs);`,
  },
  {
    id: "GH171-54 an array arm beside classes",
    src: `class A { a = 1; }
class B { b = 2; }
const f = (v: A | B | number[]): string => (v instanceof A ? "A" : v instanceof B ? "B" : "rest");
console.log(f(new A()), f(new B()), f([1]));`,
  },
  {
    id: "GH171-56 undefined held by a class variable, wrapped into a union that lists a class and its descendant",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { l = 4; }
class Other { n = 7; l = 8; }
const bs: Base[] = [new Leaf()];
const f = (v: Base | Leaf | Other): string => (v instanceof Leaf ? "leaf" : v instanceof Base ? "base" : v instanceof Other ? "other" : "none");
const b = bs[5]!;
console.log(f(bs[0]!), f(b));`,
  },
  {
    id: "GH171-57 a dynamic value into a union that lists a class and its descendant",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { l = 4; }
class Other { n = 7; l = 8; }
const f = (v: Base | Leaf | Other): string => (v instanceof Leaf ? "leaf" : v instanceof Base ? "base" : v instanceof Other ? "other" : "none");
const a: any = new Leaf();
const u: Base | Leaf | Other = a;
console.log(f(u), f(a));`,
  },
  {
    id: "GH171-62 a shared member of a union narrowed to a descendant and another class, replaced by a sibling of one layout",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { l = 4; }
class Other { n = 7; l = 8; }
const bs: Base[] = [new Leaf()];
const first = (): Base | Other => bs[0]!;
let u = first();
const put = (): void => { u = new Leaf2(); };
if (u instanceof Leaf || u instanceof Other) { console.log(u.l); put(); console.log(u.l); }`,
    fence: { text: /a value narrowed or asserted to class 'Leaf' is an instance of another class/, stdout: "3\n" },
  },
  {
    id: "GH171-63 a member of a union narrowed by assignment past a descendant its value is",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Leaf2 extends Base { l = 4; }
class Other { n = 7; o = 8; }
const bs: Base[] = [new Leaf()];
const pick = (): Base | Other => bs[0]!;
let u: Base | Leaf | Other = pick();
console.log(u.n);`,
  },
  {
    id: "GH171-66 an instanceof no arm can answer still reads its operand: before its declaration, a ReferenceError",
    src: `class A { a = 1; }
class B { b = 2; }
class Stranger { s = 1; }
const f = (): boolean => v instanceof Stranger;
try { console.log(f()); } catch (e) { console.log((e as Error).message); }
const first = (): A | B => new A();
let v = first();
console.log(f());`,
  },
  {
    id: "GH171-67 a member typed differently per arm, of a union narrowed by assignment past a descendant its value is",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Other { n = "s"; o = 1; }
const bs: Base[] = [new Leaf()];
const pick = (): Base | Other => bs[0]!;
let u: Base | Leaf | Other = pick();
console.log(u.n);`,
  },
  {
    id: "GH171-68 an instanceof no arm can answer is a construct too: the program's narrowings are checked",
    src: `class A { n = 1; }
class B { m = 2; }
class Stranger { s = 1; }
const strange = (v: A | B): boolean => v instanceof Stranger;
console.log(strange(new A()));
let x: A | B = new A();
const put = (): void => { x = new B(); };
x = new A();
put();
const l = [x];
console.log(l[0]!.n);`,
    fence: { text: MEMBER, stdout: "false\n" },
  },
  {
    id: "GH171-69 concat of an array literal of a narrowed value: the stop, though nothing replaced it",
    src: `class P { n = 1; }
class R { m = 2; }
const first = (): P | R => new P();
const q: (P | R)[] = [first()];
const x = first();
if (x instanceof P) { console.log(x.n); console.log(q.concat([x]).length); }`,
    fence: { text: /a 'P\[\]' value is not representable in the target union/, stdout: "1\n" },
  },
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
  {
    id: "GH171-75 a generic bounded by a class union writes the common ancestor's field of the one class it was called with",
    src: `class Base { id = 1; get twice(): number { return this.id * 2; } set twice(v: number) { this.id = v / 2; } }
class D extends Base { z = 1; }
class S extends Base { w = 2; }
function upd<T extends D | S>(v: T): T { v.id = 50; v.id++; v.twice = 8; return v; }
console.log(upd(new D()).id, upd(new S()).twice);`,
  },
  {
    id: "GH171-76 a race whose winner holds a descendant of a class arm, into a union that lists the descendant",
    src: `class Base { id = 1; }
class D extends Base { z = 7; }
async function one(): Promise<Base | string> { const b: Base = new D(); return b; }
async function two(): Promise<Base | D | string> { await new Promise((r) => setTimeout(r, 10)); return "s"; }
void Promise.race([one(), two()]).then((v) => { if (v instanceof D) console.log("D", v.z); else console.log("not D"); });`,
  },
  {
    id: "GH171-77 a keyed read of a record whose index signature is a class union, at a declared field of the base class",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Other { o = 7; }
const b: Base = new Leaf();
type R = { a: Base; [k: string]: Base | Leaf | Other };
const r: R = { a: b, c: new Other() };
for (const k of ["a", "c"]) { const v = r[k]!; console.log(v instanceof Leaf ? "leaf" : v instanceof Base ? "base" : "other"); }`,
  },
  {
    id: "GH171-78 a keyed read of two fields of one class, into a union that lists its descendant",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Other { o = 7; }
const b: Base = new Leaf();
const r = { a: b, b: new Base() };
const get = (k: string): Base | Leaf | Other => r[k as "a" | "b"];
console.log(["a", "b"].map((k) => { const v = get(k); return v instanceof Leaf ? "leaf" : v instanceof Base ? "base" : "other"; }).join());`,
  },
  {
    id: "GH171-11 a class with [Symbol.hasInstance] keeps its refusal",
    src: `class A { x = 1; static [Symbol.hasInstance](v: unknown): boolean { return true; } }
class B { y = 1; }
const f = (v: A | B): boolean => v instanceof A;
console.log(f(new B()));`,
    refuses: /SC\d+/,
  },
  {
    id: "GH171-14 A | B | null: a null test of a value narrowed to one class, after a call",
    src: `class A { a = 1; }
class B { b = 2; }
let h: A | B | null = new A();
const first = (v: A | B | null): void => { h = v; };
first(h);
if (h instanceof A) { console.log(h === null, h !== null, h == null, h.a, !!h); }
const f = (v: A | B | null): string => (v === null ? "null" : v instanceof A ? "A" + v.a : "B" + v.b);
console.log(f(h), f(new B()), f(null));`,
  },
  {
    id: "GH171-15 A | B | null: the same null test where the call left null (or another class) stops",
    src: `class A { a = 1; }
class B { b = 2; }
const first = (): A | B | null => new A();
let h = first();
const put = (): void => { h = null; };
if (h instanceof A) { console.log("in"); put(); console.log(h === null); }`,
    fence: { text: MEMBER, stdout: "in\n" },
  },
  {
    id: "GH171-32 a value narrowed to one class that a call made null: the stop, where Node's TypeError is catchable",
    src: `class A { a = 1; }
class B { b = 2; }
const first = (): A | B | null => new A();
let h = first();
const put = (): void => { h = null; };
if (h instanceof A) { console.log("in"); put(); try { console.log(h.a); } catch (e) { console.log(e instanceof TypeError); } }`,
    fence: { text: MEMBER, stdout: "in\n" },
  },
  {
    id: "GH171-30 the same null test in an async function, the narrowing on the far side of an await",
    src: `class A { a = 1; }
class B { b = 2; }
const first = (): A | B | null => new A();
let h = first();
async function f(p: A | B | null): Promise<void> {
  if (p instanceof A && h instanceof A) {
    await null;
    console.log(p === null, p !== null);
    h = null as A | B | null;
    console.log("set");
  }
}
void f(first());
async function g(): Promise<void> { if (h instanceof A) { await null; console.log("in"); console.log(h === null); } }
void g();`,
    fence: { text: MEMBER, stdout: "false true\nset\nin\n" },
  },
  {
    id: "GH171-16 A | B | number and A | B | string | undefined: every arm, and one that was replaced",
    src: `class A { a = 1; n = "s"; }
class B { b = 2; n = 5; }
const f = (v: A | B | number): string => (v instanceof A ? "A" + v.a : v instanceof B ? "B" + v.b : "n" + (v + 1));
console.log(f(new A()), f(new B()), f(3));
const g = (v: A | B | string | undefined): string => (v === undefined ? "u" : typeof v === "string" ? v : String(v.n));
console.log(g(new A()), g(new B()), g("str"), g(undefined));
let x: A | B | number = 0 as A | B | number;
const put = (v: A | B | number): void => { x = v; };
put(new A());
if (x instanceof A) { console.log(x.a); put(9); console.log(x.a); }`,
    fence: { text: MEMBER, stdout: "A1 B2 n4\ns 5 str u\n1\n" },
  },
  {
    id: "GH171-17 arms that are subclasses of one another: the tag is the run-time class's, however it was wrapped",
    src: `class Base { n = 1; who(): string { return "base"; } }
class Mid extends Base { m = 2; who(): string { return "mid"; } }
class Leaf extends Mid { l = 3; who(): string { return "leaf"; } }
class Plain extends Base { p = 4; who(): string { return "plain"; } }
const bases: Base[] = [new Base(), new Mid(), new Leaf(), new Plain()];
const f = (v: Base | Mid | Leaf): string => (v instanceof Leaf ? "L" + v.l : v instanceof Mid ? "M" + v.m : "B" + v.n);
for (const b of bases) console.log(f(b), b.who());
const u: Base | Leaf = bases[2]!;
const w: Base | Leaf = new Leaf();
console.log(u === bases[2], w === u, u instanceof Leaf, u instanceof Plain, u instanceof Mid);
const asBase = (v: Leaf | Plain): Base => v;
console.log(asBase(new Leaf()).who(), asBase(new Plain()).who());
const up = (v: Leaf | Plain | null): Base | string => v ?? "none";
for (const r of [up(new Leaf()), up(null)]) console.log(typeof r === "string" ? r : r.who());`,
  },
  {
    id: "GH171-31 narrowed to a class between the union's arms: reads, calls, writes and passing it on",
    src: `class P { v = 1; who(): string { return "P"; } }
class Q extends P { w = 2; override who(): string { return "Q" + this.w; } }
class R extends Q { z = 3; override who(): string { return "R" + this.z; } }
class O { o = 1; }
const ps: P[] = [new P(), new Q(), new R()];
const takeQ = (q: Q): string => q.who();
const takeP = (p: P): string => p.who();
const mix = (q: Q | O): string => (q instanceof O ? "O" : q.who());
function f(u: P | R | O): string {
  if (u instanceof R) return "R" + u.z;
  if (u instanceof Q) { u.w += 5; u.w++; return [u.w, u.who(), takeQ(u), takeP(u), mix(u)].join(); }
  if (u instanceof P) return "P";
  return "O";
}
console.log(ps.map((x) => f(x)).join(" "), f(new O()));
function g(u: P | R): string { return u instanceof Q ? u.who() + u.w + takeQ(u) : "no"; }
console.log(ps.map((x) => g(x)).join(" "));`,
  },
  {
    id: "GH171-18 the same, the ancestor narrowed and replaced by a descendant (right) and by a stranger (stops)",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 3; }
class Other { o = 7; }
const first = (): Base | Leaf | Other => new Base();
let u = first();
const put = (v: Base | Leaf | Other): void => { u = v; };
if (u instanceof Base) { console.log(u.n); put(new Leaf()); console.log(u.n, u instanceof Leaf); put(new Other()); console.log(u.n); }`,
    fence: { text: MEMBER, stdout: "1\n1 true\n" },
  },
  {
    id: "GH171-19 a class of the union has subclasses: each passes for its ancestor and is told apart",
    src: `class Shape { n = 1; area(): number { return 0; } }
class Sq extends Shape { w = 2; area(): number { return 4; } }
class Rt extends Shape { h = 3; area(): number { return 6; } }
class Other { o = 7; area(): number { return 9; } }
type U = Shape | Other;
const f = (v: U): string => (v instanceof Sq ? "sq" + v.w : v instanceof Rt ? "rt" + v.h : v instanceof Shape ? "shape" + v.n : "other" + v.o);
for (const v of [new Shape(), new Sq(), new Rt(), new Other()] as U[]) console.log(f(v));
const g = (v: Shape | Other): number => (v instanceof Shape ? v.area() : v.o);
console.log(g(new Sq()), g(new Rt()), g(new Other()));
const takeSq = (s: Sq): number => s.w;
const asShape = (s: Shape): number => s.area();
const into = (v: U): string => (v instanceof Sq ? takeSq(v) + "," + asShape(v) : "no");
console.log(into(new Sq()), into(new Rt()), into(new Other()));
const keep = (v: U): Sq | null => (v instanceof Sq ? v : null);
console.log(keep(new Sq())?.w, keep(new Rt()));`,
  },
  {
    id: "GH171-20 arrays of class unions: elements, holes past the end, callbacks, sorting, spreading",
    src: `class A { readonly k = "a"; a = 1; }
class B { readonly k = "b"; b = 2; }
const l: (A | B)[] = [new A(), new B()];
l.push(new A());
const show = (v: A | B): string => (v instanceof A ? "A" + v.a : "B" + v.b);
console.log(l.map(show).join(), l.filter((v) => v instanceof A).length, l.findIndex((v) => v.k === "b"));
for (const v of [...l].reverse()) console.log(show(v));
console.log(l[9] instanceof A, l.some((v) => v instanceof B));
const as = l.flatMap((v) => (v instanceof A ? [v.a] : []));
console.log(as);
const [p, ...rest] = l;
console.log(p instanceof A, rest.map(show).join());`,
  },
  {
    id: "GH171-21 class unions inside records, classes, maps and nested unions",
    src: `class A { a = 1; }
class B { b = 2; }
type R = { v: A | B; next?: R };
const show = (v: A | B): string => (v instanceof A ? "A" + v.a : "B" + v.b);
const walk = (r: R | undefined): string => (r ? show(r.v) + walk(r.next) : ".");
console.log(walk({ v: new A(), next: { v: new B() } }));
const r: R = { v: new A() };
if (r.v instanceof A) { r.v.a = 8; console.log(r.v.a); }
r.v = new B();
console.log(show(r.v));
class Holder { v: A | B | null = null; get(): string { return this.v instanceof A ? "A" : this.v instanceof B ? "B" : "none"; } }
const h = new Holder();
console.log(h.get()); h.v = new B(); console.log(h.get());
const m = new Map<string, A | B>([["x", new A()], ["y", new B()]]);
for (const k of ["x", "y", "z"]) { const v = m.get(k); console.log(v instanceof A, v instanceof B, v === undefined); }
const copy = { ...r };
console.log(show(copy.v));`,
  },
  {
    id: "GH171-22 a record's narrowed class union, replaced by the function it was passed to, stops",
    src: `class A { a = 1; }
class B { b = 2; }
const r: { v: A | B } = { v: new A() };
const swap = (q: { v: A | B }): void => { q.v = new B(); };
if (r.v instanceof A) { console.log(r.v.a); swap(r); console.log(r.v.a); }`,
    fence: { text: MEMBER, stdout: "1\n" },
  },
  {
    id: "GH171-23 generic code over a class union: the type parameter is the union",
    src: `class A { a = 1; n = 1; }
class B { b = 2; n = 2; }
function id<T>(v: T): T { return v; }
function firstOf<T>(l: T[]): T { return l[0]!; }
class Cell<T> { constructor(public v: T) {} }
const show = (v: A | B): string => (v instanceof A ? "A" + v.a : "B" + v.b);
const u = firstOf<A | B>([new B(), new A()]);
console.log(show(id(u)), show(new Cell<A | B>(new A()).v), id<A | B>(new B()).n);
function pair<T extends A | B>(v: T, w: T): T[] { return [v, w]; }
console.log(pair<A | B>(new A(), new B()).map(show).join());`,
  },
  {
    id: "GH171-24 reading a shared field no class narrowed, on a value wrapped from each class and from a wider union",
    src: `class A { readonly k = "a"; n = 1; }
class B { readonly k = "b"; n = "two"; }
class C { readonly k = "c"; n = null; }
const f = (v: A | B): string | number => v.n;
console.log(f(new A()), f(new B()));
const k = (v: A | B | C): string => v.k;
console.log(k(new A()), k(new B()), k(new C()));
const part = (v: A | B | C): string | number => { if (v instanceof C) return "c"; return v.n; };
console.log(part(new A()), part(new B()), part(new C()));
const pass = (v: A | B | C): string => { if (v instanceof C) return "c"; return String(f(v)); };
console.log(pass(new A()), pass(new B()), pass(new C()));`,
  },
  {
    id: "GH171-25 a union passed on without the arm the checker ruled out, when that arm is what it holds, stops",
    src: `class A { a = 1; }
class B { b = 2; }
class C { c = 3; }
const first = (): A | B | C => new B();
let x = first();
const put = (v: A | B | C): void => { x = v; };
const f = (v: A | B): string => (v instanceof A ? "A" + v.a : "B" + v.b);
if (!(x instanceof C)) { console.log(f(x)); put(new C()); console.log(f(x)); }`,
    fence: { text: /./, stdout: "B2\n" },
  },
  {
    id: "GH171-26 widening a union into a base class, when it holds a class the checker ruled out, stops",
    src: `class Base { n = 1; }
class A extends Base { a = 1; }
class B extends Base { b = 2; }
class C { c = 3; }
const first = (): A | B | C => new B();
let x = first();
const put = (v: A | B | C): void => { x = v; };
const f = (v: Base): number => v.n;
if (x instanceof Base) { console.log(f(x)); put(new C()); console.log(f(x)); }`,
    fence: { text: MEMBER, stdout: "1\n" },
  },
  {
    id: "GH171-27 calls, writes, updates and accessors of a common ancestor, the receiver evaluated once",
    src: `class Base { n = 1; hit(k: number): number { return this.n + k; } get twice(): number { return this.n * 2; } set twice(v: number) { this.n = v / 2; } }
class A extends Base { a = 1; override hit(k: number): number { return k * 10; } }
class B extends Base { b = 2; }
let runs = 0;
const next = (): A | B => { runs++; return runs % 2 === 1 ? new A() : new B(); };
console.log(next().hit(3), next().hit(3), runs);
const v = next();
v.n = 5; v.n += 2; v.n++; v.twice = 30; v.twice += 2;
console.log(v.n, v.twice, next().n++, runs);`,
  },
  {
    id: "GH171-28 classes with a shared method and no common ancestor: the call is made per class",
    src: `class A { m(): string { return "A"; } }
class B { m(): string { return "B"; } }
const f = (v: A | B): string => (v instanceof A ? v.m() : v.m());
console.log(f(new A()), f(new B()));`,
  },
  {
    id: "GH171-29 a runtime function's union narrowed arms: a callback with a class-union parameter",
    src: `class Base { n = 1; }
class Leaf extends Base { l = 2; }
class Other { o = 3; }
type F = (v: Base | Leaf | Other) => string;
const name: F = (v) => (v instanceof Leaf ? "leaf" : v instanceof Base ? "base" : "other");
const wide: (v: Base | Leaf | Other | null) => string = (v) => (v === null ? "null" : name(v));
const fs: F[] = [name, wide];
const b: Base = new Leaf();
for (const f of fs) console.log(f(b), f(new Base()), f(new Other()));
function* g(): Generator<Base | Leaf, void, void> { yield b; yield new Base(); }
for (const v of g()) console.log(name(v));
async function p(): Promise<Base | Leaf> { return b; }
void p().then((v) => console.log(name(v)));`,
  },
];

describe("GH #171: class unions (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("GH #171: class unions (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
