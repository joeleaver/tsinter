/* GH #155: `throw undefined` / `throw null` compile (they failed with the
 * internal SC9001 "bare unitLit 'undefined' outside a unionWrap") and throw
 * the value itself, as Node does: a catch binding reads back `e ===
 * undefined` / `e === null` with Node's typeof, printing, conversions and
 * rethrow; `throw void 0` and a binding typed `undefined` / `null` throw
 * the same; `Promise.reject(undefined)` / `Promise.reject(null)` reject
 * with it; and an uncaught one exits 1 after reporting `Uncaught
 * undefined` (SEMANTICS.md S007: Node's own stderr is its source-line
 * report, so stdout and the exit code are what match). GH #163: the same
 * units reached through a comma expression, `(f(), undefined)`, run f
 * first in every position.
 *
 * Every row equals Node (spawned at test time), on the wasm lane and, in
 * the second describe, on the wasm-native lane. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { MAP_MEMBERS, SET_MEMBERS } from "../src/frontend/lowering/stmts/throw-value.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh155-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface Row {
  id: string;
  /** The entry's source (written as main.ts unless `entry` names another). */
  src: string;
  entry?: string;
  /** Ends uncaught: Node and this tier both exit 1 after the same stdout,
   * and this tier's report is `report` (S007). */
  uncaught?: { report: string };
}

