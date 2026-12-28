/* GH #1137 (SEMANTICS.md S125 (a)), a class instance passed as its structure,
 * where something else has a hand in it: a JavaScript file, in which a refusal
 * is a stop at run time; a generic subclass that is instantiated after the
 * call; and the other new forms, which are lowered in the same rounds
 * (frontend/lowering/lowering-rounds.ts): GH #1142's spread of a converted list
 * and GH #1135's index record as fixed fields. Compared with Node byte for byte
 * on both lanes; the form alone is in wasm-s125-structural-class.test.ts. */
import { defineRows, type Row } from "./u3u4-rows.js";

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, entry: "main.ts", src, ...more });

const HOST = `export class Host { get(f: string): number { return f.length; } }\n`;
const USE = `const f = (o: { get(f: string): number }): void => { console.log(o.get("abc")); };\n`;
/** `sub.js` with a JavaScript subclass of Host behind `mk`. */
const sub = (cls: string): Record<string, string> => ({
  "host.ts": HOST,
  "sub.js": `import { Host } from "./host.ts";\n${cls}\n/** @returns {Host} */\nexport function mk() { return new Sub(); }`,
});
const SUBCLASS = `import { Host } from "./host.ts";\nimport { mk } from "./sub.js";\n${USE}f(new Host()); f(mk());`;

defineRows("S125 (a) a class instance as its structure, beside JavaScript", [
  row("JS-01 a JavaScript class whose method is asked for nothing", `import { Host } from "./host.js";
const f = (o: { put(f: string): void }): void => { o.put("abc"); o.put("d"); };
f(new Host());`, {
    files: { "host.js": `export class Host { put(f) { console.log("put", f); } }` },
  }),
  // (What a JavaScript method returns is dynamic, whatever its JSDoc says.)
  row("JS-10 a JavaScript class with JSDoc types", `import { Host } from "./host.js";\n${USE}f(new Host());`, {
    files: { "host.js": `export class Host { /** @param {string} f @returns {number} */ get(f) { return f.length; } }` },
    refused: /the method returns 'any', which has no conversion/,
  }),
  row("JS-02 a JavaScript class with no types", `import { Host } from "./host.js";\n${USE}f(new Host());`, {
    files: { "host.js": `export class Host { get(f) { return f.length; } }` },
    refused: /the method returns 'any', which has no conversion/,
  }),
  row("JS-03 a JavaScript class whose method needs more", `import { Host } from "./host.js";\n${USE}f(new Host());`, {
    files: { "host.js": `export class Host { /** @param {string} f @param {number} b @returns {number} */ get(f, b) { return f.length + b; } }` },
    refused: /'Host\.get' needs more arguments/,
  }),
  row("JS-04 the instance passed on to JavaScript", `import { show, same } from "./s.js";
class Host { get(f: string): number { return f.length; } }
const f = (o: { get(f: string): number }): void => { show(o); console.log(same(o, o)); };
f(new Host());`, {
    files: { "s.js": `export function show(o) { console.log(typeof o, o.get("abc")); }\nexport function same(a, b) { return a === b; }` },
  }),
  row("JS-05 JavaScript that calls the same function with an object, and has a class of its own", `import { f } from "./f.ts";
import { go } from "./s.js";
class Host { n = 2; get(f: string): number { return f.length * this.n; } }
console.log(f(new Host()), go());`, {
    files: {
      "f.ts": `export const f = (o: { get(f: string): number }): number => o.get("abc");`,
      "s.js": `import { f } from "./f.ts";\nclass Own { get(x) { return x.length; } }\nexport function go() { return f({ get: (x) => x.length + 5 }) + new Own().get("abcd"); }`,
    },
  }),
  // Stops of JavaScript code, each as without the form.
  row("JS-06 a call in JavaScript is not the form's", `import { Host, f } from "./f.ts";
import { go } from "./s.js";
console.log(f(new Host()));
console.log(go());`, {
    files: {
      "f.ts": `${HOST}export const f = (o: { get(f: string): number }): number => o.get("abc");`,
      "s.js": `import { Host, f } from "./f.ts";\nexport function go() { return f(new Host()) + 1; }`,
    },
    fence: { text: /SC2002/, stdout: "3\n" },
  }),
  row("JS-07 a JavaScript subclass that assigns a field over the method", SUBCLASS, {
    files: sub(`class Sub extends Host { constructor() { super(); this.get = () => 77; } }`),
    fence: { text: /constructor-assigned fields shadowing methods/, stdout: "3\n" },
  }),
  row("JS-08 a JavaScript subclass with a field over the method", SUBCLASS, {
    files: sub(`class Sub extends Host { get = () => 77; }`),
    fence: { text: /fields shadowing inherited methods/, stdout: "3\n" },
  }),
  row("JS-09 JavaScript that writes over the method of an instance", `import { Host } from "./host.ts";
import { patch } from "./s.js";
${USE}const h = new Host(); f(h); patch(h); f(h);`, {
    files: { "host.ts": HOST, "s.js": `import { Host } from "./host.ts";\n/** @param {Host} h */\nexport function patch(h) { h.get = () => 77; }` },
    fence: { text: /assignment to non-variables/, stdout: "3\n" },
  }),
]);

