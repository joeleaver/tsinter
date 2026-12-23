/* Known gaps, SEMANTICS.md S171 (GH #668, #968, #969, #1007): what a class,
 * a function or a constructor holds is missing, with no diagnostic. The rows
 * pin tsinter's answer with Node's beside it, so a fix shows here. Each
 * runs alone, and beside a generic function in an `any` slot, which develop
 * refused before GH #870 (S165). The error at the end is runCrash's: it
 * compares programs that an error ends. */
import { describe, expect, test } from "vitest";
import { runCrash, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("missing-members");
const GENERIC = "function id<T>(x: T): T { return x; }\nconst gf: any = id;\n";

const GAPS: { id: string; src: string; node: string; tsinter: string }[] = [
  {
    id: "GAP-01 a class's own static fields, inspected and copied into a record (GH #968)",
    src: "import { inspect } from \"node:util\";\nclass C { static b = 1; }\nconsole.log(inspect(C));\nconst w: { b: number } = C;\nconsole.log(w);",
    node: "[class C] { b: 1 }\n[class C] { b: 1 }\n",
    tsinter: "[class C]\n{ b: 1 }\n",
  },
  {
    id: "GAP-02 a function's own members, held in an any (GH #969)",
    src: "function g(x: number): number { return x; }\ng.n = 1;\nconst v: any = g;\nconsole.log(v, Object.keys(v));",
    node: "[Function: g] { n: 1 } [ 'n' ]\n",
    tsinter: "[Function: g] []\n",
  },
  {
    id: "GAP-03 the name of a function in a class field typed any (GH #668)",
    src: "class K { f: any = () => {}; }\nconsole.log(new K());",
    node: "K { f: [Function: f] }\n",
    tsinter: "K { f: [Function (anonymous)] }\n",
  },
  {
    id: "GAP-04 an object a constructor returns (GH #1007)",
    src: "const o = { x: 1 };\nclass M { constructor() { return o as any; } }\nconst m: any = new M();\nconsole.log(m.x);",
    node: "1\n",
    tsinter: "undefined\n",
  },
];

describe("S171: members that are missing without a diagnostic", () => {
  for (const { id, src, node: right, tsinter } of GAPS) {
    for (const [beside, first] of [["alone", ""], ["beside a generic function", GENERIC]] as const) {
      test(`${id}, ${beside}`, { timeout: 240_000 }, async () => {
        const main = `${first}${src}\nthrow new Error("end");\n`;
        const row = { id: `${id.split(" ")[0]}-${first === "" ? "a" : "b"}`, files: { "main.ts": main } };
        for (const lane of ["wasm", "wasm-native"] as const) {
          const { node, got } = await runCrash(scratch, row, lane);
          expect(node.stdout, "Node").toBe(right);
          expect(got.stdout, lane).toBe(tsinter);
        }
      });
    }
  }
});