const ROWS: Row[] = [
  {
    id: "GH155-01 the issue's repro: throw undefined / throw null are caught as themselves",
    src: `try { throw undefined; } catch (e) { console.log("caught", e); }
try { throw null; } catch (e) { console.log("caught", e); }`,
  },
  {
    id: "GH155-02 a caught undefined / null answers typeof, ===, conversions and inspect as Node's",
    src: `function thrower(k: number): number {
  if (k === 0) throw undefined;
  if (k === 1) throw null;
  return k;
}
for (let k = 0; k < 3; k++) {
  try { console.log("ret", thrower(k)); }
  catch (e) {
    console.log(k, typeof e, e === undefined, e === null, String(e), \`\${e}\`, JSON.stringify(e), e instanceof Error, e ?? "dflt", [e], !e);
  } finally { console.log("fin", k); }
}`,
  },
  {
    id: "GH155-03 throw void 0 and bindings typed undefined / null throw the value",
    src: `try { throw void 0; } catch (e) { console.log("void", e, e === undefined); }
const x: undefined = undefined;
const y: null = null;
try { throw x; } catch (e) { console.log("x", e, typeof e); }
try { throw y; } catch (e) { console.log("y", e, typeof e); }`,
  },
  {
    id: "GH155-04 a caught null rethrows as itself",
    src: `try { try { throw null; } catch (e) { console.log("inner", e); throw e; } } catch (e) { console.log("outer", e, e === null); }
function f(): void { try { throw undefined; } finally { console.log("finally"); } }
try { f(); } catch (e) { console.log("from f", e); }`,
  },
  {
    id: "GH155-05 an async function's throw undefined and Promise.reject(undefined / null) reject with the value",
    src: `async function g(): Promise<number> { throw undefined; }
const p: Promise<number> = Promise.reject(undefined);
p.catch((e) => console.log("rej", e, typeof e, e === undefined));
const q: Promise<string> = Promise.reject(null);
q.catch((e) => console.log("rejn", e, typeof e, e === null));
g().catch((e) => console.log("g", e, e === undefined));
Promise.reject(undefined).catch((e) => console.log("bare", e));
async function h(): Promise<void> {
  try { await p; } catch (e) { console.log("await", e); }
  try { await g(); } catch (e) { console.log("await g", e); throw e; }
}
h().catch((e) => { console.log("h", e); });`,
  },
  {
    id: "GH155-06 JavaScript: throw undefined / null / void 0 and Promise.reject(undefined)",
    entry: "main.js",
    src: `try { throw undefined; } catch (e) { console.log("caught", e, typeof e, e === undefined, [e]); }
try { throw null; } catch (e) { console.log("caught", e, typeof e, e === null, [e]); }
try { throw void 0; } catch (e) { console.log("void", e); }
Promise.reject(undefined).catch((e) => console.log("rej", e));`,
  },
  {
    id: "GH155-07 an uncaught throw undefined exits 1 reporting Uncaught undefined",
    src: `console.log("a");
throw undefined;`,
    uncaught: { report: "Uncaught undefined" },
  },
  {
    id: "GH155-08 an uncaught throw null from a function exits 1 reporting Uncaught null",
    src: `function f(): number { console.log("in f"); throw null; }
console.log(f());`,
    uncaught: { report: "Uncaught null" },
  },
  ...([["undefined", "undefined"], ["null", "null"], ["true", "true"], ["-1.5", "-1.5"], ['"plain"', "plain"], ["[1]", "[object]"]] as const).map(([value, text]): Row => ({
    id: `GH1003-01 a thenable whose then throws ${value}, with nobody listening, reports ${text}`,
    src: `const bad: PromiseLike<void> = {
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> { throw ${value}; },
};
console.log("a");
void (async () => { await bad; })();`,
    uncaught: { report: `Unhandled promise rejection: ${text}` },
  })),
  {
    id: "GH683-05 an uncaught typed record exits 1 (S007: its report names no contents)",
    src: `console.log("a");
throw { a: 1 };`,
    uncaught: { report: "Uncaught [object]" },
  },
  {
    id: "GH683-07 a thrown class instance with a Map field recovers, tests and calls as Node's",
    src: `class B { id = 1; hi(): string { return "hi " + this.id; } }
class D extends B { m = new Map<string, number>(); }
class G extends B { m: Map<string, number>; constructor(m: Map<string, number>) { super(); this.m = m; } }
try { throw new D(); } catch { console.log("recovered"); }
try { throw new D(); } catch (e) { if (e instanceof D) console.log(e.hi(), e.m.size); }
function base(): B { return new D(); }
try { throw base(); } catch (e) { console.log(e instanceof B, e instanceof D); }
try { throw new G(new Map([["a", 1]])); } catch (e) { if (e instanceof G) console.log(e.m.get("a")); }
async function f(): Promise<void> { throw new D(); }
f().catch(() => console.log("async recovered"));
const keep: any = [1];
console.log(keep.length);`,
  },
  {
    id: "GH683-08 a thrown Map and a record holding one read as Node's where nothing inside is read",
    src: `function isErr(u: unknown): boolean { return u instanceof Error; }
const m = new Map<string, number>([["a", 1]]);
function t(v: () => never): void {
  try { v(); } catch (e) {
    const u: unknown = e;
    console.log(typeof e, e ? "truthy" : "falsy", e === null, e == null, e === "x", isErr(e), typeof u);
  }
}
t(() => { throw m; });
t(() => { throw { s: new Set<number>([1]), n: 2 }; });
function keysOf(a: any): string[] { return Object.keys(a); }
try { throw m; } catch (e) { const a: any = e; console.log(JSON.stringify(e), keysOf(a), a.zzz, "get" in a); }
try { throw new Set([1]); } catch (e) { console.log(JSON.stringify(e)); }`,
  },
  {
    id: "GH683-09 .throw() of a union holding an EventEmitter throws it",
    src: `import { EventEmitter } from "node:events";
function* g(): Generator<number, void, unknown> { yield 1; }
const v: (string | EventEmitter)[] = ["s", new EventEmitter()];
for (const x of v) try { g().throw(x); } catch (e) { console.log(typeof e === "string", typeof e); }`,
  },  {
    id: "GH683-12 a thrown subclass rest whose catch drops it runs, with no dynamic read anywhere",
    src: `class RA { a = 1; b = 2; }
class RB extends RA { c = 3; }
function rest(x: RA): never { const { a, ...r } = x; throw r; }
try { rest(new RB()); } catch { console.log("rest caught"); }
try { rest(new RB()); } catch (e) { console.log(e instanceof Error); }`,
  },
  {
    id: "GH683-13 a thrown subclass rest whose catches drop it runs while another catch reads its value dynamically",
    src: `class RA { a = 1; b = 2; }
class RB extends RA { c = 3; }
function rest(x: RA): never { const { a, ...r } = x; throw r; }
try { rest(new RB()); } catch { console.log("rest caught"); }
try { rest(new RB()); } catch (e) { console.log(e instanceof Error); }
try { rest(new RB()); } catch (e: unknown) { if (typeof e === "string") console.log("str"); console.log("unknown"); }
try { rest(new RB()); } catch (e) { try { throw e; } catch { console.log("rethrown"); } }
function outer(): void { function inner(x: RA): never { const { a, ...r } = x; throw r; } function mid(): void { inner(new RB()); } try { mid(); } catch { console.log("nested"); } }
outer();
const m = new Map<string, number>([["a", 1]]);
try { throw m; } catch (e) { console.log(JSON.stringify(e)); }`,
  },
  {
    id: "GH683-04 (#308, #307) a thrown object rest prints its keys, a subclass's extra field included",
    src: `class A { a = 1; b = 2; }
class B extends A { c = 3; }
function f(x: A): never { const { a, ...r } = x; throw r; }
try { f(new A()); } catch (e) { console.log(e); }
try { f(new B()); } catch (e) { console.log(e); }`,
  },
  /* GH #683: converting a class instance holding a Map to a string reads
   * only its member names — the conversion never reads the Map, so it
   * must not stop for it (a conversion once snapshotted every field). */
  {
    id: "GH683-17 a caught class instance holding a Map converts to a string as Node's when its chain declares no conversion",
    src: `class B0 { n = 1; }
class H extends B0 { m = new Map<string, number>(); }
try { throw new H(); } catch (e: any) { console.log(String(e)); console.log(\`\${e}\`); console.log("" + e, e + "", \`<\${e}>\`); }
try { throw new H(); } catch (e) { console.log(String(e), \`\${e}\`); }
try { throw new H(); } catch (e: any) { console.log(+e, [e].join("|"), \`\${[e, 1]}\`); }
const a: any = new H();
console.log(String(a), \`\${a}\`, "" + a, a + "");
// A null-prototype object in the program makes ToPrimitive ask each
// object's prototype, which a view answers without reading a field.
const np: any = Object.create(null);
np.k = 1;
console.log(np.k, String(a));`,
  },
  {
    id: "GH683-18 a caught class instance holding a Map converts through its own toString, toString getter or valueOf",
    src: `class T { m = new Map<string, number>([["a", 1]]); toString(): string { return "T!" + this.m.size; } }
class V { m = new Set<number>(); valueOf(): number { return 42; } }
class G { m = new Map<string, number>(); get toString(): () => string { return () => "G!"; } }
try { throw new T(); } catch (e: any) { console.log(String(e), \`\${e}\`, "" + e, e + ""); }
try { throw new V(); } catch (e: any) { console.log(String(e), \`\${e}\`, "" + e, e + ""); }
try { throw new G(); } catch (e: any) { console.log(String(e), \`\${e}\`); }
const t: any = new T();
console.log(String(t), "" + t);`,
  },
  {
    id: "GH683-19 a caught subclass holding a Map converts through the toString it inherits",
    src: `class TB { s = new Set<number>(); toString(): string { return "TB"; } }
class TS extends TB { k = new Map<string, string>(); }
try { throw new TS(); } catch (e: any) { console.log(String(e), \`\${e}\`, "" + e, e + ""); }
const t: any = new TS();
console.log(String(t), \`\${t}\`);`,
  },
  {
    id: "GH683-21 a caught class holding a Map converts through a toString inherited from two levels up",
    src: `class A0 { toString(): string { return "A0"; } }
class A1 extends A0 { k = 1; }
class A2 extends A1 { m = new Map<string, number>(); }
try { throw new A2(); } catch (e: any) { console.log(String(e), \`\${e}\`, "" + e, e + 1); }
const a: any = new A2();
console.log(String(a), \`\${a}\`, a + "");`,
  },
  {
    id: "GH683-22 a caught class converts through a toString arrow-function field, with and without a Map",
    src: `class F { m = new Map<string, number>(); toString = (): string => "F"; }
class F2 { n = 1; toString = (): string => "F2"; }
try { throw new F2(); } catch (e: any) { console.log(String(e), \`\${e}\`, "" + e); }
try { throw new F(); } catch (e: any) { console.log(String(e), \`\${e}\`, "" + e); }`,
  },
  {
    id: "GH683-23 a caught class holding a Map converts through valueOf, or Object's, in a template, + 1 and Number()",
    src: `class V { m = new Map<string, number>(); valueOf(): number { return 42; } }
class W { m = new Map<string, number>(); }
try { throw new W(); } catch (e: any) { console.log(\`\${e}\`, e + 1, Number(e)); }
try { throw new V(); } catch (e: any) { console.log(\`\${e}\`, e + 1, Number(e)); }
const w: any = new W(); const v: any = new V();
console.log(\`\${w}\`, w + 1, Number(w), \`\${v}\`, v + 1, Number(v));`,
  },
  /* GH #163: a comma expression ending in undefined / null is a unit WITH
   * effects: every position runs its left operands, then takes the unit
   * (they were dropped, or failed with SC9001). */
  {
    id: "GH163-01 the issue's repro: (f(), undefined) into unknown / any runs f, and throw (f(), undefined / null) throws the unit",
    src: `const a: unknown = (console.log("s"), undefined); console.log(a);
const b: any = (console.log("s2"), null); console.log(b);
try { throw (console.log("side"), undefined); } catch (e) { console.log("c", e); }
try { throw (console.log("side2"), null); } catch (e) { console.log("c2", e, e === null); }`,
  },
  {
    id: "GH163-02 (f(), unit) in a union slot, Promise.reject, &&, ||, a ternary, call arguments, elements and fields",
    src: `function log(s: string): void { console.log(s); }
function t(): boolean { log("t"); return true; }
function f(): boolean { log("f"); return false; }
const c: string | undefined = (log("u1"), undefined); console.log(c);
Promise.reject((log("r"), undefined)).catch((e) => console.log("rej", e));
const q = t() && (log("and"), undefined); console.log(q);
const o1 = f() || (log("or"), null); console.log(o1);
const o2 = (log("n1"), (log("n2"), undefined)) || "dflt"; console.log(o2);
const o3 = t() ? (log("then"), undefined) : 3; console.log(o3);
const o4 = f() ? 3 : (log("else"), null); console.log(o4);
const o5: unknown = (log("a"), (log("b"), undefined)); console.log(o5);
function takesOpt(x?: number): void { console.log("opt", x); }
takesOpt((log("arg"), undefined));
function takesU(x: unknown): void { console.log("u", x); }
takesU((log("arg2"), null));
const arr: (number | undefined)[] = [1, (log("el"), undefined)]; console.log(arr);
const obj: { a?: number | null } = { a: (log("fld"), null) }; console.log(obj);`,
  },
  {
    id: "GH163-03 return (f(), unit): typed, unknown and void returns, concise bodies, a generator's and an async function's",
    src: `function log(s: string): void { console.log(s); }
function r1(): number | undefined { return (log("ret"), undefined); }
console.log(r1());
function r2(): unknown { return (log("ret2"), null); }
console.log(r2());
const r3 = (): string | null => (log("arrow"), null);
console.log(r3());
const vf = (): void => (log("vbody"), undefined);
vf();
const vf2: () => void = () => (log("vbody2"), null);
vf2();
function* g1(): Generator<number, undefined> { yield 1; return (log("gret"), undefined); }
const it = g1(); console.log(it.next()); console.log(it.next());
for (const v of g1()) console.log("v", v);
function* g2(): Generator<number, number | null> { yield 2; return (log("gret2"), null); }
const it2 = g2(); console.log(it2.next()); console.log(it2.next());
class L {
  list = [1, 2];
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    return { throw: (log("member"), undefined), next: () => i < this.list.length ? { value: this.list[i++]!, done: false } : { value: undefined, done: true } };
  }
}
for (const v of new L()) console.log("l", v);
async function af(): Promise<undefined> { return (log("async"), undefined); }
af().then(() => console.log("af done"));`,
  },
  {
    id: "GH163-04 (f(), unit) as a statement, a console.log argument and an operand of ===",
    src: `function log(s: string): void { console.log(s); }
(log("stmt"), undefined);
(log("stmt2"), (log("stmt3"), null));
console.log((log("cl"), undefined));
console.log(String(1), (log("mid"), null), String(2));
console.log((log("eq"), undefined) === undefined, (log("eq2"), null) === undefined);`,
  },
  {
    id: "GH163-05 JavaScript: (f(), unit) thrown, rejected and passed to a function",
    entry: "main.js",
    src: `function take(x) { console.log("took", x); }
try { throw (console.log("side"), undefined); } catch (e) { console.log("c", e); }
take((console.log("arg"), null));
Promise.reject((console.log("r"), undefined)).catch((e) => console.log("rej", e));
console.log("end");`,
  },
  {
    id: "GH163-06 (f(), unit) tested for truthiness: !, !!, a ternary, if, while, do-while and for conditions run f, then read false",
    src: `function L(s: string): void { console.log(s); }
console.log(!(L("not"), undefined));
console.log(!!(L("nn"), null));
console.log((L("c"), null) ? "T" : "F");
console.log((L("n1"), (L("n2"), undefined)) ? 1 : 2);
if ((L("if"), undefined)) {} else console.log("else");
while ((L("wh"), null)) {}
let i = 0;
do { i++; } while ((L("dw"), undefined));
for (; (L("for"), null);) {}
console.log("i", i);`,
  },
  {
    id: "GH163-07 (f(), unit) stored under an unknown-valued index signature, computed and literal keys, nested",
    src: `function L(s: string): void { console.log(s); }
const r: Record<string, unknown> = {};
const k = "x";
r[k] = (L("rk"), undefined);
r["y"] = (L("ry"), null);
r[k + "z"] = (L("r1"), (L("r2"), undefined));
console.log(Object.keys(r), JSON.stringify(r), r.x, r.y);`,
  },
  {
    id: "GH163-08 nested (f(), (g(), unit)) operands of === and !== run every operand, in order",
    src: `function L(s: string): void { console.log(s); }
console.log((L("f"), (L("g"), null)) === null);
console.log((L("h"), undefined) === (L("i"), (L("j"), undefined)));
console.log((L("k"), (L("l"), null)) !== undefined);`,
  },
  {
    id: "GH163-09 JavaScript: a comma expression ending in an absent key's read, nested, under ??, and a unit in a condition",
    entry: "main.js",
    src: `function L(s) { console.log(s); }
const o = {};
console.log((L("q1"), o.w) ?? "d1");
console.log((L("q2"), (L("q3"), o.w)) ?? "d2");
if ((L("if"), null)) console.log("then"); else console.log("else");
const r = {}; r["a"] = (L("ja"), undefined); console.log(Object.keys(r));`,
  },
  {
    id: "GH163-10 (f(), unit) == null / != null run f before the fold",
    src: `function L(s: string): void { console.log(s); }
console.log((L("le"), null) == null, (L("le2"), undefined) != null);`,
  },
  {
    id: "GH163-11 (f(), unit) crossing into an any array element and an any object's property runs f",
    src: `function L(s: string): void { console.log(s); }
const arr: any[] = [(L("e"), null)];
const o: any = { p: (L("f"), undefined) };
console.log(arr, o);`,
  },
  {
    id: "GH163-12 (f(), undefined) as an argument the lowering evaluates for effect alone: split's limit, lastIndexOf's position, after the receiver",
    src: `function L(s: string): void { console.log(s); }
function s(): string { L("s"); return "a,b"; }
console.log(s().split(",", (L("sp"), undefined)).length);
console.log(s().lastIndexOf(",", (L("li"), (L("li2"), undefined))));`,
  },
  {
    id: "GH163-13 process.exitCode = (f(), unit) and assert.deepStrictEqual of two (f(), undefined) run every f, in order",
    src: `import assert from "node:assert";
function L(s: string): void { console.log(s); }
process.exitCode = 3;
process.exitCode = (L("ec"), undefined);
assert.deepStrictEqual((L("de1"), undefined), (L("de2"), undefined));
console.log("done");`,
  },
  {
    id: "GH163-14 evaluation order around (f(), unit): a keyed store's key first, a ternary arm and a loop condition each time, an operand after another",
    src: `function L(s: string): void { console.log(s); }
function g(): number { L("g"); return 1; }
function k(): string { L("k"); return "key"; }
const r: Record<string, unknown> = {};
r[k()] = (L("v"), null);
console.log(JSON.stringify(r));
console.log(g() === 2 ? (L("no"), undefined) : (L("yes"), null));
let i = 0;
while ((L("w" + i), undefined) || i++ < 2) { L("body"); }
console.log(g() + ((L("pl"), undefined) || 2));
const b = g() > 5;
console.log(b && (L("skipped"), undefined) === undefined, !b || (L("skipped"), null) == null);`,
  },
  {
    id: "GH797-1 a (f(), unit) argument of console.log / util.format / util.inspect runs f under %s, %j, %O, %o, a rest slot and inspect",
    src: `import * as util from "util";
function L(s: string): void { console.log(s); }
console.log("%s", 1, (L("rest"), undefined));
console.log("x%sy", (L("s1"), null));
console.log("%s", (L("s2"), undefined), 3);
console.log(util.format("%s-%s", (L("u1"), undefined), "x"));
console.log(util.inspect((L("i1"), null)));
console.log(util.format("%j %O %o", (L("j1"), undefined), (L("O1"), null), (L("o2"), undefined)));`,
  },
];

