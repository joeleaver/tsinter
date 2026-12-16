/* Symbol-keyed named members of an array-extending interface's value
 * (frontend array-extras/define.ts, members.ts; Playweft's body.ts) and
 * two-argument Reflect.get (builtins/reflect-get.ts). The corpus programs
 * 3175-3177 run the whole surface against Node; these rows pin the
 * shapes that refuse by name at build time and the S159 stops a copy, a
 * comparison or a symbol walk of a table meets at run time. */
import { describe, test } from "vitest";
import { checkFenced, checkRefuses, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("array-iface-symbol");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const REFUSALS: { row: Row; expected: string }[] = [
  {
    row: row("AIS-R1 Reflect.get with a receiver argument refuses by name", `const o: any = [1];\nconsole.log(Reflect.get(o, "0", o));\n`),
    expected: "Reflect.get with a receiver argument (the third argument; read target[key] instead)",
  },
  {
    row: row("AIS-R2 Reflect.get on a record refuses by name", `const r = { x: 1 };\nconsole.log(Reflect.get(r, "x"));\n`),
    expected: "Reflect.get on a value that lowers to '{ x: number }' (read target[key] instead)",
  },
  {
    row: row("AIS-R3 Reflect.get with an 'any' key refuses by name", `const o: any = [1];\nconst k: any = "0";\nconsole.log(Reflect.get(o, k));\n`),
    expected: "Reflect.get with a key that lowers to 'any' (a string, number or symbol key is supported)",
  },
  {
    row: row("AIS-R4 Reflect.get with a spread argument refuses by name", `const o: any = [1];\nconst args: [any, string] = [o, "0"];\nconsole.log(Reflect.get(...args));\n`),
    expected: "Reflect.get with a spread argument",
  },
  {
    row: row(
      "AIS-R5 an optional-chain read of a symbol-keyed named member refuses by name",
      `const H = Symbol("h");\ntype T = number[] & { readonly [H]: number };\nconst a = [1];\nObject.defineProperty(a, H, { value: 1 });\nconst m: T | undefined = a as T;\nconsole.log(m?.[H]);\n`,
    ),
    expected: "an optional-chain read of a symbol-keyed named member of an array-extending interface",
  },
];

/* SEMANTICS.md S159: a table holding only enumerable symbol-keyed members
 * counts them, so a dynamic copy or a deep comparison stops by name where
 * it would otherwise drop them. */
const symDef = `const H = Symbol("h");\nconst a: number[] = [1];\nObject.defineProperty(a, H, { value: 1, enumerable: true });\nconsole.log(a);\n`;
const STOPS: { row: Row; fence: string; out?: string }[] = [
  {
    row: row("AIS-S1 Object.assign({}, a) of a symbol-only table stops by name", `${symDef}console.log(Object.assign({}, a));\n`),
    fence: "a dynamic copy of an array with named members is not supported yet (SEMANTICS.md S159)",
  },
  {
    row: row("AIS-S2 deep equality over a symbol-only table stops by name", `import assert from "node:assert";\n${symDef}const d: any = a;\nassert.deepStrictEqual(d, [1]);\nconsole.log("unreached");\n`),
    fence: "deep equality over an array with named members is not supported yet (SEMANTICS.md S159)",
  },
  {
    row: row("AIS-S3 (review) Object.getOwnPropertySymbols through any over a non-enumerable symbol member stops by name", `const H = Symbol("h");\nconst a: number[] = [1];\nObject.defineProperty(a, H, { value: 1 });\nconsole.log(a);\nconst d: any = a;\nconsole.log(Object.getOwnPropertySymbols(d));\n`),
    fence: "Object.getOwnPropertySymbols over an array with a non-enumerable symbol-keyed named member is not supported yet (SEMANTICS.md S159)",
    out: "[ 1 ]\n",
  },
  {
    row: row("AIS-S4 a static structuredClone of a symbol-only table stops by name", `${symDef}console.log(structuredClone(a));\n`),
    fence: "a dynamic copy of an array with named members is not supported yet (SEMANTICS.md S159)",
  },
  {
    row: row("AIS-S5 (review) a symbol-keyed add to a frozen array's view stops naming Symbol(desc), not the internal key", `const H = Symbol("h");\nconst z: string[] = ["z"];\nObject.freeze(z);\nconsole.log(z);\nconst dz: any = z;\ndz[H] = 1;\n`),
    fence: "Cannot add property 'Symbol(h)': a 'string[]' shared from typed code has a fixed shape (SEMANTICS.md S115)",
    out: "[ 'z' ]\n",
  },
];

describe("array-extending interfaces: symbol-keyed members and Reflect.get", () => {
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
  for (const { row: r, fence, out } of STOPS) {
    test(r.id, async () => {
      await checkFenced(scratch, r, "wasm-native", out ?? "[ 1, Symbol(h): 1 ]\n", fence);
    });
  }
});
