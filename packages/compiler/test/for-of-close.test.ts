/* GH #950: a for-of driven by the generator protocol closes its iterator on
 * every way out but exhaustion, as Node does: `return`, `throw` and a
 * labeled jump past the loop as well as `break`. Each exit is crossed with
 * each kind of iterator, in sync functions, async functions and generators,
 * alone, nested, and inside a try. */
import { describe, test } from "vitest";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("for-of-close");

const LITERAL = (close: string): string => `{ let n = 0; return {
  next(): IteratorResult<number> { n++; return n < 4 ? { value: n, done: false } : { value: undefined, done: true }; },${close} }; }`;

const PRELUDE = `export {};
const ev: string[] = []; const log = (s: string): void => { ev.push(s); };
const say = (s: string): string => { log("say"); return s; };
const boom = (x: number): void => { if (x === 2) throw new Error("boom"); };
const msg = (e: unknown): string => e instanceof Error ? e.message : String(e);
async function later(x: number): Promise<string> { await null; log("lt"); return "L" + x; }
async function rejects(): Promise<string> { await null; throw new Error("rej"); }
process.on("unhandledRejection", () => { log("unhandled"); });
type G = Generator<number, void, unknown>;
function* withFinally(): G { try { yield 1; yield 2; yield 3; } finally { log("F"); } }
function* plain(): G { yield 1; yield 2; yield 3; }
function* finallyThrows(): G { try { yield 1; yield 2; yield 3; } finally { log("FT"); throw new Error("ft"); } }
function* finallyYields(): G { try { yield 1; yield 2; } finally { log("a"); yield 9; log("b"); } }
function* nextThrows(): G { try { yield 1; throw new Error("nx"); } finally { log("F"); } }
function* nested(): G { for (const q of withFinally()) yield q; }
class GenClass { *[Symbol.iterator](): G { try { yield 1; yield 2; yield 3; } finally { log("CF"); } } }
class ObjClass { [Symbol.iterator](): Iterator<number> ${LITERAL(` return(): IteratorResult<number> { log("R" + n); return { value: 0, done: true }; }`)} }
class ObjThrows { [Symbol.iterator](): Iterator<number> ${LITERAL(` return(): IteratorResult<number> { log("RT"); throw new Error("rt"); }`)} }
class NoReturn { [Symbol.iterator](): Iterator<number> ${LITERAL("")} }
class Step { n = 0; next(): IteratorResult<number> { this.n++; return this.n < 4 ? { value: this.n, done: false } : { value: undefined, done: true }; }
  return(): IteratorResult<number> { log("S" + this.n); return { value: 0, done: true }; } }
class StepClass { [Symbol.iterator](): Iterator<number> { return new Step(); } }
class Values { a = [1, 2, 3]; [Symbol.iterator](): IterableIterator<number> { return this.a.values(); } }
interface Rec { [Symbol.iterator](): Iterator<number>; }
const record: Rec = { [Symbol.iterator](): Iterator<number> ${LITERAL(` return(): IteratorResult<number> { log("RR" + n); return { value: 0, done: true }; }`)} };
let held: G = plain();
const hold = (): G => { held = plain(); return held; };
const flush = (id: string): void => { const h = held.next(); console.log(id + " " + ev.join(" ") + (h.done === true ? " done" : " open" + String(h.value))); ev.length = 0; held = plain(); };
function runSync(id: string, f: () => string): void { try { log("=" + f()); } catch (e) { log("!" + msg(e)); } flush(id); }
async function runAsync(id: string, f: () => Promise<string>): Promise<void> { try { const p = f(); log("sync"); log("=" + await p); } catch (e) { log("!" + msg(e)); } flush(id); }
function runGen(id: string, g: Generator<number, string, unknown>, how: string): void {
  try { for (let n = 1; n < 30; n++) {
    const r = how === "next" || n !== 3 ? g.next() : how === "return" ? g.return("RV") : g.throw(new Error("inj"));
    log((r.done === true ? "=" : "<") + String(r.value)); if (r.done === true) break;
  } } catch (e) { log("!" + msg(e)); }
  flush(id);
}
`;

const ITERATORS = [
  "withFinally()", "plain()", "finallyThrows()", "finallyYields()", "nextThrows()", "nested()", "hold()",
  "new GenClass()", "new ObjClass()", "new ObjThrows()", "new NoReturn()", "new StepClass()", "new Values()", "record",
];

/** The loop's body; one that names `outer` runs in a loop of that label. */
const EXITS: Record<string, string> = {
  exhausted: "if (x === 1) continue; log('x' + x);",
  "break": "if (x === 2) break;",
  "return": "if (x === 2) return say('v');",
  "throw": "boom(x);",
  breakOuter: "if (x === 2) break outer;",
  continueOuter: "if (x === 2) continue outer;",
  inFinally: "try { if (x === 2) return say('v'); } finally { log('uf'); }",
  inCatch: "try { if (x === 2) return say('v'); boom(x + 1); } catch { log('uc'); }",
  inLoop: "for (const c of 'ab') { if (x === 2 && c === 'b') return c; } for (const k of [1, 2]) { if (x === 2 && k === 2) return 'k'; }",
};

