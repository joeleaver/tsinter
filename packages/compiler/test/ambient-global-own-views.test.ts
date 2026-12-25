/* An ambient global's record, array or class-instance use takes only the
 * own-view exit (SEMANTICS.md S115, ambient-global note): the program's own
 * shared value comes back by reference (corpus 3061 runs that end to end; AGV-02, -03, -05),
 * and anything else stops at S115's named fence, never a copy. In a union
 * with scalars, those cross by value beside it (AGV-09..15, GH #1001). */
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

// A call's result used directly as a receiver lands in its declared type
// exactly as a local binding of it does (corpus 3170 runs the shared case).
const CALL_PARSED: Row = {
  id: "AGV-07 a record-array result dynamic code built, used directly as a receiver, stops by name as a binding of it does",
  files: {
    "g.d.ts": "interface Slot { name: string; count: number }\ndeclare function slotsF(): Slot[];\n",
    "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).slotsF = () => JSON.parse('[{"name":"x","count":1}]') as unknown;
console.log("before");
console.log(slotsF().length);
`,
  },
};

const CALL_CLASS: Row = {
  id: "AGV-08 a class-instance result used directly as a receiver: its methods and fields on the instance itself",
  files: {
    "g.ts": `export class Cnt {
  n = 0;
  bump(): number {
    return ++this.n;
  }
}
declare global {
  function cntF(): Cnt;
}
`,
    "main.ts": `import { Cnt } from "./g.ts";
const c = new Cnt();
(globalThis as unknown as Record<string, unknown>).cntF = (): Cnt => c;
cntF().bump();
console.log(cntF().bump(), cntF().n, cntF() === c, c.n);
`,
  },
};

// GH #1001: a declared union of one record, array or tuple with scalars.
// The scalars cross by value; the object is still the program's own.
const SCALARS: Row = {
  id: "AGV-09 a union of a record or array with scalars: each scalar by value, the object itself, shared and written on both sides",
  files: {
    "g.d.ts": `interface Slot { name: string; count: number }
declare function slotOr(i: number): Slot | string | number | boolean | null | undefined;
declare function listOr(i: number): number[] | false | null;
declare const slotG: Slot | number;
declare const api: { find(i: number): Slot | "none"; cur: number[] | string };
`,
    "main.ts": `/// <reference path="./g.d.ts" />
const G = globalThis as unknown as Record<string, unknown>;
const mine: Slot = { name: "x", count: 1 };
const list: number[] = [];
const all: (Slot | string | number | boolean | null | undefined)[] = [null, undefined, NaN, -0, 0, "", "s", false, true, mine];
G.slotOr = (i: number): Slot | string | number | boolean | null | undefined => all[i];
G.listOr = (i: number): number[] | false | null => (i > 0 ? list : i < 0 ? null : false);
for (let i = 0; i < 10; i++) {
  const v = slotOr(i);
  console.log(v, typeof v, v === null, v === undefined, Object.is(v, -0));
}
const a = slotOr(9);
const b = slotOr(9);
if (typeof a === "object" && a !== null) a.count = 7;
mine.name = "y";
console.log(a === b, a === mine, mine.count, b);
const l = listOr(1);
const m = listOr(1);
if (l !== false && l !== null) l.push(3);
list.push(4);
console.log(l === m, l === list, m, listOr(0), listOr(-1));
G.slotG = mine;
const s = slotG;
if (typeof s !== "number") s.count++;
console.log(s === mine, mine.count);
G.slotG = 4;
console.log(slotG);
G.api = { find: (i: number): Slot | "none" => (i > 0 ? mine : "none"), cur: list };
console.log(api.find(1) === mine, api.find(0), api.cur === list);
`,
  },
};

const SCALAR_USES: Row = {
  id: "AGV-10 such a result narrowed, destructured, passed on, awaited and returned through a wider union, fresh each time",
  files: {
    "g.d.ts": `interface Mesh { positions: Float32Array; triangles: Uint32Array }
declare function socket(i: number): { ref: string; kind: "2d" | "3d" } | number;
declare function action(i: number): boolean | number | [number, number] | null;
declare function mesh(i: number): Mesh | "model" | null;
declare function cut(i: number): [Mesh | null, Mesh | null] | string;
declare function build(i: number): Mesh | string;
declare function shut(i: number): Mesh | string;
`,
    "main.ts": `/// <reference path="./g.d.ts" />
const G = globalThis as unknown as Record<string, unknown>;
const made = (n: number): Mesh => ({ positions: new Float32Array([n, n + 0.5]), triangles: new Uint32Array([n]) });
G.socket = (i: number): { ref: string; kind: "2d" | "3d" } | number => (i < 0 ? i : { ref: "r" + i, kind: "2d" });
G.action = (i: number): boolean | number | number[] | null => (i === 0 ? null : i === 1 ? true : i === 2 ? 0.5 : [i, -1]);
G.mesh = (i: number): Mesh | "model" | null => (i === 0 ? null : i === 1 ? "model" : made(i));
G.cut = (i: number): [Mesh | null, Mesh | null] | string => (i === 0 ? "no mesh" : [null, made(i)]);
G.build = (i: number): Mesh | string => (i === 0 ? "bad" : i === 1 ? "" : made(i));
G.shut = (): never => { throw new Error("not here"); };
const under = (i: number): string => {
  const found = socket(i);
  if (typeof found === "number") throw new Error("no socket " + found);
  const { ref, kind } = found;
  return ref + kind;
};
class Reader {
  get(i: number): string | number | boolean | [number, number] | [number, number, number] | null {
    return action(i);
  }
}
const built = (got: Mesh | string): number => {
  if (typeof got === "string") throw new RangeError(got);
  return got.positions[1]!;
};
const said = (f: () => unknown): void => {
  try {
    console.log(f());
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
};
for (let i = 0; i < 4; i++) {
  said(() => under(i - 1));
  said(() => new Reader().get(i));
  said(() => built(build(i)));
  const m = mesh(i);
  console.log(m === null ? "none" : m === "model" ? m : m.triangles[0]);
  const c = cut(i);
  console.log(typeof c === "string" ? c : c[1] === null ? "?" : c[1].positions[0]);
}
said(() => built(shut(1)));
const later = async (): Promise<void> => {
  const got = await socket(5);
  console.log(typeof got === "number" ? got : got.ref, socket(1) === socket(1));
};
void later();
`,
  },
};

const SCALAR_NEVER: Row = {
  id: "AGV-11 a never-defined name of such a type still throws Node's ReferenceError",
  files: {
    "g.d.ts": `declare function f(i: number): { n: number } | false;
declare const g: number[] | string;
`,
    "main.ts": `/// <reference path="./g.d.ts" />
for (const use of [(): unknown => f(1), (): unknown => g]) {
  try {
    console.log(use());
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
}
console.log(typeof f, typeof g);
`,
  },
};

/** A result the declared union does not admit as it is: `value` stops at
 * `fence`, after the lines before the call. */
const scalarStop = (id: string, type: string, value: string, fence: string): { row: Row; fence: string } => ({
  row: {
    id,
    files: {
      "g.d.ts": `declare function f(i: number): ${type};\n`,
      "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).f = (i: number): unknown => ${value};
console.log("before");
const r = f(0);
console.log("after", typeof r);
`,
    },
  },
  fence,
});

