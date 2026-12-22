/* GH #305, #736, #750: class instances in records with an `any` field, an
 * internal compiler error (SC9001). A record with an `any` field is a dynamic
 * value as a whole, so a class instance read out of it is one too; the checker
 * still says `C`, and the field, accessor and constructor-name lowerings took
 * its word.
 *
 * Every row equals Node, or is refused by name where it says so, on both
 * lanes with the narrowing overlay off and on. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const T = `const t = (f: () => unknown) => { try { console.log(f()); } catch (e) { console.log((e as Error).name, (e as Error).message); } };
const say = (n: number) => { console.log("say", n); return n; };
`;
const C = `class C {
  v = 1; o = { x: 2 }; l = [1, 2]; #p = 5;
  constructor(v = 1) { this.v = v; }
  get g() { return this.v + 1; }
  set g(x: number) { this.v = x; }
  m(a = 0) { return this.v + a; }
  same(o: C) { return this.#p === o.#p; }
}
`;
const M = `${T}${C}const m: { d: any; i: C } = { d: 1, i: new C() };\n`;

const rows: Row[] = [
  {
    id: "736",
    src: `class C { v = 1; }
const m: { c?: unknown; d?: any; i: C } = { i: new C() };
const y: any = m.i;
console.log(m.i.v, typeof y);`,
  },
  {
    id: "750",
    src: `class C { v = 1; }
type M = { rec: { x: number }; tup: [number, string]; arr: number[]; c: C; fn: () => number; opt?: { y?: { z: number } }; u: unknown; n?: any };
const m: M = { rec: { x: 1 }, tup: [1, "x"], arr: [1, 2], c: new C(), fn: () => 7, opt: { y: { z: 3 } }, u: 5 };
function get(mm: M, k: "u") { return mm[k]; }
function getn(mm: M, k: "n") { return mm[k]; }
let kk: "u" = "u";
const o: unknown = { q: 1 };
console.log(get(m, "u"), getn(m, "n"), m[kk], o === o, m.rec.x, m.tup[1], m.arr.length, m.c.v, m.fn(), m.opt?.y?.z);
m.u = { deep: [1, 2] }; m.n = [3];
console.log(JSON.stringify(get(m, "u")), JSON.stringify(getn(m, "n")), JSON.stringify(m[kk]));
const keys: ("u")[] = ["u"];
for (const k of keys) console.log(typeof m[k]);
const rec = { a: { x: 1 }, b: [1, 2] as [number, number], u: 1 as unknown };
const kr = ((): "u" => "u")();
console.log(rec[kr], rec.a.x, rec.b[1]);`,
  },
  {
    id: "750b class members by a union and a keyof key",
    src: `${C}type M = { c: C; e: C; n?: any }; const m: M = { c: new C(), e: new C(2) };
const f = (k: "c" | "e") => m[k].v; const h = <K extends "c" | "e">(k: K) => m[k].v; console.log(m.c.v, f("c"), f("e"), h("e"));
for (const k of ["c", "e"] as const) { m[k].v = 9; console.log(m[k].g); }`,
  },
  {
    id: "305 an any field narrowed by instanceof",
    src: `class B { n = 1; } class D extends B { d = 2; }
class W { x: any = new D(); go(): void { if (this.x instanceof D) console.log(this.x.n); } }
new W().go();`,
  },
  {
    id: "reads: fields, accessors, methods, nested members and the class name",
    src: `${M}console.log(m.i.v, m.i.g, m.i.m(2), m.i.o.x, m.i.l[1], m.i.l.length, m.i.same(m.i), m.i.constructor.name, m.i instanceof C, "v" in m.i);
const { d, ...r } = m; console.log(r.i.v); const { i: { v, o: { x } } } = m; console.log(v, x);`,
  },
  {
    id: "writes: land on the shared instance",
    src: `${M}const c = m.i; m.i.v = 5; console.log(c.v); m.i.g = 6; console.log(c.v); c.v = 7; console.log(m.i.v, c === m.i);
console.log((m.i.v = 8), m.i.v); ({ a: m.i.v } = { a: 9 }); [m.i.o.x] = [10]; console.log(m.i.v, m.i.o.x); m.i = new C(11); console.log(m.i.v, c.v);`,
  },
  {
    id: "absent: an absent instance throws Node's TypeError after the value has run",
    src: `${T}${C}const m: { d: any; i?: C } = { d: 1 };
t(() => m.i?.v); t(() => m.i!.v); t(() => m.i!.g); t(() => m.i!.constructor.name);
t(() => { m.i!.v = say(1); return 0; }); t(() => { m.i!.g = say(2); return 0; });
m.i = new C(4); if (m.i) { m.i.v = 7; m.i.g = 8; } t(() => m.i!.v);`,
  },
  {
    id: "containers: a class | null member, a tuple, an array and a function result",
    src: `${C}const m: { d: any; n: C | null; t: [number, C]; a: C[]; f: () => C } = { d: 1, n: new C(), t: [1, new C(2)], a: [new C(3)], f: () => new C(4) };
console.log(m.n!.v, m.n !== null ? m.n.g : 0, m.t[1].v, m.a[0].v, m.a[0].g, m.f().v, m.f().g);`,
  },
  {
    id: "nested: a record, a class field and an interface the class implements",
    src: `${C}interface I { v: number } const m: { a: { b: { d: any; i: C } }; r: { x: number; c: C } } = { a: { b: { d: 1, i: new C() } }, r: { x: 1, c: new C(2) } };
m.a.b.i.v = 3; console.log(m.a.b.i.v, m.r.c.v);
class H { m: { d: any; i: C } = { d: 1, i: new C(3) }; s() { this.m.i.v = 6; return this.m.i.g; } } console.log(new H().s());
const n: { d: any; i: I } = { d: 1, i: new C(9) }; console.log(n.i.v);`,
  },
  {
    id: "symbol: a symbol-keyed field of a class instance beside an any field",
    entry: "main.js",
    src: `"use strict"; const kV = Symbol("v"); class C { constructor() { this[kV] = 4; } }
/** @type {{ d: any, i: C }} */
const m = { d: 1, i: new C() }; console.log(m.i[kV]); m.i[kV] = 5; console.log(m.i[kV]);`,
  },
  {
    id: "setter: a setter's receiver is tested after the assigned value (no any field)",
    src: `${T}${C}class D extends C { override set g(x: number) { console.log("D", x); } override get g() { return 0; } }
const bad = (): number => { throw new Error("value"); };
const m: { i?: C } = {}; t(() => { m.i!.g = say(3); return 0; }); t(() => { m.i!.g = bad(); return 0; });
m.i = new D(); t(() => { m.i!.g = say(4); return 1; });
class P { set s(x: number) { console.log("P", x); } } const p: { i?: P } = {}; t(() => { p.i!.s = say(5); return 0; }); p.i = new P(); t(() => { p.i!.s = say(6); return 1; });`,
  },
  {
    id: "array-spread: an array of class instances beside an any field, spread, is refused by name",
    src: `${C}const m: { d: any; l: C[] } = { d: 1, l: [new C()] }; const s: C[] = [...m.l]; console.log(s[0].v);`,
    refuses: /^SC1090$/,
    refusesText: /spreading 'any' into a 'C\[\]' literal/,
  },
];

describe.each([false, true])("class instances in records with an any field, overlay %s", (narrowingOverlay) => {
  describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
    test.each(rows)("$id", async (row) => {
      await check({ ...row, ...(narrowingOverlay ? { narrowingOverlay: true as const } : {}) }, backend);
    }, 120_000);
  });
});
