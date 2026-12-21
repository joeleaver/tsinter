/* GH #307 (SEMANTICS.md S125's GH #307 amendment): an object rest of a class
 * instance copies the fields its subclass adds, where the program could see
 * them missing; where they cannot be carried, such an instance stops by name
 * before the rest. Both wasm lanes, with the narrowing overlay and without;
 * Node the oracle. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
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
/** Stops by name at a rest of an instance whose constructor has not finished. */
const unbuilt = (id: string, src: string, stdout: string, key: string): Row => ({
  id,
  src: `${src}\nexport {};`,
  fence: { text: new RegExp(`an object rest of a 'B' whose construction as a 'D' has not finished is not supported: whether it has the field '${key}', which Node then copies too, is not known before the constructor of each of its classes has given it that class's own fields .* \\[SC1090 at an object rest of a class instance\\]`), stdout },
});
/** Equals Node. */
const runs = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};` });
const PLAIN = `${CLASSES.replace(' t = "ts";', "")}const f = (b: B) => { const { n, ...r } = b; return r; }; console.log(f(mk()));
const l = { s: "l", d: 3 };
`;
const IX = `${PLAIN.split("console.log")[0]}const r0 = f(new B()), r = f(mk());
`;
const SEES = 'console.log(q, Object.keys(q), JSON.stringify(q), "d" in q);';
const SHOW = "show() { const { n, ...r } = this as B; console.log(r); return 5; }";
const UNDEF = `class B { n = 1; s = "bs"; }
class D extends B { d: number | undefined = undefined; }
const f = (b: B): { s: string; d?: number | undefined } => { const { n, ...r } = b; return r; };
const r1 = f(new B()), r2 = f(new D());
`;
/** A rest that is printed, in a program whose `log` takes another of the same type. */
const GEN = "const gen = (b: B) => { const { n, ...r } = b; return r; };";
const BODY = (see: string): string => `class B { n: number; s: string; constructor() { this.n = 1; this.s = "bs"; this.log(); } log() { const { n, ...r } = this as B; console.log("log", ${see}); } }`;
const LOG = 'log() { const { n, ...r } = this as B; console.log("log", r.s); }';
const ROWS: Row[] = [
  // A rest no missing key could be seen in is exact as it is, whatever the
  // other rests of its type need: nothing is asked about its instance.
  runs("beside-read", `${BODY("r.s")}\nclass D extends B { d = 2; }\n${GEN} console.log(gen(new B())); console.log(new D().n); console.log(gen(new D()));`),
  runs("beside-unused", `${BODY("n")}\nclass D extends B { d = 2; }\n${GEN} console.log(gen(new B())); console.log(new D().n); console.log(gen(new D()));`),
  runs("beside-unassigned", `class B { n = 1; s = "bs"; ${LOG} }\nclass D extends B { d: number; constructor(d: number) { super(); this.log(); this.d = d; } }\n${GEN} console.log(gen(new B())); console.log(new D(3).n); console.log(gen(new D(4)));`),
  runs("beside-leaked", `let last: B | null = null;\nclass B { n = 1; s = "bs"; constructor() { last = this; } ${LOG} }\nconst boom = (): number => { throw new Error("no"); };\nclass D extends B { d = boom(); }\n${GEN} console.log(gen(new B())); try { new D(); } catch { console.log("caught"); } last!.log();`),
  runs("beside-base-only", `${BODY("r.s")}\nclass D extends B { d = 2; }\n${GEN} const mk = (t: boolean): B => (t ? new D() : new B()); console.log(gen(mk(false))); mk(false).log();`),
  // (A frozen class's field stores are guarded: how far it is built is not recorded.)
  runs("beside-frozen", `class B { n = 1; s = "bs"; ${LOG} }\nclass D extends B { d = 2; constructor() { super(); Object.freeze(this); } }\n${GEN} console.log(gen(new B())); new D().log();`),
  stops("beside-frozen-stop", `class B { n = 1; s = "bs"; ${LOG} }\nclass D extends B { d = 2; constructor() { super(); Object.freeze(this); } }\n${GEN} console.log(gen(new B())); new D().log(); console.log(gen(new D()));`, "{ s: 'bs' }\nlog bs\n"),
  // One key of the rest could be seen missing, and the other not.
  runs("beside-other-key", `class B { n = 1; s = "bs"; show() { const { n, ...r } = this as B; const w: { s: string; d?: number } = r; console.log(w.d); return 5; } }\nclass D extends B { d = 2; }\nclass E extends D { e = this.show(); }\n${GEN.replace("n, ...r", "s, ...r")} new D().show(); new E().show(); console.log(gen(new E()));`),
  // A pass with slots is dropped when a JavaScript statement of it would stop
  // at run time that does not without them, or when the slots keep growing.
  { id: "round-js-stop", entry: "main.js", src: `class B { constructor() { this.n = 1; this.s = "bs"; } }\nclass D extends B { constructor() { super(); this.d = 2; } }\n/** @param {B} b */\nfunction gen(b) { const { n, ...r } = b; return r; }\nconsole.log(gen(new B())); console.log(structuredClone(gen(new B())));\nexport {};` },
  { id: "round-js", entry: "main.js", src: `class B { constructor() { this.n = 1; this.s = "bs"; } }\nclass D extends B { constructor() { super(); this.d = 2; } }\n/** @param {B} b */\nfunction gen(b) { const { n, ...r } = b; return r; }\nconsole.log(gen(new D()).d); console.log(gen(new B()));\nexport {};` },
  stops("round-cap", `class B { n = 1; s = "bs"; }\nclass D extends B { d = 2; }\nconst f = (b: B) => { const { n, ...r } = b; const a0 = { ...r, k0: 0 };\n${Array.from({ length: 13 }, (_, i) => `const a${i + 1} = { ...a${i}, k${i + 1}: 0 };`).join("\n")}\nconsole.log(Object.keys(a13).length); };\nf(new B()); f(new D());`, "15\n"),
  // The rest's type is also a generator's result record, which the compiler
  // makes itself with two fields: a pass that gives it a third does not validate.
  { id: "round-generator", src: `class B { n = 1; value: number | undefined = 1; done = false; }\nclass D extends B { d = 2; }\nconst gen = (b: B) => { const { n, ...r } = b; return r; };\nconsole.log(gen(new B())); console.log(new D().d);\nfunction* g() { yield 1; yield 2; }\nfor (const x of g()) console.log(x);\nconsole.log([...g()]);\nexport {};` },
  { id: "round-generator-next", src: `class B { n = 1; value: number | undefined = 1; done = false; }\nclass D extends B { d = 2; }\nconst gen = (b: B) => { const { n, ...r } = b; return r; };\nconsole.log(gen(new B()));\nconsole.log(new D().d);\nfunction* g(): Generator<number, void, unknown> { yield 1; }\nconst it = g();\nconsole.log(it.next().value);\nexport {};` },
  // A `declare` field of the static class prints though nothing gave it to
  // the instance (an older bug): no rest of the class carries a key.
  stops("static-declare", `class B { n = 1; s = "bs"; declare d: number; }\nclass D extends B { override d = 2; e = 3; }\nconst g = (b: B) => { const { n, ...r } = b; console.log(r); };\ng(new D()); g(new B());`, "", "e"),
  stops("static-declare-taken", `class B { n = 1; s = "bs"; declare d: number; }\nclass D extends B { override d = 2; e = 3; }\nconst f = (b: B) => { const { n, d, ...r } = b; console.log(d, r); };\nf(new D()); f(new B());`, "", "e"),
  // The same value, taken on to where the key shows, is copied whole.
  runs("beside-passed-on", `${CLASSES}${GEN} console.log(gen(mk())); const { n, ...r } = mk(); const z = { ...r, d: 5 }; console.log(z); const w: { s: string; d?: number } = r; console.log(w.d); let s: string, t: string, q: {}; ({ s, t, ...q } = r); console.log(q);`),
  // A plain record of the rest's shape: a key its own pattern takes is gone,
  // though the shape has a slot for it.
  runs("plain-decl", `${PLAIN}const { d, ...q } = l; ${SEES}`),
  runs("plain-unwidened", `${CLASSES.replace(' t = "ts";', "")}const f = (b: B) => { const { n, ...r } = b; return r; }; console.log(f(new B()));\nconst l = { s: "l", d: 3 }; const { d, ...q } = l; ${SEES}`),
  runs("plain-assign", `${PLAIN}let d: number, q: { s: string }; ({ d, ...q } = l); ${SEES}`),
  runs("plain-assign-undefined", `${PLAIN}const o: { s: string; d?: number | undefined } = { s: "l", d: undefined }; let d: number | undefined, q: { s: string }; ({ d, ...q } = o); console.log(o); ${SEES}`),
  runs("plain-param", `${PLAIN}const g = ({ d, ...q }: { s: string; d: number }) => { ${SEES} }; g(l);`),
  runs("plain-for-of", `${PLAIN}for (const { d, ...q } of [l]) { ${SEES} }`),
  runs("plain-nested", `${PLAIN}const { v: { d, ...q } } = { v: l }; ${SEES}`),
  runs("plain-renamed", `${PLAIN}const { "d": k, ...q } = l; console.log(k); ${SEES}`),
  runs("plain-chained", `${PLAIN}const m = { s: "l", d: 3, e: 4 }; const { e, ...p } = m; const { d, ...q } = p; console.log(p); ${SEES}`),
  runs("plain-default", `${PLAIN}const o: { s: string; d?: number } = { s: "l" }; const { d = 7, ...q } = o; console.log(d); ${SEES}`),
  runs("plain-undefined", `${PLAIN}const o: { s: string; d?: number | undefined } = { s: "l", d: undefined }; const { d, ...q } = o; console.log(o); ${SEES}`),
  // An instance has a class's fields once its constructor has defined them.
  runs("built-base-constructor", `class B { n = 1; s = "bs"; constructor() { const { n, ...r } = this as B; console.log(r); } }\nclass D extends B { d = 2; }\nnew B(); new D();`),
  runs("built-reference", `class B { n = 1; s = "bs"; constructor() { this.show(); } ${SHOW} }\nclass D extends B { d = [1, 2]; }\nnew B(); new D().show();`),
  runs("built-json", `class B { n = 1; s = "bs"; constructor() { const { n, ...r } = this as B; console.log(JSON.stringify(r), "d" in r); } }\nclass D extends B { d = [1]; }\nnew D();`),
  runs("built-levels", `class B { n = 1; s = "bs"; constructor() { this.show(); } ${SHOW} }\nclass D extends B { d = 2; constructor() { super(); this.show(); } }\nclass E extends D { e = [7]; constructor() { super(); this.show(); } }\nnew E().show();`),
  runs("built-leaked", `let last: B | null = null;\nclass B { n = 1; s = "bs"; constructor(t: boolean) { last = this; if (t) throw new Error("x"); } ${SHOW} }\nclass D extends B { d = [1]; }\ntry { new D(true); } catch { console.log("caught"); }\nlast!.show(); new D(false).show();`),
  runs("built-parameter-property", `class B { n = 1; s = "bs"; ${SHOW} }\nclass D extends B { constructor(public d: number) { super(); this.show(); } }\nnew D(4).show();`),
  runs("built-assigned", `class B { n = 1; s = "bs"; ${SHOW} }\nclass D extends B { d: number; constructor(x: number) { super(); this.d = x; if (x > 1) return; this.d = 0; } }\nnew D(1).show(); new D(2).show();`),
  unbuilt("built-initializer", `class B { n = 1; s = "bs"; ${SHOW} }\nclass D extends B { d = 2; e = this.show(); f = "z"; }\nnew B().show(); new D();`, "{ s: 'bs' }\n", "f"),
  unbuilt("built-base-initializer", `class B { n = 1; s = "bs"; t = this.show(); ${SHOW} }\nclass D extends B { d = 2; }\nnew D();`, "", "d"),
  unbuilt("built-unassigned", `class B { n = 1; s = "bs"; ${SHOW} }\nclass D extends B { d: number; constructor() { super(); this.show(); this.d = 2; } }\nnew B().show(); new D();`, "{ s: 'bs' }\n", "d"),
  unbuilt("built-base-assigned", `class B { n: number; s: string; constructor() { this.n = 1; this.s = "bs"; this.show(); } ${SHOW} }\nclass D extends B { d = 2; }\nnew B(); new D();`, "{ s: 'bs' }\n", "d"),
  unbuilt("built-leaked-initializer", `let last: B | null = null;\nclass B { n = 1; s = "bs"; constructor() { last = this; } ${SHOW} }\nconst boom = (): number => { throw new Error("no"); };\nclass D extends B { d = boom(); e = [1]; }\ntry { new D(); } catch { console.log("caught"); }\nlast!.show();`, "caught\n", "e"),
  runs("built-hidden", `${REST}const c = new D(); console.log(r, c, [c]); const a: any = c; console.log(JSON.stringify(a)); console.log({ ...a });`),
  // A dynamic view of a rest whose added field has no dynamic form.
  ...(["new Error('x')", "new Map([[1, 2]])", "Promise.resolve(1)"] as const).flatMap((v, i) => {
    const src = `class B { n = 1; s = "bs"; }\nclass D extends B { d = ${v}; }\nconst f = (b: B) => { const { n, ...r } = b; return r as any; };\nconsole.log(f(new B()));`;
    return [runs(`view-${i}`, src), stops(`view-${i}-stop`, `${src} f(new D());`, "{ s: 'bs' }\n")];
  }),
  stops("view-function", `class B { n = 1; s = "bs"; }\nclass D extends B { d = () => 1; }\nconst f = (b: B) => { const { n, ...r } = b; return r as any; };\nconsole.log(f(new B())); console.log(f(new D()));`, "{ s: 'bs' }\n"),
  // Copied into an index signature, the rest's keys keep their order, and
  // the ones that are absent stay so.
  runs("index-spread", `${IX}const h0: { [k: string]: string | number } = { ...r0 }, h: { [k: string]: string | number } = { ...r }; console.log(h0, h, Object.keys(h));`),
  runs("index-spread-among", `${IX}const h: { [k: string]: string | number } = { a: 1, ...r, z: 2 }; const m: { [k: string]: string | number } = { ...h, ...r0 }; console.log(h, m); const k: { [k: string]: string | number } = { ...r, s: "q" }; console.log(k);`),
  runs("index-spread-unknown", `${IX}const h: Record<string, unknown> = { ...r }; console.log(h, JSON.stringify(h));`),
  runs("index-assign", `${IX}const h: { [k: string]: string | number } = { z: 1 }; Object.assign(h, r0); console.log(h); Object.assign(h, r); console.log(h, Object.keys(h));`),
  runs("index-assign-read", `${IX}const h: { [k: string]: string | number } = {}; Object.assign(h, r0, r); console.log(h["d"]);`),
  runs("index-undefined", `${UNDEF}const g = (b: B) => { const { n, ...r } = b; return r; }; const h: { [k: string]: string | number | undefined } = { ...g(new D()) }; console.log(h, { ...h }, g(new B()));`),
  stops("index-undefined-stop", `${UNDEF.split("const f")[0]}const g = (b: B) => { const { n, ...r } = b; return r; }; const h: { [k: string]: string | number } = { ...g(new B()) }; console.log(h); const k: { [k: string]: string | number } = { ...g(new D()) }; console.log(k);`, "{ s: 'bs' }\n"),
  stops("index-rest-stop", `${CLASSES.replace(' t = "ts";', "")}const f = (b: B) => { const { n, ...r } = b; return r; };\nlet h: { [k: string]: string | number } = {}, s = ""; const r0 = f(new B()); ({ s, ...h } = r0); console.log(s, h); const r = f(new D()); ({ s, ...h } = r); console.log(h);`, "bs {}\n"),
  // Assigned onto a typed record.
  runs("assign-optional", `${IX}const z: { s: string; d?: number } = { s: "q" }; Object.assign(z, r0); console.log(z); Object.assign(z, r); console.log(z.d, z);`),
  ...([["lacks", "{ s: string; y: number }", "y: 1", "z"], ["requires", "{ s: string; d: number }", "d: 1", "z.d"]] as const).map(([id, t, init, see]) =>
    stops(`assign-${id}-stop`, `${CLASSES.replace(' t = "ts";', "")}const f = (b: B) => { const { n, ...r } = b; return r; };\nconst z: ${t} = { s: "q", ${init} }; Object.assign(z, f(new B())); console.log(z.s); Object.assign(z, f(new D())); console.log(${see});`, "bs\n")),
  // A key that holds undefined is a key.
  runs("undefined-over", `${UNDEF}const base = { s: "0", d: 1 as number | undefined };\nconsole.log({ ...base, ...r1 }); console.log({ ...base, ...r2 });`),
  runs("undefined-over-print", `${UNDEF}console.log(r1, r2, "d" in r1, "d" in r2, Object.keys(r2)); const { s, ...q } = r2; console.log(q);`),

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
  // An added key spread after a literal's own: the literal's records keep
  // their own key order (GH #633), so the key lands where Node puts it.
  runs("spread-unordered", `${REST}const first = { d: 5, w: 1 }; const o = { ...first, ...r }; console.log(o, Object.keys(o), JSON.stringify(o));`),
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

// Read from the IR: the wasm backend cannot build a class that implements an
// abstract accessor as a field yet (GH #676).
test("a key the pattern takes through an accessor asks for no slot (GH #307)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-gh307-"));
  try {
    const entry = join(dir, "main.ts");
    writeFileSync(entry, `abstract class B { n = 1; s = "bs"; abstract get d(): number; }
class C extends B { d = 2; }
class E extends B { get d() { return 3; } e = 1; }
const f = (b: B) => { const { n, d, ...r } = b; console.log(d, r); };
f(new C()); f(new E());
export {};`);
    await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true }).catch(() => undefined);
    const ir = JSON.parse(readFileSync(join(dir, "main.ir.json"), "utf8")) as unknown;
    const added: string[] = [];
    const visit = (x: unknown): void => {
      if (x === null || typeof x !== "object") return;
      const f = x as { name?: string; added?: boolean };
      if (f.added === true) added.push(f.name!);
      Object.values(x).forEach(visit);
    };
    visit(ir);
    expect([...new Set(added)]).toEqual(["e"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
