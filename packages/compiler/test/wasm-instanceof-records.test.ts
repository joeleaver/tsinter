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
  // Still refused: the class's own Symbol.hasInstance decides (GH #68,
  // #230), and a class that extends a builtin.
  { id: "h01-has-instance", src: `${A}class H { static [Symbol.hasInstance](v: unknown): boolean { return true; } h = 1; }\nfunction f(p: R | H | null): boolean { return p instanceof H; }\nconsole.log(f({ name: "lit" }), f(null));`, refuses: /SC1090/ },
  { id: "h02-builtin-root", src: `${A}class E extends Error { code = 1; }\nfunction f(p: R | E): boolean { return p instanceof E; }\nconsole.log(f({ name: "lit" }), f(new E("x")));`, refuses: /SC1090/ },
  // `#x in v` is the same question of a record arm.
  { id: "p01-private-in", src: `export {};\nclass A { #x = 1; tag = "a"; static has(v: { tag: string } | number): boolean { return typeof v === "object" && #x in v; } }\nconsole.log(A.has(new A()));`, refuses: /SC1090/ },
  { id: "p02-private-in-record", src: `export {};\nclass A { #x = 1; tag = "a"; static has(v: { tag: string }): boolean { return #x in v; } }\nconst r: { tag: string } = new A();\nconsole.log(A.has(r));`, refuses: /SC1090/ },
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
