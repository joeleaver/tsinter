/* GH #1199, on both lanes against Node: the forms over a collection
 * (width-collection-rows.ts), the order of a missing receiver's test and the
 * arguments (argument-order-rows.ts), who catches (missing-place-rows.ts), and
 * typed arrays, buffers and URLs (missing-bytes-rows.ts), and generators, class
 * values, records, tuples, codecs and weak targets (missing-class-rows.ts). */
import { describe, test } from "vitest";
import { ARGUMENTS } from "./argument-order-rows.js";
import { LOOPS, METHODS } from "./missing-bytes-rows.js";
import { CLASSES } from "./missing-class-rows.js";
import { PLACES } from "./missing-place-rows.js";
import { check } from "./two-lane-rows.js";
import { REFUSED, ROWS } from "./width-collection-rows.js";

/** `==` hands the bigint to the runtime first, whichever side it is on. */
const NUMBER_FIRST = { id: "number-first", src: `const f = (): number => { console.log("f"); return 1; }; const g = (): bigint => { console.log("g"); return 2n; };
// @ts-expect-error TypeScript compares no number with a bigint
console.log((f() + 1) == g());
// @ts-expect-error
console.log((f() + 1) != g());
// @ts-expect-error
console.log(g() == (f() + 1));
let u: bigint; const miss = (): bigint => { console.log("miss"); return u; }; if (process.argv.length > 9) u = 1n;
// @ts-expect-error
console.log((f() + 1) == miss());
// @ts-expect-error
console.log(miss() == f());` };

describe.each(["wasm", "wasm-native"] as const)("missing values (%s)", (lane) => {
  test.each(ROWS)("a collection of wider records: $id", (row) => check(row, lane), 60_000);
  test.each(REFUSED)("a collection of records, refused as before: $id", (row) => check(row, lane), 60_000);
  test.each(ARGUMENTS)("the test comes before the arguments: $id", (row) => check(row, lane), 60_000);
  test.each(PLACES)("who catches: $id", (row) => check(row, lane), 60_000);
  test.each(LOOPS)("a loop over a typed array: $id", (row) => check(row, lane), 60_000);
  test.each(METHODS)("typed arrays, buffers and URLs: $id", (row) => check(row, lane), 60_000);
  test.each(CLASSES)("a missing $id", (row) => check(row, lane), 60_000);
  test("a number is evaluated before the bigint on its right", () => check(NUMBER_FIRST, lane), 60_000);
});