/* GH #683: a typed value that is thrown keeps its contents
 * (tests/corpus/3266, 3267). A read inside what has no dynamic form, or no
 * dynamic printing, ends the program by name where the binding is read —
 * it once read as an empty object; throwing it never does. */
const STOPS: { id: string; src: string; stdout: string; stop: string }[] = [
  {
    id: "GH683-01 a thrown Map is caught; a dynamic read of it stops",
    src: `const m = new Map<string, number>([["a", 1]]);
try { throw m; } catch { console.log("caught"); }
try { throw m; } catch (e) { console.log(e instanceof Error, typeof e === "string"); }
try { throw m; } catch (e) { const x: any = e; console.log(x.size); }`,
    stdout: "caught\nfalse false\n",
    stop: "reading a caught value that has no dynamic form",
  },
  {
    id: "GH683-02 String() of a thrown Set stops",
    src: `try { throw new Set([1]); } catch (e) { console.log(String(e)); }`,
    stdout: "",
    stop: "reading a caught value that has no dynamic form",
  },
  {
    id: "GH683-03 printing a thrown class instance stops, as printing it from an any does",
    src: `class P { x = 1; }
try { throw new P(); } catch (e) { const a: any = e; console.log(a.x); console.log(e); }`,
    stdout: "1\n",
    stop: "printing a 'P' instance shared with dynamic code",
  },
  {
    id: "GH683-10 String() of a thrown function stops: its source text is not kept",
    src: `function h(): number { return 1; }
try { throw h; } catch (e) { console.log(typeof e); console.log(String(e)); }`,
    stdout: "function\n",
    stop: "converting a compiled function to a string",
  },
  {
    id: "GH683-11 a read inside a thrown record holding a Map stops",
    src: `try { throw { m: new Map<string, number>(), n: 2 }; } catch (e) { const a: any = e; console.log(typeof a); console.log(a.n); }`,
    stdout: "object\n",
    stop: "reading a caught value that has no dynamic form (a thrown '{ m: Map<string, number>; n: number }')",
  },
  /* Node prints 2, 2 2 [ 'a', 'z' ] and 2 2 true. Develop printed 2 for the
   * first only by chance (its catch saw a detached copy) and was silently
   * wrong for the other two (2 undefined [ 'z' ], 2 undefined false). The
   * stop matches the S115 stop an any binding of a C gives outside a catch.
   * GH #738: lifting S115 for class instances turns these into Node rows. */
  {
    id: "GH683-14 adding a property to a caught class instance through an any stops (S115)",
    src: `class C { a = 1; }
try { throw new C(); } catch (e) { const d: any = e; d.z = 2; console.log(d.z); }`,
    stdout: "",
    stop: "Cannot add a property to a 'C' instance shared from typed code",
  },
  {
    id: "GH683-15 adding a property to a caught class instance, read again through a second any, stops (S115)",
    src: `class C { a = 1; }
try { throw new C(); } catch (e) { const d: any = e; d.z = 2; const d2: any = e; console.log(d.z, d2.z, Object.keys(d)); }`,
    stdout: "",
    stop: "Cannot add a property to a 'C' instance shared from typed code",
  },
  {
    id: "GH683-16 adding a property to a caught class instance also held in an any stops (S115)",
    src: `class C { a = 1; }
const k = new C();
try { throw k; } catch (e) { const d: any = e; d.z = 2; const o: any = k; console.log(d.z, o.z, d === o); }`,
    stdout: "",
    stop: "Cannot add a property to a 'C' instance shared from typed code",
  },
  /* Node prints M1: this toString reads the Map through an any, which
   * has no dynamic form, so the conversion stops where it reads it. */
  {
    id: "GH683-20 a caught class's toString that reads its Map field dynamically stops",
    src: `class M { m = new Map<string, number>([["a", 1]]); toString(): string { const s: any = this; return "M" + s.m.size; } }
console.log("before");
try { throw new M(); } catch (e: any) { console.log(String(e)); }`,
    stdout: "before\n",
    stop: "a 'Map<string, number>' value reaching dynamic code from a class instance shared with it",
  },
];

