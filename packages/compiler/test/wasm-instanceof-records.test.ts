/* `x instanceof C` over a record or a union holding one
 * (frontend/lowering/lower-class-unions.ts classUnionInstanceOf), and the
 * data interface it makes its sole class (SEMANTICS.md S157). The corpus
 * (3220-3222) pins what matches Node. These rows pin the rest: a record
 * arm's `false` is only exact for a value built as that record, so a class
 * instance copied into one, by type or out of a dynamic value, must refuse
 * the build or stop by name, never answer. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const A = `export {};
class A { name = "a"; }
interface R { name: string }
interface S { s: string }
`;

/** A data interface, its class, and a function that asks. */
const DATA = `export {};
interface Obj { readonly name: string }
class G implements Obj {
  #n = 1;
  readonly name: string;
  constructor(name: string) { this.name = name; }
  static of(g: G): number { return g.#n; }
}
function ask(p: Obj | null): string {
  if (p === null) return "null";
  if (p instanceof G) return "g" + G.of(p);
  return "other " + p.name;
}
`;

/** A guard whose operand stays dynamic where the class is asked: the guard
 * takes another type for an I, so I keeps its record however else its
 * values come in (types/sole-class.ts). */
const GUARD = `export {};
interface I { name: string }
class C implements I { name = "c"; hidden = 2; }
function isI(x: unknown): x is I { return typeof x === "object" && x !== null && "name" in x; }
function show(p: I): string { return "show " + p.name; }
function f(x: unknown): string { if (!isI(x)) return "-"; if (x instanceof C) return "C" + x.hidden; return x.name; }
const last = (): void => { console.log(f(new C()), f({ name: "q" }), f(3)); };
`;

/** The same interface, its own record asked. */
const ASKED = `export {};
interface I { name: string }
class C implements I { name = "c"; hidden = 2; }
function isI(x: unknown): x is I { return typeof x === "object" && x !== null && "name" in x; }
const ask = (x: I): string => x instanceof C ? "C" + x.hidden : "r" + x.name;
`;

/** A data interface asked, stored as its class. */
const STORED = `export {};
interface I { name: string }
class C implements I { name = "c"; hidden = 2; }
function t(v: I): string { return v instanceof C ? "C" + v.hidden : "r" + v.name; }
`;

/** A union's one class, and two subclasses of one layout. */
const STALE = `export {};
class A { name = "a"; m(): string { return "A"; } }
class B extends A { b = 7; override m(): string { return "B"; } }
class B2 extends A { c = 8; override m(): string { return "B2"; } }
interface R { r: string }
type V = A | R | string | null;
`;
/** A subclass narrowed out of a plain class slot, then replaced. */
const PLAIN = `function h(x: A): string { let w = x; const put = (n: A): void => { w = n; }; if (w instanceof B) { put(new A()); return "b" + w.b; } return "-"; }\n`;
const CLASS_STOP = /a value narrowed or asserted to class 'B' is an instance of another class.*S122/s;
const ARM_STOP = /a value narrowed to one member of a union holds another member.*S122/s;

