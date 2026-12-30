/* When a lowering with opened types is kept (lowering/opened-choice.ts), over
 * made-up lowerings. The programs are in wasm-opened-types.test.ts. */
import { describe, expect, test } from "vitest";
import { RecordFamilies } from "../src/frontend/types/record-families.js";
import { AmbientUnions, crossedIfWhole } from "../src/frontend/lowering/ambient-union-rounds.js";
import { type ClosedSlotChoice, ClosedSlots } from "../src/frontend/lowering/closed-slot-choice.js";
import { KeptDefaults } from "../src/frontend/lowering/keep-default.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { MissingTests } from "../src/frontend/lowering/missing-tests.js";
import type { RoundSettings } from "../src/frontend/lowering/lowering-rounds.js";
import { OpenedChoice } from "../src/frontend/lowering/opened-choice.js";
import { ordersShown } from "../src/frontend/types/opened-order.js";
import { atKey, TupleArms } from "../src/frontend/lowering/tuple-arms.js";

/** The attempt over made-up lowerings: the kept module has a stop at "noted",
 * the one with opened types stops at `places`. `ordered`: were its unions shown
 * to keep their order? `tests`: has the kept one the tests for missing values? */
function attempted(places: readonly string[], ordered = true, tests = true): boolean {
  const at = (name: string) => ({ file: name, start: 0, end: 0 });
  const stopping = (names: readonly string[]): LowerResult => ({
    module: { functions: [{ body: names.map((n) => ({ kind: "runtimeFence", message: "'f' through a 'g' slot (the result cannot convert to 'x')", always: true, loc: at(n) })) }] },
    diagnostics: [], runtimeFences: [],
  }) as unknown as LowerResult;
  const first = stopping(["noted", "other"]);
  const choice = new OpenedChoice({}, (_settings, _round, opened) => {
    if (opened.on) {
      const result = stopping(places);
      if (ordered) opened.ordered.add(result.module!);
      return result;
    }
    (opened as unknown as { pairs: Map<string, Map<string, unknown>> }).pairs.set("wide", new Map([["narrow", {}]]));
    opened.places.add(atKey(at("noted")));
    return first;
  }, () => () => [], () => false, () => 1);
  const round = {} as RoundSettings;
  choice.lower({
    ambientUnions: new AmbientUnions(false), tupleArms: new TupleArms(false), closedSlots: new ClosedSlots("none"),
    recordFamilies: new RecordFamilies(null), keptDefaults: new KeptDefaults(false), missingTests: new MissingTests(tests),
    judge: { isWhole: () => true, loss: null } as unknown as ClosedSlotChoice,
  }, round, false);
  return choice.attempt(first, () => 0, (r, run) => run(r)).built !== null;
}

describe("the attempt is kept", () => {
  test("where it takes the noted stop away and makes none", () => expect(attempted(["other"])).toBe(true));
  test("not where the noted stop is still there", () => expect(attempted(["noted"])).toBe(false));
  test("not where the order of a union is not shown", () => expect(attempted(["other"], false)).toBe(false));
  test("not where it stops at a new place", () => expect(attempted(["other", "new"])).toBe(false));
  test("not from a lowering without the tests for missing values", () => expect(attempted(["other"], true, false)).toBe(false));
  test("a crossing over a refused baseline keeps its module, by which the attempt finds it", () => {
    const refused = { module: null, diagnostics: [], runtimeFences: [] } as unknown as LowerResult;
    const crossed = { ...refused, module: { functions: [] } } as unknown as LowerResult;
    expect(crossedIfWhole({}, refused, { baseline: () => refused, crossed: () => crossed })?.module).toBe(crossed.module);
  });
});

describe("the order of a union's members", () => {
  type Shapes = Record<string, string[]>;
  /** Records by their fields' names, and one union of `members`. */
  const tables = (shapes: Shapes, ...unions: string[][]) => ({
    types: { shape: (id: string) => ({ id, fields: shapes[id]!.map((name) => ({ name, type: { kind: "f64" as const } })) }), arms: () => null },
    unions: unions.map((ids, i) => ({ id: `u${i}`, arms: ids.map((shapeId) => ({ kind: "record" as const, shapeId })) })),
  });
  const plain = { r0: ["w"], r1: ["w", "n"], r2: ["o"] };
  const shown = (opened: string[], ...base: string[][]): boolean =>
    ordersShown(tables(plain, opened), (w, n) => w === "r0" && n === "r1", tables(plain, ...base), (w, n) => w === "r0" && n === "r1");

  test("is compared with the opened type as the plain record it was", () => {
    expect(shown(["r0", "r1", "r2"], ["r0", "r2"])).toBe(true);
    expect(shown(["r2", "r0", "r1"], ["r0", "r2"])).toBe(false);
  });
  test("agrees with the one it was, in all that one has", () => {
    expect(shown(["r0", "r1", "r2"], ["r0", "r1", "r2"])).toBe(true);
    expect(shown(["r0", "r1", "r2"], ["r1", "r0", "r2"])).toBe(false);
    expect(shown(["r0", "r1", "r2"], ["r0", "r2"], ["r0", "r1", "r2"])).toBe(false);
  });
  test("is not shown where the union was not there", () => {
    expect(shown(["r0", "r1", "r2"])).toBe(false);
    expect(shown(["r0", "r1"])).toBe(true);
  });
});
