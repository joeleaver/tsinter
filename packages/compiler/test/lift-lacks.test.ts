/* The lifts a refused round lacked (frontend/lowering/refusal-lifts.ts
 * RefusalLifts.lacked), read off the trace of the walks (lowering/walk-trace.ts):
 * one program per lift that is refused for want of it. Not here: "type inside a
 * NoInfer", "list of Sets or Maps" and "module implemented by a file", asked for
 * without a place, "read of a tested list", never asked for, and "list under a
 * tuple type", whose use gives invalid IR and no refusal. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { runFrontend } from "../src/driver/frontend.js";
import type { Lift } from "../src/frontend/lowering/refusal-lifts.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-lift-lacks-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

let count = 0;
/** What lowering `src` prints on stderr, a line per walk. */
function traced(src: string, on = "1"): string[] {
  const dir = join(scratch, String(count++));
  mkdirSync(dir);
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src);
  vi.stubEnv("TSINTER_TRACE_WALKS", on);
  const lines: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((text) => lines.push(String(text).trimEnd().replaceAll(`${dir}/`, "")) > 0);
  const fe = runFrontend(entry);
  try {
    expect(fe.preflight).toEqual([]);
    fe.lower({ dynamic: false });
  } finally {
    fe.dispose();
  }
  return lines;
}
const part = (line: string, name: string): string => line.split(" | ").find((p) => p.startsWith(`${name}: `))!.slice(name.length + 2);

const RECORDS = `interface A { n: number }\ninterface B { n: number; s: string }\n`;
const WALLS = `interface Wall { kind: string; at: number[]; along: number[] }\ninterface Piece { kind: string; at: number[] }\nconst walls: Wall[] = [{ kind: "a", at: [1], along: [3] }];\n`;
const KEYS = `const f = (c: boolean, v: object): Record<string, unknown> =>\n  (c ? { ...v, k: 1 } : { k: 2 });\nconsole.log(f(true, JSON.parse('{"b":1}') as object), f(false, {}));\n`;
const KEY = `const SIZES = { s: 1, m: 2 };\nconst isSize = (k: string): boolean =>\n  k in SIZES;\nconsole.log(isSize("s"));\n`;

const PROGRAMS: [lift: Lift, at: string, src: string][] = [
  ["field of the records left", "3:74", `${RECORDS}const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);\nconsole.log(read({ n: 1 }), read(3));`],
  ["getter for a method", "2:20", `interface Api { press(): number; readonly version: number }\nconst api: Api = { get press() { return () => 7; }, version: 1 };\nconsole.log(api.press());`],
  ["spread of a converted list", "5:10", `${WALLS}const out: Piece[] = [];\nout.push(...walls);\nconsole.log(out.length);`],
  ["index record as fixed fields", "2:35", `const r: Record<string, number> = { walk: 1 };\nconst f = (): { walk: number } => r as { walk: number };\nconsole.log(f().walk);`],
  ["in beside a primitive", "3:70", `${RECORDS}const has = (r: number | A | B): boolean => typeof r === "object" && "s" in r;\nconsole.log(has({ n: 1 }), has(4));`],
  ["class instance as its structure", "3:17", `class Host { get(f: string): number { return f.length; } }\nconst use = (o: { get(f: string): number }): number => o.get("ab");\nconsole.log(use(new Host()));`],
  ["search for a dynamic value", "2:45", `const L = ["a", "b"];\nconst has = (x: any): boolean => L.includes(x);\nconsole.log(has("a"));`],
  // Where the arm is that the type of the other does not hold.
  ["keys of a spread in a map slot", "2:25", KEYS],
  ["map result that fills a tuple", "3:11", `type P3 = [number, number, number];\nconst t: P3 = [1, 2, 3];\nconst u = t.map((x) => x * 2) as P3;\nconsole.log(u);`],
  ["run-time key in a record of fixed fields", "3:3", KEY],
];

test.each(PROGRAMS)("%s is lacked where the refusal is", (lift, at, src) => {
  expect(part(traced(src)[0]!, "lacked")).toBe(`${lift} at main.ts:${at}`);
}, 60_000);

test("one that is asked for where nothing is refused is not lacked, and a walk has its line", () => {
  // The slot is that of a map, but no spread is in it.
  const lines = traced(`const g = (c: boolean): Record<string, unknown> => (c ? { a: 1 } : { b: 2 });\nconsole.log(g(true));\n${KEY}`);
  expect(lines.map((l) => [l.split(": ")[0], part(l, "on")])).toEqual([["[walks] walk 1", "none"], ["[walks] walk 2", "keys of a spread in a map slot"], ["[walks] walk 3", "keys of a spread in a map slot; run-time key in a record of fixed fields"], ["[walks] walk 4", "run-time key in a record of fixed fields"]]);
  expect([part(lines[0]!, "lacked"), part(lines[0]!, "asked for elsewhere")]).toEqual(["run-time key in a record of fixed fields at main.ts:5:3", "keys of a spread in a map slot"]);
}, 60_000);

test("off, nothing is printed", () => {
  expect(traced(KEY, "")).toEqual([]);
}, 60_000);
