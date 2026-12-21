/* GH #613: a statement `yield*` over a dynamic value. The values that
 * delegate exactly are in tests/corpus/3235-yield-star-dynamic-array.ts
 * (both lanes) and YSD-01 here (an untyped Map, JavaScript only); an
 * instance of an iterable class is wasm-class-iterator-dynamic.test.ts's. The rows
 * below them pin the run-time refusals: an object, which may carry an
 * iterator the dynamic value does not show, and the TypeError of an operand
 * or a position whose V8 wording is not known.
 *
 * GH #677 (the GR rows at the end): a generator whose yield channel is any
 * or unknown carries its return value — `Generator<any>`, `Generator<any,
 * any, any>`, `Generator<unknown, unknown>` and an inferred any generator
 * finish with the returned value, as Node's do, and one typed
 * `Generator<any, void>` still flows into a `Generator<any>` slot. A
 * value returned beside a concrete yield channel whose TReturn is
 * defaulted (`Generator<number>`), or an any value under a void TReturn,
 * is parked on its own generator object: for-of, spread and `yield*` drop
 * it as Node does (GR-04), a `.next()`, `.return()` or `.throw()` the
 * program writes answers with it (GR-R1..R3), and another generator of the
 * same type is untouched (GR-06). A value the result record has no arm
 * for stops by name where a written resume reads it (GR-F2); a union
 * value decides by its run-time arm (S163: GR-08, GR-F3); a unit with
 * effects runs them (GR-09), a subclass instance takes its base's arm
 * (GR-10) and a wider record takes none (GR-F4). A dynamic
 * `yield*` closed by a `.return()` of the undefined matches Node; one
 * closed by `.return(value)` stops by name (GR-05, GR-F1). */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("wasm-yield-star-dynamic");

const MAP: Row = {
  id: "YSD-01 an untyped Map delegates to its live entries",
  files: {
    "main.js": `const m = new Map();
m.set("a", 1);
m.set("b", 2);
function* g(x) { yield* x; }
const it = g(m);
console.log(it.next());
m.delete("b");
m.set("c", 3);
console.log(it.next(), it.next());
const t = g(m);
t.next();
try { t.throw(new Error("q")); } catch (e) { console.log(e.name, e.message); }
const r = g(m);
r.next();
console.log(r.return());
`,
  },
};

const OBJECT = "'yield*' over an object held in a dynamic value is not supported yet";
const TEXT = "the TypeError of a 'yield*' over this expression when its value is not iterable is not supported yet";
const over = (decl: string, value: string): string => `${decl}
function* g(v: any): Generator<any> { yield "before"; yield* v; }
try { for (const v of g(${value})) console.log(v); } catch (e: any) { console.log(e.message); }
`;

const FENCED: { id: string; main: string; before: string; fence: string }[] = [
  {
    id: "YSD-R1 an instance of a class without [Symbol.iterator]() stops by name",
    main: over("class K { x = 7; }", "new K()"),
    before: "before\n",
    fence: OBJECT,
  },
  {
    id: "YSD-R2 a plain object stops by name",
    main: over("", "{ a: 1 }"),
    before: "before\n",
    fence: OBJECT,
  },
  {
    id: "YSD-R3 a non-iterable value of a conditional operand stops by name; an array there delegates",
    main: `const list: any = [1];
const five: any = 5;
function* g(c: boolean): Generator<any> { yield* (c ? list : five); }
for (const v of g(true)) console.log(v);
try { for (const v of g(false)) console.log(v); } catch (e: any) { console.log(e.message); }
`,
    before: "1\n",
    fence: TEXT,
  },
  ...(
    [
      ["R4 a member", "o.p"],
      ["R5 an element", "els[0]"],
      ["R6 a call", "num()"],
      ["R7 a null member", "o.q"],
    ] as const
  ).map(([id, operand]) => ({
    // V8 repeats "(intermediate value)" by what follows the delegation:
    // here Node's text has it more than once.
    id: `YSD-${id} that is not iterable stops by name, never a guess at V8's text`,
    main: `const o: any = { p: 5, q: null };
const els: any[] = [7];
function num(): any { return 5; }
const list: any = [1];
function* g(): Generator<any> { yield* list; yield* ${operand}; yield* list; }
try { for (const v of g()) console.log(v); } catch (e: any) { console.log(e.message); }
console.log(o.p, o.q, els[0], num());
`,
    before: "1\n",
    fence: TEXT,
  })),
  ...(
    [
      ["R8 a conditional's arm", "c ? (yield* v) : none();"],
      ["R9 a conditional's arm under void", "void (c ? (yield* v) : none());"],
    ] as const
  ).map(([id, stmt]) => ({
    // A plain name, but not a statement of its own: V8 names the delegation.
    id: `YSD-${id} stops by name over a non-iterable; an array there delegates`,
    main: `function none(): void {}
function* g(c: boolean, v: any): Generator<any> { ${stmt} yield "after"; }
for (const v of g(true, [1])) console.log(v);
for (const v of g(false, 5)) console.log(v);
try { for (const v of g(true, 5)) console.log(v); } catch (e: any) { console.log(e.message); }
`,
    before: "1\nafter\nafter\n",
    fence: TEXT,
  })),
];

