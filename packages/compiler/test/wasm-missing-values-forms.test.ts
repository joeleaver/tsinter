/* GH #1199, on both lanes against Node: the forms over a collection
 * (width-collection-rows.ts), and the order of a missing receiver's test and
 * the arguments (argument-order-rows.ts). */
import { describe, test } from "vitest";
import { CHECKED, UNCHECKED } from "./argument-order-rows.js";
import { check } from "./two-lane-rows.js";
import { ROWS } from "./width-collection-rows.js";

describe.each(["wasm", "wasm-native"] as const)("missing values (%s)", (lane) => {
  test.each(ROWS)("a collection of wider records: $id", (row) => check(row, lane), 60_000);
  test.each(CHECKED)("the test comes before the arguments: $id", (row) => check(row, lane), 60_000);
  test.each(UNCHECKED)("without the shared checks: $id", (row) => check(row, lane), 60_000);
});
