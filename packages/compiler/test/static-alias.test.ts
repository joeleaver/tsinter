/* GH #1103: a constant naming an `Object` static (`const seal =
 * Object.preventExtensions`) is that static wherever it is called. One row
 * per kind of place that recognizes `Object.<member>(…)`
 * (types/static-alias.ts), the ways a constant is bound and reached, and the
 * uses that stay refused. Rows marked "control" also pass without it. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const ROWS: Row[] = [
  // How the constant is bound and called.
  { id: "seal", src: `const seal = Object.preventExtensions;
const o: { n: number } = { n: 1 };
console.log(Object.isExtensible(o)); seal(o); seal(o); console.log(o.n, Object.isExtensible(o), Object.isSealed(o));` },
  { id: "three-levels", src: `const freeze = Object.freeze, seal = Object.seal, stop = Object.preventExtensions;
const a = { n: 1 }, b = { n: 1 }, c = { n: 1 };
freeze(a); seal(b); stop(c);
for (const o of [a, b, c]) console.log(Object.isFrozen(o), Object.isSealed(o), Object.isExtensible(o));
b.n = 2; c.n = 3; try { a.n = 4; } catch (e) { console.log(String(e)); }
console.log(a.n, b.n, c.n);` },
  { id: "queries", src: `const f = Object.isFrozen, s = Object.isSealed, x = Object.isExtensible;
const o = { n: 1 };
console.log(f(o), s(o), x(o)); Object.seal(o); console.log(f(o), s(o), x(o)); Object.freeze(o); console.log(f(o), s(o), x(o));` },
  { id: "is-keys-hasown", src: `const is = Object.is, keys = Object.keys, has = Object.hasOwn;
const o: { a: number; b?: string } = { a: 1 };
console.log(is(NaN, NaN), is(0, -0), keys(o).join(), has(o, "a"), has(o, "b"), keys({}).length);` },
  { id: "typed", src: `const seal: (o: { n: number }) => unknown = Object.preventExtensions;
const o = { n: 1 }, wide = { n: 1, m: "x" };
seal(o); const r: unknown = seal(wide); console.log(Object.isExtensible(o), Object.isExtensible(wide), JSON.stringify(r));` },
  { id: "typed-result", src: `const fr: (o: { n: number }) => { n: number } | undefined = Object.freeze;
const same: (o: { n: number }) => { n: number } = Object.freeze;
const p = { n: 1 }; const q = fr(p); const r = same(p);
console.log(q === p, r === p, q?.n, Object.isFrozen(r));` },
  { id: "as-value", src: `const fr = Object.freeze; const p = { v: 1 };
console.log(fr(p) === p, fr(fr(p)).v, [{ n: 1 }].map((x) => Object.isFrozen(fr(x))).join());` },
  { id: "destructured", src: `const { freeze: f, isFrozen, preventExtensions } = Object;
const o = { n: 1 };
preventExtensions(o); console.log(isFrozen(o)); f(o); console.log(isFrozen(o));` },
  { id: "chain", src: `const a = Object.freeze; const b = a; const c: (o: { n: number }) => unknown = b;
const o = { n: 1 }; (c)(o); console.log(Object.isFrozen(o));` },
  { id: "modules", src: `import { sl, freeze as fz } from "./lib.ts";
import { again } from "./mid.ts";
const o = { n: 1 }, q = { n: 1 };
sl(o); console.log(Object.isSealed(o), Object.isFrozen(o)); fz(o); again(q); console.log(Object.isFrozen(o), Object.isFrozen(q));`,
    files: { "lib.ts": "const seal = Object.seal;\nexport { seal as sl };\nexport const { freeze } = Object;\n", "mid.ts": 'export { freeze as again } from "./lib.ts";\n' } },
  // A use goes by the symbol it resolves to, not by its name.
  { id: "default-import", src: `import f from "./lib.ts"; import anyName, { default as third } from "./lib.ts"; import { hop } from "./mid.ts"; import again from "./mid.ts";
const all = [{ n: 1 }, { n: 1 }, { n: 1 }, { n: 1 }, { n: 1 }];
f(all[0]); anyName(all[1]); third(all[2]); hop(all[3]); again(all[4]); console.log(all.map((o) => Object.isFrozen(o)).join());`,
    files: { "lib.ts": "const f = Object.freeze;\nexport default f;\n", "mid.ts": 'export { default as hop, default } from "./lib.ts";\n' } },
  { id: "default-import-chain", src: `import x from "./lib.ts"; const mine = x; const { isFrozen: x2 } = Object;
const o = { n: 1 }; mine(o); console.log(x2(o));`, files: { "lib.ts": "const f = Object.freeze;\nexport { f as default };\n" } },
  { id: "same-name", src: `import { a } from "./a.ts"; import { b } from "./b.ts"; import { c } from "./c.ts";
const f = Object.preventExtensions; const o = { n: 1 }; f(o);
for (const x of [a(), b(), c(), o]) console.log(x.n, Object.isExtensible(x), Object.isSealed(x), Object.isFrozen(x));`,
    files: { "a.ts": "const f = Object.freeze;\nexport const a = () => { const o = { n: 1 }; f(o); return o; };\n",
      "b.ts": "const f = Object.seal;\nexport const b = () => { const o = { n: 1 }; f(o); return o; };\n",
      "c.ts": "const f = (o: { n: number }) => { o.n++; };\nexport const c = () => { const o = { n: 1 }; f(o); return o; };\n" } },
  { id: "own-module-object control", src: `import { t } from "./lib.ts"; console.log(t());`,
    files: { "lib.ts": "const Object = { freeze(o: { n: number }) { o.n++; return o; } };\nconst fr = Object.freeze;\nexport const t = () => { const o = { n: 1 }; fr(o); return o.n; };\n" } },
  { id: "never-called", src: `const f = Object.freeze, { seal } = Object; export const g = Object.keys; console.log("x");` },
  { id: "primitives", src: `const fr = Object.freeze, isF = Object.isFrozen, e = Object.isExtensible;
console.log(fr(3), fr("a"), isF(3), e("a"), fr(null), fr(undefined));` },
  { id: "containers", src: `const fr = Object.freeze; const a = [1, 2]; const m = new Map([["k", 1]]); fr(a); fr(m);
try { a.push(3); } catch (e) { console.log(String(e)); }
m.set("j", 2); console.log(a.length, m.size, Object.isFrozen(a), Object.isFrozen(m));` },
  { id: "shadowed", src: `const fr = Object.freeze;
function g(fr: (o: { n: number }) => void) { const o = { n: 1 }; fr(o); return Object.isFrozen(o) + " " + o.n; }
console.log(g((o) => { o.n = 7; })); const z = { a: 1 }; fr(z); console.log(Object.isFrozen(z));` },
  { id: "own-object control", src: `function mk() { const Object = { freeze(o: { n: number }) { o.n++; return o; } }; const fr = Object.freeze; const o = { n: 1 }; fr(o); return o.n; }
console.log(mk());` },
  // Before the constant is initialized.
  { id: "class-above", src: `class C { n: number; constructor(n: number) { this.n = n; seal(this); } }
const seal = Object.preventExtensions;
const c = new C(3); console.log(c.n, Object.isExtensible(c));` },
  { id: "tdz-order", src: `const o = { n: 1 };
function go() { fr((console.log("arg"), o)); }
try { go(); } catch (e) { console.log(String(e)); }
const fr = Object.freeze;
go(); console.log(Object.isFrozen(o));` },
  { id: "tdz-destructured", src: `class C { n = 1; constructor() { seal(this); } }
try { new C(); } catch (e) { console.log(String(e)); }
const { seal } = Object;
console.log(Object.isSealed(new C()));` },
  { id: "tdz-default", src: `import "./a.ts";`,
    files: { "a.ts": `import { go } from "./b.ts";\nconst f = Object.freeze;\nexport default f;\ngo("late");\n`,
      "b.ts": `import anyName from "./a.ts";\nexport function go(at: string) { const o = { n: 1 }; try { anyName(o); } catch (e) { console.log(String(e)); } console.log(at, Object.isFrozen(o)); }\ngo("early");\n` } },
  { id: "tdz-default-window", src: `import "./a.ts";`,
    files: { "a.ts": `import { go } from "./b.ts";\nconst f = Object.freeze;\ngo("between");\nexport default f;\ngo("late");\n`,
      "b.ts": `import anyName from "./a.ts";\nexport function go(at: string) { const o = { n: 1 }; try { anyName(o); } catch (e) { console.log(String(e)); } console.log(at, Object.isFrozen(o)); }\n` } },
  { id: "tdz-class-statement", src: `class K { static n = 1; }
function go() { fr(K); }
try { go(); } catch (e) { console.log(String(e)); }
const fr = Object.freeze;
go(); console.log(Object.isFrozen(K));` },
  // The passes that recognize the call.
  { id: "class-facts", src: `class K { static n = 1; } class Q { static n = 1; }
const fr = Object.freeze, isF = Object.isFrozen;
console.log(isF(K), isF(K.prototype)); fr(K); fr(K.prototype); console.log(Object.isFrozen(K), isF(K.prototype), fr(Q) === Q);` },
  // A query over a call's own result is refused, spelled either way.
  { id: "refused-class-nested", src: `class Q { static n = 1; }
const fr = Object.freeze, isF = Object.isFrozen; console.log(isF(fr(Q)));`, refuses: /SC1090/, refusesText: /a class value that could hold a subclass/ },
  { id: "refused-class-nested-direct control", src: `class Q { static n = 1; }
console.log(Object.isFrozen(Object.freeze(Q)));`, refuses: /SC1090/, refusesText: /a class value that could hold a subclass/ },
  { id: "class-facts-write", src: `class K { static n = 1; }
const fr = Object.freeze; fr(K); K.n = 2; console.log(K.n);`, refuses: /SC1090/, refusesText: /assigning the static 'n' of 'K'/ },
  { id: "literal-slot", src: `const fr: <T>(o: T) => T = Object.freeze;
interface Cv { readonly at: number; readonly len?: number }
const c: Cv = fr({ at: 1 }); console.log(c.at, c.len, Object.isFrozen(c));` },
  { id: "literal-slot-accessor", src: `interface Cv { readonly at: number; readonly dt: number }
const fr = Object.freeze; let k = 1;
const mk = (): Cv => fr({ at: 1, get dt() { return k; } });
const c = mk(); k = 5; console.log(c.at, c.dt, Object.isFrozen(c));` },
  { id: "proto-literal", src: `interface P { x: number; get(): number }
const fr = Object.freeze;
const proto = fr({ get(this: P) { return this.x; } });
function make(x: number): P { const p = { x } as P; Object.setPrototypeOf(p, proto); return p; }
console.log(make(4).get());` },
  { id: "over-globalthis", src: `const isF = Object.isFrozen; console.log(isF(globalThis));`, refuses: /SC1090/, refusesText: /Object\.isFrozen over globalThis/ },
  { id: "over-error", src: `const keys = Object.keys; console.log(keys(Error).length);`, refuses: /SC1090/, refusesText: /Object\.keys over the Error constructor/ },
  { id: "js-dynamic-literal", entry: "main.js", src: `const seal = Object.seal;
const o = { a: 1 }; seal(o);
try { o.b = 2; } catch (e) { console.log(String(e)); }
o.a = 3; console.log(o, Object.getOwnPropertyDescriptor(o, "a").configurable);` },
  { id: "js-literal-getter", entry: "main.js", src: `const fr = Object.freeze;
const o = fr({ a: 1, get b() { return 2; } });
try { o.a = 3; } catch (e) { console.log(String(e)); }
console.log(o.a, o.b, o);` },
  { id: "js-frozen-list", src: `import { L, same } from "./lib.js"; console.log(same(L), L.length, L[0]);`,
    files: { "lib.js": `const fr = Object.freeze;\nexport const L = fr([1, 2]);\nexport const same = (x) => x === L;\n`,
      "lib.d.ts": "export declare const L: readonly number[];\nexport declare const same: (x: unknown) => boolean;\n", "package.json": '{"type":"module"}' } },
  { id: "js-frozen-global", src: `import { NEVER, same } from "./lib.js";
console.log(same(NEVER), NEVER.status);`,
    files: { "lib.js": `const fr = Object.freeze;\nexport const NEVER = fr({ status: "aborted" });\nexport const same = (x) => x === NEVER;\n`,
      "lib.d.ts": "export declare const NEVER: { status: string };\nexport declare const same: (x: unknown) => boolean;\n", "package.json": '{"type":"module"}' } },
  { id: "js-declared", src: `import { seal, check } from "./lib.js";
const o = { n: 1 }; seal(o); console.log(Object.isSealed(o), check());`,
    files: { "lib.js": `export const seal = Object.seal;\nexport const check = () => { const o = { a: 1 }; seal(o); return Object.isSealed(o); };\n`,
      "lib.d.ts": "export declare const seal: <T>(o: T) => T;\nexport declare const check: () => boolean;\n", "package.json": '{"type":"module"}' } },
  { id: "keys-any", src: `const keys = Object.keys; const a: any = JSON.parse('{"x":1,"y":2}');
const ks: string[] = keys(a); ks.push("z"); console.log(ks.join());` },
  // JavaScript code that holds such a constant and never runs changes nothing.
  { id: "js-unreached control", entry: "main.js", src: `const o = { a: 1, f() { return this.a; } }; const p = { k: 2 };
function never() { const fr = Object.freeze; fr(o); fr(p); return fr; }
p.k = 5; o.a = 6; console.log(o.f(), JSON.stringify(p), p, typeof never);` },
  { id: "js-after-exit control", entry: "main.js", src: `class K { static n = 1; }
const o = { a: 1 }; K.n = 2; o.a = 3; console.log(K.n, o);
process.exit(0);
const fr = Object.freeze; fr(K); fr(o); console.log(fr);` },
  { id: "js-class", entry: "main.js", src: `class K { static n = 1; }
const fr = Object.freeze; console.log("a"); fr(K);`, fence: { text: /on the class 'K' through a constant of a JavaScript module/, stdout: "a\n" } },
  { id: "js-value", entry: "main.js", src: `const fr = Object.freeze; console.log("a"); console.log(fr.name, fr);`, fence: { text: /unsupported/, stdout: "a\n" } },
  // Any use but a call, and the calls the static has no lowering for.
  ...([
    ["passed", `const f = Object.isFrozen; console.log([{ n: 1 }].map(f).join());`, /as a value through 'f'/],
    ["printed", `const f = Object.seal; console.log(f);`, /as a value through 'f'/],
    ["compared", `const f = Object.isFrozen; console.log(f === Object.isFrozen);`, /as a value through 'f'|part of the standard library/],
    ["typeof", `const f = Object.seal; console.log(typeof f);`, /as a value through 'f'/],
    ["name", `const f = Object.isFrozen; console.log(f.name, f.length);`, /no tsinter lowering/],
    ["in-record", `const f = Object.isFrozen; const r = { f }; console.log(r.f({ n: 1 }));`, /as a value through 'f'|binding form/],
    ["passed-any", `const f = Object.seal; const show = (x: any) => typeof x; console.log(show(f));`, /as a value through 'f'/],
    ["default-passed", `import f from "./lib.ts"; console.log(typeof f);`, /as a value through 'f'/, { "lib.ts": "const g = Object.freeze;\nexport default g;\n" }],
    ["namespace-import", `import * as m from "./lib.ts"; const o = { n: 1 }; m.f(o); console.log(Object.isFrozen(o));`, /as a value/, { "lib.ts": "export const f = Object.freeze;\n" }],
    ["optional-call", `const f = Object.freeze; f?.({ n: 1 });`, /as a value through 'f'/],
    ["dot-call", `const f = Object.freeze; f.call(null, { n: 1 });`, /Function\.prototype\.call/],
    ["spread", `const f = Object.freeze; const a: [{ n: number }] = [{ n: 1 }]; f(...a);`, /Object\.freeze/],
    ["wider-result", `const f: (o: { n: number }) => { n: number } = Object.freeze; const q = f({ n: 1, m: 2 } as { n: number; m: number }); console.log(q.n);`, /declared result type is not the argument's/],
    ["let", `let f = Object.freeze; f({ n: 1 });`, /freeze/],
    ["in-function", `function g() { const f = Object.freeze; f({ n: 1 }); } g();`, /freeze/],
    ["other-static", `const f = Object.getPrototypeOf; console.log(f({}) === Object.prototype);`, /getPrototypeOf/],
  ] as [string, string, RegExp, Record<string, string>?][]).map(([id, src, refusesText, files]): Row => ({ id: `refused-${id}`, src, refuses: /SC\d+/, refusesText, ...(files === undefined ? {} : { files }) })),
];

describe.each(["wasm", "wasm-native"] as const)("%s: a constant naming an Object static", (lane) => {
  test.each(ROWS.map((r) => [r.id, r] as const))("%s", async (_id, row) => {
    await check(row, lane);
  });
});
