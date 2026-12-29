/* The hidden locals that stand for an assignment target's receiver and key
 * (GH #194, bindParts in stmts/expr-statement-helpers.ts) answer only while
 * their own statement lowers. A key whose lowering refused used to leave the
 * receiver's entry behind for good: the statement of a JavaScript function's
 * dynamic-arm copy refuses, the pass falls back to an accepted copy, and the
 * next pass read a local of the one before it ("SC9001 internal compiler
 * error: ... varRef "%asg.part.0" type dyn != binding f64"). Rows run under
 * Node and on both WasmGC lanes; after each build the tables are empty. */
import { afterEach, describe, expect, test } from "vitest";
import { capturedValues } from "../src/frontend/lowering/exprs/assign-capture.js";
import { boundTargetParts } from "../src/frontend/lowering/exprs/dispatch.js";
import { BOUND_PARTS_ROWS } from "./bound-parts-rows.js";
import { checkRow, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("bound-parts");
describe("a target part whose key refuses leaves nothing behind", () => {
  afterEach(() => {
    expect([boundTargetParts.size, capturedValues.size]).toEqual([0, 0]);
  });
  for (const r of BOUND_PARTS_ROWS) {
    for (const lane of ["wasm", "wasm-native"] as const) test(`${r.id} (${lane})`, () => checkRow(scratch, r, lane), 240_000);
  }
});
