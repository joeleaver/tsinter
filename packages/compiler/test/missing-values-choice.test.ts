/* GH #1199: a program is lowered with and without a crossing (ambient unions,
 * GH #1001; kept defaults, GH #1026), and the build keeps the crossing if it is
 * as whole (ambient-union-rounds.ts). Only one of the two may test for a
 * missing Map, Set, bigint or symbol: the code only the crossing compiles can
 * be what turns the shared checks off (SEMANTICS.md S175). Such two are
 * compared without the tests, so the tests never decide which one is kept.
 *
 * The rows run on both lanes against Node. The other direction, and which
 * lowerings are compared, are asked of keptIfWhole itself. */
import { describe, expect, test } from "vitest";
import { type Compared, keptIfWhole } from "../src/frontend/lowering/ambient-union-rounds.js";
import type { LowerOptions, LowerResult } from "../src/frontend/lowering/lower-api.js";
import { check, type Row } from "./two-lane-rows.js";

const FILES = { "g.d.ts": "declare function f(x: unknown): { n: number } | number;\n" };
const HEAD = `/// <reference path="./g.d.ts" />\nimport { Readable } from "node:stream";\n`;
const THROWS = `const s = new Readable({ read() { throw new Error("e"); } }); s.on("error", () => { console.log("err"); });\n`;
const QUIET = "const s = new Readable({ read() {} });\n";
/** Throws no Error, and is called in an argument of `f` alone: only the
 * crossing compiles it, and so has the shared checks off. */
const BAD = `function bad(n: number): number { if (n > 5) throw "plain"; return n; }\n`;
const USE = `const made = { n: 4 };
(globalThis as unknown as Record<string, unknown>).f = (x: number): { n: number } | number => (x > 0 ? made : x);
const a = f(bad(1)), b = f(bad(-2));
if (typeof a !== "number") a.n++;
console.log(a === made, made.n, b);
`;
/** A function value that throws only by its test for a missing Map. */
const CLOSURE = `let t: Map<string, number>; const fill = (): void => { t = new Map([["k", 1]]); }; fill();
const g = (): void => { console.log(t.get("k")); }; const all = [g]; for (const h of all) h();
`;
const END = `s.read(); console.log("end");`;

const ROWS: Row[] = [
  { id: "only-the-crossing-has-the-checks-off", files: FILES, src: HEAD + THROWS + BAD + USE + END },
  { id: "and-the-baseline-tests-in-a-closure", files: FILES, src: HEAD + THROWS + BAD + CLOSURE + USE + END },
  // No other function value throws, so the baseline alone has the emitter's
  // gate for one that may (emitterGrowth).
  { id: "and-the-test-is-all-that-a-function-value-throws", files: FILES, src: HEAD + QUIET + BAD + CLOSURE + USE + END },
];

describe.each(["wasm", "wasm-native"] as const)("which lowering is kept (%s)", (lane) => {
  test.each(ROWS)("$id", (row) => check(row, lane), 60_000);
});

/** What a lowering is known by here: its name, and whether it has no tests. */
interface Made {
  readonly name: string;
  readonly untested: boolean;
}
const LINE = "missing values unchecked";
const lowered = (name: string, untested: boolean): LowerResult => ({
  diagnostics: [],
  module: { name, records: [], unions: [], ...(untested ? { uncheckedMissing: true } : {}) },
  wholeProgram: { missing: new Set(), choices: new Set(untested ? [LINE] : []) },
}) as unknown as LowerResult;
const madeOf = (m: unknown): Made => ({ name: (m as Made).name, untested: (m as { uncheckedMissing?: true }).uncheckedMissing === true });

/** keptIfWhole over a baseline and a crossing that are without the tests by
 * themselves or not; `accept`: does the emitter's part agree? */
function choose(baseline: boolean, crossed: boolean, accept = true): { kept: Made | null; judged: [Made, Made][] } {
  const judged: [Made, Made][] = [];
  const options = { emitterGrowth: (b: unknown, c: unknown) => { judged.push([madeOf(b), madeOf(c)]); return accept ? [] : null; } } as unknown as LowerOptions;
  const compared: Compared = {
    baseline: (untested) => lowered("baseline", untested || baseline),
    crossed: (untested) => lowered("crossed", untested || crossed),
  };
  const kept = keptIfWhole(options, lowered("baseline", baseline), compared);
  return { kept: kept === null ? null : madeOf(kept.module), judged };
}

describe("two lowerings are compared alike", () => {
  test.each([
    ["only the crossing is without the tests", false, true],
    ["only the baseline is without the tests", true, false],
  ])("%s: both are compared without them, and the crossing is kept as it was", (_, baseline, crossed) => {
    expect(choose(baseline, crossed)).toEqual({
      kept: { name: "crossed", untested: crossed },
      judged: [[{ name: "baseline", untested: true }, { name: "crossed", untested: true }]],
    });
    expect(choose(baseline, crossed, false).kept).toBeNull();
  });

  test.each([false, true])("alike already (without the tests: %s): compared as they are", (untested) => {
    expect(choose(untested, untested)).toEqual({
      kept: { name: "crossed", untested },
      judged: [[{ name: "baseline", untested }, { name: "crossed", untested }]],
    });
  });
});
