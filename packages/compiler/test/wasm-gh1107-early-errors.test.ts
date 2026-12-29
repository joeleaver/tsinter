/* A block in a .ts file adds a value to a module, and the module's file exports
 * it: the import check takes its SyntaxError back (GH #1230). Not where Node
 * ends with another one, because it does not parse a module of the program
 * (program/early-errors.ts). */
import { describe, expect, test } from "vitest";
import { build, failed, nodeRun, outputOf, program, type Program, write } from "./implemented-module-programs.js";

/* The block in aug.ts adds `extra`, m.ts exports it, and nobody reads it. */
const adds = (id: string, file: string, more: Record<string, string> = {}): Program =>
  program(id, `export const v: number;`, `export const v: number = 1;\nexport const extra: number = 2;\n${file}`, `import "./r.ts";\nimport "./aug.ts";\nconsole.log("main");`, {
    "r.ts": `export { extra } from "@x/m";`,
    "aug.ts": `export {};\ndeclare module "@x/m" { export const extra: number; }`,
    ...more,
  });
const IGNORE = "// @ts-ignore\n";
/** Each line under a `@ts-ignore`. */
const ignored = (...lines: string[]): string => lines.map((l) => IGNORE + l).join("\n");

/** Node does not parse a module of the program: its error stays. (`with`,
 * `delete q`, a wrong regexp, a private name of no class and a stray `break`
 * are refused.) */
const EARLY: [Program, RegExp][] = [
  [adds("two defaults", ignored(`export default 1;`, `export default 2;`)), /'\.default' has already been declared|Duplicate export of 'default'/],
  [adds("two `let` of one name", ignored(`let q = 1;`, `let q = 2;`)), /'q' has already been declared/],
  [adds("a class and a function of one name", ignored(`class q {}`, `function q() {}`)), /'q' has already been declared/],
  [adds("a `const` and a `var` of one name", ignored(`const q = 1;`, `var q = 2;`)), /'q' has already been declared/],
  [adds("two `let` in a function", `export function f(): void {\n${ignored(`let q = 1;`, `let q = 2;`)}\n}`), /'q' has already been declared/],
  [adds("two exports of one name", `const a = 1, b = 2;\n${ignored(`export { a as c };`, `export { b as c };`)}`), /Duplicate export of 'c'/],
  [adds("`return` outside a function", ignored(`return;`)), /Illegal return statement/],
  [adds("`await` in a function that is not async", `export function f(): void {\n${ignored(`await 1;`)}\n}`), /Unexpected reserved word/],
  [adds("two parameters of one name", `export const f = function (\n${ignored(`a: number,`, `a: number,`)}\n): number { return a; };`), /Duplicate parameter name not allowed/],
  [adds("two constructors", `export class K {\n${ignored(`constructor() {}`, `constructor() {}`)}\n}`), /A class may only have one constructor/],
  [adds("a CommonJS module's", "", { "c.cjs": ignored(`let q = 1;`, `let q = 2;`), "main.ts": `import "./r.ts";\nimport "./aug.ts";\nimport "./c.cjs";\nconsole.log("main");` }), /'q' has already been declared/],
  [adds("another module's", "", { "aug.ts": `export {};\ndeclare module "@x/m" { export const extra: number; }\n${ignored(`let q = 1;`, `let q = 2;`)}` }), /'q' has already been declared/],
];
/** What `@ts-ignore` hides here is no error of Node's. */
const TYPES_ONLY: Program[] = [
  adds("a type error that nothing but the checker sees", ignored(`const t: "a" | "b" = "c";`)),
  adds("a name declared again that the loader's import drops", ignored(`import { q } from "./n.ts";`, `const q = 1;`), { "n.ts": `export const q = 5;` }),
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a module Node does not parse (${backend})`, () => {
    for (const [p, says] of EARLY) {
      test(`${p.id}: a SyntaxError as in Node`, async () => {
        const entry = write(p);
        const node = nodeRun([entry]);
        expect([node.stdout, node.status]).toEqual(["", 1]);
        expect(node.stderr).toMatch(/^SyntaxError: /m);
        expect(node.stderr).toMatch(says);
        const got = await failed(await build(entry, backend), p.id, backend);
        expect([got.stdout, got.exitCode]).toEqual(["", 1]);
        // The words are those for a name that is not there, as before.
        expect(got.stderr).toContain("Uncaught SyntaxError: The requested module '@x/m' does not provide an export named 'extra'");
      }, 120_000);
    }
    for (const p of TYPES_ONLY) {
      test(`parsed: ${p.id}`, async () => {
        const entry = write(p);
        const node = nodeRun([entry]);
        expect([node.stdout, node.stderr, node.status]).toEqual(["main\n", "", 0]);
        expect(await outputOf(await build(entry, backend), p.id, backend)).toEqual({ stdout: "main\n", stderr: "", exitCode: 0 });
      }, 120_000);
    }
  });
}
