/* A module a program declares and implements (GH #1107), where a file under a
 * tsconfig of its own asks for its types and that tsconfig has no `paths` for
 * the name (SEMANTICS.md S130, "The checker"). TypeScript takes the block for
 * that file too, and nothing loads for it.
 *
 * Every other use of the name in such a file is refused as before, whether
 * Node runs the program or not: `node` says which. */
import { describe, expect, test } from "vitest";
import { type Backend, build, nodeRun, outputOf, program, type Program, textOf, write } from "./implemented-module-programs.js";

const BLOCK = `export const v: number;\nexport interface X { a: number }`;
const FILE = `console.log("m runs");\nexport interface X { a: number }\nexport const v: number = 1;`;
const config = (options: object, files: string[] = ["s.ts"]): string =>
  JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "nodenext", allowImportingTsExtensions: true, noEmit: true, ...options }, files: ["../api.d.ts", ...files] });
const MAIN = `import { v } from "@x/m";\nimport { w } from "./sub/s.ts";\nconsole.log(v, w);`;
/** main.ts imports `v` by the name, and `w` of sub/s.ts, which has a tsconfig of its own. */
const own = (id: string, s: string, more: Record<string, string> = {}, options: object = {}): Program =>
  program(id, BLOCK, FILE, MAIN, { "sub/tsconfig.json": config(options), "sub/s.ts": s, ...more });

const TYPE = `import type { X } from "@x/m";\nexport const w: X = { a: 2 };`;
const TYPEOF = `export const w: typeof import("@x/m").v = 2;`;

/* app/ and lib/, each under a tsconfig that leads "@x/math" to the file given,
 * or has no `paths`. The block is in app/; lib/math.ts takes its types from it.
 * No import of the name leaves anything at run time. */
const VEC_BLOCK = `declare module "@x/math" {
  export type Vec3 = readonly [x: number, y: number, z: number];
  export interface Pt { x: number; y: number }
  export const vec3: { add(a: Vec3, b: Vec3): Vec3 };
  export function len(p: Pt): number;
}`;
const VEC_FILE = `/// <reference path="../app/api.d.ts" />
import type * as M from "@x/math";
export const vec3: typeof M.vec3 = { add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]] };
export const len: typeof M.len = (p) => p.x + p.y;`;
const VEC_USE = `/// <reference path="./api.d.ts" />
import type { Pt, Vec3 } from "@x/math";
import { vec3, len } from "../lib/math.ts";
class Body { v: Vec3 = [0, 0, 0]; push(by: Vec3): void { this.v = vec3.add(this.v, by); } }
const b = new Body(); b.push([1, 2, 3]); b.push([1, 0, 0]);
const p: Pt = { x: 1, y: 2 };
console.log(b.v[0], b.v[1], b.v[2], len(p), JSON.stringify(p));`;
const strict = (to: string | null): string => JSON.stringify({ compilerOptions: { strict: true, ...(to === null ? {} : { paths: { "@x/math": [to] } }) } });
const layers = (id: string, app: string | null, lib: string | null, more: Record<string, string> = {}, uses = ""): Program =>
  program(id, BLOCK, FILE, `import "./app/main.ts";`, {
    "app/api.d.ts": VEC_BLOCK, "app/tsconfig.json": strict(app), "app/main.ts": VEC_USE + uses,
    "lib/tsconfig.json": strict(lib), "lib/math.ts": VEC_FILE, ...more,
  });
/** One folder's importer of a type of "@x/math", and the tsconfig there. */
const importer = (dir: string, to: string | null): Record<string, string> => ({
  [`${dir}/tsconfig.json`]: strict(to), [`${dir}/other.ts`]: `export const q = 1;`,
  [`${dir}/i.ts`]: `import type { Pt } from "@x/math";\nexport const o: Pt = { x: 5, y: 6 };`,
});
/** Three importers, all for types only, in the order given. */
const three = (id: string, ...to: (string | null)[]): Program =>
  program(id, BLOCK, FILE, to.map((_, i) => `import { o as o${i} } from "./d${i}/i.ts";\nconsole.log(o${i}.y);`).join("\n"), {
    "api.d.ts": VEC_BLOCK, ...Object.assign({}, ...to.map((t, i) => importer(`d${i}`, t))),
  });

