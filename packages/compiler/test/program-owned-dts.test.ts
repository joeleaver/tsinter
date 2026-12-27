/* Program-owned declaration files (frontend/types/program-dts.ts): a local
 * `.d.ts` with no JavaScript beside it is the program's own vocabulary, so
 * its types map like types declared in `.ts`, one inside `declare module "x"`
 * too where no value of `x` can enter (wasm-gh1106-own-modules.test.ts); one
 * beside the JavaScript it describes and a `.d.mts` over a `.mjs` keep the
 * island path (SC2011 in a build without the engine). Corpus row
 * 3060-program-dts-records runs the owned case end to end. */
import { describe, expect, test } from "vitest";
import { siblingJsCandidates } from "../src/frontend/types/program-dts.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("program-owned-dts");

const POINT_DTS = `interface Pt { x: number; y: number }
declare function mk(): Pt;
`;
const POINT_MAIN = `/// <reference path="./g.d.ts" />
const p: Pt = { x: 1, y: 2 };
const q: Pt[] = [p, { x: 5, y: 6 }];
console.log(q[0]!.x + p.y, q.map((r) => r.x * r.y).join(","), JSON.stringify(q[1]));
`;

const OWNED: Row = {
  id: "PDTS-01 a local .d.ts with no JavaScript beside it types records the program builds",
  files: { "g.d.ts": POINT_DTS, "main.ts": POINT_MAIN },
};

const BESIDE_JS: Row = {
  id: "PDTS-02 a local .d.ts beside the JavaScript it describes keeps the island path",
  files: { "g.d.ts": POINT_DTS, "g.js": "globalThis.mk = () => ({ x: 3, y: 4 });\n", "main.ts": POINT_MAIN },
};

const AMBIENT_MODULE: Row = {
  id: "PDTS-03 a type inside a string-named ambient module only its types are imported from is the program's",
  files: {
    "g.d.ts": `declare module "shapes" {\n  export interface Pt { x: number; y: number }\n}\n`,
    "main.ts": `/// <reference path="./g.d.ts" />\nimport type { Pt } from "shapes";\nconst p: Pt = { x: 1, y: 2 };\nconsole.log(p.x + p.y);\n`,
  },
};

const MTS_OVER_MJS: Row = {
  id: "PDTS-04 a .d.mts beside its .mjs keeps the island path",
  files: {
    "shape.d.mts": "export interface Pt { x: number; y: number }\n",
    "shape.mjs": "export {};\n",
    "main.ts": `import type { Pt } from "./shape.mjs";\nconst p: Pt = { x: 1, y: 2 };\nconsole.log(p.x + p.y);\n`,
  },
};

const HOOK_DTS = `declare var hook: ((n: number) => string) | undefined;
declare var cb: ((s: string) => number) | null;
`;

const FUNC_OR_UNIT: Row = {
  id: "PDTS-06 an owned .d.ts global typed function-or-undefined/null reads undefined, null and the live function in their arms",
  files: {
    "g.d.ts": HOOK_DTS,
    "main.ts": `/// <reference path="./g.d.ts" />
const G = globalThis as unknown as Record<string, unknown>;
G.hook = undefined;
G.cb = null;
function report(tag: string): void {
  if (typeof globalThis.hook === "function") console.log(tag, "hook", hook!(2));
  else console.log(tag, "no hook", hook === undefined);
  const c = cb;
  console.log(tag, c === null ? "no cb" : c("four"));
}
report("before");
let calls = 0;
globalThis.hook = (n: number): string => \`hooked \${n} \${++calls}\`;
G.cb = (s: string): number => s.length;
report("after");
const h = hook;
if (h !== undefined) console.log(h(7), calls);
`,
  },
};

const FUNC_OR_UNIT_OTHER: Row = {
  id: "PDTS-07 a function-or-undefined global holding a value of another kind stops by name",
  files: {
    "g.d.ts": HOOK_DTS,
    "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).hook = 5;
console.log("before");
const h = hook;
console.log(h === undefined);
`,
  },
};

const ITERABLE: Row = {
  id: "PDTS-08 an owned .d.ts interface with [Symbol.iterator] is an iterable data shape, Readonly<> included",
  files: {
    "g.d.ts": "interface Bag { items: number[]; [Symbol.iterator](): Iterator<number> }\n",
    "main.ts": `/// <reference path="./g.d.ts" />
const items = [1, 2, 3];
const b: Readonly<Bag> = {
  items,
  *[Symbol.iterator]() {
    yield* items;
  },
};
console.log([...b], b.items.length);
for (const x of b) console.log(x);
`,
  },
};

const ITERABLE_BESIDE_JS: Row = {
  id: "PDTS-09 the same iterable interface in a .d.ts beside its JavaScript still refuses by name",
  files: { ...ITERABLE.files, "g.js": "export {};\n" },
};

const ISLAND = "values of type 'Pt' have no static representation";

describe("program-owned declaration files", () => {
  test(OWNED.id, async () => {
    await checkRow(scratch, OWNED, "wasm");
    await checkRow(scratch, OWNED, "wasm-native");
  });
  test(AMBIENT_MODULE.id, async () => {
    await checkRow(scratch, AMBIENT_MODULE, "wasm");
    await checkRow(scratch, AMBIENT_MODULE, "wasm-native");
  });
  test(FUNC_OR_UNIT.id, async () => {
    await checkRow(scratch, FUNC_OR_UNIT, "wasm");
    await checkRow(scratch, FUNC_OR_UNIT, "wasm-native");
  });
  test(ITERABLE.id, async () => {
    await checkRow(scratch, ITERABLE, "wasm");
    await checkRow(scratch, ITERABLE, "wasm-native");
  });
  test(ITERABLE_BESIDE_JS.id, async () => {
    await checkRefuses(scratch, ITERABLE_BESIDE_JS, "values of type 'Readonly<Bag>' cannot be compiled yet");
  });
  test(FUNC_OR_UNIT_OTHER.id, async () => {
    await checkFenced(scratch, FUNC_OR_UNIT_OTHER, "wasm-native", "before\n", "expected function at $, got number [SC1100]");
  });
  for (const row of [BESIDE_JS, MTS_OVER_MJS]) {
    test(row.id, async () => {
      await checkRefuses(scratch, row, ISLAND);
    });
  }
});

describe("the JavaScript a declaration file could describe", () => {
  test("PDTS-05 .d.ts, .d.mts, .d.cts and arbitrary-extension declarations", () => {
    expect(siblingJsCandidates("/p/g.d.ts")).toEqual(["/p/g.js", "/p/g.mjs", "/p/g.cjs", "/p/g.jsx"]);
    expect(siblingJsCandidates("/p/g.d.mts")).toEqual(["/p/g.mjs"]);
    expect(siblingJsCandidates("/p/g.d.cts")).toEqual(["/p/g.cjs"]);
    expect(siblingJsCandidates("/p/x.d.css.ts")).toEqual(["/p/x.css"]);
    expect(siblingJsCandidates("/p.v2/g.d.ts")).toEqual(["/p.v2/g.js", "/p.v2/g.mjs", "/p.v2/g.cjs", "/p.v2/g.jsx"]);
    expect(siblingJsCandidates("/p/g.ts")).toEqual([]);
  });
});
