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
    files: { "host.js": `export class Host { constructor() { this.n = 0; } put(f) { this.n += f.length; console.log("put", f, this.n); } }` },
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
const F = `const f = (o: { get(): number }): void => { console.log(o.get()); };\n`;

defineRows("S125 (a) a class instance as its structure, and a generic subclass", [
  row("GS-01 instantiated before the call", `${A}${G}const g: A = new G<string>("x");\n${F}f(g); f(new A());`),
  row("GS-02 instantiated later, where the arguments are new instances of their own class", `${A}${G}${F}f(new A()); const a = new A(); f(a); f(new G("x"));`),
  row("GS-03 one that overrides nothing", `${A}class G<T> extends A { constructor(readonly v: T) { super(); } more(): number { return 2; } }
${F}const mk = (): A => new A(); f(mk()); const later = (): A => new G<string>("x"); f(later());`),
  row("GS-04 instantiated later, with an override", `${A}${G}${F}f(new A()); const later = (): A => new G<string>("x"); f(later());`, { refused: /a generic subclass of 'A' overrides 'get'/ }),
  row("GS-05 the function was lowered for a new instance before", `${A}${G}${F}f(new A()); const g: A = new G<string>("x"); f(g);`, { refused: /a generic subclass of 'A' overrides 'get'/ }),
  row("GS-06 a generic function", `class A { get(k: string): number { return k.length; } }
class G<T> extends A { constructor(readonly v: T) { super(); } override get(k: string): number { return -k.length; } }
const f = <K>(o: { get(k: K): number }, k: K): void => { console.log(o.get(k)); };
const all: A[] = [new A()]; for (const a of all) f(a, "ab");
const later = (): void => { all.push(new G<string>("x")); for (const a of all) f(a, "ab"); }; later();`, { refused: /a generic subclass of 'A' overrides 'get'/ }),
  row("GS-07 instantiated later, with a getter in place of the method", `${A}${GETTER}${F}const mk = (): A => new A(); f(mk()); const later = (): A => new G<string>("x"); f(later());`, { refused: /a subclass of 'A' replaces its method 'get' by an accessor/ }),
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
]);
