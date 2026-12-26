/* The proof that a record is there before its key order is asked
 * (record-order/held.ts, GH #1066): on small IR for each kind of control
 * flow, and what guards it. A wrong "it is there" would end a program that
 * runs without the known field; a missed one only leaves the program as it
 * is without it. */
import { fileURLToPath } from "node:url";
import ts from "typescript5";
import { describe, expect, test } from "vitest";
import { moduleChecksCanNote } from "../src/backend/wasm/assembler/ir-facts.js";
import { heldRecords } from "../src/frontend/lowering/record-order/held.js";
import { callChain, CHECKS, EFFECTS, HELD, nestedHelpers, NOTES, THROWS, wideHelper } from "./late-optional-held-cases.js";

describe("is the record there?", () => {
  test.each(HELD.map((c) => [c.proven ? "proven" : "not proven", c.id, c] as const))("%s: %s", (_p, _id, c) => {
    expect(heldRecords(c.mod)!.asks.every((a) => a.what !== "order")).toBe(c.proven);
  });
  test.each(THROWS.map((c) => [c.id, c] as const))("what a helper throws, where it is called: %s", (_id, c) => {
    expect(heldRecords(c.mod)!.asks.filter((a) => a.field === "").length).toBe(c.at);
  });
  test.each(EFFECTS.map((c) => [c.told ? "told" : "not told", c.id, c] as const))("what the program can tell runs: %s: %s", (_t, _id, c) => {
    const { effects } = heldRecords(c.mod, { throws: () => c.throws, checksCanNote: () => c.checksCanNote })!;
    expect([...effects.values()].some((e) => e.size > 0)).toBe(c.told);
  });
  test.each(NOTES.map((c) => [c.id, c.both ? "maybe" : "no", c] as const))("can the module note a missing key and an explicit undefined: %s: %s", (_id, _b, c) => {
    expect(heldRecords(c.mod, { throws: () => false, checksCanNote: () => false })!.notes !== null).toBe(c.both);
  });
  test.each(CHECKS.map((c) => [c.id, c.can ? "yes" : "no", c] as const))("can a check of a dynamic value note one: %s: %s", (_id, _c, c) => {
    expect(moduleChecksCanNote(c.mod)).toBe(c.can);
  });
  test("a printed value counts where the table of throws is not given", () => {
    const c = EFFECTS.find((c) => c.id === "a printed value")!;
    expect([...heldRecords(c.mod)!.effects.values()].map((e) => e.size)).toEqual([1]);
  });
  // Deep equality of nested types is such a chain. Handing on all that a
  // helper does, twice per level, would be 2^16 things here.
  test("what helpers do does not double with each level", () => {
    const { mod, asked } = nestedHelpers(17);
    const found = heldRecords(mod)!;
    expect([...found.effects.values()].map((e) => e.size)).toEqual([1]);
    expect(asked()).toBeLessThan(17 * 20);
  });
  test("a long chain of calls does not overflow the stack", () => {
    expect(heldRecords(callChain(5000))!.asks).toEqual([]);
  });
  test("a helper's things times its calls: no proof past the bound", () => {
    expect([...heldRecords(wideHelper(300, 30))!.effects.values()].map((e) => e.size)).toEqual([300 * 30]);
    expect(heldRecords(wideHelper(300, 400))).toBeNull();
  });
  test("a new reader of the slot in the emitter does not compile without a listed reason", () => {
    const file = fileURLToPath(new URL("./order-slot-type.ts", import.meta.url));
    const program = ts.createProgram([file], {
      strict: true, noEmit: true, skipLibCheck: true, types: ["node"], target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    });
    const found = program.getSemanticDiagnostics(program.getSourceFile(file));
    expect(found.map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "))).toEqual([]);
  });
}, 60_000);
