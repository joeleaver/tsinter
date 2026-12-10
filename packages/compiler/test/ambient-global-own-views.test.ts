/* An ambient global's record, array or class-instance use takes only the
 * own-view exit (SEMANTICS.md S115, ambient-global note): the program's own
 * shared value comes back by reference (corpus 3061 runs that end to end; AGV-02, -03, -05),
 * and anything else stops at S115's named fence, never a copy. */
import { describe, test } from "vitest";
import { checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("ambient-global-own-views");

const SLOT_DTS = "interface Slot { name: string; count: number }\ndeclare const slotG: Slot;\ndeclare const slotsG: Slot[];\n";
const FENCE = "Cannot store object into a '{ name: string; count: number }' slot";

const PARSED: Row = {
  id: "AGV-01 a record global that dynamic code built (JSON.parse) stops by name where the program would hold it",
  files: {
    "g.d.ts": SLOT_DTS,
    "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).slotG = JSON.parse('{"name":"x","count":1}');
console.log("before");
const s: Slot = slotG;
console.log(s.name);
`,
  },
};

const OWN: Row = {
  id: "AGV-02 the program's own record and array come back as themselves: writes and identity are shared",
  files: {
    "g.d.ts": SLOT_DTS,
    "main.ts": `/// <reference path="./g.d.ts" />
const mine: Slot = { name: "x", count: 1 };
const list: Slot[] = [mine];
const G = globalThis as unknown as Record<string, unknown>;
G.slotG = mine;
G.slotsG = list;
const s: Slot = slotG;
s.count = 5;
list.push({ name: "y", count: 2 });
const again: Slot[] = slotsG;
again[1]!.count = 9;
console.log(s === mine, mine.count, again === list, again.length, list[1]!.count, slotsG[0] === mine);
`,
  },
};

const UNITS: Row = {
  id: "AGV-03 a record global or a record-or-unit union global: undefined and null take their arms, the program's record itself",
  files: {
    "g.d.ts": "interface Slot { name: string; count: number }\ndeclare const slotG: Slot | undefined;\ndeclare const slotH: Slot;\ndeclare const slotN: Slot | null;\n",
    "main.ts": `/// <reference path="./g.d.ts" />
const G = globalThis as unknown as Record<string, unknown>;
G.slotG = undefined;
G.slotH = undefined;
G.slotN = null;
const a = slotG;
const b: Slot = slotH;
console.log(a === undefined, b === undefined, typeof b, slotN === null, slotN);
const mine: Slot = { name: "n", count: 4 };
G.slotN = mine;
G.slotG = mine;
const n = slotN;
const g = slotG;
if (n !== null) n.count++;
console.log(n === mine, g === mine, mine.count, slotG?.name);
`,
  },
};

const UNION_PARSED: Row = {
  id: "AGV-04 a record-or-null union global holding a value dynamic code built stops by name",
  files: {
    "g.d.ts": "interface Slot { name: string; count: number }\ndeclare const slotN: Slot | null;\n",
    "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).slotN = { name: "x", count: 1 } as unknown;
console.log("before");
const n = slotN;
console.log(n === null ? "none" : n.name);
`,
  },
};

const CLASSES: Row = {
  id: "AGV-05 class-instance globals and class-or-unit unions: the instance itself, undefined and null in their places",
  files: {
    "g.ts": `export class Cnt {
  n = 0;
  bump(): number {
    return ++this.n;
  }
}
export class Sub extends Cnt {}
declare global {
  const one: Cnt;
  const maybe: Cnt | null;
  const opt: Cnt | undefined;
}
`,
    "main.ts": `import { Cnt, Sub } from "./g.ts";
const G = globalThis as unknown as Record<string, unknown>;
const c = new Cnt();
const s = new Sub();
G.one = undefined;
G.maybe = null;
G.opt = undefined;
const u: Cnt = one;
console.log(u === undefined, maybe === null, opt === undefined);
G.one = c;
G.maybe = s;
G.opt = c;
one.bump();
const m = maybe;
if (m !== null) m.bump();
console.log(one === c, m === s, m !== null && m instanceof Sub, opt === c, c.n, s.n);
`,
  },
};

const OTHER_TYPE: Row = {
  id: "AGV-06 a record global holding the program's record of another type stops by name, never reads through it",
  files: {
    "g.d.ts": SLOT_DTS,
    "main.ts": `/// <reference path="./g.d.ts" />
const other: { label: string } = { label: "z" };
(globalThis as unknown as Record<string, unknown>).slotG = other;
console.log("before");
const s: Slot = slotG;
console.log(s.name, s.count);
`,
  },
};

describe("ambient globals of heap types take the own-view exit", () => {
  test(PARSED.id, async () => {
    await checkFenced(scratch, PARSED, "wasm-native", "before\n", FENCE);
  });
  test(UNION_PARSED.id, async () => {
    await checkFenced(scratch, UNION_PARSED, "wasm-native", "before\n", FENCE);
  });
  test(OTHER_TYPE.id, async () => {
    await checkFenced(scratch, OTHER_TYPE, "wasm-native", "before\n", "Cannot store object into a '{ name: string; count: number }' slot");
  });
  for (const row of [OWN, UNITS, CLASSES]) {
    test(row.id, async () => {
      await checkRow(scratch, row, "wasm");
      await checkRow(scratch, row, "wasm-native");
    });
  }
});
