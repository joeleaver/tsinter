/* Iterable records (types/iterator-slot.ts): the build-time refusals.
 *
 * Corpus 3075 (for-of: exhaustion, break → return(), continue, throwing
 * next(), destructuring heads), 3076 (spread and yield*, beside generators
 * and generator-backed classes) and 3077 (nesting, accessors beside the
 * iterator, member forms) pin what lowers, against Node. What lives here is
 * everything outside that, each refused by name at build time rather than
 * miscompiled:
 *
 *   - surfaces that see an own SYMBOL key — inspection, strict deep
 *     equality, and printing a width copy that would drop the iterator
 *     (SEMANTICS.md S125);
 *   - a labeled jump leaving a for-of over one (SEMANTICS.md S040);
 *   - a concise-bodied arrow as the member (its object result is never
 *     adapted to the protocol);
 *   - an unannotated iterator-object literal, whose inferred type names no
 *     element channel;
 *   - array destructuring, which no generator-backed iterable lowers yet. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-iterable-records-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const BAG =
  "interface Bag { count: number; [Symbol.iterator](): Iterator<number>; }\n" +
  "function mk(n: number): Bag { return { count: n, [Symbol.iterator]() { let i = 0; " +
  "return { next: () => (i < n ? { value: i++, done: false } : { value: undefined, done: true }) }; } }; }\n" +
  "const b = mk(2);\n";
const BAG_T = "{ [Symbol.iterator](): Generator<number, void, unknown>; count: number }";

interface RefuseRow {
  id: string;
  src: string;
  /** the first diagnostic, code and text */
  first: string;
}

const REFUSE_ROWS: RefuseRow[] = [
  {
    id: "inspect",
    src: BAG + "console.log(b);\n",
    first:
      `SC1090 console.log of '${BAG_T}' values (records carrying a [Symbol.iterator] method have no inspect lowering yet ` +
      "(Node prints the symbol-keyed member — read the properties explicitly)) are not supported yet",
  },
  {
    id: "deep-strict-equal",
    src: BAG + 'import assert from "node:assert";\nassert.deepStrictEqual(b, mk(2));\n',
    first: `SC2020 'assert.deepStrictEqual of '${BAG_T}' values' is part of the standard library types but has no scriptc lowering yet`,
  },
  {
    id: "width-copy-printed",
    src: BAG + "const w: { count: number } = b;\nconsole.log(w);\n",
    first:
      `SC1090 a '${BAG_T}' value where '{ count: number }' is expected: the slot would hold a COPY where JavaScript shares the object, ` +
      "and the program prints, serializes, lists the keys of or tests the class of the copy, which carries only the slot's own fields " +
      "and class (SEMANTICS.md S125) is not supported yet",
  },
  {
    id: "labeled-break-out",
    src: BAG + "outer: for (const x of [1]) { for (const v of b) { if (v > x) break outer; } }\n",
    first:
      "SC1090 a labeled break leaving a for-of over a class or record iterable (the iterator close on that exit is not lowered, " +
      "so its return() or finally would not run — SEMANTICS.md S040; restructure without a labeled jump out of this loop) is not supported yet",
  },
  {
    id: "concise-arrow-member",
    src:
      "interface Bag { count: number; [Symbol.iterator](): Iterator<number>; }\n" +
      "const b: Bag = { count: 1, [Symbol.iterator]: () => ({ next: () => ({ value: 1, done: false }) }) };\n" +
      "for (const v of b) console.log(v);\n",
    first:
      "SC1090 a concise-bodied arrow as [Symbol.iterator] (write a block body that returns the iterator object, or a method) is not supported yet",
  },
  {
    id: "unannotated-iterator-object",
    src:
      "const it = { [Symbol.iterator]() { let i = 0; return { next() { return i < 2 ? { value: i++, done: false } : { value: undefined, done: true }; } }; } };\n" +
      "for (const v of it) console.log(v);\n",
    first:
      "SC2001 values of type '{ [Symbol.iterator](): { next(): { value: number; done: boolean; } | { value: undefined; done: boolean; }; }; }' " +
      "cannot be compiled yet (supported: number, string, boolean, arrays, Maps, Sets, RegExp, functions, classes, records, unions of those, and 'unknown')",
  },
  {
    id: "array-destructuring",
    src: BAG + "const [x, y] = b;\nconsole.log(x, y);\n",
    first: "SC1031 array destructuring of non-array values (the source is record-typed) are not supported yet",
  },
];

describe("iterable records: build-time refusals (wasm)", () => {
  test.for(REFUSE_ROWS.map((r) => [r.id, r] as const))("%s", async ([id, row]) => {
    const dir = join(scratch, id);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "main.ts");
    writeFileSync(file, row.src);
    const out = join(dir, "out");
    const res = await compile(file, { outPath: join(out, "program.wasm"), outDir: out, backend: "wasm" });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.map((d) => `${d.code} ${d.message}`)[0]).toBe(row.first);
  }, 120_000);
});