const SCALAR_STOPS = [
  scalarStop("AGV-12 a union with scalars: an object dynamic code built stops by name", "{ n: number } | number", `JSON.parse('{"n":1}')`, "Cannot store object into a '{ n: number }' slot"),
  scalarStop("AGV-13 a union with scalars: a scalar of a kind the type does not list stops by name", "{ n: number } | number", `"text"`, "Cannot store string into a '{ n: number }' slot"),
  scalarStop("AGV-14 a union with scalars and no null arm: null stops by name", "number[] | string", "null", "Cannot store null into a 'number[]' slot"),
  scalarStop("AGV-15 a union with scalars and no undefined arm: undefined stops by name", "{ n: number } | false", "undefined", "Cannot store undefined into a '"),
];

describe("ambient globals of heap types take the own-view exit", () => {
  test(CALL_PARSED.id, async () => {
    await checkFenced(scratch, CALL_PARSED, "wasm-native", "before\n", "Cannot store object into a '{ count: number; name: string }[]' slot");
  });
  test(PARSED.id, async () => {
    await checkFenced(scratch, PARSED, "wasm-native", "before\n", FENCE);
  });
  test(UNION_PARSED.id, async () => {
    await checkFenced(scratch, UNION_PARSED, "wasm-native", "before\n", FENCE);
  });
  test(OTHER_TYPE.id, async () => {
    await checkFenced(scratch, OTHER_TYPE, "wasm-native", "before\n", "Cannot store object into a '{ name: string; count: number }' slot");
  });
  for (const { row, fence } of SCALAR_STOPS) {
    test(row.id, async () => {
      await checkFenced(scratch, row, "wasm", "before\n", fence);
      await checkFenced(scratch, row, "wasm-native", "before\n", fence);
    });
  }
  for (const row of [OWN, UNITS, CLASSES, CALL_CLASS, SCALARS, SCALAR_USES, SCALAR_NEVER]) {
    test(row.id, async () => {
      await checkRow(scratch, row, "wasm");
      await checkRow(scratch, row, "wasm-native");
    });
  }
});
