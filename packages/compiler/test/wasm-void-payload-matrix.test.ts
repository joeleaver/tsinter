/* Every kind of value a `() => void` function can return against every way
 * of looking at it (SEMANTICS.md S083; void-payload-rows.ts), on both lanes,
 * each program against Node's own run. */
import { describe, test } from "vitest";
import { checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";
import { adoptsProgram, looksProgram, PAYLOADS, type Read, readProgram, READS } from "./void-payload-rows.js";

const lanes = scratchDir("void-payload-matrix");

describe.each(["wasm", "wasm-native"] as const)("%s", (lane) => {
  const row = (name: string, src: string): Row => ({ id: `VP-${name.replaceAll(" ", "-")}`, files: { "main.ts": src } });
  describe.each(PAYLOADS)("a returned $name", (p) => {
    const stops = Object.entries(p.stops ?? {}) as [Read, string][];
    const matching = (Object.keys(READS) as Read[]).filter((r) => p.stops?.[r] === undefined);
    test("looked at", () => checkRow(lanes, row(`${p.name}-looks`, looksProgram(p)), lane));
    test("adopted by a promise", () => {
      const r = row(`${p.name}-adopts`, adoptsProgram(p));
      return p.adoptStop === undefined ? checkRow(lanes, r, lane) : checkFenced(lanes, r, lane, "false\n", p.adoptStop);
    });
    test(`read: ${matching.join(", ")}`, () => checkRow(lanes, row(`${p.name}-reads`, readProgram(p, matching)), lane));
    test.each(stops)("read, stopped by name: %s", (read, stop) => checkFenced(lanes, row(`${p.name}-${read}`, readProgram(p, [read])), lane, "", stop));
  });
});