const A = `class A { get(): number { return 1; } }\n`;
const G = `class G<T> extends A { constructor(readonly v: T) { super(); } override get(): number { return 2; } }\n`;
const GETTER = `class G<T> extends A {
  constructor(readonly v: T) { super(); }
  // @ts-ignore
  get get(): () => number { return () => 2; }
}\n`;
/** A call of the form about another class. */
const H = `class Host { run(s: string, n = 0): number { return s.length + n; } }
const run = (h: { run(s: string): number }): void => { console.log(h.run("x")); };
run(new Host());\n`;
const F = `const f = (o: { get(): number }): void => { console.log(o.get()); };\n`;
/** The refusal of a call whose class has a subclass met too late. */
const LATE = /a subclass of 'A' with its own 'get' is first met after code that relies on there being none/;

defineRows("S125 (a) a class instance as its structure, and a generic subclass", [
  row("GS-01 instantiated before the call", `${A}${G}const g: A = new G<string>("x");\n${F}f(g); f(new A());`),
  // An answer about a parameter is one about any value, whatever its arguments.
  row("GS-02 instantiated later, where the arguments are new instances of their own class", `${A}${G}${F}f(new A()); const a = new A(); f(a); f(new G("x"));`, { refused: LATE }),
  row("GS-03 one that overrides nothing", `${A}class G<T> extends A { constructor(readonly v: T) { super(); } more(): number { return 2; } }
${F}const mk = (): A => new A(); f(mk()); const later = (): A => new G<string>("x"); f(later());`),
  row("GS-04 instantiated later, with an override", `${A}${G}${F}f(new A()); const later = (): A => new G<string>("x"); f(later());`, { refused: LATE }),
  row("GS-05 the function was lowered for a new instance before", `${A}${G}${F}f(new A()); const g: A = new G<string>("x"); f(g);`, { refused: LATE }),
  row("GS-06 a generic function", `class A { get(k: string): number { return k.length; } }
class G<T> extends A { constructor(readonly v: T) { super(); } override get(k: string): number { return -k.length; } }
const f = <K>(o: { get(k: K): number }, k: K): void => { console.log(o.get(k)); };
const all: A[] = [new A()]; for (const a of all) f(a, "ab");
const later = (): void => { all.push(new G<string>("x")); for (const a of all) f(a, "ab"); }; later();`, { refused: LATE }),
  row("GS-07 instantiated later, with a getter in place of the method", `${A}${GETTER}${F}const mk = (): A => new A(); f(mk()); const later = (): A => new G<string>("x"); f(later());`, { refused: /a subclass of 'A' replaces its method 'get' by an accessor/ }),
  // (One call in the source, so none that sees the subclass is asked.)
  row("GS-08 the same, met only when all bodies are lowered", `${A}${GETTER}${F}const all: A[] = [new A()];
const run = (): void => { for (const a of all) f(a); }; run();
const more = (): void => { all.push(new G<string>("x")); }; more(); run();`, { refused: /a subclass of 'A' with its own 'get' of another kind is first met/ }),
  row("GS-09 a class expression", `${A}${F}const all: A[] = [new A()];
const run = (): void => { for (const a of all) f(a); }; run();
const B = class extends A { override get(): number { return 2; } }; all.push(new B()); run();`, { refused: LATE }),
  row("GS-10 'new' of a parameter, which may hold a subclass", `${A}${H}const go = (K: new () => A): void => { console.log(new K().get()); };
go(A); go(class extends A { override get(): number { return 2; } });`, { refused: LATE }),
  row("GS-11 'new' of a const that holds a class from a list", `${A}${H}const kinds: (typeof A)[] = [A];
const go = (): void => { for (const c of kinds) { const K = c; const a = new K(); console.log(a.get()); } }; go();
kinds.push(class extends A { override get(): number { return 2; } }); go();`, { refused: LATE }),
  row("GS-12 where another subclass overrides it too, the call is dispatched already", `${A}${G}class B extends A { override get(): number { return 3; } }
${F}const mk = (n: number): A => n ? new B() : new A(); f(mk(0)); f(mk(1)); const later = (): A => new G<string>("x"); f(later());`),
  row("GS-13 direct calls of a new instance need no such answer", `${A}${G}${H}const a = new A(); console.log(a.get(), new A().get()); console.log(new G("x").get());`),
  row("GS-14 a 'let' that held a new instance", `${A}${G}${H}let a: A = new A(); const h = (): void => { console.log(a.get()); };
h(); const later = (): A => new G<string>("x"); a = later(); h();`, { refused: LATE }),
  row("GS-15 'new' of a member, which may hold a subclass", `class P { m(): number { return 1; } }
class Reg { K: typeof P = P; }
${H}const r = new Reg(); const h = (): void => { console.log(new r.K().m()); }; h();
const G = class extends P { override m(): number { return 2; } }; r.K = G; h();`, { refused: /a subclass of 'P' with its own 'm' is first met/ }),
  // One function, several instances: each asks for the class it is over, by
  // the same parameter.
  row("GS-16 an older instance of the same function, over another class", `${A}${G}class B { get(n = 5): number { return n; } }
function use(o: { get(): number }): number { return o.get(); }
console.log(use(new B())); const h = (a: A): void => { console.log(use(a)); };
h(new A()); const later = (): A => new G<string>("x"); h(later());`, { refused: LATE }),
  row("GS-17 an ordinary instance of the same generic function, over the same class", `class A { get(n = 0): number { return 1 + n; } }
class G<T> extends A { v?: T; override get(n = 0): number { return 2 + n; } }
const use = <T extends { get(): number }>(o: T): number => o.get();
console.log(use<{ get(): number }>(new A())); const h = (a: A): void => { console.log(use(a)); };
h(new A()); const later = (): A => new G<string>(); h(later());`, { refused: LATE }),
  // The bodies of a generic class, function or method are lowered last, and
  // may be the first to name a class.
  row("GS-18 first named in the body of a generic class", `${A}${G}${F}f(new A());
class Z<X> { constructor(readonly x: X) {} m(): A { return new G<X>(this.x); } } f(new Z(1).m());`, { refused: LATE }),
  row("GS-19 first named in the body of a generic function", `${A}${G}${F}f(new A());
const mk = <X>(x: X): A => new G<X>(x); f(mk(1));`, { refused: LATE }),
  row("GS-20 first named in the body of a generic method", `${A}${G}${F}f(new A());
class Z { m<X>(x: X): A { return new G<X>(x); } } f(new Z().m(1));`, { refused: LATE }),
]);

