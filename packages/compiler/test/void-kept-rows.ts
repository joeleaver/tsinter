/* Programs that keep a `() => void` call's value and seldom read it
 * (SEMANTICS.md S083): most of them printed Node's answer before the value
 * was kept, so keeping it may not cost them that. Run by
 * wasm-void-result-matrix.test.ts beside void-result-rows.ts.
 *
 *   KA  an assignment's own value
 *   KF  a value whose dynamic form the program refuses (S125, S156)
 *   KC  a value a container drops, beside a `void` parameter nothing calls
 *   KN  a function with no dynamic form
 *   KI  the identity of the functions a void function made
 *   KV  a cast to `never` */
import { DROPPED, type MatrixRow, type Outcome } from "./void-result-rows.js";

const M = "match" as const;
const row = (id: string, body: string, node: string, payload: Outcome = M): MatrixRow => ({ id, prelude: "", body, node: `${node}\na\n`, payload, nothing: M });

/** `h` returns nothing, in a program where another function gives a value
 * (or void mode stays off). */
const NONE = "const five = (): number => 5; five(); const h: () => void = () => {};\n";
const FIVE = "const h: () => void = () => 5;\n";
/** A void call's value is printed (which turns void mode on). */
const PRINTS = "const n = (): void => {}; const r = n(); console.log(r);\n";
const FORMLESS = "const f = (m: Map<string, number>) => m; const g: () => void = () => f;\n";
const OTHER = "const o = { b: 2 }; const h: () => void = () => o;\n";
const WIDE = "const o = { x: 1, y: 2 }; const f = (a: { x: number }) => a.x; const g: () => void = () => o;\n";
const DYN_WRITE = 'const d: any = JSON.parse("{}"); d.x = 1;\n';
const NARROW = "const vis: (p: { x: number; y: number }) => void = (p) => p; const q = { x: 2, y: 3, z: 4 };\n";
/** (Kept, the copy is compared with the object, which would be the same one
 * in Node: the comparison stops.) */
const COPY_STOPS = { stop: "comparing an object a '() => void' function returned with another object, where it may be a copy of that object, is not supported yet (SEMANTICS.md S083)" };
/** Void mode, and functions of dynamic code that ask about a function. */
const ASKS = 'const g: () => void = () => {}; const five = () => 5; five(); const r = g(); if (r === undefined) console.log("nothing");\nfunction arity(f: any) { return f.length; } function same(a: any, b: any) { return a === b; }\n';
const COLLECT = "function collect(v: string, prev: string[] = []): string[] { return [...prev, v]; }";
const JOIN = "(a: string, sep: string[] = []) => [...sep, a]";
const G5 = "const g: () => void = () => 5; ";
const S = "string | undefined";
const NEVER_STOPS = { stop: "a '() => void' function's result cast to 'never', where the function returned a value that a '" };
const MK = "const mk = () => (m: Map<string, number>) => m; const g: () => void = () => mk(); ";