function write(row: Pick<Row, "id" | "src" | "entry">, backend: string): string {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, row.entry ?? "main.ts");
  writeFileSync(entry, row.src + "\n");
  return entry;
}

function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function nativeRun(path: string): Promise<Out> {
  try {
    const p = run(path, [], { encoding: "utf8" });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, exitCode: err.code };
  }
}

async function ours(row: Pick<Row, "id" | "src" | "entry">, backend: "wasm" | "wasm-native"): Promise<{ entry: string; got: Out }> {
  const entry = write(row, backend);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const got: Out = backend === "wasm"
    ? await runWasm(res.binaryPath!).then(
        (r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }),
        // A trap is the tier's exit-1 channel: compare what it printed.
        () => runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 })),
      )
    : await nativeRun(res.binaryPath!);
  return { entry, got };
}

async function check(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const { entry, got } = await ours(row, backend);
  const node = nodeRun(entry);
  if (row.uncaught !== undefined) {
    expect(node.exitCode).toBe(1);
    expect(got.exitCode, row.id).toBe(1);
    expect(got.stdout, row.id).toBe(node.stdout);
    expect(got.stderr.split("\n")[0], row.id).toBe(row.uncaught.report);
    return;
  }
  expect(node.exitCode).toBe(0);
  expect(got, row.id).toEqual(node);
}

describe("GH #155: throw undefined / throw null (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("GH #155: throw undefined / throw null (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`GH #683: a thrown value with no dynamic form stops where it is read (${backend} lane)`, () => {
    test.for(STOPS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
      const { got } = await ours(row, backend);
      expect(got.stdout, row.id).toBe(row.stdout);
      expect(got.stderr, row.id).toContain(row.stop);
      expect(got.exitCode, row.id).toBe(1);
    }, 600_000);
  });
}

test("GH #683: an opaque Map / Set view knows every member name Node's prototype chain has", () => {
  const names = (o: object): string[] => Object.getOwnPropertyNames(o);
  for (const [proto, members] of [[Map.prototype, MAP_MEMBERS], [Set.prototype, SET_MEMBERS]] as const) {
    for (const n of [...names(proto), ...names(Object.prototype)]) expect(members, n).toContain(n);
  }
});
