/* The proof that a record is there before its key order is asked
 * (record-order/held.ts, GH #1066): on small IR for each kind of control
 * flow, and what guards it. A wrong "it is there" would end a program that
 * runs without the known field; a missed one only leaves the program as it
 * is without it. */
import { fileURLToPath } from "node:url";
import ts from "typescript5";
import { describe, expect, test } from "vitest";
import { heldRecords } from "../src/frontend/lowering/record-order/held.js";
import { HELD, THROWS } from "./late-optional-held-cases.js";

describe("is the record there?", () => {
  test.each(HELD.map((c) => [c.proven ? "proven" : "not proven", c.id, c] as const))("%s: %s", (_p, _id, c) => {
    expect(heldRecords(c.mod).asks.every((a) => a.what !== "order")).toBe(c.proven);
  });
  test.each(THROWS.map((c) => [c.id, c] as const))("what a helper throws, where it is called: %s", (_id, c) => {
    expect(heldRecords(c.mod).asks.filter((a) => a.field === "").length).toBe(c.at);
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
