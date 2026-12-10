/* Array-extending interfaces (frontend array-extras/, backend
 * assembler/extras/ and dynb/view-extras.ts): an interface that extends
 * Array or ReadonlyArray and adds named data members is its core (an
 * array, or a tuple when its length is fixed) plus an extras table. The
 * corpus programs 3090-3094 run the whole surface against Node; these rows
 * pin the edges one at a time, and every shape this tier leaves out
 * refuses by name at build time. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("array-iface-extras");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUNS: Row[] = [
  row(
    "AIX-01 a named member reads back with its static type; a record comes back by reference, not a copy",
    `interface Box { n: number }
interface L extends Array<number> { box: Box; label: string; maybe?: number }
const box: Box = { n: 1 };
const l: L = Object.assign([1, 2], { box, label: "x" });
l.box.n = 7;
console.log(l.box === box, box.n, l.label.length, l.maybe, l.length);
`,
  ),
  row(
    "AIX-02 Object.assign sets the literal's keys in order and answers its target; a frozen target throws Node's TypeError",
    `"use strict";
const a = [1];
const b = Object.assign(a, { z: 1, a: 2 });
console.log(b === a, Object.keys(b), b);
const f = Object.freeze([2]);
try { Object.assign(f, { k: 1 }); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
`,
  ),
  row(
    "AIX-03 a tuple core keeps its fixed elements; named members print after them in one entry list",
    `interface P extends ReadonlyArray<string> { readonly 0: string; readonly 1: string; readonly length: 2; readonly w: number }
const p: P = Object.assign(["aaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbb"] as [string, string], { w: 12345678901234567 });
console.log(p);
console.log([p, p].length, p[1].length, p.w);
`,
  ),
  row(
    "AIX-04 for-in and Object.keys give the indices, then the named members; a popped index is skipped",
    `interface L extends Array<number> { k: string }
const l: L = Object.assign([1, 2, 3], { k: "x" });
for (const key in l) { if (key === "0") l.pop(); console.log(key); }
console.log(Object.keys(l), JSON.stringify(l));
`,
  ),
  row(
    "AIX-05 seal reaches the table: an existing member still writes, a new one refuses",
    `"use strict";
interface L extends Array<number> { k: number; j?: number }
const l: L = Object.assign([1], { k: 1 });
Object.seal(l);
l.k = 2;
try { l.j = 3; } catch (e) { console.log((e as Error).message); }
console.log(l.k, l.j, Object.isSealed(l), Object.isFrozen(l));
`,
  ),
  row(
    "AIX-08 a plain array binding holding the value sees its named members: for-in and hasOwnProperty",
    `interface Tagged extends Array<number> { tag: string }
const t: Tagged = Object.assign([1, 2], { tag: "a" });
const plain: number[] = t;
for (const k in plain) console.log("in", k, plain.hasOwnProperty(k));
function show(x: readonly number[]) { for (const k in x) console.log("x", k); }
show(t);
console.log(t.hasOwnProperty("tag"), plain.hasOwnProperty("tag"), t.hasOwnProperty("nope"), t.hasOwnProperty(1), t.hasOwnProperty("length"));
`,
  ),
  row(
    "AIX-09 dynamic hasOwnProperty and propertyIsEnumerable answer the named members through the view",
    `interface Tagged extends Array<number> { tag: string }
const t: Tagged = Object.assign([1, 2], { tag: "a" });
const d: any = t;
console.log(d.hasOwnProperty("tag"), d.hasOwnProperty("0"), d.hasOwnProperty("zz"), d.hasOwnProperty("length"), d.hasOwnProperty());
console.log(d.propertyIsEnumerable("tag"), d.propertyIsEnumerable("length"), d.propertyIsEnumerable("1"));
const e: any = [5];
console.log(e.hasOwnProperty("0"), e.propertyIsEnumerable("length"));
`,
  ),
];

const REFUSALS: { row: Row; expected: string }[] = [
  {
    row: row("AIX-R1 a method member refuses by name", `interface M extends Array<number> { f(): void }\nconst m = [] as unknown as M;\nconsole.log(m.length);\n`),
    expected: "the member 'f' is a method or accessor",
  },
  {
    row: row("AIX-R2 a member shadowing an Object.prototype name refuses by name", `interface C extends ReadonlyArray<number> { hasOwnProperty: number }\nconst c = [] as unknown as C;\nconsole.log(c.length);\n`),
    expected: "the member 'hasOwnProperty' shadows",
  },
  {
    row: row("AIX-R3 a generic array-extending interface refuses by name", `interface G<T> extends Array<T> { tag: string }\nconst g = [] as unknown as G<number>;\nconsole.log(g.length);\n`),
    expected: "a generic interface extending Array or ReadonlyArray with named members",
  },
  {
    row: row("AIX-R4 a compound assignment to a named member refuses by name", `interface T extends Array<number> { k: number }\nconst t = Object.assign([1], { k: 1 }) as T;\nt.k += 1;\nconsole.log(t.k);\n`),
    expected: "a compound assignment to the named member 'k'",
  },
  {
    row: row("AIX-R5 an optional-chain read of a named member refuses by name", `interface T extends Array<number> { k: number }\nconst t = Object.assign([1], { k: 1 }) as T | undefined;\nconsole.log(t?.k);\n`),
    expected: "an optional-chain read of the named member 'k'",
  },
  {
    row: row("AIX-R6 Object.assign onto an array from a source that is not an object literal refuses by name", `interface T extends Array<number> { k: number }\nconst src = { k: 2 };\nconst t = Object.assign([1], src) as T;\nconsole.log(t.k);\n`),
    expected: "Object.assign onto an array or tuple with a source that is not an object literal",
  },
  {
    row: row("AIX-R7 a fixed length that does not match the declared indices refuses by name", `interface P extends ReadonlyArray<number> { readonly 0: number; readonly length: 2; readonly w: number }\nconst p = [1, 2] as unknown as P;\nconsole.log(p.length);\n`),
    expected: "whose fixed length does not match its declared indices",
  },
  {
    row: row("AIX-R8 an 'unknown' element core refuses by name", `interface U extends Array<unknown> { tag: string }\nconst u = [1, "x"] as U;\nconsole.log(u.length);\n`),
    expected: "over 'any' or 'unknown' elements is not supported yet",
  },
];

/* What the table cannot reach on this tier stops by name (SEMANTICS.md
 * S159): a dynamic array holds no named members, so a copy or a walk
 * over elements only would answer without them. */
