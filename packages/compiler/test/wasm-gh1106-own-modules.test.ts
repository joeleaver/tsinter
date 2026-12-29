/* GH #1106: the types of a program's own `declare module "x" { … }` blocks,
 * where the program makes every value itself (frontend/types/own-modules.ts),
 * and which lowerings a program gets (frontend/lowering/lowering-rounds.ts,
 * own-module-types.ts). `fixed` rows were refused with SC2011 before; `kept`
 * rows are controls: the same before and after. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { lowerToIr } from "../src/frontend/lowering/lower-entry.js";
import { checkPreflight, loadProgram } from "../src/frontend/program.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";
import { check } from "./two-lane-rows.js";

/* What each lowering of a program came to, by whether the types were the
 * program's in it: "without: stopped" is one left at its first refusal. */
const lowered = vi.hoisted(() => ({ seen: [] as string[], throwsWith: false }));

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower) =>
    real.lowerInRounds(program, options, refusalsStand, (round) => {
      const which = round.ownModules.on ? "with" : "without";
      let end = "stopped";
      try {
        if (round.ownModules.on && lowered.throwsWith) throw new Error("a test's");
        const result = lower(round);
        end = result.module === null ? "refused" : "built";
        return result;
      } finally {
        lowered.seen.push(`${which}: ${end}`);
      }
    });
  return { ...real, lowerInRounds };
});

beforeEach(() => {
  Object.assign(lowered, { seen: [], throwsWith: false });
});

const scratch = scratchDir("gh1106");

const GEO = `declare module "@x/geo" {
  export interface Pt { x: number; y: number }
  export type Fn = (p: Pt) => number;
  export type Vec = readonly [x: number, y: number];
  export enum Side { Left, Right }
  export class Box { constructor(n: number); n: number; get(): number }
  export const none: {};
  export const vec: { add(a: Vec, b: Vec): Vec; readonly zero: Vec };
  export function mk(x: number, y: number): Pt;
}
`;
const REF = `/// <reference path="./geo.d.ts" />\n`;
const TYPES = `import type { Pt, Fn, Vec, Box } from "@x/geo";\n`;
const POINT = `const p: Pt = { x: 1, y: 2 };\nconsole.log(p.x + p.y);\n`;
const VEC = `{ zero: [0, 0], add: (a, b) => [a[0] + b[0], a[1] + b[1]] }`;

const row = (id: string, main: string, files: Record<string, string> = {}): Row => ({ id, nodeTypes: false, files: { "geo.d.ts": GEO, "main.ts": REF + main, ...files } });

const LIBRARY: Record<string, string> = {
  "geo.d.ts": GEO + `declare module "@x/more" { export interface Named { name: string } }\n`,
  "geo.ts": REF + `import type * as M from "@x/geo";
import type { Named } from "@x/more";
type Vec = M.Vec;
export const vec: typeof M.vec = ${VEC};
export const mk: typeof M.mk = (x, y) => ({ x, y });
export const len = (v: Vec): number => Math.sqrt(v[0] * v[0] + v[1] * v[1]);
export const named: Named = { name: "n" };
`,
};

