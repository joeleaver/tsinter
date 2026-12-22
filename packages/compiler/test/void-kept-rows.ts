/* Programs that keep a `() => void` call's value and seldom read it
 * (SEMANTICS.md S083): most of them printed Node's answer before the value
 * was kept, so keeping it may not cost them that. Run by
 * wasm-void-result-matrix.test.ts beside void-result-rows.ts.
 *
 *   KA  an assignment's own value
 *   KF  a value whose dynamic form the program refuses (S125, S156)
 *   KC  a value a container drops, beside a `void` parameter nothing calls
 *   KN  a function with no dynamic form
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
const COPY_COMPARED = "the slot would hold a COPY where JavaScript shares the object";
const NEVER_DROPPED = "a '() => void' function's result cast to 'never' where the function returned a value the place it goes to does not keep is not supported yet (SEMANTICS.md S083) [SC1090";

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
  row("KF15", `${NARROW}const r: unknown = vis(q); const xs: unknown[] = [q]; console.log(xs.includes(r));`, "true", { refuse: COPY_COMPARED }),
  row("KF16", `${NARROW}const r: unknown = vis(q); console.log(r === (q as unknown));`, "true", { refuse: COPY_COMPARED }),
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

  // `as never`: undefined is undefined; another value stops only where a
  // variable or parameter that does not hold it is read.
  row("KV01", "const g: () => void = () => {}; const f = () => 5; f(); function u(x: string | undefined) { console.log(x === undefined); } u(g() as never);", "true"),
  row("KV02", 'const g: () => void = () => 5; function u(x: string | undefined) { console.log("k"); } u(g() as never);', "k"),
  row("KV03", "const g: () => void = () => 5; function u(x: string | undefined) { console.log(x === undefined); } u(g() as never);", "false", { stop: NEVER_DROPPED }),
  row("KV04", "const g: () => void = () => 5; g() as never; const u = (x: unknown) => console.log(x); u(g() as never); console.log(typeof (g() as never)); await (g() as never);", "5\nnumber"),
  row("KV05", 'const g: () => void = () => 5; const u = (x?: string): void => { console.log("k"); }; u(g() as never); class A { constructor(x?: string) {} m(x?: string) {} } new A(g() as never).m(g() as unknown as never); const y: string | undefined = g() as never;', "k"),
  row("KV06", 'const g: () => void = () => 5; class A { m(x?: string): void { console.log("A"); } } class B extends A { m(x?: string): void { console.log(x); } } const a: A = new B(); a.m(g() as never);', "5", { stop: NEVER_DROPPED }),
  row("KV07", "const g: () => void = () => 5; function u(x?: string) { const k = () => x; console.log(k()); } u(g() as never);", "5", { stop: NEVER_DROPPED }),
  row("KV08", 'const g: () => void = () => 5; function u(x: string = "d") { console.log("k"); } u(g() as never);', "k"),
  row("KV09", 'const g: () => void = () => 5; function u(x: string = "d") { console.log(x); } u(g() as never);', "5", { stop: NEVER_DROPPED }),
  row("KV10", "const g: () => void = () => 5; const o: { a?: number } = { a: g() as never }; function u(...x: (string | undefined)[]) { console.log(x.length); } u(g() as never);", "1"),
];
