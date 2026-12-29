/* When a lowering with opened types is kept (lowering/opened-choice.ts), over
 * made-up lowerings. The programs are in wasm-opened-types.test.ts. */
import { describe, expect, test } from "vitest";
import { RecordFamilies } from "../src/frontend/types/record-families.js";
import { AmbientUnions } from "../src/frontend/lowering/ambient-union-rounds.js";
import { type ClosedSlotChoice, ClosedSlots } from "../src/frontend/lowering/closed-slot-choice.js";
import { KeptDefaults } from "../src/frontend/lowering/keep-default.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import type { RoundSettings } from "../src/frontend/lowering/lowering-rounds.js";
import { OpenedChoice } from "../src/frontend/lowering/opened-choice.js";
import { atKey, TupleArms } from "../src/frontend/lowering/tuple-arms.js";

/** The attempt over made-up lowerings: the kept module has a stop at "noted",
 * the one with opened types stops at `places`. */
function attempted(places: readonly string[]): boolean {
  const at = (name: string) => ({ file: name, start: 0, end: 0 });
  const stopping = (names: readonly string[]): LowerResult => ({
    module: { functions: [{ body: names.map((n) => ({ kind: "runtimeFence", message: "'f' through a 'g' slot (the result cannot convert to 'x')", always: true, loc: at(n) })) }] },
    diagnostics: [], runtimeFences: [],
  }) as unknown as LowerResult;
  const first = stopping(["noted", "other"]);
  const choice = new OpenedChoice({}, (_settings, _round, opened) => {
    if (opened.on) return stopping(places);
    (opened as unknown as { pairs: Map<string, Map<string, unknown>> }).pairs.set("wide", new Map([["narrow", {}]]));
    opened.places.add(atKey(at("noted")));
    return first;
  }, () => () => [], () => 1);
  const round = {} as RoundSettings;
  choice.lower({
    ambientUnions: new AmbientUnions(false), tupleArms: new TupleArms(false), closedSlots: new ClosedSlots("none"),
    recordFamilies: new RecordFamilies(null), keptDefaults: new KeptDefaults(false),
    judge: { isWhole: () => true, loss: null } as unknown as ClosedSlotChoice,
  }, round, false);
  return choice.attempt(first, () => 0, (r, run) => run(r)).built !== null;
}

describe("the attempt is kept", () => {
  test("where it takes the noted stop away and makes none", () => expect(attempted(["other"])).toBe(true));
  test("not where the noted stop is still there", () => expect(attempted(["noted"])).toBe(false));
  test("not where it stops at a new place", () => expect(attempted(["other", "new"])).toBe(false));
});