const FIXED: Row[] = [
  row("OM-01 a function and an object type, from a module of the program", `import { mk, norm } from "./geo.ts";\nconsole.log(norm(mk(3, 4)));\n`, {
    "geo.ts": REF + `import type { Pt, mk as Mk } from "@x/geo";\nexport const mk: typeof Mk = (x, y) => ({ x, y });\nexport function norm(p: Pt): number {\n  return p.x * p.x + p.y * p.y;\n}\n`,
  }),
  row("OM-02 a library's constants, typed by the block through a namespace", `import { vec, mk, len, named } from "./geo.ts";
const s = vec.add([1, 2], [2, 2]);
console.log(len(s), JSON.stringify(s), JSON.stringify(vec.zero), mk(5, 6).y, named.name);
`, LIBRARY),
  row("OM-60 the types, and a refusal lifted only with them (GH #1133)", TYPES + `interface P3 { x: number; z: string }
const at = (p: number | Pt | P3): number => (typeof p === "number" ? p : p.x);
console.log(at({ x: 1, y: 2 }), at({ x: 3, z: "z" }), at(5));
`),
  row("OM-61 the types, and a getter for a method (GH #1134), of the program's interface and of the block's", `/// <reference path="./types/more.d.ts" />\n` + TYPES + `import type { Dev } from "@x/geo";
interface Api { at(): Pt }
let n = 0;
const api: Api = { get at() { n++; return () => ({ x: n, y: 2 }); } };
const dev: Dev = { get press() { n++; return () => n * 10; }, version: 1 };
console.log(api.at().x, api.at().y, dev.press(), dev.version, n);
`, {
    "types/more.d.ts": `declare module "@x/geo" { export interface Dev { press(): number; readonly version: number } }\n`,
  }),
  row("OM-03 records, functions, tuples and a class type fed by a class of the program", TYPES + `const p: Pt = { x: 1, y: 2 };
const f: Fn = (q) => q.x + q.y;
const v: Vec = [3, 4];
class Mine { n: number; constructor(n: number) { this.n = n; } get(): number { return this.n * 2; } }
function use(b: Box): number { return b.get() + b.n; }
function first<T>(xs: T[]): T { return xs[0]!; }
const m = new Map<string, Pt>([["a", p]]);
console.log(f(p), v[0] + v[1], use(new Mine(4)), first<Pt>([p]).y, m.get("a")!.x, JSON.stringify([p, v]));
`),
  row("OM-04 reached through a global interface of another declaration file", `/// <reference path="./g.d.ts" />\nconst h: Holder = { at: { x: 1, y: 2 }, all: [] };\nh.all.push(h.at);\nconsole.log(h.all[0]!.y, JSON.stringify(h));\n`, {
    "g.d.ts": `interface Holder { at: import("@x/geo").Pt; all: import("@x/geo").Pt[] }\n`,
  }),
  row("OM-05 a block that adds to the module from a .ts file", TYPES + `declare module "@x/geo" { interface Pt { z?: number } }\nconst p: Pt = { x: 1, y: 2, z: 3 };\nconsole.log(p.x + p.z!, JSON.stringify(p));\n`),
  row("OM-06 blocks for one module in two of the program's files", `/// <reference path="./types/more.d.ts" />\n` + TYPES + `const p: Pt = { x: 1, y: 2, z: 3 };\nconsole.log(p.x + p.z!, JSON.stringify(p));\n`, {
    "types/more.d.ts": `declare module "@x/geo" { export interface Pt { z?: number } }\n`,
  }),
  row("OM-07 a constant of such a type that nothing reads", `import type * as M from "@x/geo";\nconst vec: typeof M.vec = ${VEC};\nconsole.log("a");\n`),
  // GH #1107; more of these: wasm-gh1107-type-only-paths.test.ts.
  row("OM-33 a tsconfig path to a file of the program", TYPES + POINT, {
    "impl.ts": "export const q = 1;\n",
    "tsconfig.json": `{"compilerOptions":{"strict":true,"paths":{"@x/geo":["./impl.ts"]}}}`,
  }),
  row("OM-08 a dynamic value whose member is of another type", TYPES + `const a: any = { x: "q", y: 2 };\nconst p: Pt = a;\nconsole.log(p.x, p.y);\n`),
  // Implemented by a file of the program (GH #1107).
  row("OM-33 a tsconfig path to a file of the program", TYPES + POINT, {
    "impl.ts": "export const q = 1;\n",
    "tsconfig.json": `{"compilerOptions":{"strict":true,"paths":{"@x/geo":["./impl.ts"]}}}`,
  }),
];

/* Builds now, and stops by name where a dynamic value has not the declared
 * type, as with any other type of the program. */
const STOPS = row("OM-10 null for a function of the block's type", `import type * as M from "@x/geo";
console.log("before");
export const vec: typeof M.vec = { zero: [0, 0], add: JSON.parse("null") as any };
console.log(vec.zero[0]);
`);

/* Refused as the same type outside a block is: no engine is what it lacks. */
const OVERLOADS = row("OM-11 an overloaded function type", `import type { Over } from "@x/over";\nconst f = (o: Over): number => o(1);\nconsole.log(typeof f);\nexport const o: Over = JSON.parse("null");\n`, {
  "geo.d.ts": GEO + `declare module "@x/over" { export interface Over { (a: number): number; (a: string): string } }\n`,
});

/* Refused before any lowering: the program would load the module. */
const REEXPORT = row("OM-24 a re-export", `import { mk } from "./r.ts";\n` + TYPES + POINT + `console.log(typeof mk);\n`, { "r.ts": `export * from "@x/geo";\n` });

/* Each keeps develop's refusal: a value of the module could come from
 * elsewhere, or the name is not the program's to give. */
