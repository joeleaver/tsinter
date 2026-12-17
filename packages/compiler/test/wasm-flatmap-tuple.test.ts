/* GH #553: an array flatMap callback that returns a tuple flattens it per
 * position, as Node does (tests/corpus/3188-flatmap-tuple-returns.ts runs
 * it on both lanes). A tuple whose length is a run-time fact (optional or
 * rest positions) is a dynamic value, flattened per value (GH #613). A
 * union with a tuple arm stays refused by name. Before the fix each was
 * silently pushed whole. */
import { describe, test } from "vitest";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("wasm-flatmap-tuple");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUNS: Row[] = [row(
  "FMT-01 an array flatMap callback returning a tuple flattens it",
  `const a: number[] = [1, 2];
console.log(a.flatMap((x): [number, number] => [x, x * 10]));
const r = [1, 2] as const;
console.log(r.flatMap((x) => [x, x * 10] as const));
console.log(a.flatMap((x): [number, string] => [x, "s" + x]));
`,
), row(
  "FMT-02 a tuple return with an optional position flattens the positions it has",
  `const a: number[] = [1, 2];
console.log(a.flatMap((x): [number, number?] => [x]));
console.log(a.flatMap((x): [number, number?] => (x > 1 ? [x, x] : [x])));
`,
), row(
  "FMT-03 a tuple return with a rest position flattens every value",
  `const a: number[] = [1, 2];\nconsole.log(a.flatMap((x): [number, ...string[]] => [x, "a"]));\n`,
)];

const REFUSALS: { row: Row; expected: string }[] = [
  {
    row: row(
      "FMT-R3 a union return with a tuple arm is refused by name",
      `const a: number[] = [1, 2];\nconsole.log(a.flatMap((x): [number] | number => (x > 1 ? [x] : x)));\n`,
    ),
    expected: "SC1090 '.flatMap' callbacks returning a union with an array or tuple arm",
  },
];

describe("flatMap over tuple-returning callbacks (GH #553)", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
});