const ROWS: Row[] = [
  // A typed copy whose class is asked (S125 (b)).
  { id: "t01-local", src: `${A}const r: R = new A(); const u: R | S = r;\nconsole.log(u instanceof A);`, refuses: /SC1090/ },
  { id: "t02-plain-record", src: `${A}const r: R = new A();\nconsole.log(r instanceof A);`, refuses: /SC1090/ },
  { id: "t03-field", src: `${A}class Box { constructor(readonly v: R | S) {} ask(): boolean { return this.v instanceof A; } }\nconsole.log(new Box(new A()).ask());`, refuses: /SC1090/ },
  { id: "t04-array", src: `${A}const as: A[] = [new A()]; const rs: R[] = as;\nconsole.log(rs[0]! instanceof A);`, refuses: /SC1090/ },
  { id: "t05-promise", src: `${A}async function q(): Promise<R> { return new A(); }\nconst r = await q();\nconsole.log(r instanceof A);`, refuses: /SC1090/ },
  {
    id: "t06-function-result",
    src: `${A}const mk: () => R = () => new A();\nconsole.log("start");\nconsole.log(mk() instanceof A);`,
    fence: { stdout: "start\n", text: /the result cannot convert to '\{ name: string \}'/ },
  },
  // A dynamic value that is an instance, in a record slot (S125 (c)).
  { id: "d01-map", src: `${A}const m = new Map<string, R>(); const x: any = new A(); m.set("k", x);\nconsole.log(m.get("k")! instanceof A);`, refuses: /SC1090/ },
  { id: "d02-field", src: `${A}class Box { held: R | number; constructor(h: R | number) { this.held = h; } }\nconst x: any = new A();\nconsole.log(new Box(x).held instanceof A);`, refuses: /SC1090/ },
  {
    id: "d03-pushed",
    src: `${A}const rs: R[] = []; const x: unknown = new A();\nconsole.log("start");\nrs.push(x as R);\nconsole.log(rs[0]! instanceof A);`,
    fence: { stdout: "start\n", text: /does not have exactly its typed slot's shape/ },
  },
  {
    id: "d04-method-argument",
    src: `${A}class K { go(r: R): boolean { return r instanceof A; } }\nconst k: any = new K();\nconsole.log("start");\nconsole.log(k.go(new A()));`,
    fence: { stdout: "start\n", text: /Cannot store object into the parameter 1 of the method 'go'/ },
  },
  // ... and one the dynamic arm shares, which answers as Node does.
  { id: "d05-shared-cast", src: `${A}const x: unknown = new A(); const r = x as R;\nconsole.log(r instanceof A, r.name);\nconst j = JSON.parse('{"name":"j"}') as R;\nconsole.log(j instanceof A, j.name);` },
  { id: "d06-shared-callback", src: `${A}const fn = (v: R | number): boolean => v instanceof A;\nconst d: any = fn;\nconsole.log(d(new A()), d({ name: "z" }), d(3));` },
  // The data interface is its class: the instance itself, private state
  // and identity included.
  { id: "s01-sole-class", src: `${DATA}const g = new G("a"); const o: Obj = g;\nconsole.log(ask(g), ask(o), ask(null), o === g, o);` },
  // Something else enters it: the record stays, and the instance refuses
  // as a copy whose class is asked.
  { id: "s02-literal", src: `${DATA}console.log(ask(new G("a")), ask({ name: "lit" }));`, refuses: /SC1090/ },
  { id: "s03-other-class", src: `${DATA}class H { name = "h"; }\nconsole.log(ask(new G("a")), ask(new H()));`, refuses: /SC1090/ },
  // ... unless each call compiles for its own argument (S125 (a)).
  {
    id: "s04-per-call",
    src: `${DATA}class H { name = "h"; }\nfunction is(p: Obj): string { return p instanceof G ? "g" : "other " + p.name; }\nconst d = JSON.parse('{"name":"j"}') as Obj;\nconsole.log(is(new G("a")), is(new H()), is({ name: "lit" }), is(d), d.name);`,
  },
  // Programs that built before records could be asked: unchanged, by every
  // way a value that is no C enters I.
  { id: "b01-guard-argument", src: `${GUARD}function g(x: unknown): string { if (isI(x)) { if (x instanceof C) return "C" + x.hidden; return show(x); } return "-"; }\nconsole.log(g(new C()), g({ name: "q" }), g(3));` },
  { id: "b02-guard-local", src: `${GUARD}function g(x: unknown): string { if (isI(x)) { if (x instanceof C) return "C" + x.hidden; const i: I = x; return i.name; } return "-"; }\nconsole.log(g(new C()), g({ name: "q" }), g(3));` },
  { id: "b03-unreached", src: `${GUARD}function never(x: I): boolean { return x instanceof C; }\nconst raw = { name: "r" }; const mk = () => raw;\nconst g: () => I = mk; const ps: { i: I } = { i: raw };\nconsole.log(show(g()), show(ps.i));` },
  { id: "b04-function-result", src: `${GUARD}const g: () => { name: string } = () => ({ name: "r" }); const h: () => I = g;\nconsole.log(show(h())); last();` },
  { id: "b05-nested-field", src: `${GUARD}const src = { i: { name: "s" }, n: 1 }; const w: { i: I; n: number } = src;\nconsole.log(show(w.i)); last();` },
  { id: "b06-map", src: `${GUARD}const m = new Map<string, { name: string }>([["a", { name: "m" }]]); const r: Map<string, I> = m;\nconsole.log(show(r.get("a")!)); last();` },
  { id: "b07-json-nested", src: `${GUARD}interface Doc { items: I[]; main: I }\nconst d = JSON.parse('{"items":[{"name":"j"}],"main":{"name":"mm"}}') as Doc;\nconsole.log(show(d.main), d.items.map(show)); last();` },
  { id: "b08-json-array", src: `${GUARD}const rows: I[] = JSON.parse('[{"name":"j"}]'); for (const r of rows) console.log(show(r), r);\nlast();` },
  { id: "b09-async", src: `${GUARD}const name = "sh"; const i = { name }; const box: { i: I } = { i };\nasync function p(): Promise<I> { return { name: "pr" }; }\nconsole.log(show(box.i)); p().then((v) => console.log(show(v))); last();` },
  { id: "b10-per-call", src: `${GUARD}const own = (x: I): string => x.name;\nfunction per(x: I): string { return x instanceof C ? "C" + x.hidden : x.name; }\nconst raw = { name: "r" }; const ps: { i: I } = { i: raw };\nconsole.log(per(new C()), own(ps.i)); last();` },
  // A predicate that lies: the narrowed name still reads the whole union.
  { id: "b11-lying-guard", src: `${STALE}function isB(v: A | R): v is B { return true; }\nconst q = new A();\nfunction g(v: A | R): boolean { if (isB(v)) { const t: A | R = v; return t === q; } return false; }\nconsole.log(g(q), g(new B()));` },
  // ... and where a question elsewhere is answered: the use that takes the
  // union (an assignment to it, a comparison) reads it unnarrowed, a member
  // read checks it.
  { id: "l01-lying-guard-asked", src: `${STALE}function isB(v: A | R): v is B { return true; }\nconst q = new A();\nfunction g(v: A | R): boolean { if (isB(v)) { const t: A | R = v; return t === q; } return false; }\nconsole.log(g(q), g(new B()));\nfunction u(v: A | R): string { return v instanceof A ? v.name : v.r; }\nconsole.log(u(new A()), u({ r: "r" }));` },
  { id: "l02-lying-guard-compared", src: `${STALE}function isB(v: A | R): v is B { return true; }\nconst q = new A();\nfunction g(v: A | R): string { if (isB(v)) { return [v === q, v !== q, (v) === q, q === v].join(); } return "-"; }\nconsole.log(g(new B()), g(q));\nfunction u(v: A | R): string { return v instanceof A ? v.name : v.r; }\nconsole.log(u(new A()), u({ r: "r" }));` },
  {
    id: "l03-lying-guard-member",
    src: `${STALE}function isB(v: A | R): v is B { return true; }\nconst q = new A();\nfunction g(v: A | R): string { if (isB(v)) { return [v === q, v.b].join(); } return "-"; }\nconsole.log(g(new B()));\nconsole.log(g(q));\nfunction u(v: A | R): string { return v instanceof A ? v.name : v.r; }\nconsole.log(u(new A()), u({ r: "r" }));`,
    fence: { stdout: "false,7\n", text: CLASS_STOP },
  },
  // Refused before and now: the copy out of the dynamic value is the blocker.
  { id: "b12-guard-pushed", src: `${GUARD}const items: I[] = [];\nfunction g(x: unknown): void { if (isI(x) && !(x instanceof C)) items.push(x); }\ng(new C()); g({ name: "q" }); console.log(items.length, items[0]!.name);`, refuses: /SC1090/ },
  // I's record is asked, and other values reach it the same ways: no C ever
  // does, so the record answers.
  { id: "a01-guard", src: `${ASKED}const f = (x: unknown): string => isI(x) ? ask(x) : "-";\nconsole.log(f({ name: "q" }), f(3));` },
  { id: "a02-routes", src: `${ASKED}const g: () => { name: string } = () => ({ name: "r" }); const h: () => I = g;\nconst src = { i: { name: "s" }, n: 1 }; const w: { i: I; n: number } = src;\nconst m = new Map<string, { name: string }>([["a", { name: "m" }]]); const r: Map<string, I> = m;\ninterface Doc { items: I[]; main: I }\nconst d = JSON.parse('{"items":[{"name":"j"}],"main":{"name":"mm"}}') as Doc;\nconsole.log(ask(h()), ask(w.i), ask(r.get("a")!), ask(d.main), d.items.map(ask));` },
  { id: "a03-function-result", src: `${ASKED}const g: () => { name: string } = () => ({ name: "r" }); const h: () => I = g;\nconsole.log(ask(h()));` },
  // An interface stored as its class for the question, and what that class
  // refuses where its record would not have.
  { id: "c01-stored", src: `${STORED}const list: I[] = [new C()];\nfor (const v of list) console.log(t(v), v === list[0]);` },
  {
    id: "c02-stored-refusals",
    src: `${STORED}const list: I[] = [new C()];\nfunction e(v: I): string { return Object.entries(v).map(([k, x]) => k + x).join(); }\nfunction k(v: I, key: keyof I): string { return v[key]; }\nfunction s(v: I): string { return JSON.stringify(v); }\nconsole.log(e(list[0]!), k(list[0]!, "name"), s(list[0]!));`,
    refuses: /^SC2020 SC1090 SC1090$/,
  },
  // A record enters it by a way the source does not show: the lowering
  // sees it and lowers again with the record kept, which answers as the
  // class did (c03) for the instances each call compiles for (S125 (a)).
  { id: "c03-asked", src: `${STORED}console.log(t(new C()));` },
  { id: "c04-kept-map", src: `${STORED}console.log(t(new C()));\nconst m = new Map<string, { name: string }>([["a", { name: "m" }]]); const r: Map<string, I> = m;\nconsole.log(t(r.get("a")!), r.get("a"));` },
  { id: "c06-kept-dynamic", src: `${STORED}console.log(t(new C()));\nfunction get<T>(x: unknown): T { return x as T; }\nconst g = get<I>({ name: "g" });\nconsole.log(t(g), g);` },
  { id: "c07-kept-any", src: `${STORED}console.log(t(new C()));\nconst a: any = [[[[[{ name: "d" }]]]]]; const deep: I[][][][][] = a;\nconsole.log(t(deep[0]![0]![0]![0]![0]!));` },
  { id: "c05-kept-deep", src: `${STORED}console.log(t(new C()));\nconst rr: { name: string }[][][][] = [[[[{ name: "d" }]]]]; const deep: I[][][][] = rr;\nconsole.log(t(deep[0]![0]![0]![0]!));` },
  // A value narrowed to a subclass, then replaced by a write the checker
  // does not track: S122's named stop, never a trap or the old class's
  // member (Node reads the new value).
  { id: "n01-record", src: `${STALE}function f(v: V): string { let w = v; const put = (n: V): void => { w = n; }; if (w instanceof B) { put({ r: "x" }); return "b" + w.b; } return "-"; }\nconsole.log(f(new A()));\nconsole.log(f(new B()));`, fence: { stdout: "-\n", text: ARM_STOP } },
  { id: "n02-base-instance", src: `${STALE}function f(v: V): string { let w = v; const put = (n: V): void => { w = n; }; if (w instanceof B) { put(new A()); return "b" + w.b; } return "-"; }\nconsole.log(f(new A()));\nconsole.log(f(new B()));`, fence: { stdout: "-\n", text: CLASS_STOP } },
  { id: "n03-same-layout", src: `${STALE}function f(v: V): string { let w = v; const put = (n: V): void => { w = n; }; if (w instanceof B) { put(new B2()); return w.m() + w.b; } return "-"; }\nconsole.log(f(new B2()));\nconsole.log(f(new B()));`, fence: { stdout: "-\n", text: CLASS_STOP } },
  // ... a comparison takes the union itself and reads null as Node does
  // (n04); a member read checks the narrowing (n07).
  { id: "n04-null-folded", src: `${STALE}function f(v: V): string { let w = v; const put = (n: V): void => { w = n; }; if (w instanceof B) { put(null); return w === null ? "null" : "b" + w.b; } return "-"; }\nconsole.log(f(null));\nconsole.log(f(new B()));` },
  { id: "n07-null-read", src: `${STALE}function f(v: V): string { let w = v; const put = (n: V): void => { w = n; }; if (w instanceof B) { put(null); return "b" + w?.b; } return "-"; }\nconsole.log(f(null));\nconsole.log(f(new B()));`, fence: { stdout: "-\n", text: ARM_STOP } },
  { id: "n05-data-interface", src: `${STALE}interface Part { readonly name: string }\nabstract class P implements Part { name = "p"; }\nclass B3 extends P { b = 1; }\nclass B4 extends P { c = 2; }\nfunction f(v: Part): string { let w = v; const put = (n: Part): void => { w = n; }; if (w instanceof B3) { put(new B4()); return "b" + w.b; } return "-"; }\nconsole.log(f(new B4()));\nconsole.log(f(new B3()));`, fence: { stdout: "-\n", text: /asserted to class 'B3'.*S122/s } },
  // A plain class slot (GH #301) is checked too where the only question
  // is a lying guard's arm-less subclass (p01) or a mixed union's class
  // (p02).
  { id: "p01-plain-slot-guard", src: `${STALE}${PLAIN}function isB(v: A | R): v is B { return true; }\nfunction g(v: A | R): string { return isB(v) ? v.m() : "-"; }\nconsole.log(g(new B()));\nconsole.log(h(new A()));\nconsole.log(h(new B()));`, fence: { stdout: "B\n-\n", text: CLASS_STOP } },
  { id: "p02-plain-slot-union", src: `${STALE}${PLAIN}function u(v: A | R): string { return v instanceof A ? v.name : v.r; }\nconsole.log(u(new A()), u({ r: "r" }));\nconsole.log(h(new A()));\nconsole.log(h(new B()));`, fence: { stdout: "a r\n-\n", text: CLASS_STOP } },
  // A use that reads the value itself, not a member of the narrowed
  // class, reads it unnarrowed and answers as Node does after the write
  // the checker did not track (frontend/lowering/exprs/reads-whole.ts):
  // the union's arm-less subclass (w01-w12) and a plain class slot's
  // subclass (w20-w26).
  ...([
    ["w01-typeof", `return typeof w;`],
    ["w02-void", `return void w === undefined ? "v" : "x";`],
    ["w03-not", `return String(!w);`],
    ["w04-conditional", `return w ? "t" : "f";`],
    ["w05-if", `if (w) return "t"; return "f";`],
    ["w06-logical-condition", `let i = 0; while (w && i < 2) i++; for (; w && i < 4;) i++; if (!w || i > 9) return "x"; return String(i);`],
    ["w07-unknown-slot", `const u: unknown = w; return typeof u;`],
    ["w08-wider-slot", `return wide(w);`],
    ["w09-instanceof", `return String(w instanceof A) + String(w instanceof B);`],
    ["w10-statement", `w; return "ok";`],
    ["w11-switch", `const s = "s" as V; switch (w) { case s: return "case"; default: return "default"; }`],
    ["w12-typeof-compared", `return typeof w === "string" ? "str" : "obj";`],
  ] as const).map(([id, use]): Row => ({ id, src: `${STALE}function wide(x: V | number): string { return typeof x; }\nfunction f(v: V): string { let w = v; const put = (n: V): void => { w = n; }; if (w instanceof B) { put("s"); ${use} } return "-"; }\nconsole.log(f(new A()));\nconsole.log(f(new B()));` })),
  ...([
    ["w20-typeof", `return typeof w;`],
    ["w21-not", `return String(!w) + (w ? "t" : "f");`],
    ["w22-identity", `return String(w === a) + String(w !== a);`],
    ["w23-instanceof", `return String(w instanceof B) + String(w instanceof A);`],
    ["w24-unknown-slot", `const u: unknown = w; return String(u === a);`],
    ["w25-declared-slot", `const d: A = w; return d.m();`],
    ["w26-object-is", `return String(Object.is(w, a));`],
  ] as const).map(([id, use]): Row => ({ id, src: `${STALE}function u(v: A | R): string { return v instanceof A ? v.name : v.r; }\nconst a = new A();\nfunction g(x: A): string { let w = x; const put = (n: A): void => { w = n; }; if (w instanceof B) { put(a); ${use} } return "-"; }\nconsole.log(u(new A()), u({ r: "r" }));\nconsole.log(g(new A()));\nconsole.log(g(new B()));` })),
  { id: "n06-same-class", src: `${STALE}function f(v: V): string { let w = v; const put = (n: V): void => { w = n; }; if (w instanceof B) { const n = new B(); n.b = 9; put(n); return w.m() + w.b; } return "-"; }\nconsole.log(f(new A()), f(new B()));` },
  // Still refused: the class's own Symbol.hasInstance decides (GH #68,
  // #230), and a class that extends a builtin.
  { id: "h01-has-instance", src: `${A}class H { static [Symbol.hasInstance](v: unknown): boolean { return true; } h = 1; }\nfunction f(p: R | H | null): boolean { return p instanceof H; }\nconsole.log(f({ name: "lit" }), f(null));`, refuses: /SC1090/ },
  { id: "h02-builtin-root", src: `${A}class E extends Error { code = 1; }\nfunction f(p: R | E): boolean { return p instanceof E; }\nconsole.log(f({ name: "lit" }), f(new E("x")));`, refuses: /SC1090/ },
  // `#x in v` is the same question of a record arm.
  { id: "p01-private-in", src: `export {};\nclass A { #x = 1; tag = "a"; static has(v: { tag: string } | number): boolean { return typeof v === "object" && #x in v; } }\nconsole.log(A.has(new A()));`, refuses: /SC1090/ },
  { id: "p02-private-in-record", src: `export {};\nclass A { #x = 1; tag = "a"; static has(v: { tag: string }): boolean { return #x in v; } }\nconst r: { tag: string } = new A();\nconsole.log(A.has(r));`, refuses: /SC1090/ },
  // ... and Node's TypeError over a primitive a cast let through.
  { id: "p03-cast-primitive", src: `export {};\ninterface R { r: string }\ntype V = P | R | string | number | null | undefined | boolean;\nclass P { #x = 1; static a(v: any): boolean { return #x in v; } static b(v: unknown): boolean { return #x in (v as object); } static c(v: V): boolean { return #x in (v as P | R); } }\nconst vs: V[] = [new P(), { r: "" }, "s", "", 3.5, null, undefined, true];\nfor (const f of [(v: V) => P.a(v), (v: V) => P.b(v), (v: V) => P.c(v)]) for (const v of vs) try { console.log(f(v)); } catch (e) { console.log(String(e)); }` },
  { id: "p04-object", src: `export {};\nclass P { #x = 1; static b(v: object): boolean { return #x in v; } }\nconst s: any = "s"; const n: any = null;\nfor (const v of [new P(), { r: "" }, s, n]) try { console.log(P.b(v)); } catch (e) { console.log(String(e)); }` },
  { id: "p05-symbol", src: `export {};\nclass P { #x = 1; static a(v: any): boolean { return #x in v; } static b(v: unknown): boolean { return #x in (v as object); } }\nconst o: any = { s: Symbol("q"), n: 12n, p: new P() };\nfor (const f of [(): boolean => P.a(o.s), (): boolean => P.b(o.s), (): boolean => P.a(o.n), (): boolean => P.b(o.p)]) try { console.log(f()); } catch (e) { console.log(String(e)); }` },
  // `in` where the class's declaration does not decide the key.
  { id: "k01-subclass-key", src: `${A}class B extends A { w = 3; }\nconst vs: (A | S)[] = [new A(), new B(), { s: "" }];\nconsole.log(vs.map((v) => "w" in v));`, refuses: /SC1090/ },
  { id: "k02-declare-field", src: `${A}class D { declare z: number; x = 1; }\nconst d = new D(); d.z = 3;\nconst vs: (D | S)[] = [d, { s: "" }];\nconsole.log(vs.map((v) => "z" in v));`, refuses: /SC1090/ },
  { id: "k03-conditional", src: `${A}class D { x = 1; z?: never; declare y: number; constructor(b: boolean) { if (b) this.y = 2; } }\nconst vs: (D | S)[] = [new D(true), new D(false)];\nconsole.log(vs.map((v) => "y" in v));`, refuses: /SC1090/ },
  { id: "k04-early-return", src: `${A}class D { declare y: number; constructor(b: boolean) { if (b) return; this.y = 2; } }\nconst vs: (D | S)[] = [new D(true), new D(false)];\nconsole.log(vs.map((v) => "y" in v));`, refuses: /SC1090/ },
  { id: "k05-mid-construction", src: `${A}class D { early = look(this); x = 1; }\nfunction look(d: D | S): boolean { return "x" in d; }\nconsole.log(new D().early, look({ s: "" }));`, refuses: /SC1090/ },
  { id: "k06-this-method", src: `${A}class Base2 { seen: boolean; constructor() { this.seen = this.ask(); } ask(): boolean { return false; } }\nclass D extends Base2 { x = 1; override ask(): boolean { return "x" in this; } }\nconsole.log(new D().seen);`, refuses: /SC1090/ },
  { id: "k07-static-name", src: `${A}class D { static y = 1; declare y: number; constructor(b: boolean) { if (b) return; this.y = 2; } }\nconst vs: (D | S)[] = [new D(true), new D(false)];\nconsole.log(vs.map((v) => "y" in v));`, refuses: /SC1090/ },
  // A prototype member is there from the start, and a constructor that only
  // fills its own fields shows nobody an unfinished instance.
  { id: "k08-prototype", src: `${A}class D { early = look(this); m(): void {} }\nfunction look(d: D | S): boolean { return "m" in d; }\nconsole.log(new D().early, look({ s: "" }));` },
  { id: "k09-parameter-property", src: `${A}class D { #p = 1; y: number; constructor(readonly z: number) { this.y = this.#p + z; } }\nfunction look(d: D | S, k: 0 | 1): boolean { return k === 0 ? "z" in d : "y" in d; }\nconst d = new D(2);\nconsole.log(look(d, 0), look(d, 1), look({ s: "" }, 0), "z" in d, "nope" in d);` },
];

describe("instanceof over records against Node", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.for(ROWS)(`$id (${backend})`, async (row) => {
      await check(row, backend);
    }, 600_000);
  }
});
