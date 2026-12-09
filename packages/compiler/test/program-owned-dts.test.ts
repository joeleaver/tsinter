/* Program-owned declaration files (frontend/types/program-dts.ts): a local
 * `.d.ts` with no JavaScript beside it is the program's own vocabulary, so
 * its types map like types declared in `.ts`; one beside the JavaScript it
 * describes, one inside `declare module "x"`, and a `.d.mts` over a `.mjs`
 * keep the island path (SC2011 in a build without the engine). Corpus row
 * 3060-program-dts-records runs the owned case end to end. */
import { describe, expect, test } from "vitest";
import { siblingJsCandidates } from "../src/frontend/types/program-dts.js";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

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
  id: "PDTS-03 a type inside a string-named ambient module describes a module the program imports",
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

const ISLAND = "values of type 'Pt' have no static representation";

describe("program-owned declaration files", () => {
  test(OWNED.id, async () => {
    await checkRow(scratch, OWNED, "wasm");
    await checkRow(scratch, OWNED, "wasm-native");
  });
  for (const row of [BESIDE_JS, AMBIENT_MODULE, MTS_OVER_MJS]) {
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
