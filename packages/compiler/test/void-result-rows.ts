/* The void-result matrix (SEMANTICS.md S083; thenables/void-narrow.ts):
 * every way a `() => void` function's value can be used, each row run
 * against Node by wasm-void-result-matrix.test.ts.
 *
 * Each row runs twice: with the PAYLOAD prelude, whose `g` returns a promise
 * (Node awaits it where the value is adopted, so "p" prints before "a"), and
 * with the NOTHING prelude, whose `g` returns nothing (so every read of the
 * value is undefined, as for any void function). An outcome is "match" (the
 * program prints what Node prints), a stop by name at run time (`stop`, the
 * text after "tsinter: unsupported: ", once it has printed `out`, nothing
 * where that is left out) or a refusal at compile time
 * (`refuse`, a diagnostic text). */

export type Outcome = "match" | { stop: string; out?: string } | { refuse: string };

export interface MatrixRow {
  id: string;
  body: string;
  /** What Node prints with the payload prelude. */
  node: string;
  payload: Outcome;
  /** With the nothing prelude; Node then prints `nothingNode`, or `node`
   * without its "p" lines. */
  nothing: Outcome;
  nothingNode?: string;
  /** The row's own prelude in place of both (`nothing` is then unused). */
  prelude?: string;
  /** The row's own prelude in place of PAYLOAD only. */
  payloadPrelude?: string;
}

const PR = `const pr = (): Promise<number> => new Promise((res) => setTimeout(() => { console.log("p"); res(1); }, 10));\n`;
export const PAYLOAD = `${PR}const g: () => void = () => pr();\n`;
export const NOTHING = `${PR}const g: () => void = () => {};\n`;
/** A `g` that returns a number, or a string: a value no promise adopts. */
const NUMBER = "const g: () => void = () => 5;\n";
const STRING = 'const g: () => void = () => "s";\n';

const READ_PROMISE = "a '() => void' function's result read as a 'Promise<void>' where the function returned no promise is not supported yet [SC1090 at a read of the result]";
const LATE = "resolving a promise with a '{ n: number; then: ((number) => void) => void | undefined }' a callback returned, an object with a 'then' method not typed PromiseLike, is not supported yet";

/** A union, a field or an element gets undefined for a value it has no
 * place for: a known wrong answer still to be fixed (#806), and a stop in a
 * program that binds a `void` parameter or, for a promise, casts a void
 * value to `undefined` (develop refused those). */
export const DROPPED = "a '() => void' function's result kept in a union, a field or an element that has no place for the value it returned is not supported yet (SEMANTICS.md S083) [SC1090";
/** The dynamic value printed is a promise. */
const PRINT_PROMISE = "util.inspect of a promise value is not supported yet";
const NEVER = "a '() => void' function's result read where TypeScript types it 'never' (a non-null assertion) is not supported yet [SC1090 at a read of the result]";

const M = "match" as const;