const RUNS: Program[] = [
  layers("both tsconfigs lead to one file", "../lib/math.ts", "./math.ts"),
  layers("only the importing folder has the entry", "../lib/math.ts", null),
  layers("the same, and values of the type go both ways", "../lib/math.ts", null, {
    "lib/shift.ts": `/// <reference path="../app/api.d.ts" />\nimport type { Pt } from "@x/math";\nexport const origin: Pt = { x: 10, y: 20 };\nexport const shift = (p: Pt): Pt => ({ x: p.x + origin.x, y: p.y });`,
  }, `\nimport { shift, origin } from "../lib/shift.ts";\norigin.x = p.x;\nconsole.log(len(shift(p)));`),
  layers("only the folder of the file has the entry", null, "./math.ts"),
  // The block's own folder has another entry, and no import there.
  program("a further block under a tsconfig that leads to another file", BLOCK, FILE, `/// <reference path="./sub/more.d.ts" />\nimport { v, type X } from "@x/m";\nimport { q } from "./sub/other.ts";\nconst x: X = { a: 2 };\nconsole.log(v, q, x.b);`, {
    "sub/more.d.ts": `declare module "@x/m" { export interface X { b?: number } }`, "sub/tsconfig.json": config({ paths: { "@x/m": ["./other.ts"] } }), "sub/other.ts": `export const q = 1;`,
  }),
  three("three importers, one entry", null, "./other.ts", null),
  program("the implementing file itself", `export const v: number;`, "", `import { v } from "@x/m";\nconsole.log(v);`, {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "nodenext", allowImportingTsExtensions: true, noEmit: true, paths: { "@x/m": ["./sub/m.ts"] } }, files: ["api.d.ts", "main.ts"] }),
    "sub/tsconfig.json": config({}, ["m.ts"]),
    "sub/m.ts": `import type * as M from "@x/m";\nconsole.log("m runs");\nexport const v: typeof M.v = 1;`,
  }),
  own("import type", TYPE),
  own("import type * as", `import type * as M from "@x/m";\nexport const w: typeof M.v = 2;`),
  own("typeof import()", TYPEOF),
  own("export type", `export type { X } from "@x/m";\nexport const w = 2;`),
  own("import type, with verbatimModuleSyntax", TYPE, {}, { verbatimModuleSyntax: true }),
  own("paths for other names only", TYPE, {}, { paths: { "@x/other": ["./s.ts"] } }),
  // The types are the block's, for this importer as for every other.
  { ...own("an interface that the file has otherwise", TYPE), file: FILE.replace("a: number", "a: string") },
];