const ASYNC_EXITS: Record<string, string> = {
  promise: "if (x === 2) return later(x);",
  rejected: "try { if (x === 2) return rejects(); } catch { log('uc'); }",
  awaited: "if (x === 2) return await later(x);",
  awaitThrows: "if (x === 2) await rejects();",
};

const PLACES: ((loop: string) => string)[] = [
  (l) => l,
  (l) => `for (const y of withFinally()) { log('y' + y); ${l} if (y === 2) break; }`,
  (l) => `try { ${l} log('after'); } catch (e) { log('c:' + msg(e)); } finally { log('fin'); }`,
];

/** Every exit over every iterator, in the places by turns. */
function grid(id: string, exits: Record<string, string>, first: string, declare: (f: string, body: string) => string, drive: (label: string, f: string) => string): Row {
  let decls = "";
  let main = "";
  let n = 0;
  for (const it of ITERATORS) {
    for (const [exit, body] of Object.entries(exits)) {
      const f = `f${n}`;
      const loop = `for (const x of ${it}) { ${first} ${body} }`;
      decls += `${declare(f, `${PLACES[n++ % PLACES.length]!(body.includes("outer") ? `outer: for (const o of [1, 2]) { log('o' + o); ${loop} }` : loop)} return "end";`)}\n`;
      main += `${drive(`${it}.${exit}`, f)}\n`;
    }
  }
  return { id, files: { "main.ts": `${PRELUDE}${decls}async function main(): Promise<void> {\n${main}}\nawait main();\n` } };
}

const asyncFn = (f: string, body: string): string => `async function ${f}(): Promise<string> { ${body} }`;
const generator = (f: string, body: string): string => `function* ${f}(): Generator<number, string, unknown> { yield 0; ${body} }`;
const driveAsync = (label: string, f: string): string => `await runAsync("${label}", ${f});`;
const driveGen = (label: string, f: string): string => ["next", "return", "throw"].map((how) => `runGen("${label}.${how}", ${f}(), "${how}");`).join(" ");

const GRIDS: Row[] = [
  grid("sync", EXITS, "", (f, body) => `function ${f}(): string { ${body} }`, (label, f) => `runSync("${label}", ${f});`),
  grid("async", { ...EXITS, ...ASYNC_EXITS }, "", asyncFn, driveAsync),
  grid("async-awaits", { ...EXITS, ...ASYNC_EXITS }, "await null;", asyncFn, driveAsync),
  grid("generator", EXITS, "", generator, driveGen),
  grid("generator-yields", EXITS, "yield x * 10;", generator, driveGen),
];

const HEAD = `export {};
const msg = (e: unknown): string => e instanceof Error ? e.message : String(e);
function* fin(tag: string): Generator<number, void, unknown> { try { yield 1; yield 2; yield 3; } finally { console.log(tag); } }
`;

