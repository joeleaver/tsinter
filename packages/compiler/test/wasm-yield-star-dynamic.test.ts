/* GH #613: a statement `yield*` over a dynamic value. The values that
 * delegate exactly are in tests/corpus/3235-yield-star-dynamic-array.ts
 * (both lanes) and YSD-01 here (an untyped Map, JavaScript only); an
 * instance of an iterable class is wasm-class-iterator-dynamic.test.ts's. The rows
 * below them pin the run-time refusals: an object, which may carry an
 * iterator the dynamic value does not show, and the TypeError of an operand
 * or a position whose V8 wording is not known. */
import { describe, test } from "vitest";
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
