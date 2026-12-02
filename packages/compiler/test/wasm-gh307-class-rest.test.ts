/* GH #307 (SEMANTICS.md S125's GH #307 amendment): an object rest of a class
 * instance is a record of the static class's fields. An instance of a
 * subclass that adds one equals Node, or stops by name before the rest where
 * the program could see the missing key. Both wasm lanes, Node the oracle. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const CLASSES = `class B { n = 1; s = "bs"; t = "ts"; }
class D extends B { d = 2; }
const mk = (): B => new D();
`;
const REST = `${CLASSES}const { n, ...r } = mk();
`;

/** Stops by name, having printed `stdout`. */
const stops = (id: string, src: string, stdout = "", key = "d", sub = "D"): Row => ({
  id,
  src: `${src}\nexport {};`,
  fence: { text: new RegExp(`an object rest of a 'B' that is a '${sub}' is not supported: Node copies its field '${key}' too when the instance has it, .* \\[SC1090 at an object rest of a class instance\\]`), stdout },
});
/** Equals Node. */
const runs = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};` });
const FRONT = `{ s: 'bs', t: 'ts' }\n`;

const ROWS: Row[] = [
  // The surfaces that list or print the rest's keys.
  stops("print", `${REST}console.log(n, r);`),
  stops("print-nested", `${REST}console.log([r]);`),
  stops("template-json", `${REST}console.log(\`\${JSON.stringify(r)}\`);`),
  stops("keys", `${REST}console.log(Object.keys(r));`),
  stops("values", `${REST}console.log(Object.values(r));`),
  stops("entries", `${REST}console.log(Object.entries(r));`),
  stops("for-in", `${REST}for (const k in r) console.log(k);`),
  stops("spread", `${REST}const z = { ...r }; console.log(z);`),
  stops("any", `${REST}const a: any = r; console.log(a.d);`),
  stops("unknown", `${REST}const a: unknown = r; console.log(a);`),
  { id: "copy-print", src: `${REST}const z: { s: string } = r; console.log(z);\nexport {};`, refuses: /SC1090/ },
  stops("copy-optional", `${REST}const z: { s: string; d?: number } = r; console.log(z.d);`),
  stops("copy-copy-optional", `${REST}const z: { s: string } = r; const w: { s: string; d?: number } = z; console.log(w.d);`),
  stops("in", `${REST}console.log("d" in r);`),
  stops("in-elsewhere", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } const v = f(mk()); console.log("d" in v);`),
  stops("rest-of-rest-captured", `${REST}const { s, t, ...q } = r; const f = () => console.log(q); f();`),
  stops("rest-of-rest", `${REST}const { s, ...q } = r; console.log(s, q);`),
  stops("rest-of-rest-emptied", `${REST}const { s, t, ...q } = r; console.log(s, t, q);`),
  stops("rest-of-rest-param", `${REST}const f = ({ s, t, ...q }: { s: string; t: string }) => q; console.log(f(r));`),
  stops("rest-of-rest-assign", `${REST}let s: string, q: { t: string }; ({ s, ...q } = r); console.log(s, q);`),
  stops("rest-of-rest-assign-any", `${REST}let s: string, q: any; ({ s, ...q } = r); console.log(s, q);`),
  stops("rest-of-rest-assign-member", `${REST}let s: string; const h: { q: { t: string } } = { q: { t: "" } }; ({ s, ...h.q } = r); console.log(h.q.t);\nconsole.log(h);`),
  stops("rest-of-copy-emptied", `${CLASSES}const { n, t, ...r } = mk();\nconst z: { s: string } = r; const { s, ...q } = z; console.log(s, q);`),
  stops("rest-of-copy-param", `${REST}const f = ({ s, ...q }: { s: string }) => q; console.log(f(r));`),
  stops("rest-of-copy-array", `${REST}const a: { s: string }[] = [r]; for (const { s, ...q } of a) console.log(q);`),
  stops("rest-of-copy-field", `${REST}const h: { v: { s: string } } = { v: r }; const { v: { s, ...q } } = h; console.log(q);`),
  // The rest's result through other values.
  stops("returned", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } console.log(f(new B())); console.log(f(mk()));`, FRONT),
  stops("returned-keys", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } console.log(Object.keys(f(new B())).length); console.log(Object.keys(f(mk())));`, "2\n"),
  stops("array-elem", `${REST}const a = [r]; console.log(a[0]);`),
  stops("map-value", `${REST}const m = new Map([["k", r]]); console.log(m);`),
  stops("field", `${REST}class H { v = r; } console.log(JSON.stringify(new H().v));`),
  stops("captured", `${REST}const f = () => console.log(r); f();`),
  stops("passed", `${REST}const f = (x: { s: string; t: string }) => console.log(x); f(r);`),
  // The patterns that make one.
  stops("declaration-all", `${CLASSES}const { ...r } = mk(); console.log(r);`),
  stops("param", `${CLASSES}const f = ({ n, ...r }: B) => console.log(n, r); f(new B()); f(mk());`, `1 ${FRONT}`),
  stops("param-default", `${CLASSES}const f = ({ n, ...r }: B = mk()) => console.log(n, r); f(new B()); f();`, `1 ${FRONT}`),
  stops("method-param", `${CLASSES}class U { m({ n, ...r }: B) { console.log(r); } } new U().m(new B()); new U().m(mk());`, FRONT),
  stops("for-of", `${CLASSES}for (const { n, ...r } of [new B(), mk()]) console.log(r);`, FRONT),
  stops("nested-object", `${CLASSES}const { b: { n, ...r } } = { b: mk() }; console.log(r);`),
  stops("nested-array", `${CLASSES}const [{ n, ...r }] = [mk()]; console.log(r);`),
  stops("callback", `${CLASSES}[new B(), mk()].forEach(({ n, ...r }) => console.log(r));`, FRONT),
  stops("assign", `${CLASSES}let n: number, r: { s: string; t: string }; ({ n, ...r } = mk()); console.log(n, r);`),
  stops("assign-member", `${CLASSES}let n: number; const h: { r: { s: string; t: string } } = { r: { s: "", t: "" } }; ({ n, ...h.r } = mk()); console.log(h.r);`),
  stops("rename-default", `${CLASSES}const { n: m = 3, ...r } = mk(); console.log(m, r);`),
  stops("generic-fn", `${CLASSES}function f<T extends B>(x: T) { const { n, ...r } = x as B; console.log(r); } f(new B()); f(mk());`, FRONT),
  stops("generator", `${CLASSES}function* f(b: B) { const { n, ...r } = b; yield 1; console.log(r); } for (const x of f(new B())) console.log(x); for (const x of f(mk())) console.log(x);`, `1\n${FRONT}`),
  stops("async", `${CLASSES}async function f(b: B) { await 0; const { n, ...r } = b; console.log(r); } f(new B()).then(() => f(mk()));`, FRONT),
  stops("finally", `${CLASSES}function f(b: B) { try { return 5; } finally { const { n, ...r } = b; console.log(r); } } f(new B()); f(mk());`, FRONT),
  // The guard runs first, and nothing after it: no catch sees it.
  stops("uncatchable", `${CLASSES}function f(b: B) { try { const { n, ...r } = b; console.log(r); } catch { console.log("caught"); } } f(new B()); f(mk());`, FRONT),
  stops("source-effects-first", `${CLASSES}const g = (): B => { console.log("made"); return mk(); }; const { n, ...r } = g(); console.log(r);`, "made\n"),
  // The classes: which subclass widens, and by what.
  stops("grandchild", `${CLASSES}class E extends B { m() { return 1; } } class F extends E { f = 3; } const { n, ...r } = ((): B => new F())(); console.log(r);`, "", "f", "F"),
  stops("sub-of-sub", `${CLASSES}class E extends D { e = 3; } const { n, ...r } = ((): B => new E())(); console.log(r);`),
  stops("second-sub", `${CLASSES}class E extends B { e = 3; } const f = (b: B) => { const { n, ...r } = b; console.log(r); }; f(new B()); f(new E());`, FRONT, "e", "E"),
  stops("declared-later", `const mk = (): B => new D(); class B { n = 1; s = "bs"; } class D extends B { d = 2; } const { n, ...r } = mk(); console.log(r);`),
  stops("optional-field", `class B { n = 1; s = "bs"; } class D extends B { d?: number; } const { n, ...r } = ((): B => new D())(); console.log(r);`),
  stops("private-keyword", `class B { n = 1; s = "bs"; } class D extends B { private d = 2; get() { return this.d; } } const { n, ...r } = ((): B => new D())(); console.log(r);`),
  stops("ctor-param", `class B { n = 1; s = "bs"; } class D extends B { constructor(public d: number) { super(); } } const { n, ...r } = ((): B => new D(2))(); console.log(r);`),
  stops("abstract", `abstract class B { n = 1; s = "bs"; } class D extends B { d = 2; } const f = (b: B) => { const { n, ...r } = b; console.log(r); }; f(new D());`),
  stops("generic-class", `class B<T> { n = 1; constructor(public s: T) {} } class D extends B<string> { d = 2; } function f(b: B<string>) { const { n, ...r } = b; console.log(r); } f(new B("a")); f(new D("x"));`, `{ s: 'a' }\n`),
  {
    id: "mixin",
    src: `${CLASSES}type Ctor<T> = new (...a: any[]) => T; function M<T extends Ctor<B>>(C: T) { return class extends C { m = 9; }; } const X = M(B); const { n, ...r } = ((): B => new X())(); console.log(r);\nexport {};`,
    fence: { text: /an object rest of a 'B' that is an instance of an anonymous class extending '\w+' is not supported: Node copies its field 'm' too/, stdout: "" },
  },
  stops("declare-assigned", `${CLASSES}class E extends B { declare e: number; constructor() { super(); this.e = 3; } } const { n, ...r } = ((): B => new E())(); console.log(r);`, "", "e", "E"),
  { id: "emptied-by-base", src: "class B { n = 1; } class D extends B { d = 2; } const mk = (): B => new D(); const { n, ...r } = mk(); console.log(r);\nexport {};", refuses: /SC1031/ },

  // Exact: the instance owns no more than the static class.
  runs("R-base", `${CLASSES}const f = (b: B) => { const { n, ...r } = b; console.log(n, r, JSON.stringify(r), Object.keys(r), { ...r }); }; f(new B()); f(new B());`),
  runs("R-unwidened", `class B { n = 1; s = "bs"; } class D extends B { m() { return 1; } get g() { return 2; } } const { n, ...r } = ((): B => new D())(); console.log(r);`),
  runs("R-hash-private", `class B { n = 1; s = "bs"; } class D extends B { #d = 2; get() { return this.#d; } } const { n, ...r } = ((): B => new D())(); console.log(r);`),
  runs("R-redeclared", `class B { n = 1; s = "bs"; } class D extends B { override s = "ds"; } const { n, ...r } = ((): B => new D())(); console.log(r);`),
  runs("R-consumed", `class B { n = 1; s = "bs"; } class D extends B { override n = 2; } const { n, ...r } = ((): B => new D())(); console.log(n, r);`),
  { id: "consumed-abstract", src: `abstract class B { n = 1; s = "bs"; abstract d: number; } class D extends B { d = 2; } const f = (b: B) => { const { d, ...r } = b; console.log(d, r); }; f(new D());\nexport {};`, refuses: /SC1031/ },
  runs("R-sibling", `${CLASSES}class Z extends B { m() { return 1; } } const f = (b: B) => { const { n, ...r } = b; console.log(r); }; f(new Z()); f(new B());`),
  runs("R-unrelated-class", `${CLASSES}class Q { n = 1; s = "q"; x = 1; } const f = (b: B) => { const { n, ...r } = b; console.log(r); }; f(new B()); console.log(new Q().x);`),
  // Exact: the static type has the subclass's field.
  runs("R-exact", `${CLASSES}const { n, ...r } = new D(); console.log(r);`),
  runs("R-instanceof", `${CLASSES}const f = (b: B) => { if (b instanceof D) { const { n, ...r } = b; console.log(r); } else { const { n, ...r } = b; console.log(r); } }; f(new B()); f(mk());`),
  runs("R-instanceof-consumed", `${CLASSES}const f = (b: B) => { if (b instanceof D) { const { d, ...r } = b; console.log(d, r); } }; f(mk());`),
  runs("R-any-source", `${CLASSES}const a: any = mk(); const { n, ...r } = a; console.log(n, r);`),
  // Exact: a widened instance whose rest only gives up the fields it has.
  runs("R-read", `${REST}console.log(n, r.s, r.t.length);`),
  runs("R-read-beside-print", `${REST}console.log(r.s); const o = { s: "x", t: "y" }; console.log(o);`),
  runs("R-unused", `${REST}console.log(n);`),
  runs("R-write", `${REST}r.s = "w"; console.log(r.s);`),
  runs("R-passed", `${REST}const f = (x: { s: string }) => x.s; console.log(f(r));`),
  runs("R-stored", `${REST}const h = { v: r }; console.log(h.v.s);`),
  runs("R-array", `${REST}const a = [r]; console.log(a[0]!.s, a.length);`),
  runs("R-identity", `${REST}const q = r; console.log(q === r);`),
  runs("R-captured", `${REST}const f = () => r.s; console.log(f());`),
  runs("R-destructured", `${REST}const { s } = r; console.log(s);`),
  runs("R-rest-of-rest-unused", `${REST}const { s, t, ...q } = r; console.log(s, t);`),
  runs("R-rest-of-rest-assign-unused", `${REST}let s: string, q: { t: string }; ({ s, ...q } = r); console.log(s);`),
  runs("R-returned-read", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } console.log(f(mk()).s);`),
  runs("R-copy-read", `${REST}const z: { s: string } = r; console.log(z.s);`),

  // The judgement's cost: no run could tell, and it stops.
  stops("C-indexOf", `${REST}console.log([r].indexOf(r));`),
  stops("C-promise", `${REST}(async () => { const v = await Promise.resolve(r); console.log(v.s); })();`),
  stops("C-spread-read", `${REST}const q = { ...r, z: 1 }; console.log(q.z);`),
  stops("C-rest-any-unused", `${REST}let s: string, q: any; ({ s, ...q } = r); console.log(s);`),
  stops("C-let-reassigned", `${CLASSES}let { n, ...r } = mk(); r = { s: "x", t: "y" }; console.log(r);`),
  stops("C-declare-unassigned", `${CLASSES}class E extends B { declare e: number; } const { n, ...r } = ((): B => new E())(); console.log(r);`, "", "e", "E"),
  stops("C-same-type", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } console.log(f(mk()).s); const o = { s: "q", t: "t" }; console.log(o);`),
];

describe("wasm: object rest of a class instance (GH #307)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  }, 120_000);
});

describe("wasm-native: object rest of a class instance (GH #307)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
