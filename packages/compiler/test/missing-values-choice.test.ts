/* GH #1199: a program is lowered with and without a crossing (ambient unions,
 * GH #1001; kept defaults, GH #1026), and the build keeps the crossing if it is
 * as whole (ambient-union-rounds.ts). The tests for a missing Map, Set, bigint or
 * symbol can differ between the two: the code only the crossing compiles can
 * be what turns the shared checks off (SEMANTICS.md S175). They are compared
 * without the tests, so the tests never decide which one is kept.
 *
 * The rows run on both lanes against Node (the kept defaults' are in
 * wasm-keep-default.test.ts). Which lowerings are compared is asked of
 * keptIfWhole itself. */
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

/** One lowering in the tests below. */
interface Made {
  readonly name: string;
  /** It is without the tests (IrModule.uncheckedMissing). */
  readonly untested: boolean;
}
/** What a lowering is by itself: without the tests, or lowered for them and
 * with some, given some by the emitter alone, or with none. */
type Kind = "untested" | "tested" | "emitter's" | "none";
const LINE = "missing values unchecked";
const lowered = (name: string, kind: Kind): LowerResult => ({
  diagnostics: [],
  module: { name, kind, records: [], unions: [], ...(kind === "untested" ? { uncheckedMissing: true } : {}) },
  wholeProgram: { missing: new Set(), choices: new Set(kind === "untested" ? [LINE] : []), testsMissing: kind === "tested" },
}) as unknown as LowerResult;
const madeOf = (m: unknown): Made => ({ name: (m as Made).name, untested: (m as { uncheckedMissing?: true }).uncheckedMissing === true });

/** keptIfWhole over such a baseline and crossing, lowerings made up here: no
 * program was found for each pair, and some rows below have none. `accept`:
 * does the emitter's part agree? `more`: the lowerings made only to compare. */
function choose(baseline: Kind, crossed: Kind, accept = true): { kept: Made | null; judged: [Made, Made][]; more: string[] } {
  const judged: [Made, Made][] = [];
  const more: string[] = [];
  const options = {
    emitterGrowth: (b: unknown, c: unknown) => { judged.push([madeOf(b), madeOf(c)]); return accept ? [] : null; },
    emitterTestsMissing: (m: unknown) => (m as { kind: Kind }).kind === "emitter's",
  } as unknown as LowerOptions;
  const lower = (name: string, kind: Kind) => (untested: boolean): LowerResult => {
    if (untested) more.push(name);
    return lowered(name, untested ? "untested" : kind);
  };
  const compared: Compared = { baseline: lower("baseline", baseline), crossed: lower("crossed", crossed) };
  const kept = keptIfWhole(options, lowered("baseline", baseline), compared);
  return { kept: kept === null ? null : madeOf(kept.module), judged, more };
}

describe("two lowerings are compared as they are without the tests (made-up lowerings)", () => {
  const KINDS: readonly Kind[] = ["untested", "tested", "emitter's", "none"];
  const pairs = KINDS.flatMap((b) => KINDS.map((c) => [b, c] as const));
  const asTheyAre = (b: Kind, c: Kind): boolean => b === c && (b === "untested" || b === "none");

  test.each(pairs.filter(([b, c]) => !asTheyAre(b, c)))("the baseline %s, the crossing %s: both without, and the crossing is kept as it was", (baseline, crossed) => {
    expect(choose(baseline, crossed)).toEqual({
      kept: { name: "crossed", untested: crossed === "untested" },
      judged: [[{ name: "baseline", untested: true }, { name: "crossed", untested: true }]],
      more: [...(baseline === "untested" ? [] : ["baseline"]), ...(crossed === "untested" ? [] : ["crossed"])],
    });
    expect(choose(baseline, crossed, false).kept).toBeNull();
  });

  test.each(pairs.filter(([b, c]) => asTheyAre(b, c)))("the baseline %s, the crossing %s: as they are, and nothing more is lowered", (baseline, crossed) => {
    const untested = crossed === "untested";
    expect(choose(baseline, crossed)).toEqual({
      kept: { name: "crossed", untested },
      judged: [[{ name: "baseline", untested }, { name: "crossed", untested }]],
      more: [],
    });
    expect(choose(baseline, crossed, false).kept).toBeNull();
  });
});
