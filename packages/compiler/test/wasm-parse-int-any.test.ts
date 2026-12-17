/* GH #623: parseInt (and Number.parseInt, the same function) over a text
 * or radix that is not statically a string or a number runs the global's
 * own conversions (frontend calls/parse-int.ts): ToString of the text, then
 * ToNumber of the radix, once both arguments are evaluated. Rows run under
 * Node and on both WasmGC lanes. */
import { describe, test } from "vitest";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("parse-int-any");

const ROWS: Row[] = [
  {
    id: "PI-01 an any text in a program with no BigInt",
    files: {
      "main.ts": `const xs: any[] = ["42px", 3.9, null, undefined, true, [7], {}, 1e21];
console.log(xs.map((x) => parseInt(x)).join(" "));
console.log(xs.map((x) => Number.parseInt(x, 36)).join(" "));`,
    },
  },
  {
    id: "PI-02 an object radix",
    files: {
      "main.ts": `const r: any = { valueOf() { return 16; }, toString() { return "2"; } };
console.log(parseInt("10", r), parseInt("10", { valueOf() { return 8; } } as any));`,
    },
  },
  {
    id: "PI-03 an object radix of its own static type (JavaScript)",
    files: {
      "main.js": `console.log(parseInt("10", { valueOf() { return 16; } }), parseInt("11", "2"), parseInt("11", null));
const r = { n: 0, valueOf() { this.n++; return 16; } };
console.log(parseInt("10", r), r.n);`,
    },
  },
  {
    id: "PI-04 both arguments evaluate before either converts, the text first",
    files: {
      "main.ts": `const log: string[] = [];
const s: any = { toString() { log.push("text"); return "11"; } };
const r: any = { valueOf() { log.push("radix"); return 2; } };
const n = (): number => { log.push("eval n"); return 2; };
const d = (): any => { log.push("eval r"); return r; };
console.log(parseInt(s, n()), parseInt(s, d()), log.join(","));`,
    },
  },
  {
    id: "PI-05 a symbol text or radix is its TypeError",
    files: {
      "main.ts": `const y: any = Symbol("y");
for (const f of [() => parseInt(y), () => parseInt("1", y)]) {
  try { console.log(f()); } catch (e) { console.log((e as Error).name, (e as Error).message); }
}`,
    },
  },
];

describe("parseInt conversions (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await checkRow(scratch, row, "wasm");
  });
});

describe("parseInt conversions (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await checkRow(scratch, row, "wasm-native");
  }, 600_000);
});

test("PI-06 a spread argument still refuses by name", async () => {
  await checkRefuses(scratch, { id: "PI-06", files: { "main.ts": `const a: any = ["11", 2];\nconsole.log(parseInt(...(a as [string, number])));` } }, "spread arguments");
});
