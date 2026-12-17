/* GH #307 (SEMANTICS.md S125's GH #307 amendment): an object rest of a class
 * instance copies the fields its subclass adds, where the program could see
 * them missing; where they cannot be carried, such an instance stops by name
 * before the rest. Both wasm lanes, with the narrowing overlay and without;
 * Node the oracle. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const CLASSES = `class B { n = 1; s = "bs"; t = "ts"; }
class D extends B { d = 2; }
const mk = (): B => new D();
`;
const REST = `${CLASSES}const { n, ...r } = mk();
`;

const SIBLINGS = `class B { n = 1; s = "bs"; }
class P extends B { a = 11; b = "x"; }
class Q extends B { b = "y"; a = 12; }
class R extends B { a = "str"; z = [1, 2]; }
class S extends R { override s = "ds"; deep = { k: 1 }; }
const all: B[] = [new B(), new P(), new Q(), new R(), new S()];
`;

/** Stops by name, having printed `stdout`. */
const stops = (id: string, src: string, stdout = "", key = "d", sub = "D"): Row => ({
  id,
  src: `${src}\nexport {};`,
  fence: { text: new RegExp(`an object rest of a 'B' that is a '${sub}' is not supported: Node copies its field '${key}' too when the instance has it, which the rest's type '[^?]*' has no slot for, .* \\[SC1090 at an object rest of a class instance\\]`), stdout },
});
/** Equals Node. */
const runs = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};` });
const ROWS: Row[] = [
  // The surfaces that list or print the rest's keys.
  runs("print", `${REST}console.log(n, r);`),
  runs("print-nested", `${REST}console.log([r]);`),
  runs("template-json", `${REST}console.log(\`\${JSON.stringify(r)}\`);`),
  runs("keys", `${REST}console.log(Object.keys(r));`),
  stops("values", `${REST}console.log(Object.values(r));`),
  stops("entries", `${REST}console.log(Object.entries(r));`),
  runs("for-in", `${REST}for (const k in r) console.log(k);`),
  runs("spread", `${REST}const z = { ...r }; console.log(z);`),
  runs("any", `${REST}const a: any = r; console.log(a.d);`),
  runs("unknown", `${REST}const a: unknown = r; console.log(a);`),
  { id: "copy-print", src: `${REST}const z: { s: string } = r; console.log(z);\nexport {};`, refuses: /SC1090/ },
  runs("copy-optional", `${REST}const z: { s: string; d?: number } = r; console.log(z.d);`),
  runs("copy-copy-optional", `${REST}const z: { s: string } = r; const w: { s: string; d?: number } = z; console.log(w.d);`),
  runs("in", `${REST}console.log("d" in r);`),
  runs("in-elsewhere", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } const v = f(mk()); console.log("d" in v);`),
  runs("rest-of-rest-captured", `${REST}const { s, t, ...q } = r; const f = () => console.log(q); f();`),
  runs("rest-of-rest", `${REST}const { s, ...q } = r; console.log(s, q);`),
  runs("rest-of-rest-emptied", `${REST}const { s, t, ...q } = r; console.log(s, t, q);`),
  runs("rest-of-rest-param", `${REST}const f = ({ s, t, ...q }: { s: string; t: string }) => q; console.log(f(r));`),
  runs("rest-of-rest-assign", `${REST}let s: string, q: { t: string }; ({ s, ...q } = r); console.log(s, q);`),
  runs("rest-of-rest-assign-any", `${REST}let s: string, q: any; ({ s, ...q } = r); console.log(s, q);`),
  runs("rest-of-rest-assign-member", `${REST}let s: string; const h: { q: { t: string } } = { q: { t: "" } }; ({ s, ...h.q } = r); console.log(h.q.t);\nconsole.log(h);`),
  runs("rest-of-copy-emptied", `${CLASSES}const { n, t, ...r } = mk();\nconst z: { s: string } = r; const { s, ...q } = z; console.log(s, q);`),
  stops("rest-of-copy-param", `${REST}const f = ({ s, ...q }: { s: string }) => q; console.log(f(r));`),
  stops("rest-of-copy-array", `${REST}const a: { s: string }[] = [r]; for (const { s, ...q } of a) console.log(q);`),
  stops("rest-of-copy-field", `${REST}const h: { v: { s: string } } = { v: r }; const { v: { s, ...q } } = h; console.log(q);`),
  // The rest's result through other values.
  runs("returned", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } console.log(f(new B())); console.log(f(mk()));`),
  runs("returned-keys", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } console.log(Object.keys(f(new B())).length); console.log(Object.keys(f(mk())));`),
  runs("array-elem", `${REST}const a = [r]; console.log(a[0]);`),
  runs("map-value", `${REST}const m = new Map([["k", r]]); console.log(m);`),
  runs("field", `${REST}class H { v = r; } console.log(JSON.stringify(new H().v));`),
  runs("captured", `${REST}const f = () => console.log(r); f();`),
  runs("passed", `${REST}const f = (x: { s: string; t: string }) => console.log(x); f(r);`),
  // The patterns that make one.
  runs("declaration-all", `${CLASSES}const { ...r } = mk(); console.log(r);`),
  runs("param", `${CLASSES}const f = ({ n, ...r }: B) => console.log(n, r); f(new B()); f(mk());`),
  runs("param-default", `${CLASSES}const f = ({ n, ...r }: B = mk()) => console.log(n, r); f(new B()); f();`),
  runs("method-param", `${CLASSES}class U { m({ n, ...r }: B) { console.log(r); } } new U().m(new B()); new U().m(mk());`),
  runs("for-of", `${CLASSES}for (const { n, ...r } of [new B(), mk()]) console.log(r);`),
  runs("nested-object", `${CLASSES}const { b: { n, ...r } } = { b: mk() }; console.log(r);`),
  runs("nested-array", `${CLASSES}const [{ n, ...r }] = [mk()]; console.log(r);`),
  runs("callback", `${CLASSES}[new B(), mk()].forEach(({ n, ...r }) => console.log(r));`),
  runs("assign", `${CLASSES}let n: number, r: { s: string; t: string }; ({ n, ...r } = mk()); console.log(n, r);`),
  runs("assign-member", `${CLASSES}let n: number; const h: { r: { s: string; t: string } } = { r: { s: "", t: "" } }; ({ n, ...h.r } = mk()); console.log(h.r);`),
  runs("rename-default", `${CLASSES}const { n: m = 3, ...r } = mk(); console.log(m, r);`),
  runs("generic-fn", `${CLASSES}function f<T extends B>(x: T) { const { n, ...r } = x as B; console.log(r); } f(new B()); f(mk());`),
  runs("generator", `${CLASSES}function* f(b: B) { const { n, ...r } = b; yield 1; console.log(r); } for (const x of f(new B())) console.log(x); for (const x of f(mk())) console.log(x);`),
  runs("async", `${CLASSES}async function f(b: B) { await 0; const { n, ...r } = b; console.log(r); } f(new B()).then(() => f(mk()));`),
  runs("finally", `${CLASSES}function f(b: B) { try { return 5; } finally { const { n, ...r } = b; console.log(r); } } f(new B()); f(mk());`),
  runs("uncatchable", `${CLASSES}function f(b: B) { try { const { n, ...r } = b; console.log(r); } catch { console.log("caught"); } } f(new B()); f(mk());`),
  runs("source-effects-first", `${CLASSES}const g = (): B => { console.log("made"); return mk(); }; const { n, ...r } = g(); console.log(r);`),
  // The classes: which subclass widens, and by what.
  runs("grandchild", `${CLASSES}class E extends B { m() { return 1; } } class F extends E { f = 3; } const { n, ...r } = ((): B => new F())(); console.log(r);`),
  runs("sub-of-sub", `${CLASSES}class E extends D { e = 3; } const { n, ...r } = ((): B => new E())(); console.log(r);`),
  runs("second-sub", `${CLASSES}class E extends B { e = 3; } const f = (b: B) => { const { n, ...r } = b; console.log(r); }; f(new B()); f(new E());`),
  runs("declared-later", `const mk = (): B => new D(); class B { n = 1; s = "bs"; } class D extends B { d = 2; } const { n, ...r } = mk(); console.log(r);`),
  runs("optional-field", `class B { n = 1; s = "bs"; } class D extends B { d?: number; } const { n, ...r } = ((): B => new D())(); console.log(r);`),
  runs("private-keyword", `class B { n = 1; s = "bs"; } class D extends B { private d = 2; get() { return this.d; } } const { n, ...r } = ((): B => new D())(); console.log(r);`),
  runs("ctor-param", `class B { n = 1; s = "bs"; } class D extends B { constructor(public d: number) { super(); } } const { n, ...r } = ((): B => new D(2))(); console.log(r);`),
  runs("abstract", `abstract class B { n = 1; s = "bs"; } class D extends B { d = 2; } const f = (b: B) => { const { n, ...r } = b; console.log(r); }; f(new D());`),
  runs("generic-class", `class B<T> { n = 1; constructor(public s: T) {} } class D extends B<string> { d = 2; } function f(b: B<string>) { const { n, ...r } = b; console.log(r); } f(new B("a")); f(new D("x"));`),
  runs("mixin", `${CLASSES}type Ctor<T> = new (...a: any[]) => T; function M<T extends Ctor<B>>(C: T) { return class extends C { m = 9; }; } const X = M(B); const { n, ...r } = ((): B => new X())(); console.log(r);`),
  stops("declare-assigned", `${CLASSES}class E extends B { declare e: number; constructor() { super(); this.e = 3; } } const { n, ...r } = ((): B => new E())(); console.log(r);`, "", "e", "E"),
  { id: "emptied-by-base", src: "class B { n = 1; } class D extends B { d = 2; } const mk = (): B => new D(); const { n, ...r } = mk(); console.log(r);\nexport {};", refuses: /SC1031/ },

  // Siblings: one slot for a key of two types, each record its own key order.
  runs("siblings", `${SIBLINGS}for (const b of all) { const { n, ...r } = b; console.log(r, JSON.stringify(r), Object.keys(r), "a" in r, "zz" in r); for (const k in r) console.log(k); }`),
  runs("siblings-any", `${SIBLINGS}for (const b of all) { const { n, ...r } = b; const x: any = r; console.log(x.a, x.b, x["z"], Object.keys(x), { ...x }); for (const k in x) console.log(k, x[k]); }`),
  runs("siblings-function", `${SIBLINGS}function f(b: B): { s: string } { const { n, ...r } = b; return r; } for (const b of all) console.log(f(b)); console.log(all.map(f));`),
  runs("siblings-composite", `class B { n = 1; s = "bs"; } class P extends B { a = 1; } class Q extends B { a = [1]; } class R extends Q { override a = [2]; z = { k: 1 }; } for (const b of [new B(), new P(), new Q(), new R()] as B[]) { const { n, ...r } = b; console.log(r); }`),
  runs("field-kinds", `class B { n = 1; s = "bs"; } class D extends B { f!: number; private p = 1; protected q = 2; readonly r = 3; u: number | undefined = undefined; e: string | null = null; m = new Map([[1, "a"]]); t = new Set([1]); g = 3n; get h() { return 5; } k() { return 6; } static w = 7; #x = 8; y() { return this.#x; } } const { n, ...r } = ((): B => new D())(); console.log(r, Object.keys(r));`),
  // The rest is lowered before the class, or its instance, is known.
  runs("later-classes", `class B { n = 1; s = "bs"; } function f(b: B): void { const { n, ...r } = b; console.log(r); } class G<T> extends B { t: T; constructor(t: T) { super(); this.t = t; } } class P extends B { constructor(public pp: number, private qq = "q") { super(); } body = 1; } const mk = <T>(x: T): B => new G<T>(x); f(new B()); f(mk([1])); f(new G("q")); f(new G(3)); f(new P(4));`),
  runs("anonymous", `class B { n = 1; s = "bs"; } const A = class extends B { x = 5; }; const { n, ...r } = ((): B => new A())(); console.log(r);`),
  // Where the record goes: copies that could show a key carry it.
  runs("spreads", `${SIBLINGS}const z = { z: 1 }; for (const b of [new B(), new P(), new Q()] as B[]) for (const c of [new B(), new P()] as B[]) { const { n, ...r } = b; const { n: m, ...q } = c; console.log({ ...r, ...q }, { ...r, a: "mine" }, { ...q, i: m }, { ...r, m() { return 1; } }.m()); }`),
  runs("spreads-beside-declared", `class B { n = 1; s = "bs"; } class P extends B { a = 11; b = "x"; } class Q extends B { b = "y"; a = 12; } const base: { a?: number; w: number } = { a: 5, w: 1 }; for (const b of [new B(), new P(), new Q()] as B[]) { const { n, ...r } = b; const over = { ...base, ...r }; const under = { ...r, ...base }; console.log(over, under, { ...base, ...r }); }`),
  runs("holders", `${SIBLINGS}class H<T> { constructor(public v: T) {} } for (const b of all) { const { n, ...r } = b; const h = new H(r); const m = new Map([["k", r]]); const t: [{ s: string }, number] = [r, 1]; console.log(h, { ...h.v }, m, t, [r, r].filter((x) => x.s !== "")); }`),
  runs("awaited", `${REST}(async () => { const v = await Promise.resolve(r); console.log(v, { ...v }); })();`),
  runs("spread-method-keys", `${REST}const o = { ...r, m() { return 1; } }; console.log(Object.keys(o));`),
  runs("spread-context", `${REST}const f = (x: { s: string; t: string; o?: boolean }) => { console.log(x); return { ...x, o: true }; }; console.log(f({ ...r, o: false }));`),
  runs("copies", `${REST}const w: { s: string; t: string; d?: number; k?: number } = r; const { d, ...q } = w; console.log(d, q, w); w.k = 4; console.log(Object.keys(w));`),
  runs("union", `${CLASSES}type T = { s: string; t: string }; const f = (x: T | string | null) => { if (x !== null && typeof x === "object") { const { ...q } = x; console.log(x, q, { ...x }); } else console.log(x); }; const { n, ...r } = mk(); f(r); f("p"); f(null);`),
  runs("union-records", `${REST}type U = { s: string; t: string } | { q: number }; const f = (x: U) => { if ("s" in x) console.log(x, "d" in x); else console.log(x.q); }; f(r); f({ q: 1 });`),
  runs("assign-onto", `${REST}const o: { s: string; t: string } = { s: "old", t: "old" }; Object.assign(o, r); console.log(o);`),
  runs("beside-literals", `${REST}const a = [r, { s: "x", t: "y" }]; console.log(a); const j = JSON.parse('{"s":"q","t":"u","d":"no"}') as typeof r; console.log(j.s); console.log([r].concat(a));`),
  // The slot is no part of the type: a dynamic value is not checked against it.
  runs("dynamic-values", `${REST}console.log(r); type T = { s: string; t: string }; const f = (x: T) => x.s; const g = (x: T | { k: number }) => ("k" in x ? x.k : x.s); const h = (x: (T | null)[]) => x[0]!.s; const text = '{"s":"q","t":"u","d":"no"}'; console.log(f(JSON.parse(text)), g(JSON.parse(text)), h(JSON.parse("[" + text + "]")));`),
  runs("writes", `${REST}r.s = "w"; const x: any = r; x.d = 9; console.log(r, r === x); Object.freeze(r); console.log(r);`),
  runs("evaluated-once", `${CLASSES}const log: string[] = []; class C { b = mk(); get v(): B { log.push("get"); return this.b; } m() { const { n, ...r } = this.v; return r; } } console.log(new C().m(), log);`),
  runs("for-of-assign", `${CLASSES}let n: number, r: { s: string; t: string }; for ({ n, ...r } of [new B(), mk()]) console.log(n, r);`),
  // Where a key has no slot that could hold it.
  stops("slot-dynamic", `class B { n = 1; s = "bs"; } class D extends B { a = 1; } class E extends B { a: unknown = 4; } for (const b of [new B(), new D(), new E()] as B[]) { const { n, ...r } = b; console.log(r); }`, "{ s: 'bs' }\n{ s: 'bs', a: 1 }\n", "a", "E"),
  stops("slot-composites", `class B { n = 1; s = "bs"; } class D extends B { a = [1]; } class E extends B { a = { k: 1 }; } for (const b of [new B(), new D(), new E()] as B[]) { const { n, ...r } = b; console.log(r); }`, "{ s: 'bs' }\n{ s: 'bs', a: [ 1 ] }\n", "a", "E"),
  stops("declare-below", `${CLASSES}class E extends D { declare e: number; } const f = (b: B) => { const { n, ...r } = b; console.log(r); }; f(new E());`, "", "d", "E"),
  stops("index-signature", `${REST}const o: Record<string, string | number> = r; console.log(o);`),
  stops("assign-fresh", `${REST}console.log(Object.assign({}, r));`),
  stops("structured-clone", `${REST}console.log(structuredClone(r));`),
  stops("keyed", `${REST}for (const k in r) console.log(r[k as keyof typeof r]);`),
  stops("spread-unordered", `${REST}const first = { d: 5, w: 1 }; const o = { ...first, ...r }; console.log(o);`),
  stops("spread-other-type", `${REST}const first = { d: "first" }; const o = { ...first, ...r }; console.log(o);`),
  stops("spread-optional-record", `${CLASSES}const f = (u: { s: string; t: string } | undefined, b: B) => { const { n, ...q } = b; console.log({ ...q, ...u }); }; const { n, ...r } = mk(); f(r, new B());`),
  stops("copy-other-type", `${REST}const w: { s: string; d?: string } = r; console.log(w.d);`),
  // The guard runs first, and nothing after it: no catch sees it.
  stops("stop-uncatchable", `${CLASSES}function f(b: B) { try { const { n, ...r } = b; console.log(Object.values(r)); } catch { console.log("caught"); } } f(new B()); f(mk());`, "[ 'bs', 'ts' ]\n"),
  stops("stop-effects-first", `${CLASSES}const g = (): B => { console.log("made"); return mk(); }; const { n, ...r } = g(); console.log(Object.values(r));`, "made\n"),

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
  // Exact: an instance whose rest only gives up the fields it has.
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

  // The judgement takes these for uses that could tell.
  runs("indexOf", `${REST}console.log([r].indexOf(r));`),
  runs("promise", `${REST}(async () => { const v = await Promise.resolve(r); console.log(v.s); })();`),
  runs("spread-read", `${REST}const q = { ...r, z: 1 }; console.log(q.z);`),
  runs("rest-any-unused", `${REST}let s: string, q: any; ({ s, ...q } = r); console.log(s);`),
  runs("let-reassigned", `${CLASSES}let { n, ...r } = mk(); r = { s: "x", t: "y" }; console.log(r);`),
  stops("C-declare-unassigned", `${CLASSES}class E extends B { declare e: number; } const { n, ...r } = ((): B => new E())(); console.log(r);`, "", "e", "E"),
  runs("same-type", `${CLASSES}function f(b: B) { const { n, ...r } = b; return r; } console.log(f(mk()).s); const o = { s: "q", t: "t" }; console.log(o);`),
];

describe("wasm: object rest of a class instance (GH #307)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  }, 120_000);
});

describe("wasm, overlay on: object rest of a class instance (GH #307)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check({ ...row, narrowingOverlay: true }, "wasm");
  }, 120_000);
});

describe("wasm-native: object rest of a class instance (GH #307)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