const STOPS: { row: Row; out: string; fence: string }[] = [
  {
    row: row("AIX-10 structuredClone of a value with named members stops by name", `interface T extends Array<number> { tag: string }\nconst t: T = Object.assign([1], { tag: "a" });\nconsole.log("before");\nconsole.log(structuredClone(t));\n`),
    out: "before\n",
    fence: "a dynamic copy of an array with named members is not supported yet",
  },
  {
    row: row("AIX-11 structuredClone through a dynamic value stops by name", `interface T extends Array<number> { tag: string }\nconst t: T = Object.assign([1], { tag: "a" });\nconst d: any = [t];\nconsole.log("before");\nconsole.log(structuredClone(d));\n`),
    out: "before\n",
    fence: "structuredClone of an array with named members is not supported yet",
  },
  {
    row: row("AIX-12 dynamic deep equality over a value with named members stops by name", `import { deepStrictEqual } from "node:assert";\ninterface T extends Array<number> { tag?: string }\nconst t: T = Object.assign([1], { tag: "a" });\nconst a: unknown = t;\nconst b: unknown = [1];\nconsole.log("before");\ntry { deepStrictEqual(a, b); console.log("equal"); } catch { console.log("differ"); }\n`),
    out: "before\n",
    fence: "deep equality over an array with named members is not supported yet",
  },
];

describe("array-extending interfaces: named members beside the core", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  test("AIX-07 a member written through a view with another type stops by name at its next static read (SEMANTICS.md S159)", async () => {
    await checkFenced(
      scratch,
      row(
        "AIX-07",
        `interface L extends Array<number> { label: string }
const l: L = Object.assign([1], { label: "x" });
const d: any = l;
d.label = 5;
console.log(d.label);
console.log(l.label.length);
`,
      ),
      "wasm-native",
      "5\n",
      "expected string, got number",
    );
  });
  for (const { row: r, out, fence } of STOPS) {
    test(r.id, async () => {
      await checkFenced(scratch, r, "wasm-native", out, fence);
    });
  }
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
});

/* The table lives only where some core carries one: a program of plain
 * arrays and tuples, viewed from dynamic code, printed, frozen and
 * walked, and one that defines onto a dynamic object and lists a
 * record's values, builds none of its machinery (the struct slot, the
 * lookups, the dynamic hooks, PR 2's define and values helpers). Each PR
 * checked the whole corpus's modules byte for byte against the commit
 * before it (scripts/split-equiv.mjs). */
test("AIX-06 a program without named members carries none of the extras machinery", async () => {
  const dir = join(scratch, "no-extras");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true } }));
  writeFileSync(
    join(dir, "main.ts"),
    `const a = [1, 2];
const t: [number, string] = [3, "x"];
const d: any = [a, t];
console.log(d, Object.keys(d[0]), "0" in d[1], d[1][1]);
Object.freeze(a);
for (const k in a) console.log(k);
console.log(Object.isFrozen(a), JSON.stringify(d));
const o: any = {};
Object.defineProperty(o, "x", { value: 1, enumerable: true });
const r = { p: 1, q: 2 };
console.log(o, Object.values(r), Object.entries(r), d.propertyIsEnumerable("0"));
`,
  );
  const res = await compile(join(dir, "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
  expect(res.ok).toBe(true);
  const bytes = readFileSync(join(dir, "p.wasm"));
  // PR 1's slot and lookups; PR 2's define guard, key test and values walk
  for (const name of ["%w.extras", "%xdg", "%xdk", "%xvals"]) expect(bytes.includes(name), name).toBe(false);
});
