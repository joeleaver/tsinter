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
 * defaulted (`Generator<number>`) stops the build by name. */
import { describe, test } from "vitest";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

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
];

const DROPPED = "returning a value from a generator whose declared return type carries none here";

describe("an any generator's return value (GH #677)", () => {
  for (const row of RETURNS) {
    test(row.id, async () => {
      await checkRow(scratch, row, "wasm");
      await checkRow(scratch, row, "wasm-native");
    });
  }
  test("GR-R1 a value returned beside a concrete yield channel and a defaulted TReturn stops by name", async () => {
    const row: Row = {
      id: "GR-R1",
      files: { "main.ts": `function* g(): Generator<number> { yield 1; return 7; }\nconst it = g(); it.next(); console.log(it.next());\n` },
    };
    await checkRefuses(scratch, row, DROPPED, undefined, "wasm");
    await checkRefuses(scratch, row, DROPPED, undefined, "wasm-native");
  });
  test("GR-R2 an any-typed value returned under a void TReturn beside a concrete yield channel stops by name", async () => {
    const row: Row = {
      id: "GR-R2",
      files: { "main.ts": `const x: any = 5;\nfunction* g(): Generator<number, void> { yield 1; return x; }\nconst it = g(); it.next(); console.log(it.next());\n` },
    };
    await checkRefuses(scratch, row, DROPPED, undefined, "wasm");
    await checkRefuses(scratch, row, DROPPED, undefined, "wasm-native");
  });
});