describe("yield* over a dynamic value (GH #613)", () => {
  test(MAP.id, async () => {
    await checkRow(scratch, MAP, "wasm");
    await checkRow(scratch, MAP, "wasm-native");
  });
  for (const f of FENCED) {
    test(f.id, async () => {
      await checkFenced(scratch, { id: f.id, files: { "main.ts": f.main } }, "wasm-native", f.before, f.fence);
    });
  }
});

const STEPS = `class Steps {
  [Symbol.iterator]() {
    let i = 0;
    return {
      next(): { value: number; done: boolean } { return i < 3 ? { value: i++, done: false } : { value: 9, done: true }; },
      return(): { value: number | undefined; done: boolean } { console.log("return"); return { value: undefined, done: true }; },
    };
  }
}
`;

const RETURNS: Row[] = [
  {
    id: "GR-01 an any generator finishes with its returned value: next(), a loop on done, return(v), return(), no return, bare return",
    files: {
      "main.ts": `function* g(): Generator<any, any, any> { yield 1; return 7; }
const it = g(); it.next(); const r = it.next(); console.log(r.value, r.done);
console.log(it.next());
const it2 = g();
let s = it2.next();
while (!s.done) { console.log("y", s.value); s = it2.next(); }
console.log("ret", s.value);
const it3 = g(); it3.next(); console.log(it3.return(5)); console.log(it3.next());
function* ga(): Generator<any> { yield "a"; return { k: 1 }; }
const i5 = ga(); i5.next(); console.log(i5.next());
function* gu(): Generator<unknown, unknown> { yield 2; return "s"; }
const i6 = gu(); i6.next(); console.log(i6.next());
function* gs(): Generator<any, any, any> { yield 1; return; }
const i7 = gs(); i7.next(); console.log(i7.next());
function* gn(): Generator<any, any, any> { yield 1; }
const i8 = gn(); i8.next(); console.log(i8.next());
function* gw(): Generator<any, void> { yield 1; yield 2; }
const i9 = gw(); i9.next(); console.log(i9.return()); console.log(i9.next());
function* gf(): Generator<any, void> { try { yield 1; } finally { console.log("fin"); } }
const i10 = gf(); i10.next(); console.log(i10.return());
`,
    },
  },
  {
    id: "GR-02 an inferred any generator, a function expression, an object-literal and a private method return their value",
    files: {
      "main.ts": `function* gi() { yield 1 as any; return 7 as any; }
const a = gi(); a.next(); console.log(a.next());
const o = { *m(): Generator<any, any, any> { yield 1; return "m"; } };
const b = o.m(); b.next(); console.log(b.next());
class C { *#m(): Generator<any> { yield 1; return [1, 2]; } run() { const c = this.#m(); c.next(); console.log(c.next()); } }
new C().run();
const f = function* (): Generator<any, any, any> { yield 1; return 9; };
const d = f(); d.next(); console.log(d.next());
function* ii(): IterableIterator<any> { yield 1; return 3; }
const e = ii(); e.next(); console.log(e.next());
for (const v of (function* (): Generator<any> { yield "x"; return "ignored"; })()) console.log(v);
`,
    },
  },
  {
    id: "GR-03 void, undefined and inferred returns of an any generator flow into a Generator<any> slot",
    files: {
      "main.ts": `function all(g: Generator<any>): any[] { const out: any[] = []; let r = g.next(); while (!r.done) { out.push(r.value); r = g.next(); } out.push(r.value); return out; }
function* inferred() { yield JSON.parse("1"); }
function* voided(): Generator<any, void> { yield 2; }
function* typed(): Generator<any> { yield 3; return 4; }
console.log(JSON.stringify(all(inferred())), JSON.stringify(all(voided())), JSON.stringify(all(typed())));
let slot: Generator<any> = typed();
slot = inferred();
console.log(slot.next());
function noop(): void { console.log("noop ran"); }
function* gv(): Generator<any, void> { yield 1; return noop(); }
const gvi = gv(); gvi.next(); console.log(gvi.next());
function* gb(): Generator<any, undefined> { yield 1; return; }
let n = 0; for (const _ of gb()) n++; const gbi = gb(); gbi.next(); console.log(n, gbi.next());
class Bag { items: any[] = [1, "x"]; *[Symbol.iterator]() { yield* this.items; } }
for (const v of new Bag()) console.log(v);
`,
    },
  },
  {
    id: "GR-04 a value returned beside a concrete yield channel is dropped by for-of, spread and yield*, as in Node",
    files: {
      "main.ts": `function* g(): Generator<number> { yield 1; yield 2; return 7; }
for (const v of g()) console.log(v);
console.log([...g()]);
let side = 0;
function anyVal(): any { side++; return "x"; }
function* h(): Generator<number, void> { yield 3; return anyVal(); }
console.log([...h()], side);
class Bag {
  items = ["a", "b"];
  *[Symbol.iterator](): Generator<string> { for (const s of this.items) yield s; return 9; }
}
for (const s of new Bag()) console.log(s);
console.log([...new Bag()]);
function* outer(): Generator<number> { yield* g(); yield 5; }
console.log([...outer()]);
`,
    },
  },
  {
    id: "GR-07 null, undefined, void 0 and union values returned beside a concrete yield channel: dropped by for-of and spread, read by .next()",
    files: {
      "main.ts": `function* nl(): Generator<string> { yield "a"; return null; }
function* nu(): Generator<string> { yield "b"; return undefined; }
function* nv(): Generator<string> { yield "c"; return void 0; }
function* us(s: string | null): Generator<string> { yield "d"; return s; }
function* un(n: number | undefined): Generator<number> { yield 1; return n; }
console.log([...nl()], [...nu()], [...nv()], [...us(null)], [...us("z")], [...un(undefined)], [...un(5)]);
for (const v of nl()) console.log(v);
for (const v of us("q")) console.log(v);
const g = nu(); console.log(g.next(), g.next());
const h = nv(); console.log(h.next(), h.next());
const k = un(9); console.log(k.next(), k.next());
const k2 = un(undefined); console.log(k2.next(), k2.next());
`,
    },
  },
  {
    id: "GR-08 a union value some of whose arms fit the result record parks by its run-time arm: a value that fits reaches .next()",
    files: {
      "main.ts": `function* u(s: string | null): Generator<string> { yield "u"; return s; }
const a = u("w"); console.log(a.next(), a.next(), a.next());
console.log([...u(null)]);
for (const v of u(null)) console.log(v);
function* c(flag: boolean): Generator<number> { yield 1; return flag ? null : undefined; }
const b = c(false); console.log(b.next(), b.next());
console.log([...c(true)]);
function* m(v: number | string | undefined): Generator<number> { yield 0; return v; }
const m5 = m(5); m5.next(); console.log(m5.next());
const mu = m(undefined); mu.next(); console.log(mu.next());
console.log([...m("s")]);
`,
    },
  },
  {
    id: "GR-05 a dynamic yield* in an any generator closed by return(undefined) or a break answers as in Node",
    files: {
      "main.ts": STEPS + `function* d(x: any): Generator<any> { yield* x; }
const a = d(new Steps()); console.log(a.next()); console.log(a.return(undefined));
for (const v of d(new Steps())) { console.log(v); break; }
`,
    },
  },
];