const CONFLICT = /^SC1010 the '@x\/m' import \(its importers resolve it to different modules/m;
const MATH_CONFLICT = /^SC1010 the '@x\/math' import \(its importers resolve it to different modules/m;
const REFUSED: [Program, "runs" | "fails", RegExp][] = [
  // These may leave an import: of the module, or an empty one.
  [own("an import", `import { v } from "@x/m";\nexport const w = v;`), "fails", CONFLICT],
  [own("an import of nothing", `import "@x/m";\nexport const w = 2;`), "fails", CONFLICT],
  [own("import()", `const m = await import("@x/m");\nexport const w = m.v;`), "fails", CONFLICT],
  [own("`type` on each name of an import", `import { type X } from "@x/m";\nexport const w: X = { a: 2 };`), "runs", CONFLICT],
  [own("`type` on each name of an export", `export { type X } from "@x/m";\nexport const w = 2;`, {}, { verbatimModuleSyntax: true }), "runs", CONFLICT],
  [own("import type beside an import", `${TYPE}\nimport "@x/m";`), "fails", CONFLICT],
  // The name leads elsewhere, for the loader or for tsc.
  [own("import type of another file", TYPE, { "sub/other.ts": FILE }, { paths: { "@x/m": ["./other.ts"] } }), "runs", CONFLICT],
  [own("typeof import() of another file", TYPEOF, { "sub/other.ts": FILE }, { paths: { "@x/m": ["./other.ts"] } }), "runs", CONFLICT],
  [own("import type of a declaration file", TYPE, { "sub/other.d.ts": BLOCK }, { paths: { "@x/m": ["./other"] } }), "runs", CONFLICT],
  [own("import type of a package", TYPE, { "sub/node_modules/@x/m/package.json": `{"name":"@x/m","types":"index.d.ts"}`, "sub/node_modules/@x/m/index.d.ts": BLOCK }), "runs", CONFLICT],
  [own("import type of a package that exports nothing", TYPE, { "sub/node_modules/@x/m/package.json": `{"name":"@x/m","exports":{}}` }), "runs", CONFLICT],
  [own("import type of a package whose export leads to no file", TYPE, { "sub/node_modules/@x/m/package.json": `{"name":"@x/m","exports":"./gone.js"}` }), "runs", CONFLICT],
  // tsc reads no more of a tsconfig that names one that is not there.
  [own("import type, under a tsconfig whose `extends` is not there", TYPE, { "sub/tsconfig.json": `{"extends":"./gone.json","compilerOptions":{"strict":true},"files":["s.ts"]}` }), "runs", CONFLICT],
  [own("import type of a package's types", TYPE, { "sub/node_modules/@types/x__m/index.d.ts": BLOCK }), "runs", CONFLICT],
  // Two entries lead to two files, whoever else has none.
  [layers("the entries lead to two files", "./own.ts", "./math.ts", { "app/own.ts": `export const q = 1;` }), "runs", MATH_CONFLICT],
  [three("two importers, two files", "./other.ts", "./other.ts"), "runs", MATH_CONFLICT],
  [three("three importers, two files, the first has no entry", null, "./other.ts", "./other.ts"), "runs", MATH_CONFLICT],
  [three("three importers, two files, the second has no entry", "./other.ts", null, "./other.ts"), "runs", MATH_CONFLICT],
  [three("three importers, two files, the last has no entry", "./other.ts", "./other.ts", null), "runs", MATH_CONFLICT],
  [own("a value of one file, types of another, and no entry", `${TYPE}\nimport "../third/s.ts";`, { "sub/other.ts": FILE, "third/tsconfig.json": config({}), "third/s.ts": TYPE }, { paths: { "@x/m": ["./other.ts"] } }), "runs", CONFLICT],
  // No block gives the types.
  [own("import type, without a block", TYPE, { "api.d.ts": `declare const unused: number;` }), "runs", CONFLICT],
  [own("import type, with a block that adds to the module only", TYPE, { "api.d.ts": `export {};\ndeclare module "@x/m" { export const more: number; }` }), "runs", CONFLICT],
  // The block and the file are compared as in any other program.
  [{ ...own("a type stored differently", `import type * as M from "@x/m";\nexport const w: typeof M.v = "x";`), block: `export const v: number | string;` }, "runs",
    /^SC1013 '@x\/m' declares 'v' as 'string \| number', and m\.ts exports 'number', which is stored differently/m],
];

for (const backend of ["wasm", "wasm-native"] as const satisfies Backend[]) {
  describe(`types of an implemented module, under another tsconfig (${backend})`, () => {
    for (const p of RUNS) {
      test(`as Node: ${p.id}`, async () => {
        const entry = write(p);
        const node = nodeRun([entry]);
        expect([node.stderr, node.status]).toEqual(["", 0]);
        expect(await outputOf(await build(entry, backend), p.id, backend)).toEqual({ stdout: node.stdout, stderr: "", exitCode: 0 });
      }, 120_000);
    }
    for (const [p, node, says] of REFUSED) {
      test(`refused: ${p.id}`, async () => {
        const entry = write(p);
        expect(nodeRun([entry]).status === 0 ? "runs" : "fails").toBe(node);
        const res = await build(entry, backend);
        expect(res.ok).toBe(false);
        expect(textOf(res)).toMatch(says);
      }, 120_000);
    }
  });
}