const REFUSED: Row[] = [
  row("OM-20 an import without `type`", `import { Pt } from "@x/geo";\n` + POINT),
  row("OM-21 a value import", `import { mk } from "@x/geo";\n` + TYPES + POINT + `console.log(typeof mk);\n`),
  row("OM-22 a side-effect import", `import "@x/geo";\n` + TYPES + POINT),
  row("OM-23 import()", TYPES + POINT + `export const later = async () => typeof (await import("@x/geo")).mk;\n`),
  // Node's type stripping leaves an import (re-export) without names.
  row("OM-31 an import with `type` on each name", `import { type Pt } from "@x/geo";\n` + POINT),
  row("OM-32 a re-export with `type` on each name", TYPES + POINT + `export { type Pt } from "@x/geo";\n`),
  { id: "OM-25 a pattern", nodeTypes: false, files: { "css.d.ts": `declare module "*.css" { export interface Pt { x: number; y: number } }\n`, "main.ts": `/// <reference path="./css.d.ts" />\nimport type { Pt } from "a.css";\n` + POINT } },
  // Not one the compiler's own declarations name: those are never the program's.
  { id: "OM-26 a Node module's name", nodeTypes: false, files: { "c.d.ts": `declare module "wasi" { export interface Pt { x: number; y: number } }\n`, "main.ts": `/// <reference path="./c.d.ts" />\nimport type { Pt } from "wasi";\n` + POINT } },
  row("OM-27 an installed package of that name", TYPES + POINT, {
    "node_modules/@x/geo/package.json": `{"name":"@x/geo","main":"i.js"}`,
    "node_modules/@x/geo/i.js": `exports.mk = (x, y) => ({ x, y });`,
  }),
  row("OM-28 the program's own package name", TYPES + POINT, { "package.json": `{"name":"@x/geo","type":"module","exports":"./main.ts"}` }),
  row("OM-29 a declaration file beside JavaScript", TYPES + POINT, { "geo.js": "export {};" }),
  row("OM-34 a second block for the module, beside JavaScript", `/// <reference path="./impl.d.ts" />\n` + TYPES + POINT, {
    "impl.d.ts": `declare module "@x/geo" { export const version: string }\n`,
    "impl.js": "export {};",
  }),
  row("OM-30 a block that augments a module", `/// <reference path="./aug.d.ts" />\n` + TYPES + POINT, { "aug.d.ts": `export {};\ndeclare module "@x/geo" { interface Pt { z?: number } }\n` }),
];

/* Built before too; most are next to the form that is decided from the
 * source. */
const KEPT: Row[] = [
  row("OM-40 an enum of the block as a type", `import type { Side } from "@x/geo";\ninterface Turn { side: Side; by: number }\nconst t: Turn = { side: 1, by: 2 };\nconst s: Side = t.side;\nconsole.log(s + t.by, JSON.stringify(t));\n`),
  row("OM-41 the empty object type", `import type * as M from "@x/geo";\nexport const none: typeof M.none = {};\nconsole.log(JSON.stringify(none));\n`),
  row("OM-42 a module only its types are imported from", `import type { Q } from "./t.ts";\nconst q: Q = { a: 1 };\nconsole.log(q.a);\n`, {
    "t.ts": REF + `import type * as M from "@x/geo";\nexport const vec: typeof M.vec = ${VEC};\nexport interface Q { a: number }\n`,
  }),
  row("OM-43 a function nothing calls", TYPES + `function f(p: Pt): number { return p.x; }\nconsole.log("a");\n`),
  // With such a type its own, the write would stop the program.
  row("OM-45 an ambient global of such a type, written through globalThis", `/// <reference path="./g.d.ts" />
(globalThis as any).gp = { x: 1, w: 5 };
console.log(gp.x, JSON.stringify(gp));
`, { "g.d.ts": `declare var gp: import("@x/geo").Pt;\n` }),
];

/* Programs that look like a library's (`export const v: typeof M.w = …`, w a
 * type literal in a block) and build without the types: the checker takes
 * another declaration of w or M, or the literal is its empty type. With the
 * types on, the write through globalThis would stop them. */