export const KEPT_ROWS: readonly MatrixRow[] = [
  // An assignment read as a value: chained, tested, returned, passed on.
  row("KA01", `${NONE}let x: void, y: void; x = y = h(); console.log("k");`, "k"),
  row("KA02", `${NONE}let v: void; if ((v = h()) === undefined) console.log("u");`, "u"),
  row("KA03", `${NONE}let v: void; const f = () => (v = h()); f(); console.log("k");`, "k"),
  row("KA04", `${NONE}let v: void; function f(): void { return (v = h()); } f(); console.log("k");`, "k"),
  row("KA05", `${FIVE}let v: void; let w: void; w = v = h(); console.log(v, w, typeof (v = h()));`, "5 5 number"),
  row("KA06", `${FIVE}let v: void; const u = (x: unknown) => console.log(x); u(v = h()); console.log(\`\${v = h()}\`);`, "5\n5"),
  row("KA07", `${FIVE}let v: void; let n = 0; while ((v = h()) !== undefined && n < 3) n++; console.log(n, v);`, "3 5"),
  row("KA08", `${FIVE}let v: void; try { throw v = h(); } catch (e) { console.log(e); } switch (v = h()) { case undefined: console.log("u"); break; default: console.log("d"); }`, "5\nd"),
  row("KA09", 'const pr = async () => { await null; console.log("p"); };\nconst h: () => void = () => pr();\nlet v: void; await (v = h()); console.log(typeof v);', "p\nobject"),
  row("KA10", `${FIVE}let v: void; v ??= h(); console.log(v); let w = h(); w ??= undefined; console.log(w);`, "5\n5"),
  row("KA11", `${NONE}let w = h(); w ??= h(); console.log(w);`, "undefined"),
  row("KA12", `${FIVE}const z: () => void = () => null; let w = z(); w ??= h(); console.log(w);`, "5"),
  row("KA13", `${NONE}const xs: void[] = []; let v: void; v = xs[0] = h(); console.log(xs.length);`, "1"),

  // A frozen or shared object nobody reads through the kept value.
  row("KF01", `${PRINTS}const S = Object.freeze({ a: 1 }); const get: () => void = () => S; const t = get(); console.log(S.a);`, "undefined\n1"),
  row("KF02", `${PRINTS}const cfg = Object.freeze({ a: 1 }); const o = { a: 3 }; const get: () => void = () => o; const v = get(); console.log(cfg.a);`, "undefined\n1"),
  row("KF03", `${PRINTS}const c = { o: Object.freeze({ a: 1 }), n: 1 }; const g: () => void = () => c; const v = g(); console.log(c.o.a);`, "undefined\n1"),
  row("KF04", `${PRINTS}const A = Object.freeze([1, 2]); const g: () => void = () => A; const v = g(); console.log(A[0]);`, "undefined\n1"),
  row("KF05", `${PRINTS}const A = [Object.freeze({ a: 1 })]; const g: () => void = () => A; const v = g(); console.log(A[0]!.a);`, "undefined\n1"),
  row("KF06", `${PRINTS}const A = new Map([["k", Object.freeze({ a: 1 })]]); const g: () => void = () => A; const v = g(); console.log(A.get("k")!.a);`, "undefined\n1"),
  row("KF07", "const S = Object.freeze({ a: 1 }); const g: () => void = () => S; const v = g(); console.log(typeof v, v === g(), v === undefined);", "object true false"),
  // The object goes to a narrower place too, which copies it: keeping it
  // writes nothing (S125), and beside a write to a dynamic value the
  // program is lowered again without the forms.
  row("KF08", `${WIDE}const v = g(); console.log(v === g(), f(o));`, "true 1"),
  row("KF09", `${WIDE}${DYN_WRITE}const l = (x: unknown): void => {}; l(g()); console.log(d.x, f(o));`, "1 1"),
  row("KF10", `${WIDE}${DYN_WRITE}const v = g(); console.log(d.x, f(o), typeof v, v === g());`, "1 1 object true"),
  row("KF11", `${WIDE}${DYN_WRITE}const v: any = g(); v.x = 4; console.log(d.x, f(o));`, "1 4", { stop: "reading a '() => void' function's result that has no dynamic form (a returned '{ x: number; y: number }') is not supported yet (SEMANTICS.md S083) [SC1090" }),
  // The function's own argument is such a copy, and it returns it: what
  // the program can tell from the copy is its identity alone.
  row("KF12", `${NARROW}const r = vis(q); console.log(q.z, typeof r);`, "4 object"),
  row("KF13", `${NARROW}const xs: unknown[] = []; xs.push(vis(q)); console.log(xs.length, q.z);`, "1 4"),
  row("KF14", "const vis: (p: { x: number }) => void = async (p) => p; const q = { x: 2, z: 4 }; const r = vis(q); await r; console.log(q.z);", "4"),
  row("KF20", "const q = { x: 2, z: 4 }; const p: { x: number } = q; const g: () => void = () => p; const v = g(); console.log(q.z, typeof v);", "4 object"),
  row("KF21", "const q = { x: 2, z: 4 }; const g: () => void = () => { const p: { x: number } = q; return p; }; const v = g(); console.log(q.z);", "4"),
  row("KF15", `${NARROW}const r: unknown = vis(q); const xs: unknown[] = [q]; console.log(xs.includes(r));`, "true", COPY_STOPS),
  row("KF16", `${NARROW}const r: unknown = vis(q); console.log(r === (q as unknown));`, "true", COPY_STOPS),
  // A generic function in an `any` field beside a kept object read through
  // `any`: the object is read, not kept without its dynamic form.
  row("KF22", `function touch<T extends { x: number }>(t: T): T { t.x = 5; return t; }\nconst h: { on: any; n: number } = { on: touch, n: 1 };\n${WIDE}console.log(typeof h);\nconst v: any = g(); console.log(v.x, f(o));`, "object\n1 1"),
  // Only the refused form is given up: another kept object is still read.
  row("KF17", `${OTHER}const S = Object.freeze({ a: 1 }); const g: () => void = () => S; const v = g(); const u: any = h(); console.log(S.a, u.b);`, "1 2"),
  row("KF18", `${OTHER}const fn = (a: { x: number }[]) => { a.push({ x: 2 }); a[0]!.x = 9; }; const g: () => void = () => fn; const v = g(); const u: any = h(); const q = [{ x: 1 }]; fn(q); console.log(q.length, u.b);`, "2 2"),
  row("KF19", `${OTHER}const S = Object.freeze({ a: 1 }); const fn = (): { readonly a: number } => S; const g: () => void = () => fn; const v = g(); const u: any = h(); console.log(fn().a, u.b, typeof v);`, "1 2 function"),

  // A container that drops the value, beside a `void` parameter that is
  // never bound: the program had a build, and reads undefined or nothing.
  row("KC01", "const g: () => void = () => 5;\nfunction k(x: void) { return 1; } console.log([g()].length);", "1"),
  row("KC02", "const g: () => void = () => 5;\nclass C { n = 1; m(x: void) { return 1; } } const c = new C(); console.log([g()].length, c.n);", "1 1"),
  row("KC03", 'const g: () => void = () => 5;\nfunction k(x: void) { return 1; } const r: void | number = g(); console.log("k");', "k"),
  row("KC04", "class Store { items: number[] = []; reset(_: void): void { this.items = []; } } const s = new Store(); const add: (n: number) => void = (n) => s.items.push(n); const log = { r: add(1), n: 1 }; console.log(s.items, log.n);", "[ 1 ] 1"),
  row("KC05", "const g: () => void = () => 5;\nclass C { n = 1; constructor(x?: number) {} static of(x: void) { return 1; } } console.log([g()].length, new C().n);", "1 1"),
  row("KC06", "const g: () => void = () => 5;\nclass C { m(x: void) { return 1; } } console.log(new C().m(g()), [g()].length);", "1 1", { stop: DROPPED }),

  // A function that cannot be called from dynamic code is itself until
  // something reads into it.
  row("KN01", `${FORMLESS}function log(tag: string, extra: unknown) { console.log(tag); } log("t", g());`, "t"),
  row("KN02", `${FORMLESS}const v = g(); console.log(v === g());`, "true"),
  row("KN03", `${FORMLESS}const v = g(); console.log(v === (null as unknown));`, "false"),
  row("KN04", `${FORMLESS}const u: unknown = g(); console.log(typeof u, typeof g(), u ? 1 : 2, u === undefined, g() == null);`, "function function 1 false false"),
  row("KN05", "const f = (m: Map<string, number>) => m; const k = (m: Map<string, number>) => m; const g: (b: boolean) => void = (b) => (b ? f : k); console.log(g(true) === g(false), g(true) === g(true));", "false true"),
  row("KN06", `${FORMLESS}const s = new Set<unknown>([g(), g()]); console.log(s.size); await g(); console.log(typeof (g() ?? 1));`, "1\nfunction"),
  row("KN07", `${FORMLESS}const u: any = g(); console.log(u.name);`, "f", { stop: "a function that cannot run in this build" }),
  row("KN08", `${FORMLESS}console.log(g());`, "[Function: f]", { stop: "a function that cannot run in this build" }),
  row("KN09", "const f = (m: Map<string, number>) => 1; const g: () => void = () => f;\nconst u: any = g(); console.log(u());", "1", { stop: "calling a '() => void' function's result that is a function with no dynamic form" }),

  // A function is a new one each time JavaScript evaluates it, and the same
  // one however often it is read.
  row("KI01", `${MK}console.log(g() === g()); const v = g(); console.log(v === v, v === g());`, "false\ntrue false"),
  row("KI02", "const mk = () => (n: number) => n; const g: () => void = () => mk(); console.log(g() === g());", "false"),
  row("KI03", "const f = (n: number) => n; function k(m: Map<string, number>) { return m; } const g: () => void = () => f; const h: () => void = () => k; const v = g(); console.log(v === g(), h() === h());", "true true"),
  row("KI04", "function mk() { function inner(m: Map<string, number>) { return m; } const a = inner, b = inner; console.log(a === b); return inner; } const g: () => void = () => mk(); console.log(g() === g());", "true\ntrue\nfalse"),
  row("KI05", "const mk = () => (n: number) => n; const a = mk(), b = mk(); const g: () => void = () => a; console.log(a === b, (g() as unknown) === a, (g() as unknown) === b);", "false true false"),
  row("KI06", "const f = () => { const collect = (n: number) => n; const u: unknown = collect; const w: any = collect; console.log(u === collect, u === w); return collect; }; const g: () => void = () => f(); const v = g(); console.log(typeof v, v === g());", "true true\ntrue true\nfunction false"),
  row("KI07", "const m = new Map<unknown, number>(); const mk = () => (n: number) => n; const g: () => void = () => mk(); m.set(g(), 1); m.set(g(), 2); const v = g(); m.set(v, 3); console.log(m.get(v), m.size);", "3 3"),
  row("KI08", "class A { h = (n: number) => n; } const a = new A(), b = new A(); const g: (x: A) => void = (x) => x.h; console.log(g(a) === g(b), g(a) === g(a));", "false true"),
  row("KI09", 'import { EventEmitter } from "node:events"; const e = new EventEmitter(); const add = () => { const h = () => console.log("h"); e.on("x", h); return h; }; const g: () => void = () => add(); const r = g(); const k = add(); e.emit("x"); e.off("x", k); e.off("x", add()); e.emit("x"); console.log(e.listenerCount("x"), typeof r);', "h\nh\nh\n1 function"),
  row("KI10", `${MK}const e: any = g(); console.log(e.prototype);`, "undefined", { stop: "a function that cannot run in this build" }),
  row("KI11", `const d: any = function () {}; if (typeof d.prototype !== "object") console.log("x"); ${MK}const e: any = g(); console.log(e.prototype);`, "undefined", { stop: "a function that cannot run in this build" }),

  // The assignment's own value is the call's, whatever its target keeps.
  row("KA14", `${FIVE}const o: { v: void } = { v: undefined }; let w: void; w = o.v = h(); console.log(w); const f = (): void => (o.v = h()); console.log(f(), typeof (o.v = h()));`, "5\n5 number"),
  row("KA15", `${FIVE}const xs: void[] = [undefined]; const p: { v: void } = { v: undefined }; let w: void; w = p.v = xs[0] = h(); console.log(w); if ((xs[0] = h()) === undefined) console.log("u");`, "5"),
  row("KA16", `${FIVE}let a: void | number; let b: void; b = a = h(); console.log(b); const z = true ? (a = h()) : undefined; console.log(z);`, "5\n5"),
  row("KA17", `${FIVE}const z: () => void = () => {}; const o: { v: void } = { v: undefined }; let w: void = h(); w = o.v = z(); console.log(w, o.v);`, "undefined undefined"),

  row("KA21", `${FIVE}const o: { v: undefined } = { v: undefined }; let w: void; w = o.v = h() as undefined; console.log(w);`, "5"),
  row("KA22", `${FIVE}const p: () => void = async () => {}; console.log(typeof (h() as undefined)); const o: { v: void } = { v: undefined }; let w: void; w = o.v = p(); console.log(typeof w);`, "number\nobject"),

  // A value cast away where JavaScript tests it.
  row("KA18", `${FIVE}const xs: unknown[] = new Array(h()); console.log(xs.length); const ys: unknown[] = Array(h() as never); console.log(ys.length);`, "5\n5"),
  row("KA19", "const by = (a: number, b: number) => b - a; const h: () => void = () => by; console.log([3, 1, 2].sort(h() as never).join());", "3,2,1", { stop: "a '() => void' function's result as a sort's comparator" }),
  row("KA20", `${FIVE}const z: () => void = () => {}; h(); console.log([3, 1, 2].sort(z() as never).join());`, "1,2,3"),

  // Review 6: a literal read again through its const is still that literal,
  // with its length and name, wherever it is written.
  row("KI20", `${ASKS}function main() { const join = ${JOIN}; console.log(arity(join)); } main();`, "nothing\n1"),
  row("KI21", `${ASKS}function main() { const join = (a: string, o: { x: number } = { x: 1 }) => a + o.x; console.log(arity(join)); } main();`, "nothing\n1"),
  row("KI22", `const log = (s: string): void => console.log(s); const n = () => 5; const show: unknown = n() > 9 ? log("a") : null; console.log(show);\nfunction arity(f: any) { return f.length; } function main() { const join = ${JOIN}; console.log(arity(join)); } main();`, "null\n1"),
  row("KI23", `${ASKS}function run(f: any) { return f.length > 1 ? "with done" : String(f("t")); } function main() { const join = ${JOIN}; console.log(run(join)); } main();`, "nothing\nt"),
  row("KI24", `${ASKS}function main() { const c = function ${COLLECT.slice(9)}; console.log(same(c, c), c("k").length); } main();`, "nothing\ntrue 1"),
  row("KI25", `${ASKS}function mark(f: any) { f.seen = true; } function seen(f: any) { return f.seen; } function main() { const c = ${COLLECT}; const before = seen(c); mark(c); console.log(before, seen(c)); } main(); main();`, "nothing\nundefined true\nundefined true"),
  row("KI26", `${ASKS}const reg = new Set<any>(); function main() { const c = ${COLLECT}; reg.add(c); reg.add(c); console.log(reg.has(c), reg.size); } main(); main();`, "nothing\ntrue 1\ntrue 2"),
  row("KI27", `${ASKS}const seen: any[] = []; function run(f: any) { return f("k"); } function main() { const c = function me(a: string, p: string[] = []): number { seen.push(me); return p.length; }; c("a"); run(c); seen.push(c); console.log(seen[0] === seen[1], seen[1] === seen[2], seen[0] === seen[seen.length - 1]); } main(); main();`, "nothing\ntrue true true\ntrue true false"),
  row("KI28", `${ASKS}function run(f: any) { return String(f("a")); } function main() { const c = function nf(a: string, p: string[] = []): string[] { return p.length > 2 ? p : nf(a, [...p, a]); }; console.log(run(c)); } main();`, "nothing\na,a,a"),
  row("KI29", `${ASKS}for (let i = 0; i < 2; i++) { const c = ${COLLECT}; console.log(arity(c), c("k").length); }\nclass K { run() { const c = ${JOIN}; return arity(c); } }\nfunction u(x: number = (() => { const c = ${JOIN}; return arity(c); })()) { return x; } console.log(new K().run(), u());`, "nothing\n1 1\n1 1\n1 1"),
  row("KI30", `${ASKS}function main() { const c = (a: string, ...rest: string[]) => a + rest.length; console.log(arity(c), same(c, c)); return c; } console.log(same(main(), main()));`, "nothing\n1 true\n1 true\nfalse"),
  row("KI31", `${ASKS}function nm(f: any) { return f.name; } function main() { const c = ${JOIN}; const d = ${COLLECT.replace("collect", "inner")}; console.log(nm(c), nm(d)); } main();`, "nothing\nc inner"),

  // `as never`: a place holds every value its type has room for. Another
  // value stops, unless it is proven that nothing reads the place.
  row("KV01", "const g: () => void = () => {}; const f = () => 5; f(); function u(x: string | undefined) { console.log(x === undefined); } u(g() as never);", "true"),
  row("KV02", 'const g: () => void = () => 5; function u(x: string | undefined) { console.log("k"); } u(g() as never);', "k"),
  row("KV03", "const g: () => void = () => 5; function u(x: string | undefined) { console.log(x === undefined); } u(g() as never);", "false", NEVER_STOPS),
  row("KV04", "const g: () => void = () => 5; g() as never; const u = (x: unknown) => console.log(x); u(g() as never); console.log(typeof (g() as never)); await (g() as never);", "5\nnumber"),
  row("KV05", 'const g: () => void = () => 5; const u = (x?: string): void => { console.log("k"); }; u(g() as never); class A { constructor(x?: string) {} m(x?: string) {} } new A(g() as never).m(g() as unknown as never); const y: string | undefined = g() as never;', "k"),
  row("KV06", 'const g: () => void = () => 5; class A { m(x?: string): void { console.log("A"); } } class B extends A { m(x?: string): void { console.log(x); } } const a: A = new B(); a.m(g() as never);', "5", NEVER_STOPS),
  row("KV07", "const g: () => void = () => 5; function u(x?: string) { const k = () => x; console.log(k()); } u(g() as never);", "5", NEVER_STOPS),
  row("KV08", 'const g: () => void = () => 5; function u(x: string = "d") { console.log("k"); } u(g() as never);', "k"),
  row("KV09", 'const g: () => void = () => 5; function u(x: string = "d") { console.log(x); } u(g() as never);', "5", NEVER_STOPS),
  row("KV10", "const g: () => void = () => 5; const o: { a?: number } = { a: g() as never }; function u(...x: (string | undefined)[]) { console.log(x.length); } u(g() as never);", "1"),
  // Review 5: returned, yielded, stored by an assignment that is read.
  row("KV11", `${G5}let a: ${S}, b: ${S}; a = b = g() as never; console.log(a, b);`, "5 5", NEVER_STOPS),
  row("KV12", `${G5}let a: ${S}; if ((a = g() as never) === undefined) console.log("u"); else console.log("d");`, "d"),
  row("KV13", `${G5}let a: ${S}; const u = (x: ${S}) => console.log(x); u(a = g() as never);`, "5", NEVER_STOPS),
  row("KV14", `${G5}const f = (): number | undefined => { return g() as never; }; if (f()) console.log("t"); else console.log("f");`, "t"),
  row("KV15", `${G5}class A { m(): number | undefined { return g() as never; } } console.log(new A().m());`, "5"),
  row("KV16", `${G5}function* it(): Generator<${S}> { yield g() as never; } for (const x of it()) console.log(x);`, "5", NEVER_STOPS),
  row("KV17", `${G5}const f = async (): Promise<${S}> => { return g() as never; }; console.log(await f());`, "5", NEVER_STOPS),
  row("KV18", `${G5}const xs = [1].map((): ${S} => g() as never); console.log(xs[0]);`, "5", NEVER_STOPS),
  row("KV19", `${G5}const f = (): ${S} => { try { return g() as never; } finally { console.log("fin"); } }; console.log(f());`, "fin\n5", NEVER_STOPS),
  row("KV20", `${G5}const f = (): ${S} => { return g() as never; }; const o = { f }; o.f(); f(); console.log("k");`, "k"),
  // What the place has room for goes in.
  row("KV21", `${G5}let a: number | undefined, b: number | undefined; a = b = g() as never; console.log(a, b, (a as number) + 1); function* it(): Generator<number | undefined> { yield g() as never; } for (const x of it()) console.log(x);`, "5 5 6\n5"),
  row("KV22", 'const t: () => void = () => "s"; const b: () => void = () => true; const n: () => void = () => null; const i: () => void = () => 5n; const w: string = t() as never; const x: boolean | undefined = b() as never; const y: string | null = n() as never; const z: bigint = i() as never; console.log(w.length, x, y, z);', "1 true null 5n"),
  row("KV23", 'const f5 = () => 5; const u: () => void = () => {}; const g: () => void = f5; const s: string = u() as never; console.log(s === undefined, typeof g());', "true number"),
  row("KV24", 'const g: () => void = async () => { await null; console.log("in"); }; const p: Promise<void> | undefined = g() as never; await p; console.log("k");', "in\nk"),
  // Review 5: nothing reads it, though something is handed it.
  row("KV25", `${G5}const on = (cb: (e: ${S}) => void) => cb(g() as never); on(() => console.log("fired"));`, "fired"),
  row("KV26", `${G5}function b(x: ${S}) { console.log("b"); } function f(x: ${S}) { b(x); } f(g() as never);`, "b"),
  row("KV27", `${G5}function f(x: ${S}) { x = "y"; console.log(x); } f(g() as never);`, "y"),
  row("KV28", `${G5}function f(a: ${S}, n: number): number { return n === 0 ? 1 : f(a, n - 1); } console.log(f(g() as never, 3)); const o: { a: ${S}; b: number } = { a: g() as never, b: 2 }; console.log(o.b);`, "1\n2"),
  // The proof does not hold: a loop, a capture, a throw, an alias, a
  // function that is none of the program's own.
  row("KV29", `${G5}function f() { let a: ${S} = "z"; for (let i = 0; i < 2; i++) { if (i === 1) console.log(a); a = g() as never; if (i === 0) continue; a = "y"; } } f();`, "5", NEVER_STOPS),
  row("KV30", `${G5}function f() { let a: ${S}; try { a = g() as never; throw new Error("x"); } catch { console.log(a); } } f();`, "5", NEVER_STOPS),
  row("KV31", `${G5}const o: { a: ${S}; b: number } = { a: "x", b: 2 }; const p = o; p.a = g() as never; console.log(o.a);`, "5", NEVER_STOPS),
  row("KV32", `${G5}const v = await new Promise<${S}>((r) => r(g() as never)); console.log(v);`, "5", NEVER_STOPS),
  row("KV33", `${G5}const u: any = (x: any) => console.log(x); const f: (x: ${S}) => void = u; f(g() as never);`, "5", NEVER_STOPS),
  row("KV34", `${G5}const f = (): ${S} => g() as never; const a: any = f; console.log(a());`, "5", NEVER_STOPS),
  // A promise that only is waited for: it adopts, and reads nothing else.
  row("KV35", `${G5}const f = async (): Promise<${S}> => { return g() as never; }; await f(); f(); console.log("k");`, "k"),
  row("KV36", `const g: () => void = async () => { await null; console.log("in"); }; const f = async (): Promise<${S}> => { return g() as never; }; await f(); console.log("k");`, "in\nk", NEVER_STOPS),
  row("KV37", `${G5}const v: ${S} = (await (g() as never)) as never; console.log(typeof v);`, "number", NEVER_STOPS),
  // Known stops where nothing reads the value (S083).
  row("KV38", `${G5}class A { x: ${S} = g() as never; } new A(); console.log("k");`, "k", NEVER_STOPS),
  // Overwritten later, and read before that: straight on, from a catch, by
  // a function that holds the variable.
  row("KV39", `${G5}function f() { let a: ${S}; a = g() as never; console.log(a); a = "y"; } f();`, "5", NEVER_STOPS),
  row("KV40", `${G5}const h = (): void => { throw new Error("x"); }; function f() { let a: ${S}; try { a = g() as never; h(); a = "y"; } catch { console.log(a); } } f();`, "5", NEVER_STOPS),
  row("KV41", `${G5}function f() { let a: ${S}; const s = () => { console.log(a); }; a = g() as never; s(); a = "y"; s(); } f();`, "5\ny", NEVER_STOPS),
  // A method runs without a call that names it: through its own object's
  // dynamic view, an override, an interface.
  row("KV42", `${G5}class A { m(): ${S} { return g() as never; } } const u: any = new A(); console.log(u.m());`, "5", NEVER_STOPS),
  row("KV43", `${G5}class A { m(): ${S} { return "a"; } } class B extends A { m(): ${S} { return g() as never; } } const xs: A[] = [new B()]; console.log(xs[0]!.m());`, "5", NEVER_STOPS),
  row("KV44", `${G5}interface I { m(): ${S} } class A implements I { m(): ${S} { return g() as never; } } const i: I = new A(); console.log(i.m());`, "5", NEVER_STOPS),
  row("KV45", `${G5}function* it(): Generator<number, ${S}> { yield 1; return g() as never; } const i = it(); i.next(); console.log(i.next().value); const mk = it; const j = mk(); j.next(); j.next();`, "5", NEVER_STOPS),
  // Only the assignment's own value is read, not its variable.
  row("KV46", `${G5}let a: ${S}; const c = g() === undefined; const r = (a = c ? "s" : (g() as never)); console.log(r);`, "5", NEVER_STOPS),
  // Review 6: through a function typed `never`, which the cast lets return.
  row("KV47", `${G5}const v: number | undefined = (() => g() as never)(); console.log(v);`, "5"),
  row("KV48", `${G5}const v: ${S} = (() => g() as never)(); console.log(v);`, "5", NEVER_STOPS),
  row("KV49", `${G5}function nv(): never { return g() as never; } const v: number | undefined = nv(); console.log(v, typeof nv()); class A { m(): never { return nv(); } } const w: number = new A().m(); console.log(w);`, "5 number\n5"),
  row("KV50", `${G5}const k = g as () => never; const v: number | undefined = k(); console.log(v);`, "5"),
  row("KV51", `${G5}const k = g as () => never; function fail(m: string): never { throw new Error(m); } const s: string = (k as unknown) === g ? "s" : fail("x"); try { const t: string = s === "s" ? fail("y") : s; console.log(t); } catch (e) { console.log(s, (e as Error).message); }`, "s y"),
  // `new Array(n)` of a void call's value, with no annotation.
  row("KV52", `${G5}const xs = new Array(g()); console.log(xs.length); const v = g(); console.log(new Array(v).length, new Array(g(), g()).length);`, "5\n5 2"),
  row("KV53", 'const s: () => void = () => "s"; const u: () => void = () => {}; console.log(new Array(s()).length, new Array(u()).length);', "1 1"),
  // Extra stops S083 lists: nobody reads the value, and the proof does not follow the place.
  row("KV54", `${G5}async function f(p: ${S}) { p = "a"; console.log(p); } f(g() as never);`, "a", NEVER_STOPS),
  row("KV55", `${G5}let x: ${S} = g() as never; const y = (x = "a", x); console.log(y);`, "a", NEVER_STOPS),
  row("KV56", `${G5}const o: { a: ${S} } = { a: g() as never }; console.log(Object.keys(o).length);`, "1", NEVER_STOPS),
];
