/* GH #553: an array flatMap callback that returns a tuple flattens it per
 * position, as Node does (tests/corpus/3188-flatmap-tuple-returns.ts runs
 * it on both lanes). These rows pin the tuple returns that stay refused by
 * name: a tuple whose length is a run-time fact (optional or rest
 * positions), and a union with a tuple arm (whether a value flattens would
 * be decided per value). Before the fix both were silently pushed whole. */
import { describe, test } from "vitest";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("wasm-flatmap-tuple");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUN = row(
  "FMT-01 an array flatMap callback returning a tuple flattens it",
  `const a: number[] = [1, 2];
console.log(a.flatMap((x): [number, number] => [x, x * 10]));
const r = [1, 2] as const;
console.log(r.flatMap((x) => [x, x * 10] as const));
console.log(a.flatMap((x): [number, string] => [x, "s" + x]));
`,
);

const REFUSALS: { row: Row; expected: string }[] = [
  {
    row: row(
      "FMT-R1 a tuple return with an optional position is refused by name",
      `const a: number[] = [1, 2];\nconsole.log(a.flatMap((x): [number, number?] => [x]));\n`,
    ),
    expected: "SC1090 '.flatMap' callbacks returning a tuple with optional or rest positions",
  },
  {
    row: row(
      "FMT-R2 a tuple return with a rest position is refused by name",
      `const a: number[] = [1, 2];\nconsole.log(a.flatMap((x): [number, ...string[]] => [x, "a"]));\n`,
    ),
    expected: "SC1090 '.flatMap' callbacks returning a tuple with optional or rest positions",
  },
  {
    row: row(
      "FMT-R3 a union return with a tuple arm is refused by name",
      `const a: number[] = [1, 2];\nconsole.log(a.flatMap((x): [number] | number => (x > 1 ? [x] : x)));\n`,
    ),
    expected: "SC1090 '.flatMap' callbacks returning a union with an array or tuple arm",
  },
];

describe("flatMap over tuple-returning callbacks (GH #553)", () => {
  test(RUN.id, async () => {
    await checkRow(scratch, RUN, "wasm");
    await checkRow(scratch, RUN, "wasm-native");
  });
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
});