const PT = `declare module "@x/pt" { export interface Pt { x: number; y: number } }\n`;
const SAME_NAME = `export const v: typeof M.w = { a: 1 };
console.log(JSON.stringify(v));
(globalThis as any).gp = { x: 1, w: 5 };
console.log(gp.x, JSON.stringify(gp));
`;
const IMPORT_M = `import type * as M from "@x/geo";\n`;
const W = `export const w: { a: number };`;
const other = (id: string, geo: string, head = IMPORT_M, files: Record<string, string> = {}): Row => ({
  id,
  nodeTypes: false,
  files: {
    "geo.d.ts": geo,
    "g.d.ts": PT + `declare var gp: import("@x/pt").Pt;\ninterface GQ { a: number }\n`,
    "main.ts": Object.keys(files).filter((f) => f.endsWith(".d.ts")).map((f) => `/// <reference path="./${f}" />\n`).join("") +
      `/// <reference path="./geo.d.ts" />\n/// <reference path="./g.d.ts" />\n` + head + SAME_NAME,
    ...files,
  },
});
const block = (body: string): string => `declare module "@x/geo" { ${body} }\n`;
const IGNORED = IMPORT_M + `// @ts-ignore\n`;
const SKIP = { "tsconfig.json": `{"compilerOptions":{"strict":true,"skipLibCheck":true}}` };
const OTHER_MEANING: Row[] = [
  // @types/node in the program turns skipLibCheck on by itself.
  { ...other("OM-50 w twice in one block, with @types/node", block(`export const w: GQ; ${W}`), IMPORT_M, { "tsconfig.json": `{"compilerOptions":{"strict":true}}` }), nodeTypes: true },
  other("OM-51 w twice, in two files", block(W), IMPORT_M, { "first.d.ts": block(`export const w: GQ;`) }),
  other("OM-52 `export =` beside w", block(`namespace N { const w: GQ; } ${W} export = N;`)),
  other("OM-53 a second import named M", block(W), `// @ts-ignore\nimport type * as M from "./real.ts";\n// @ts-ignore\n` + IMPORT_M, { "real.ts": `export interface Q { a: number }\nexport const w: Q = { a: 2 };\n` }),
  other("OM-54 a namespace named M", block(W), `// @ts-ignore\n${IMPORT_M}// @ts-ignore\ndeclare namespace M { const w: GQ; }\n`),
  other("OM-55 a `var M` in a block", block(W), `// @ts-nocheck\n${IMPORT_M}{ var M: { w: GQ } = { w: { a: 2 } }; }\n`),
  // No error here: a module may be declared without a body too.
  other("OM-56 the module declared without a body first", block(W), IMPORT_M, { "first.d.ts": `declare module "@x/geo";\n` }),
  other("OM-57 a block inside a statement", block(W), IMPORT_M, { "first.d.ts": `{ module "@x/geo" { export const w: GQ; } }\n` }),
  // Errors in the declaration file, which skipLibCheck leaves out; the
  // checker gives the literal no member.
  other("OM-58 a literal with only a computed name", block(`export const w: { ["a" + "b"]: number };`), IGNORED, SKIP),
  other("OM-59 a literal with only a private name", block(`export const w: { #a: number };`), IGNORED, SKIP),
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`the types of the program's own declare module blocks (${backend})`, () => {
    for (const r of FIXED) test(`fixed: ${r.id}`, () => checkRow(scratch, r, backend), 120_000);
    test(`fixed: ${STOPS.id}`, () => checkFenced(scratch, STOPS, backend, "before\n", "expected function at $, got null"), 120_000);
    test(`refused: ${REEXPORT.id}`, () => checkRefuses(scratch, REEXPORT, "SC1010", undefined, backend), 120_000);
    for (const r of REFUSED) test(`refused: ${r.id}`, () => checkRefuses(scratch, r, "SC2011", undefined, backend), 120_000);
    for (const r of KEPT) test(`kept: ${r.id}`, () => checkRow(scratch, r, backend), 120_000);
    for (const r of OTHER_MEANING) test(`kept: ${r.id}`, () => checkRow(scratch, r, backend), 120_000);
    test(`refused: ${OVERLOADS.id}`, () => checkRefuses(scratch, OVERLOADS, "SC2007", "SC2011", backend), 120_000);
    test("kept: OM-44 with --dynamic the types are the engine's", () => check({ id: "OM-44", files: { "geo.d.ts": GEO }, src: REF + TYPES + POINT, dynamic: true }, backend), 120_000);
  });
}

/* The lowerings a program gets, and the codes it is refused with. */
function lowerings(id: string, files: Record<string, string>, throwsWith = false): { seen: string[]; codes: string[] } {
  const dir = join(scratch, id);
  for (const [name, text] of Object.entries({ "tsconfig.json": `{"compilerOptions":{"strict":true}}`, ...files })) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  lowered.throwsWith = throwsWith;
  return withSourceWorld(() => {
    const load = loadProgram(join(dir, "main.ts"));
    try {
      expect(checkPreflight(load)).toEqual([]); // fills moduleOrder
      const result = lowerToIr(load.program, load.entry, load.moduleOrder, { dynamic: false });
      return { seen: lowered.seen, codes: result.module === null ? result.diagnostics.map((d) => d.code) : [] };
    } finally {
      load.dispose();
    }
  });
}