const CARRIED: Row[] = [
  {
    id: "GR-R1 a value returned beside a concrete yield channel and a defaulted TReturn reaches a written .next()",
    files: {
      "main.ts": `function* g(): Generator<number> { yield 1; return 7; }
const it = g(); it.next(); console.log(it.next()); console.log(it.next());
const all = g(); let r = all.next(); while (!r.done) r = all.next(); console.log("ret", r.value);
const ran = g(); for (const _ of ran) {} console.log(ran.next());
function* t(): Generator<number> { const sent = yield 1; return sent; }
const ti = t(); ti.next(); console.log(ti.next(42));
function* u(): Generator<number> { const x: number | undefined = Math.random() > 2 ? 1 : undefined; yield 0; return x; }
const ui = u(); ui.next(); console.log(ui.next());
`,
    },
  },
  {
    id: "GR-R2 an any-typed value returned under a void TReturn beside a concrete yield channel reaches a written .next()",
    files: { "main.ts": `const x: any = 5;\nfunction* g(): Generator<number, void> { yield 1; return x; }\nconst it = g(); it.next(); console.log(it.next());\n` },
  },
  {
    id: "GR-R3 .throw() and .return() answer with the value the body returned; finally, a yield in finally and .return() decide as in Node",
    files: {
      "main.ts": `function* g(): Generator<number> { try { yield 1; } catch { return 4; } finally { console.log("f"); } }
for (const v of g()) console.log(v);
const it = g(); it.next(); console.log(it.throw(new Error("e")));
const two: any = 2;
function* k(): Generator<string, void> { yield "a"; return two; }
const j = k(); j.next(); console.log(j.return());
function* fy(): Generator<number, void> { try { return two; } finally { yield 8; } }
const a = fy(); console.log(a.next(), a.next(), a.next());
const b = fy(); console.log(b.next(), b.return());
function* fr(): Generator<number, void> { try { yield 1; } finally { console.log("fr"); } return two; }
const c = fr(); c.next(); console.log(c.return());
function* ft(): Generator<number, void> { try { try { return two; } finally { yield 8; } } catch { console.log("caught"); } }
const e = ft(); console.log(e.next()); console.log(e.throw(new Error("x")));
`,
    },
  },
  {
    id: "GR-06 one generator's returned value leaves another of the same type alone",
    files: {
      "main.ts": `const anyV: any = 9;
function* a(): Generator<number, void> { yield 1; return anyV; }
function* b(): Generator<number, void> { yield 2; }
for (const x of a()) console.log("a", x);
const r = b().next(); console.log(r.value, r.done);
function* c(): Generator<number> { yield 1; return 7; }
function* d(): Generator<number> { yield 2; }
console.log([...c()]);
const s = d().next(); console.log(s.value, s.done);
const dd = d(); dd.next(); console.log(dd.next());
class Bag { *#items(): Generator<string> { yield "x"; return "z"; } run() { const bi = this.#items(); bi.next(); console.log(bi.next(), [...this.#items()]); } }
new Bag().run();
`,
    },
  },
  {
    id: "GR-09 a unit with effects returned beside a concrete yield channel runs them: dropped by for-of and spread, read by .next()",
    files: {
      "main.ts": `let n = 0;
function f(): void { n++; console.log("f", n); }
function* a(): Generator<number> { yield 1; return (f(), null); }
function* b(): Generator<number> { yield 2; return (f(), undefined); }
function* d(): Generator<string | null> { yield "d"; return (f(), null); }
function* e(): Generator<string | null> { yield "e"; return null; }
console.log([...a()], [...b()], [...d()], [...e()]);
for (const v of a()) console.log(v);
for (const v of b()) console.log(v);
const bi = b(); console.log(bi.next()); console.log(bi.next());
const di = d(); console.log(di.next()); console.log(di.next());
const ei = e(); console.log(ei.next()); console.log(ei.next());
console.log(n);
`,
    },
  },
];