/** A subclass `G` of P that is met after the first call of `f`, whose body
 * uses the P's another object holds. Right with `o: Store`, as a generic
 * function's body is lowered last then (GH #962 is the same where it is not). */
const late = (p: string, g: string, use: string): string => `class P { ${p} }
class G<T> extends P { v?: T; ${g} }
class Store { items: P[] = [new P()]; all(): P[] { return this.items; } }
const f = <K>(o: { all(): P[] }, k: K): void => { for (const p of o.all()) console.log(k, ${use}); };
const s = new Store(); f(s, "k"); s.items.push(new G<string>()); f(s, "k");`;
const kinds = (p: string, g: string, use: string): string => `class P { ${p} }
class G<T> extends P {
  v?: T;
  // @ts-ignore
  ${g}
}
class Store { items: P[] = [new P()]; all(): P[] { return this.items; } }
const f = <K>(o: { all(): P[] }, k: K): void => { for (const p of o.all()) console.log(k, ${use}); };
const s = new Store(); f(s, "k"); s.items.push(new G<string>() as unknown as P); f(s, "k");`;
const met = (what: string): Partial<Row> => ({ refused: new RegExp(`a subclass of 'P' with ${what} is first met after code that relies on there being none`) });
/** The same with a class expression: nothing stands for it before it is met. */
const expression = (p: string, g: string, use: string, more = ""): string => `class P { ${p} }
${more}class Store { items: P[] = [new P()]; all(): P[] { return this.items; } }
const f = <K>(o: { all(): P[] }, k: K): void => { for (const p of o.all()) console.log(k, ${use}); };
const s = new Store(); f(s, "k"); const G = class extends P { ${g} }; s.items.push(new G()); f(s, "k");`;
/** The same with the class G that is the whole export of g.cjs. Function bodies
 * are lowered before any file's own statements, and only those name the class. */