describe("which lowerings a program gets", () => {
  const main = (src: string): Record<string, string> => ({ "geo.d.ts": GEO, "main.ts": REF + `import type * as M from "@x/geo";\n` + src });
  const V = `export const vec: typeof M.vec = `;
  const STOPPED: Record<string, Record<string, string>> = {
    "a library's constant typed by its block": { ...LIBRARY, "main.ts": `import { vec } from "./geo.ts";\nconsole.log(vec.zero[0]);\n` },
    "one in the entry": main(`${V}${VEC};\n`),
    "one after a constant that is fine": main(`export const none: typeof M.none = {};\n${V}${VEC};\n`),
    "one in a file that adds to the module": main(`declare module "@x/geo" { interface Pt { z?: number } }\nexport type Vec = M.Vec;\n${V}${VEC};\n`),
    // The checker takes the constant and the variable apart.
    "one declared as a variable too": { ...main(""), "main.ts": `// @ts-nocheck\n` + REF + `import type * as M from "@x/geo";\ndeclare var vec: number;\n${V}${VEC};\n` },
  };
  for (const [i, [what, files]] of Object.entries(STOPPED).entries()) {
    test(`the first one stops: ${what}`, () => expect(lowerings(`ow-s${i}`, files)).toEqual({ seen: ["without: stopped", "with: built"], codes: [] }), 120_000);
  }
  test("refused with the types too: their diagnostics", () => {
    const over = `declare module "@x/over" { export interface Over { (a: number): number; (a: string): string } }\n`;
    const files = { ...main(`import type { Over } from "@x/over";\n${V}${VEC};\nexport const o: Over = JSON.parse("null");\n`), "geo.d.ts": GEO + over };
    expect(lowerings("ow-both", files)).toEqual({ seen: ["without: stopped", "with: refused"], codes: ["SC2007"] });
  }, 120_000);
  test("where each one with the types throws, the refusal without them stands", () => {
    // One that threw proves nothing about the next.
    expect(lowerings("ow-throws", main(`${V}${VEC};\n`), true)).toEqual({ seen: ["without: stopped", "with: stopped", "with: stopped", "with: stopped", "with: stopped", "without: refused"], codes: ["SC2011", "SC2011"] });
  }, 120_000);

  /* The first lowering goes to its end: it builds, or its refusal is not one
   * that is known to stand. */
  const TO_THE_END: Record<string, [first: "built" | "refused", files: Record<string, string>]> = {
    "the empty type": ["built", main(`export const none: typeof M.none = {};\n`)],
    "the type in a function that builds": ["built", main(`export function f(): number { const g: any = { x: 1 }; return g.x; }\nexport type Vec = typeof M.vec;\n`)],
    "declared only": ["built", main(`export declare const vec: typeof M.vec;\n`)],
    "a module only its types are imported from": ["built", { ...LIBRARY, "main.ts": `import type { Vec } from "./t.ts";\nconst v: Vec = 1;\nconsole.log(v);\n`, "t.ts": REF + `import type * as M from "@x/geo";\n${V}${VEC};\nexport type Vec = number;\n` }],
    "not exported": ["refused", main(`const vec: typeof M.vec = ${VEC};\nconsole.log(vec.zero);\n`)],
    "not a constant": ["refused", main(`export let vec: typeof M.vec = ${VEC};\n`)],
    "a cast": ["refused", main(`${V}{} as typeof M.vec;\n`)],
    "a spread": ["refused", main(`const z = { zero: [0, 0] as const };\n${V}{ ...z, add: (a, b) => [a[0] + b[0], a[1] + b[1]] };\n`)],
    "in a function": ["refused", main(`export function f(): void { const vec: typeof M.vec = ${VEC}; console.log(vec.zero); }\nf();\n`)],
    "the module asked for": ["refused", main(`${V}${VEC};\nexport const later = () => import("@x/geo");\n`)],
    "M named elsewhere in the file": ["refused", main(`${V}${VEC};\nexport function f(M: number): number { return M; }\n`)],
    "JavaScript in the program": ["refused", { ...main(`import { j } from "./j.js";\n${V}${VEC};\nconsole.log(j);\n`), "j.js": "export const j = 1;\n" }],
  };
  for (const [i, [what, [first, files]]] of Object.entries(TO_THE_END).entries()) {
    test(`the first one is ${first}: ${what}`, () => {
      const { seen } = lowerings(`ow-e${i}`, files);
      expect(seen[0]).toBe(`without: ${first}`);
      if (first === "built") expect(seen).toHaveLength(1);
    }, 120_000);
  }
});
