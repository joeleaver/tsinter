/* The retry of a program void mode refuses (SEMANTICS.md S083,
 * thenables/void-retry.ts): CHECKED_ROWS on both lanes, compiled with
 * `optionalNumber` as it is for an operation that was never taught to read a
 * void call's value: it answers null, and the method refuses the argument. */
import { expect, test, vi } from "vitest";
import type * as Shared from "../src/frontend/lowering/stdlib-members/shared.js";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";
import { CHECKED_ROWS } from "./void-checked-rows.js";
import { programOf } from "./void-result-rows.js";

/** How many void values an operation did not read. */
const untaught = vi.hoisted(() => ({ reads: 0 }));
vi.mock("../src/frontend/lowering/stdlib-members/shared.js", async (original) => {
  const shared = await original<typeof Shared>();
  const optionalNumber: typeof shared.optionalNumber = (L, node, absent) => {
    if (L.lowerExpr(node).type.kind !== "voidResult") return shared.optionalNumber(L, node, absent);
    untaught.reads++;
    return null;
  };
  return { ...shared, optionalNumber };
});

const lanes = scratchDir("void-retry");
const LANES = ["wasm", "wasm-native"] as const;

test.each(CHECKED_ROWS.map((r) => [r.id, r] as const))("%s: as Node, or as before void mode, on both lanes", async (id, r) => {
  const src = programOf(r.prelude ?? "", r.body);
  const row: Row = { id: `VT-${id}`, files: { "main.ts": src } };
  // Before void mode the read was undefined: what Node says of the program
  // whose functions return it. (Only `five` and `c5` return anything.)
  if (r.untaught === "before") {
    const none = src.replace("(): number => 5;", "(): any => undefined;").replace("return 5; }", "return undefined as any; }");
    expect(none).not.toBe(src);
    row.nodeFiles = { "main.ts": none };
  }
  for (const lane of LANES) {
    untaught.reads = 0;
    await checkRow(lanes, row, lane);
    expect(untaught.reads, `${id}: a void value the operation did not read`).toBeGreaterThan(0);
  }
});

// A read the compiler checks on its second lowering (void-retry.ts), in a
// module that is not the entry.
test.each(LANES)("a read refused in another module is checked there (%s)", async (lane) => {
  untaught.reads = 0;
  const files = {
    "dep.ts": `export const count = { n: 0 };
export function un(): undefined { count.n++; return undefined; }
export function pieces(s: string, limit: () => undefined): number { return s.split(",", limit()).length; }
`,
    "main.ts": `import { count, pieces, un } from "./dep.ts";
const five = (): number => 5; five();
console.log(pieces("a,b", un), "abc".substr(1, un()), count.n);
`,
  };
  await checkRow(lanes, { id: "VR-checked-module", files }, lane);
  expect(untaught.reads).toBeGreaterThan(0);
});