const exported = (base: string, made: string, use: string, more = ""): string => `${more}import G from "./g.cjs";
class Store { items: ${base}[] = [${made}]; all(): ${base}[] { return this.items; } }
const f = <K>(o: { all(): ${base}[] }, k: K): void => { for (const e of o.all()) { ${use} } };
function go(): void { const s = new Store(); f(s, 1); s.items.push(new G()); f(s, 1); }
go();`;
const statics = (p: string, g: string, use: string): string => `class P { ${p} }
class Reg { list: (typeof P)[] = [P]; all(): (typeof P)[] { return this.list; } }
const f = <K>(o: { all(): (typeof P)[] }, k: K): void => { for (const c of o.all()) console.log(k, ${use}); };
const r = new Reg(); f(r, 1); const G = class extends P { ${g} }; r.list.push(G); f(r, 1);`;
const OVERRIDDEN = `class Q extends P { override m(): number { return 9; } }\nconsole.log(new Q().m());\n`;
const STORE = `class P { m(): number { return 1; } }
class G<T> extends P { v?: T; override m(): number { return 2; } }
class Store { items: P[] = [new P()]; all(): P[] { return this.items; } }\n`;

defineRows("S125 (a) a class instance as its structure, and what its body takes for granted", [
  row("LB-01 a method", late("m(): number { return 1; }", "override m(): number { return 2; }", "p.m()"), met("its own 'm'")),
  row("LB-02 a getter", late("get m(): number { return 1; }", "override get m(): number { return 2; }", "p.m"), met("its own 'get:m'")),
  row("LB-03 a setter", late("n = 0; set m(v: number) { this.n = v; }", "override set m(v: number) { this.n = -v; }", "((p.m = 5), p.n)"), met("its own 'set:m'")),
  row("LB-04 a method the method calls", late("i(): number { return 1; } m(): number { return this.i(); }", "override i(): number { return 2; }", "p.m()"), met("its own 'i'")),
  row("LB-05 fields to print", expression("a = 1;", "b = 2;", "p"), met("any body")),
  row("LB-06 a generic method", late("m<U>(u: U): string { return `p${String(u)}`; }", "override m<U>(u: U): string { return `g${String(u)}`; }", "p.m(1)"), met("its own generic 'm'")),
  row("LB-07 a subclass that changes nothing asked for", late("a = 1; m(): number { return 1; }", "b = 2;", "p.m()")),
  // The subclass is named by the function's own body, the call stands in a
  // body that is lowered before it.
  row("LB-08 a call outside the function", `${STORE.replace("all():", "all(n = 0):")}class Sum { constructor(readonly s: Store) {} sum(): number { let n = 0; for (const p of this.s.items) n += p.m(); return n; } }
function add(o: { all(): P[] }): void { o.all().push(new G<string>()); }
const s = new Store(); console.log(new Sum(s).sum()); add(s); console.log(new Sum(s).sum());`, met("its own 'm'")),
  row("LB-09 a function lowered only because the body calls it", `${STORE}function tot(ps: P[]): number { return ps.reduce((a, p) => a + p.m(), 0); }
const f = <K>(o: { all(): P[] }, k: K): void => { console.log(k, tot(o.all())); };
const s = new Store(); f(s, 1); const later = (): P => new G<number>(); s.items.push(later()); f(s, 1);`, met("its own 'm'")),
  row("LB-10 the keys of the instance as 'any'", expression("a = 1;", "b = 2;", "((x: any) => x.b)(p)"), met("any body")),
  row("LB-11 the same where the class has a subclass already", expression("a = 1;", "b = 2;", "((x: any) => x.b)(p)", "class Q extends P { c = 3; }\nconsole.log(new Q().c);\n"), met("a view of its own")),
  row("LB-12 a key asked for with 'in'", expression("a = 1;", "b = 2;", '"b" in p'), met("a key 'b'")),
  row("LB-13 a static method through a class value", statics("static n(): number { return 1; }", "static override n(): number { return 2; }", "c.n()"), met("its own static 'n'")),
  row("LB-14 a static field written through a class value", statics("static n = 1;", "x = 1;", "((c.n = 5 + P.n), P.n)"), met("any body")),
  row("LB-15 the same calls where the parameter's class gets no subclass later", `${STORE}const f = <K>(o: { all(): P[] }, k: K): void => { for (const p of o.all()) console.log(k, p.m()); };
const s = new Store(); s.items.push(new G<string>()); f(s, 1);`),
  row("LB-16 'instanceof', decided while the class has no subclass", expression("a = 1;", "b = 2;", "(p as unknown) instanceof P"), met("any body")),
  // The call is dispatched already, but no call after the class is met asks
  // for the class expression's body.
  row("LB-17 a dispatched call", expression("m(): number { return 1; }", "override m(): number { return 2; }", "p.m()", OVERRIDDEN), met("a body of its own for 'm'")),
  row("LB-18 a dispatched getter", expression("get m(): number { return 1; }", "override get m(): number { return 2; }", "p.m",
    "class Q extends P { override get m(): number { return 9; } }\nconsole.log(new Q().m);\n"), met("a body of its own for 'get:m'")),
  row("LB-19 a dispatched call of a new instance", expression("m(): number { return 1; }", "override m(): number { return 2; }", "new P().m()", OVERRIDDEN)),
  row("LB-20 a dispatched call, and an instantiation, whose bodies are all there", late("m(): number { return 1; }", "override m(): number { return 2; }", "p.m()").replace("class Store", () => `${OVERRIDDEN}class Store`)),
  row("LB-21 a getter alone in place of an accessor pair", late("n = 0; get m(): number { return this.n; } set m(v: number) { this.n = v; }", "override get m(): number { return 7; }", "((p.m = 5), p.n)"), met("its own 'set:m' of another kind")),
  row("LB-22 a private static read through a class value", statics("static #n = 1; static go(c: typeof P): string { try { return `ok${c.#n}`; } catch (e) { return (e as Error).name; } }", "x = 1;", "P.go(c)"), met("any body")),
  row("LB-23 'code' asked for on an Error", `class G<T> extends Error { v?: T; code = 5; }
class Store { items: Error[] = [new Error("a")]; all(): Error[] { return this.items; } }
const f = <K>(o: { all(): Error[] }, k: K): void => { for (const e of o.all()) console.log(k, "code" in e); };
const s = new Store(); f(s, 1); s.items.push(new G<string>()); f(s, 1);`, { refused: /a subclass of '%Error' with a 'code' is first met/ }),
  row("LB-24 a class value that constructs a class expression met later", statics("a = 1;", "a = 7;", "new c().a").replace("class Reg", () => "class Q extends P { a = 5; }\nconsole.log(new Q().a);\nclass Reg")),
  // The first body is wrong whatever a later one, which knows the subclass, was told.
  row("LB-25 asked again once the subclass is known", `${STORE}const f = <K>(o: { all(): P[] }, k: K): void => { for (const p of o.all()) console.log(k, p.m()); };
const g = <K>(o: { all(): P[] }, k: K): void => { for (const p of o.all()) console.log(k, p.m()); };
const s = new Store(); f(s, 1); s.items.push(new G<string>()); g(s, 1); f(s, 1);`, met("its own 'm'")),
  row("LB-30 asked about a parameter before", `${STORE}const g = (o: { m(): number }): void => { console.log(o.m()); };
const f = <K>(o: { all(): P[] }, k: K): void => { for (const p of o.all()) console.log(k, p.m()); };
g(new P()); const s = new Store(); f(s, 1); s.items.push(new G<string>()); f(s, 1);`, met("its own 'm'")),
  row("LB-31 a generic method of a new instance", late("m<U>(u: U): string { return `p${String(u)}`; }", "override m<U>(u: U): string { return `g${String(u)}`; }", "new P().m(1)")),
  row("LB-32 a method of a new instance, a setter alone below", kinds("m(): number { return 1; }", "set m(x: () => number) { console.log(x); }", "new P().m()")),
  row("LB-33 a dispatched call that the class expression leaves alone", expression("m(): number { return 1; }", "x = 1;", "p.m()", OVERRIDDEN)),
  row("LB-34 a dispatched call, the class expression two classes down", expression("m(): number { return 1; }", "override m(): number { return 2; }", "p.m()", OVERRIDDEN).replace("G = class extends P", "G = class extends Q"), met("a body of its own for 'm'")),
  row("LB-35 the answers about two classes are apart", `${A}class B { get(): number { return 5; } }
class G<T> extends B { v?: T; override get(): number { return 6; } }
${F}f(new A()); const h = (b: B): void => { f(b); }; h(new B()); const later = (): B => new G<string>(); h(later());`, { refused: /a subclass of 'B' with its own 'get' is first met/ }),
  // A CommonJS module's whole export: a class expression below a runtime class.
  row("LB-36 a print of an Error", exported("Error", 'new Error("a")', "console.log(k, inspect(e).includes('extra'));", 'import { inspect } from "node:util";\n'), {
    files: { "g.cjs": 'module.exports = class G extends Error { constructor(m = "") { super(m); this.extra = 5; } };' },
    refused: /a subclass of '%Error' with fields a print shows is first met/,
  }),
  row("LB-37 a 'code' assigned conditionally", exported("Error", 'new Error("a")', "console.log(k, 'code' in e);"), {
    files: { "g.cjs": 'module.exports = class G extends Error { constructor(m = "") { super(m); if (m === "") { this.code = "C"; } } };' },
    refused: /a subclass of '%Error' with a 'code' assigned conditionally is first met/,
  }),
  row("LB-38 an 'emit' of its own", exported("EventEmitter", "new EventEmitter()", "console.log(k, e.emit('x', 1));", 'import { EventEmitter } from "node:events";\n'), {
    files: { "g.cjs": 'const { EventEmitter } = require("node:events");\nmodule.exports = class G extends EventEmitter { emit(event, ...args) { console.log("emit", event); return super.emit(event, ...args); } };' },
    refused: /a subclass of '%EventEmitter' with its own 'emit' is first met/,
  }),
  row("LB-39 a frozen instance of a class that assigns a property later", exported("D", "new D()", "Object.freeze(e); console.log(k, e.x);", 'import { D } from "./d.cjs";\n')
    .replace("s.items.push(new G()); f(s, 1);", "const g = new G(); s.items.push(g); f(s, 1); try { g.add(); console.log(g.late); } catch (e) { console.log((e as Error).name); }"), {
    files: { "d.cjs": "class D { constructor() { this.x = 1; } }\nexports.D = D;",
      "g.cjs": 'const { D } = require("./d.cjs");\nmodule.exports = class G extends D { add() { this.late = 3; } };' },
    refused: /a subclass of 'D' with a property first assigned past its constructor's top level is first met/,
  }),
  // Kinds TypeScript refuses, let through by a comment.
  row("LB-26 a setter alone in place of a method", kinds("m(): number { return 1; }", "set m(x: () => number) { console.log(x); }", "p.m()"), met("its own 'm' of another kind")),
  row("LB-27 a method in place of a getter", kinds("get m(): number { return 1; }", "m(): number { return 2; }", "typeof p.m"), met("its own 'get:m' of another kind")),
  row("LB-28 a field in place of a getter", kinds("get m(): number { return 1; }", "m = 2;", "p.m"), met("its own 'get:m' of another kind")),
  row("LB-29 the same in a class below that one", kinds("get m(): number { return 1; }", "m = 2;", "p.m").replace("extends P", "extends H").replace("class G", () => "class H extends P { w = 1; }\nclass G"), met("its own 'get:m' of another kind")),
]);

