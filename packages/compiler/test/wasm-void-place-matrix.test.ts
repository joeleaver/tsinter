/* A void result in every kind of place (SEMANTICS.md S083, #806;
 * void-place-rows.ts, void-crossing-rows.ts): each program on both lanes,
 * against Node's own run. */
import { test } from "vitest";
import { check } from "./two-lane-rows.js";
import { CROSSING_ROWS, STOP_ROWS } from "./void-crossing-rows.js";
import { adoptsProgram, HELD_ONLY, looksProgram, OPTIONAL_ROWS, PAYLOAD_NAMES, PLACES } from "./void-place-rows.js";

const idOf = (name: string): string => `VP-${name.replaceAll(/\W+/g, "-")}`;
const cases: (readonly [string, string])[] = [
  ...PLACES.flatMap((p) => [
    ...PAYLOAD_NAMES.map((v) => [`${p.name}, ${v}`, looksProgram(p, v)] as const),
    [`${p.name}, adopted`, adoptsProgram(p)] as const,
  ]),
  ...OPTIONAL_ROWS.map(([name, src]) => [`optional call ${name}`, src] as const),
  ["a literal read again is the only adapter", HELD_ONLY],
  ...CROSSING_ROWS,
];

test.each(cases)("%s: as Node on both lanes", async (name, src) => {
  for (const lane of ["wasm", "wasm-native"] as const) await check({ id: idOf(name), src }, lane);
});

test.each(STOP_ROWS)("$name: stops by name on both lanes", async ({ name, src, text, before }) => {
  for (const lane of ["wasm", "wasm-native"] as const) await check({ id: idOf(`stop ${name}`), src, fence: { text, stdout: before } }, lane);
});