describe("an any generator's return value (GH #677)", () => {
  for (const row of [...RETURNS, ...CARRIED]) {
    test(row.id, async () => {
      await checkRow(scratch, row, "wasm");
      await checkRow(scratch, row, "wasm-native");
    });
  }
  test("GR-F2 a returned value the result record cannot carry stops by name only where the program reads it", async () => {
    const stat: Row = {
      id: "GR-F2",
      files: { "main.ts": `function* s(): Generator<number> { yield 1; return "done"; }\nconsole.log([...s()]);\nfor (const v of s()) console.log(v);\nconst it = s(); console.log(it.next());\nconsole.log(it.next());\n` },
    };
    await checkFenced(scratch, stat, "wasm-native", "[ 1 ]\n1\n{ value: 1, done: false }\n", "reading the result of '.next()' on a generator whose body returned a value its type cannot carry");
    const dyn: Row = {
      id: "GR-F2b",
      files: { "main.ts": `const anyS: any = "x";\nfunction* a(): Generator<number, void> { yield 1; return anyS; }\nconsole.log([...a()]);\nconst it = a(); console.log(it.next());\nconsole.log(it.next());\n` },
    };
    await checkFenced(scratch, dyn, "wasm-native", "[ 1 ]\n{ value: 1, done: false }\n", "expected number | undefined at $, got string");
  });
  test("GR-F3 one generator's union return value: the value that fits reaches .next(), the one that does not stops there by name", async () => {
    const row: Row = {
      id: "GR-F3",
      files: { "main.ts": `function* u(s: string | null): Generator<string> { yield "u"; return s; }\nconst a = u("w"); a.next(); console.log(a.next());\nconst b = u(null); console.log(b.next());\nconsole.log(b.next());\n` },
    };
    const prefix = "{ value: 'w', done: true }\n{ value: 'u', done: false }\n";
    const fence = "reading the result of '.next()' on a generator whose body returned a value its type cannot carry";
    await checkFenced(scratch, row, "wasm", prefix, fence);
    await checkFenced(scratch, row, "wasm-native", prefix, fence);
  });
  test("GR-F4 a record wider than the yield type's has no arm: dropped by for-of and spread, a written .next() stops by name", async () => {
    const row: Row = {
      id: "GR-F4",
      files: {
        "main.ts": `interface A { a: number }\ninterface AB { a: number; b: number }\nfunction* h(x: AB): Generator<A> { yield { a: 0 }; return x; }\nconsole.log([...h({ a: 3, b: 4 })]);\nfor (const v of h({ a: 5, b: 6 })) console.log(v);\nconst hi = h({ a: 1, b: 2 }); console.log(hi.next());\nconsole.log(hi.next());\n`,
      },
    };
    const prefix = "[ { a: 0 } ]\n{ a: 0 }\n{ value: { a: 0 }, done: false }\n";
    const fence = "reading the result of '.next()' on a generator whose body returned a value its type cannot carry";
    await checkFenced(scratch, row, "wasm", prefix, fence);
    await checkFenced(scratch, row, "wasm-native", prefix, fence);
  });
  test("GR-10 a subclass instance returned beside its base's yields parks as that base (no mark), and for-of and spread drop it", async () => {
    // A written .next() on a class-typed generator that parks stops at
    // build time today (GH #796), so this row reads the parked value in
    // the IR: the instance itself, upcast to the arm, not the mark.
    const src = `class Base { a = 1; }\nclass Derived extends Base { b = 2; }\nfunction* g(): Generator<Base> { yield new Base(); return new Derived(); }\nconsole.log([...g()].length);\nfor (const v of g()) console.log(v.a);\n`;
    const row: Row = { id: "GR-10", files: { "main.ts": src } };
    await checkRow(scratch, row, "wasm");
    await checkRow(scratch, row, "wasm-native");
    const entry = join(scratch, "gr10-ir.ts");
    await writeFile(entry, src);
    const res = await compile(entry, { outPath: join(scratch, "gr10-ir.wasm"), outDir: scratch, backend: "wasm", emitIr: true });
    if (!res.ok || !res.irPath) throw new Error(`GR-10 refused: ${res.ok ? "no irPath" : res.diagnostics[0]?.message}`);
    const parks: unknown[] = [];
    const walk = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      const r = n as { kind?: unknown; park?: unknown };
      if (r.kind === "return" && r.park !== undefined && r.park !== null) parks.push(r.park);
      Object.values(r).forEach(walk);
    };
    walk(JSON.parse(await readFile(res.irPath, "utf8")));
    expect(parks).toMatchObject([{ kind: "upcast", type: { kind: "object", className: "Base" } }]);
  });
  test("GR-F1 a dynamic yield* in an any generator closed by return(value) stops by name", async () => {
    const row: Row = {
      id: "GR-F1",
      files: { "main.ts": STEPS + `function* d(x: any): Generator<any> { yield* x; }\nconst b = d(new Steps()); console.log(b.next()); console.log(b.return(5));\n` },
    };
    await checkFenced(scratch, row, "wasm-native", "{ value: 0, done: false }\nreturn\n", "'yield*' over a 'Steps' instance held in a dynamic value whose iterator answers '.return()' with a value");
  });
});
