/* Programs with a module they declare and implement (GH #1107) that build and
 * do not do what Node does, each through something older: the same code without
 * the block does the same. Whoever closes the issue makes the row equal Node.
 * That of GH #1230 needs a block, one in a .ts file; it is as old. */
import { describe, expect, test } from "vitest";
import { build, failed, nodeRun, outputOf, program, type Program, textOf, write } from "./implemented-module-programs.js";

interface Gap {
  p: Program;
  issue: string;
  node: string;
  ours: string;
  /** Ours ends with exit 1 at a stop that says this. */
  stops?: RegExp;
}

const NARROWED = /^tsinter: unsupported: a value narrowed to one member of a union holds another member/;
const NO_DATE = /^tsinter: unsupported: a Date object \(new Date\(\.\.\.\) as a value; SEMANTICS\.md S149\) is not supported yet/;
const TAGGED = (a: string, b: string): string => `{ k: ${a}; x?: number } | { k: ${b}; x: number | undefined }`;
/** `in` asks a call's result for the optional mark alone, not for its keys. */
const IN_CALL = `console.log("x" in v(), Object.keys(v()));`;
const P = `interface P { a: number; b: number }`;
const CONTAINERS = `export const m = new Map<string, { x: number }>([["a", { x: 1 }]]);
export const s = new Set<number>([1]);
export const d = new Date(5);
export const r = /a+/;
export const t: [number, string] = [1, "t"];
export const big: bigint = 4n;`;

/* A name exported or imported as a type only, used as a value under a
 * `@ts-ignore`: Node has no such value, ours reads it. */
const TYPE_ONLY: [Program, string, RegExp][] = ([
  ["a value of a block, exported as a type", "s.ts", `export type { v as q } from "@x/m";`, `import { v } from "@x/m";\n// @ts-ignore\nimport { q } from "./s.ts";\nconsole.log(v);\n// @ts-ignore\nconsole.log(q);`, "1\n1\n", /^SyntaxError: The requested module '\.\/s\.ts' does not provide an export named 'q'/m],
  ["the same without the block", "s.ts", `export type { v as q } from "./m.ts";`, `import { v } from "./m.ts";\n// @ts-ignore\nimport { q } from "./s.ts";\nconsole.log(v);\n// @ts-ignore\nconsole.log(q);`, "1\n1\n", /^SyntaxError: The requested module '\.\/s\.ts' does not provide an export named 'q'/m],
  ["a value of a block, imported as a type", "s.ts", `import type { v as q } from "@x/m";\n// @ts-ignore\nexport const r = (): number => q;`, `import { v } from "@x/m";\nimport { r } from "./s.ts";\nconsole.log(v + r());`, "2\n", /^ReferenceError: q is not defined/m],
  ["the same without the block", "s.ts", `import type { v as q } from "./m.ts";\n// @ts-ignore\nexport const r = (): number => q;`, `import { v } from "./m.ts";\nimport { r } from "./s.ts";\nconsole.log(v + r());`, "2\n", /^ReferenceError: q is not defined/m],
] as [string, string, string, string, string, RegExp][]).map(([id, name, text, main, ours, node]) =>
  [program(id, `export const v: number;`, `export const v: number = 1;`, main, { [name]: text }), ours, node]);