export const ROWS: readonly MatrixRow[] = [
  // Adopting the value: await, an async return, a then body.
  { id: "F01", body: "await g();", node: "p\na\n", payload: M, nothing: M },
  { id: "F02", body: "const v = g(); await v;", node: "p\na\n", payload: M, nothing: M },
  { id: "F03", body: "let v: void = undefined; v = g(); await v;", node: "p\na\n", payload: M, nothing: M },
  { id: "F15", body: "const v = g(); const f = async () => { await v; }; await f();", node: "p\na\n", payload: M, nothing: M },
  { id: "F16", body: "const c = Math.random() < 2; const v = c ? g() : undefined; await v;", node: "p\na\n", payload: M, nothing: M },
  { id: "F17", body: "async function h(x: void) { await x; } await h(g());", node: "p\na\n", payload: M, nothing: M },
  { id: "F22", body: "const v: void | Promise<void> = g(); await v;", node: "p\na\n", payload: M, nothing: M },
  // Containers PR 1 changes: an `any` tuple rest and a destructured element.
  { id: "F12", body: "const [x] = [g()]; await x;", node: "p\na\n", payload: M, nothing: M },
  { id: "F21", body: "const t: [number, ...void[]] = [1, g()]; await t[1];", node: "p\na\n", payload: M, nothing: M },
  // Casts out of void: the value stays what the function returned.
  { id: "S01", body: "const x = g() as undefined; await x;", node: "p\na\n", payload: M, nothing: M },
  { id: "S02", body: "const x = g() as void as undefined; await x;", node: "p\na\n", payload: M, nothing: M },
  { id: "S03", body: "const x = g() as unknown as undefined; await x;", node: "p\na\n", payload: M, nothing: M },
  { id: "S04", body: "function h(): void {} console.log(h() as undefined);", node: "undefined\na\n", payload: M, nothing: M },
  { id: "S05", body: "console.log(undefined as void as undefined);", node: "undefined\na\n", payload: M, nothing: M },
  { id: "S06", body: "const h = g as () => undefined; await h();", node: "p\na\n", payload: M, nothing: M },
  { id: "S07", body: "const h = g as () => Promise<void>; await h();", node: "p\na\n", payload: M, nothing: { stop: READ_PROMISE } },
  // Dynamic values keep it (#795).
  { id: "U01", body: "const x: unknown = g(); await x;", node: "p\na\n", payload: M, nothing: M },
  { id: "U02", body: "const x: any = g(); await x;", node: "p\na\n", payload: M, nothing: M },
  { id: "U03", body: "const x = g() as unknown; await x;", node: "p\na\n", payload: M, nothing: M },
  { id: "U04", body: "const o: { r: unknown } = { r: g() }; await o.r;", node: "p\na\n", payload: M, nothing: M },
  { id: "U05", body: "const f: () => unknown = g; await f();", node: "p\na\n", payload: M, nothing: M },
  { id: "U06", body: 'const v: void = JSON.parse("5"); console.log(v === undefined);', node: "false\na\n", payload: { stop: "expected null | undefined at $, got number [SC1100]" }, nothing: { stop: "expected null | undefined at $, got number [SC1100]" } },
  // Returned through.
  { id: "R01", body: "function h(): void { return g(); } await h();", node: "p\na\n", payload: M, nothing: M },
  { id: "R02", body: "async function h() { return g(); } await h();", node: "p\na\n", payload: M, nothing: M },
  { id: "R03", body: "await Promise.resolve().then(() => g());", node: "p\na\n", payload: M, nothing: M },
  // Returned as a dynamic value (`unknown`, `any`): it keeps it.
  { id: "RU1", body: "const h = (): unknown => g(); await h();", node: "p\na\n", payload: M, nothing: M },
  { id: "RU2", body: "const h = (): unknown => g(); const x = h(); console.log(typeof x);", node: "object\na\np\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  { id: "RU3", body: "const h = async (): Promise<unknown> => g(); await h();", node: "p\na\n", payload: M, nothing: M },
  { id: "RU4", body: "function h(): any { return g(); } await h();", node: "p\na\n", payload: M, nothing: M },
  { id: "RU5", body: "await Promise.resolve().then((): unknown => g());", node: "p\na\n", payload: M, nothing: M },
  // Observed: every observer sees what it gave.
  { id: "O01", body: "const v = g(); console.log(v === undefined);", node: "false\na\np\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "O03", body: "const v = g(); console.log(typeof v);", node: "object\na\np\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  { id: "O04", body: "const v = g(); console.log(`${v}`);", node: "[object Promise]\na\np\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  { id: "O06", body: "console.log(g());", node: "Promise { <pending> }\na\np\n", payload: { stop: PRINT_PROMISE }, nothing: M, nothingNode: "undefined\na\n" },
  { id: "O07", body: "const v = g(); console.log(v ?? 1);", node: "Promise { <pending> }\na\np\n", payload: { stop: PRINT_PROMISE }, nothing: M, nothingNode: "1\na\n" },
  // A call typed `undefined` (a cast `() => void`) keeps what it gave.
  { id: "U07", body: "const h = g as () => undefined; const x = h(); console.log(x === undefined);", node: "false\na\np\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "U08", body: "const h = g as () => undefined; console.log(typeof h());", node: "object\na\np\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  { id: "U09", body: "const h = g as () => undefined; console.log(h());", node: "Promise { <pending> }\na\np\n", payload: { stop: PRINT_PROMISE }, nothing: M, nothingNode: "undefined\na\n" },
  // Object.is sees what it gave.
  { id: "U14", body: "console.log(Object.is(g(), undefined), Object.is(1, g()));", node: "false false\na\np\np\n", payload: M, nothing: M, nothingNode: "true false\na\n" },
  { id: "U15", body: "const s: unknown = undefined; console.log(Object.is(s, g()));", node: "false\na\np\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  // Void parameters of constructors and methods.
  { id: "U10", body: 'class C { constructor(x: void) { console.log("c", typeof x); } } new C(g());', node: "c object\na\np\n", payload: M, nothing: M, nothingNode: "c undefined\na\n" },
  {
    id: "U11",
    body: 'class A { m(x: void) { console.log("A", typeof x); } } class B extends A { m(x: void) { console.log("B", typeof x); } } for (const a of [new A(), new B()] as A[]) a.m(g());',
    node: "A object\nB object\na\np\np\n",
    payload: M,
    nothing: M,
    nothingNode: "A undefined\nB undefined\na\n",
  },
  { id: "U12", body: 'class A { constructor(x: void) { console.log("A", typeof x); } } class B extends A { constructor() { super(g()); } } new B();', node: "A object\na\np\n", payload: M, nothing: M, nothingNode: "A undefined\na\n" },
  // A void variable that only holds a dynamic value keeps its null.
  { id: "U13", body: 'const v: void = JSON.parse("null"); console.log(v === undefined);', node: "false\na\n", payload: M, nothing: M },
  // `v!`: TypeScript types it never; read, it stops by name.
  { id: "U16", body: "const v = g(); const w = v!; console.log(typeof w);", node: "object\na\np\n", payload: { stop: NEVER }, nothing: { stop: NEVER }, nothingNode: "undefined\na\n" },
  // A function returning a number or a string through a void type: every
  // observer reads it (#686), whatever the value came from.
  { id: "H01", body: "console.log(g());", payloadPrelude: NUMBER, node: "5\na\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  { id: "H02", body: "console.log(g() ?? 1);", payloadPrelude: NUMBER, node: "5\na\n", payload: M, nothing: M, nothingNode: "1\na\n" },
  { id: "H03", body: "console.log(`${g()}`, String(g()));", payloadPrelude: NUMBER, node: "5 5\na\n", payload: M, nothing: M, nothingNode: "undefined undefined\na\n" },
  { id: "H04", body: "console.log(typeof g(), g() === undefined);", payloadPrelude: NUMBER, node: "number false\na\n", payload: M, nothing: M, nothingNode: "undefined true\na\n" },
  { id: "H05", body: "const v = g(); console.log(v ?? 1);", payloadPrelude: NUMBER, node: "5\na\n", payload: M, nothing: M, nothingNode: "1\na\n" },
  // A callback the library keeps to itself hides nothing from the program.
  { id: "H06", body: "[1].forEach((x) => x * 2); console.log(typeof g());", node: "object\na\np\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  // Stored first: a `void` parameter (of a function, a constructor, a
  // method), a variable, a capture.
  { id: "H07", body: "function s(x: void) { console.log(x === undefined); } s(g());", payloadPrelude: NUMBER, node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "H08", body: "function s(x: void) { console.log(typeof x); } s(g());", payloadPrelude: NUMBER, node: "number\na\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  { id: "H09", body: "function s(x: void) { console.log(x); } s(g());", payloadPrelude: STRING, node: "s\na\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  { id: "H10", body: "function s(x: void) { console.log(x == null, Object.is(x, undefined)); } s(g());", payloadPrelude: STRING, node: "false false\na\n", payload: M, nothing: M, nothingNode: "true true\na\n" },
  { id: "H11", body: "class C { constructor(x: void) { console.log(x === undefined); } } new C(g());", payloadPrelude: NUMBER, node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "H12", body: "const v = g(); console.log(Object.is(v, undefined));", payloadPrelude: NUMBER, node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "H13", body: "const v = g(); console.log(v === undefined, v == null);", payloadPrelude: NUMBER, node: "false false\na\n", payload: M, nothing: M, nothingNode: "true true\na\n" },
  { id: "H14", body: "const v = g(); console.log(typeof v, String(v), `${v}`);", payloadPrelude: NUMBER, node: "number 5 5\na\n", payload: M, nothing: M, nothingNode: "undefined undefined undefined\na\n" },
  { id: "H15", body: "const v = g(); const f = () => v; console.log(f() === undefined);", payloadPrelude: NUMBER, node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "H16", body: "let v: void = undefined; v = g(); console.log(Boolean(v), v as undefined);", payloadPrelude: NUMBER, node: "true 5\na\n", payload: M, nothing: M, nothingNode: "false undefined\na\n" },
  { id: "H17", body: "class A { m(x: void) { console.log(typeof x); } } new A().m(g());", payloadPrelude: NUMBER, node: "number\na\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  // A void call that cannot reach the function returning a number reads
  // as Node does.
  { id: "H18", body: "function h(): void {} const r = h(); console.log(r === undefined, h() as undefined, typeof h(), typeof g);", payloadPrelude: NUMBER, node: "true undefined undefined function\na\n", payload: M, nothing: M },
  // Where a value is dropped at a void boundary: a function value's
  // adapter, a dropped null, a rest-parameter adapter, a void function
  // returning another's call, dynamic code's function, a function an
  // array hands back.
  { id: "H19", body: "console.log(g() === undefined);", payloadPrelude: "const n = () => 6;\nconst g: () => void = n;\n", node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "H20", body: "console.log(g() === undefined);", payloadPrelude: "const g: () => void = () => null;\n", node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "H21", body: "const v = g(); console.log(typeof v);", payloadPrelude: "const r = (...xs: number[]) => xs.length;\nconst g: () => void = r;\n", node: "number\na\n", payload: M, nothing: M, nothingNode: "undefined\na\n" },
  { id: "H22", body: "console.log(g() === undefined);", payloadPrelude: "const g5: () => void = () => 5;\nfunction g(): void { return g5(); }\n", node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "H23", body: "console.log(g() === undefined);", payloadPrelude: "const d: any = () => 5;\nconst g: () => void = d;\n", node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  { id: "H24", body: "console.log(g() === undefined);", payloadPrelude: "const fs: (() => void)[] = [];\nfs.push(() => 5);\nconst g = fs[0]!;\n", node: "false\na\n", payload: M, nothing: M, nothingNode: "true\na\n" },
  // The program as a whole.
  {
    id: "P03",
    body: "const r = f(); o.then = (done) => { console.log('then'); done(1); }; await r;",
    prelude: "type Then = (done: (x: number) => void) => void;\ninterface P { n: number; then?: Then }\nconst o: P = { n: 1 };\nconst f: () => void = () => o;\n",
    node: "then\na\n",
    payload: { stop: LATE },
    nothing: M,
  },
  { id: "P04", body: "g(); [1].forEach(() => g());", node: "a\np\np\n", payload: M, nothing: M },
  { id: "P06", body: 'const v = g(); console.log("x");', node: "x\na\np\n", payload: M, nothing: M },
];

const VOID0 = "const g: () => void = () => {};\n";
const OPTIONAL_THEN = "type T = { n: number; then?: (r: (v: void) => void) => void };\nconst g: () => void = (): T => ({ n: 1 });\n";
const SUBCLASS_THEN = "class A { n = 1; }\nclass B extends A { then(r: (v: number) => void) { r(1); } }\nconst mk = (): A => new A();\nconst mb = (): A => new B();\nmb();\nconst g: () => void = mk;\n";
const NUM1 = "const g: (x: number) => void = () => 5;\n";
const alone = (id: string, prelude: string, body: string, node: string, outcome: Outcome = M): MatrixRow =>
  ({ id, prelude, body, node: `${node}\na\n`, payload: outcome, nothing: M });

/** Programs whose `g` is their own: what the function returned, its
 * parameters and the place that reads it. */
export const OWN_ROWS: readonly MatrixRow[] = [
  // A function with fewer parameters than its type.
  alone("A01", NUM1, "console.log(g(1));", "5"),
  alone("A02", NUM1, "console.log(g(1) === undefined, typeof g(1));", "false number"),
  alone("A03", NUM1, "console.log(g(1) ?? 7);", "5"),
  alone("A04", NUM1, "const v = g(1); console.log(Object.is(v, undefined));", "false"),
  alone("A05", 'const g: (x: number) => void = () => "s";\n', "function s(x: void) { console.log(x === undefined); } s(g(1));", "false"),
  alone("A06", "const g: (x?: number) => void = () => 5;\n", "console.log(g());", "5"),
  alone("A07", "", 'function run(cb: (n: number, s: string) => void) { console.log(cb(1, "a")); } run((n) => n * 2);', "2"),
  alone("A08", "", "const o: { cb: (n: number) => void } = { cb: () => 5 }; console.log(o.cb(1));", "5"),
  alone("A09", "", "const fs: ((n: number) => void)[] = [() => 5]; console.log(typeof fs[0]!(2));", "number"),
  alone("A10", NUM1, "const v = g(1); console.log(v === undefined);", "false"),
  // An object that only may have a `then`.
  alone("T01", SUBCLASS_THEN, "console.log(g() === undefined);", "false"),
  alone("T02", OPTIONAL_THEN, "console.log(g() === undefined);", "false"),
  // Through a dynamic value.
  alone("D01", NUMBER, "console.log(g() as unknown);", "5"),
  alone("D02", NUMBER, "console.log((g() as unknown) === undefined);", "false"),
  alone("D03", NUMBER, "console.log(typeof (g() as unknown));", "number"),
  alone("D04", NUMBER, "console.log(String(g() as unknown));", "5"),
  alone("D05", STRING, "const s = g() as unknown as string; console.log(s);", "s"),
  alone("D06", NUMBER, "function s(x: void) { show(x); } function show(u: unknown) { console.log(u); } s(g());", "5"),
  alone("D07", NUMBER, "const u: any = g(); console.log(u + 1);", "6"),
  // Into an element, a field or a union, in a program that binds a `void`
  // parameter: stopped by name until they hold the value (#806).
  alone("K01", NUMBER, "function s(x: void) { console.log([x]); } s(g());", "[ 5 ]", { stop: DROPPED }),
  alone("K02", NUMBER, "function s(x: void) { const y: void | number = x; console.log(y); } s(g());", "5", { stop: DROPPED }),
  alone("K03", NUMBER, "function s(x: void) { console.log({ x }); } s(g());", "{ x: 5 }", { stop: DROPPED }),
  alone("K04", VOID0, "const five = () => 5; five(); function s(x: void) { console.log([x]); } s(g());", "[ undefined ]"),
  // Thrown, switched on, converted, where nothing flows and where 5 does.
  alone("X01", VOID0, "const num = () => 5; num(); const v = g(); try { throw v; } catch (e) { console.log(e === undefined); }", "true"),
  alone("X02", VOID0, "const num = () => 5; num(); try { throw g(); } catch (e) { console.log(e === undefined); }", "true"),
  alone("X03", NUMBER, "try { throw g(); } catch (e) { console.log(e); }", "5"),
  alone("X04", VOID0, "const num = () => 5; num(); const v = g(); console.log(Number(v));", "NaN"),
  alone("X05", NUMBER, "const v = g(); console.log(Number(v), Boolean(v));", "5 true"),
  alone("X06", VOID0, 'const num = () => 5; num(); const v = g(); switch (v) { case undefined: console.log("u"); break; default: console.log("d"); }', "u"),
  alone("X07", NUMBER, 'const w = g(); switch (g()) { default: console.log("d"); case w: console.log("w"); case undefined: console.log("u"); }', "w\nu"),
  alone("X08", NUMBER, 'switch (g()) { case undefined: console.log("u"); default: console.log("d"); }', "d"),
  alone("X09", VOID0, 'const num = () => 5; num(); const v = g(); console.log("" + v);', "undefined"),
  alone("X10", NUMBER, "const v = g(); const w = g(); console.log(v === w, v !== w);", "true false"),
  // Callbacks elsewhere return values; nothing flows to the read.
  alone("C01", VOID0, "let n = 0; setTimeout(() => n++, 0); const v = g(); console.log(v);", "undefined"),
  alone("C02", VOID0, "function run(cb: () => void) { cb(); } let n = 0; run(() => n++); const v = g(); console.log(v, n);", "undefined 1"),
  alone("C03", "const g: (x: number) => void = () => {};\n", "const a: number[] = []; [1].forEach((x) => a.push(x)); const v = g(1); console.log(v === undefined);", "true"),
  // A function declared void that returns an `any` (the gate counts it).
  alone("G01", "function g(x: any): void { return x; }\n", "console.log(g(5) === undefined, typeof g(\"s\"));", "false string"),
  alone("G02", "const g = (x: any): void => x;\n", "const v = g(5); console.log(v === undefined);", "false"),
  // A returned object is the object, not a copy of it (S125).
  alone("I01", "const o = { n: 1 };\nconst g: () => void = () => o;\n", "const v = g(); o.n = 2; console.log(typeof v, (v as unknown) === (g() as unknown));", "object true"),
];

/** The program of `row` under `prelude`: the body, then `console.log("a")`. */
export const programOf = (prelude: string, body: string): string => `${prelude}${body}\nconsole.log("a");\nexport {};\n`;