const AB = `type AB = { a: number; b: number };\n`;
const CAST = `const r: Record<string, number> = { b: 2, a: 1 };`;

defineRows("S125 (a) a class instance as its structure, with the other new forms", [
  row("NF-01 a method's list spread into a wider one", `
class Item { constructor(readonly name: string, readonly n: number) {} }
class Box { items: Item[] = [new Item("a", 1), new Item("b", 2)]; list(): Item[] { return this.items; } }
const out: (Item | null)[] = [];
const f = (o: { list(): Item[] }): void => { out.push(...o.list()); };
const b = new Box(); f(b); console.log(out.length, out[0]!.name, out[1]!.n, out[0] === b.items[0]);`),
  row("NF-02 a field's list spread into a wider one, then changed", `
class Box { items: number[] = [1, 2]; size(): number { return this.items.length; } }
const out: (number | string)[] = ["x"];
const f = (o: { items: number[]; size(): number }): void => { out.push(...o.items); console.log(o.size()); o.items.push(9); };
const b = new Box(); f(b); console.log(out, b.items);`),
  row("NF-03 the spread in the class's method, and in a generic function", `
class Bag { out: (number | string)[] = []; add(xs: number[]): number { this.out.push(...xs); return this.out.length; } list(k: string): number[] { return [k.length, 2]; } }
const f = (o: { add(xs: number[]): number }): void => { console.log(o.add([1, 2]), o.add([3])); };
const g = <K>(o: { list(k: K): number[] }, k: K): (number | null)[] => { const r: (number | null)[] = [null]; r.push(...o.list(k)); return r; };
const b = new Bag(); f(b); console.log(b.out, g(b, "abc"));`),
  row("NF-04 records converted by the spread", `
type Rect = { w: number; h: number }; type Wall = { w: number; h: number; tag?: string };
class Src { rs: Rect[] = [{ w: 1, h: 2 }, { w: 3, h: 4 }]; rects(): Rect[] { return this.rs; } }
const f = (o: { rects(): Rect[] }, all: Wall[]): void => { all.push(...o.rects()); };
const all: Wall[] = []; f(new Src(), all); console.log(all, all.length);`),
  row("NF-05 instances spread into a list of the structure", `
class Host { get(f: string): number { return f.length; } }
const hosts: Host[] = [new Host()]; const all: { get(f: string): number }[] = []; all.push(...hosts);
${USE}f(new Host());`, { refused: /pushing a spread of 'Host\[\]'/ }),
  row("NF-06 a method that returns the cast record", `${AB}
class Src { make(): AB { const r: Record<string, number> = {}; for (const k of ["b", "a"]) r[k] = k.length; return r as AB; } }
const f = (o: { make(): AB }): void => { const v = o.make(); console.log(v.a, v.b, v, Object.keys(v)); };
f(new Src());`),
  row("NF-07 the cast record passed to the method", `${AB}
class Sink { got: AB[] = []; put(v: AB): number { this.got.push(v); return v.a; } }
const f = (o: { put(v: AB): number }): void => { ${CAST} console.log(o.put(r as AB)); r.a = 9; };
const s = new Sink(); f(s); console.log(s.got, s.got[0]!.a);`),
  row("NF-08 a field that holds the cast record", `${AB}
class Src { v: AB; constructor() { ${CAST} this.v = r as AB; } sum(): number { return this.v.a + this.v.b; } }
const f = (o: { v: AB; sum(): number }): void => { console.log(o.v, o.sum()); o.v.a = 10; console.log(o.sum()); o.v = { a: 5, b: 6 }; };
const s = new Src(); f(s); console.log(s.v, s.sum());`),
  row("NF-09 a class where the cast gave the structure its layout", `${AB}
const mk = (): AB => { ${CAST} return r as AB; }; class P { a = 3; b = 4; } const f = (o: AB): number => o.a + o.b;
console.log(mk(), f(new P()));`, { refused: /got 'P'/ }),
  row("NF-10 all three", `${AB}
class Src { make(): AB { ${CAST} return r as AB; } list(): AB[] { return [this.make(), this.make()]; } }
const out: (AB | null)[] = []; const f = (o: { list(): AB[] }): void => { out.push(...o.list()); };
f(new Src()); console.log(out, out[0]!.a);`),
  row("NF-11 with a JavaScript file, where the index record has no form", `${AB}import { n } from "./s.js";
class Src { make(): AB { ${CAST} return r as AB; } }
const f = (o: { make(): AB }): void => { console.log(o.make().a + n); }; f(new Src());`, { files: { "s.js": "export const n = 1;" }, refused: /SC2002/ }),
  row("NF-12 'in' beside a primitive, on what a method returns", `
class P { a = 1; } class Q { b = 2; }
class Src { vs: (number | P | Q)[] = [7, new P(), new Q()]; at(i: number): number | P | Q { return this.vs[i]!; } }
const f = (o: { at(i: number): number | P | Q }, i: number): string => { const v = o.at(i); return typeof v !== "number" && "b" in v ? \`b\${v.b}\` : "none"; };
const s = new Src(); console.log(f(s, 0), f(s, 1), f(s, 2));`),
  row("NF-13 the same key, given by a class met later", `
class P { a = 1; } class Q { b = 2; }
class Src { vs: (number | P | Q)[] = [7, new P()]; at(i: number): number | P | Q { return this.vs[i]!; } }
const f = (o: { at(i: number): number | P | Q }, i: number): string => { const v = o.at(i); return typeof v !== "number" && "b" in v ? "b" : "none"; };
const s = new Src(); console.log(f(s, 0), f(s, 1)); const G = class extends P { b = 3; }; s.vs.push(new G()); console.log(f(s, 2));`, met("a key 'b'")),
]);