const GAPS: Gap[] = [
  { p: program("`in` on a call, a union with an optional field", `export function v(a: boolean): ${TAGGED(`"a"`, `"b"`)};`,
      `export function v(a: boolean): ${TAGGED(`"a"`, `"b"`)} { return a ? { k: "b", x: undefined } : { k: "a" }; }`, `import { v } from "@x/m";\nconsole.log("x" in v(true), "x" in v(false));`),
    issue: "GH #1161", node: "true false\n", ours: "false false\n" },
  { p: program("`in` on a call, tags null and undefined", `export function v(): ${TAGGED("null", "undefined")};`,
      `export function v(): ${TAGGED("null", "undefined")} { return { k: undefined, x: undefined }; }`, `import { v } from "@x/m";\n${IN_CALL}`),
    issue: "GH #1161", node: "true [ 'k', 'x' ]\n", ours: "false [ 'k', 'x' ]\n" },
  { p: program("`in` on a call, one member in the file", `export function v(): ${TAGGED(`"a"`, `"b"`)};`,
      `export function v(): { k: "b"; x: number | undefined } { return { k: "b", x: undefined }; }`, `import { v } from "@x/m";\n${IN_CALL}`),
    issue: "GH #1161", node: "true [ 'k', 'x' ]\n", ours: "false [ 'k', 'x' ]\n" },
  // Between a block and a file this union is refused (below).
  { p: program("`in` on a call, text patterns, without the block's word", `export const z: number;`,
      `export function v(): ${TAGGED("`a${string}`", "`${string}b`")} { return { k: "ab", x: undefined }; }`, `import { v } from "./m.ts";\n${IN_CALL}`),
    issue: "GH #1161", node: "true [ 'k', 'x' ]\n", ours: "false [ 'k', 'x' ]\n" },
  { p: program("the order of a literal's keys", `export ${P}\nexport function mk(): P;`, `import type { P } from "@x/m";\nexport function mk(): P { return { b: 3, a: 4 }; }`,
      `import { mk, type P } from "@x/m";\nconst a: P = { b: 1, a: 2 };\nconsole.log(a, mk());`),
    issue: "GH #733", node: "{ b: 1, a: 2 } { b: 3, a: 4 }\n", ours: "{ a: 2, b: 1 } { a: 4, b: 3 }\n" },
  { p: program("the same, of a type of another block", `import type { Q } from "@x/n";\nexport function mk(a: number): Q;\n}\ninterface G { z: number }\ndeclare module "@x/n" {\nexport interface Q { a: number; b: string }`,
      `import type { Q } from "@x/n";\nexport function mk(a: number): Q { return { b: "b", a }; }`, `import { mk } from "@x/m";\nimport type { Q } from "@x/n";\nconst q: Q = mk(2);\nconst g: G = { z: 1 };\nconsole.log(q, g);`),
    issue: "GH #733", node: "{ b: 'b', a: 2 } { z: 1 }\n", ours: "{ a: 2, b: 'b' } { z: 1 }\n" },
  { p: program("a narrowed variable that a call changes", `export let v: number | string;\nexport function set(): void;`, `export let v: number | string = 1 as number | string;\nexport function set(): void { v = "s"; }`,
      `import { v, set } from "@x/m";\nif (typeof v === "number") { set(); console.log(v); }`),
    issue: "GH #1224, SEMANTICS.md S122", node: "s\n", ours: "", stops: NARROWED },
  { p: program("an `asserts x is string` that checks nothing", `export function is(x: unknown): asserts x is string;`, `export function is(x: unknown): asserts x is string {}`,
      `import { is } from "@x/m";\nconst x = 1 as number | string;\nis(x);\nconsole.log(x);`),
    issue: "SEMANTICS.md S122", node: "1\n", ours: "", stops: NARROWED },
  { p: program("a Date as a constant", `export const d: Date;\nexport const a: number;`, `export const a: number = 1;\nexport const d = new Date(5);`, `import { d, a } from "@x/m";\nconsole.log(a);\nconsole.log(d.getTime());`),
    issue: "GH #960, SEMANTICS.md S149", node: "1\n5\n", ours: "", stops: NO_DATE },
  { p: program("a Date among other objects", `export const m: Map<string, { x: number }>;\nexport const s: Set<number>;\nexport const d: Date;\nexport const r: RegExp;\nexport const t: [number, string];\nexport const big: bigint;`, CONTAINERS,
      `import { m, s, d, r, t, big } from "@x/m";\nm.set("b", { x: 2 });\ns.add(3);\nconsole.log(m.size, s, d.getTime(), r.test("aa"), t, big * 2n, [...m.keys()]);`),
    issue: "GH #960, SEMANTICS.md S149", node: "2 Set(2) { 1, 3 } 5 true [ 1, 't' ] 8n [ 'a', 'b' ]\n", ours: "", stops: NO_DATE },
  { p: program("a value that a block in a .ts file adds", `export const v: number;`, `export const v: number = 1;\nexport const extra: number = 2;`, `import { extra } from "@x/m";\nimport "./aug.ts";\nconsole.log("main");`,
      { "aug.ts": `export {};\ndeclare module "@x/m" { export const extra: number; }` }),
    issue: "GH #1230", node: "main\n", ours: "", stops: /^Uncaught SyntaxError: The requested module '@x\/m' does not provide an export named 'extra'/ },
  // Without the `paths` in sub/ it is refused (wasm-gh1107-own-tsconfig.test.ts).
  { p: program("the same, beside a file under another tsconfig with the entry", `export const v: number;\nexport interface X { a: number }`, `export interface X { a: number }\nexport const v: number = 1;\nexport const extra: number = 2;`,
      `import { extra } from "@x/m";\nimport "./aug.ts";\nimport { w } from "./sub/s.ts";\nconsole.log("main", w);`, {
        "aug.ts": `export {};\ndeclare module "@x/m" { export const extra: number; }`, "sub/s.ts": `export type { X } from "@x/m";\nexport const w: number = 2;`,
        "sub/tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "nodenext", allowImportingTsExtensions: true, noEmit: true, paths: { "@x/m": ["../m.ts"] } }, files: ["../api.d.ts", "s.ts"] }) }),
    issue: "GH #1230", node: "main 2\n", ours: "", stops: /^Uncaught SyntaxError: The requested module '@x\/m' does not provide an export named 'extra'/ },
  { p: program("an untyped object stored in a global of the block's type", `export interface Pt { x: number; y: number }\nexport const v: number;`,
      `import type * as M from "@x/m";\nexport const v: typeof M.v = 1;`, `/// <reference path="./g.d.ts" />
interface R1 { n: number; at?: import("@x/m").Pt }
interface R2 { n: number }
const r: R2 = { n: 1 };
const q: R1 = r;
console.log(q.n, q.at === undefined);
(globalThis as any).gp = { x: 1, w: 5 };
console.log(gp.x, JSON.stringify(gp));`, { "g.d.ts": `declare var gp: import("@x/m").Pt;` }),
    issue: "SEMANTICS.md S115", node: `1 true\n1 {"x":1,"w":5}\n`, ours: "1 true\n", stops: /^tsinter: unsupported: Cannot store object into a '\{ x: number; y: number \}' slot \(it takes only a value shared from a typed/ },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`known gaps of modules a program declares and implements (${backend})`, () => {
    for (const { p, issue, node: nodes, ours, stops } of GAPS) {
      test(`${p.id} (${issue})`, async () => {
        const entry = write(p);
        const node = nodeRun([entry]);
        expect([node.stdout, node.stderr, node.status]).toEqual([nodes, "", 0]);
        if (stops === undefined) {
          expect(await outputOf(await build(entry, backend), p.id, backend)).toEqual({ stdout: ours, stderr: "", exitCode: 0 });
          return;
        }
        const got = await failed(await build(entry, backend), p.id, backend);
        expect([got.stdout, got.exitCode]).toEqual([ours, 1]);
        expect(got.stderr).toMatch(stops);
      }, 120_000);
    }
    for (const [p, ours, says] of TYPE_ONLY) {
      test(`${p.id}, and used as a value (GH #1258)`, async () => {
        const entry = write(p);
        const node = nodeRun([entry]);
        expect([node.stdout, node.status]).toEqual(["", 1]);
        expect(node.stderr).toMatch(says);
        expect(await outputOf(await build(entry, backend), p.id, backend)).toEqual({ stdout: ours, stderr: "", exitCode: 0 });
      }, 120_000);
    }
    test("text patterns that one value can match are no tag: refused", async () => {
      const union = TAGGED("`a${string}`", "`${string}b`");
      const res = await build(write(program("patterns", `export function v(): ${union};`, `export function v(): { k: \`\${string}b\`; x: number | undefined } { return { k: "ab", x: undefined }; }`, `import { v } from "@x/m";\n${IN_CALL}`)), backend);
      expect(res.ok).toBe(false);
      expect(textOf(res)).toMatch(/^SC1013 '@x\/m' declares 'v' as .*, which is stored differently/m);
    }, 120_000);
  });
}