const PROGRAMS: Row[] = [
  {
    // The loop's variables: a default or a pattern that throws closes too.
    id: "heads",
    files: {
      "main.ts": `${HEAD}
function* pairs(): Generator<{ a?: number; b: number }, void, unknown> { try { yield { a: 1, b: 1 }; yield { b: 2 }; } finally { console.log("pairs"); } }
const bad = (): number => { throw new Error("default"); };
try { for (const { a = bad(), b } of pairs()) console.log(a, b); } catch (e) { console.log(msg(e)); }
function entry(k: string): number { for (const [s, n] of entries()) if (s === k) return n; return -1; }
function* entries(): Generator<[string, number], void, unknown> { try { for (const e of new Map([["a", 1], ["b", 2]])) yield e; } finally { console.log("entries"); } }
console.log(entry("a"), entry("z"));
`,
    },
  },
  {
    // What a return may answer, void calls and inferred types among them.
    id: "returned-values",
    files: {
      "main.ts": `${HEAD}
function none(): void { for (const x of fin("none")) if (x === 2) return; }
function call(n: number): void { for (const x of fin("call")) if (x === n) return console.log("called"); console.log("fell"); }
function opt(): number | undefined { for (const x of fin("opt")) { if (x === 2) return; if (x === 9) return x; } return 7; }
function obj(): { n: number; s?: string } | null { for (const x of fin("obj")) { if (x === 1) continue; return x === 2 ? { n: x, s: "s" } : null; } return null; }
function any(): any { for (const x of fin("any")) if (x === 2) return [x, "a"]; return 0; }
function mixed(n: number) { for (const x of fin("mixed")) { if (n === 1) return x; if (n === 2) return "s" + x; if (n === 3) return null; } return undefined; }
function fn(): () => number { for (const x of fin("fn")) if (x === 2) return () => x * 10; return () => 0; }
const never = (): never => { for (const x of fin("never")) throw new Error("never" + x); throw new Error("end"); };
const kept: (() => number)[] = []; function boxes(): number { for (const x of fin("boxes")) { let k = x; kept.push(() => k++); if (x === 2) return k; } return 0; }
none(); call(2); call(9); console.log(opt(), obj(), any(), mixed(1), mixed(2), mixed(3), mixed(4), fn()()); try { never(); } catch (e) { console.log(msg(e)); }
console.log(boxes(), kept.map((c) => c()), kept.map((c) => c()));
`,
    },
  },
  {
    // Generators that outlive the loop, run themselves, or yield while closing.
    id: "generators-kept",
    files: {
      "main.ts": `${HEAD}
type G = Generator<number, void, unknown>;
function ret(g: G): number { for (const x of g) if (x === 2) return x; return -1; }
const a = fin("a"); console.log(ret(a), a.next().done, ret(a));
const b = fin("b"); try { for (const x of b) if (x === 2) throw new Error("x" + x); } catch (e) { console.log(msg(e)); } console.log(b.next().done);
const c = fin("c"); for (const x of c) console.log(x); console.log(ret(c));
let self: G; function* again(): G { try { yield 1; for (const y of self) console.log("never", y); } catch (e) { console.log(msg(e)); yield 5; } finally { console.log("again"); } }
self = again(); for (const x of self) { console.log("self", x); if (x === 5) break; }
const own = fin("own"); try { for (const x of own) { own.return(); if (x === 1) throw new Error("closed"); } } catch (e) { console.log(msg(e)); }
function* slow(): Generator<number, number, unknown> { try { yield 1; } finally { console.log("s1"); yield 2; console.log("s2"); } return 3; }
const s = slow(); const first = (g: Generator<number, number, unknown>): number => { for (const x of g) return x; return 0; }; console.log(first(s), s.next().done, s.next());
interface T { v: number; kids: T[] } const tree: T = { v: 1, kids: [{ v: 2, kids: [{ v: 3, kids: [] }] }, { v: 4, kids: [] }] };
function* walk(t: T): G { try { yield t.v; for (const k of t.kids) for (const x of walk(k)) yield x; } finally { console.log("w" + t.v); } }
for (const x of walk(tree)) if (x === 3) break; console.log(((): number => { for (const x of walk(tree)) if (x === 3) return x; return 0; })());
`,
    },
  },
  {
    // A return() only some instances have: a subclass's, or a field's.
    id: "iterator-classes",
    files: {
      "main.ts": `export {};
type R = { value: number; done: boolean };
class It { n = 0; next(): R { this.n++; return { value: this.n, done: this.n > 3 }; } }
class Sub extends It { return(): R { console.log("sub", this.n); return { value: 0, done: true }; } }
class Field extends It { return = (): R => { console.log("field", this.n); throw new Error("close"); }; }
class Throws extends It { next(): R { if (this.n === 1) throw new Error("next"); return super.next(); } return(): R { console.log("BAD"); return { value: 0, done: true }; } }
const make = (k: number): It => k === 0 ? new Sub() : k === 1 ? new Field() : k === 2 ? new Throws() : new It();
class Bare { k: number; constructor(k: number) { this.k = k; } [Symbol.iterator](): It { return make(this.k); } }
class Declared { k: number; constructor(k: number) { this.k = k; } [Symbol.iterator](): Iterator<number> { return make(this.k); } }
const loops = [
  (k: number, how: string): string => { outer: for (const q of [1, 2]) for (const x of new Bare(k)) { if (x !== 2) continue; if (how === "r") return "r" + q; if (how === "t") throw new Error("body"); if (how === "c") continue outer; if (how === "b") break; } return "end"; },
  (k: number, how: string): string => { outer: for (const q of [1, 2]) for (const x of new Declared(k)) { if (x !== 2) continue; if (how === "r") return "r" + q; if (how === "t") throw new Error("body"); if (how === "c") continue outer; if (how === "b") break; } return "end"; },
];
for (const loop of loops) for (const k of [0, 1, 2, 3]) for (const how of ["r", "t", "c", "b", "n"]) { try { console.log(k, how, loop(k, how)); } catch (e) { console.log(k, how, String(e)); } }
async function waits(k: number): Promise<number> { for (const x of new Bare(k)) { await null; if (x === 2) return x; } return 0; }
for (const k of [0, 1, 2, 3]) { try { console.log(await waits(k)); } catch (e) { console.log(String(e)); } }
`,
    },
  },
  {
    // process.exit() ends the program without closing anything.
    id: "exit",
    files: { "main.ts": `${HEAD}process.on("exit", (c) => { console.log("exit", c); });\nfunction run(): number { for (const x of fin("closed")) if (x === 2) process.exit(0); return 0; }\nrun();\n` },
  },
  {
    // `return f()` of a void f, crossing a finally.
    id: "void-return-in-finally",
    files: {
      "main.ts": `export {};
const say = (s: string): void => { console.log(s); };
function f(n: number): void { while (n < 5) { try { n++; if (n > 2) return say("r" + n); } catch (e) { say("x"); throw e; } finally { say("f" + n); } } say("end"); }
f(1); f(9);
`,
    },
  },
];

describe("a for-of closes its iterator on every way out (GH #950)", () => {
  for (const r of [...GRIDS, ...PROGRAMS]) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});
