/* A block in a .ts file adds a value to a module, and the import check takes an
 * import of it for one of a name the module lacks (GH #1230): such a program
 * ends with that SyntaxError at startup, or is refused. Whether the error is
 * true is Node's to say, in each row here; the compiler does not know. So no
 * file is taken for a block's module in a program with an error at startup
 * (lowering/lowering-rounds.ts, SEMANTICS.md S130).
 *
 * Every row passes on develop from before GH #1107 too: that is what they hold.
 * GH #1230 is done when each "runs" row equals Node, and no other changed. */
import { describe, expect, test } from "vitest";
import { type Backend, build, failed, nodeRun, program, type Program, textOf, TSCONFIG, write } from "./implemented-module-programs.js";

/** What Node does: it "runs" the program to its end, or ends it with an error
 * that says this. */
type Node = "runs" | RegExp;

/* A value that a block in a .ts file adds to the module. */
const EXTRA = `export {};\ndeclare module "@x/m" { export const extra: number; }`;
const HAS_EXTRA = `export const v: number = 1;\nexport const extra: number = 2;`;
const added = (id: string, main: string, more: Record<string, string> = {}, file = HAS_EXTRA): Program =>
  program(id, `export const v: number;`, file, main, { "aug.ts": EXTRA, ...more });
const ENUM_AUG = { "aug.ts": `export {};\ndeclare module "@x/m" { export enum E { A = 1, B = "b", C = 3 } }` };
const ENUM_FILE = `export const v: number = 1;\nexport enum E { A = 2, B = "c" }`;
const PASSES_ON = { "r.ts": `export { extra } from "@x/m";` };
const UNREAD = `import "./r.ts";\nimport "./aug.ts";\nconsole.log("main");`;
const WITH_JS = { "tsconfig.json": TSCONFIG.replace('"strict"', '"allowJs":true,"strict"') };
const STARS = `export const v: number = 1;\nexport * from "./n.ts";\n// @ts-ignore\nexport * from "./o.js";`;
/* r.ts passes `extra` on, and nobody reads it. */
const adds = (id: string, file: string, more: Record<string, string> = {}, main = ""): Program =>
  added(id, `import "./r.ts";\nimport "./aug.ts";\n${main}\nconsole.log("main");`, { ...PASSES_ON, ...more }, `${HAS_EXTRA}\n${file}`);
const IGNORE = "// @ts-ignore\n";
/** Each line under a `@ts-ignore`. */
const ignored = (...lines: string[]): string => lines.map((l) => IGNORE + l).join("\n");
const TWICE = ignored(`let q = 1;`, `let q = 2;`);
const CJS = { "cj/package.json": `{"type":"commonjs"}` };
const PRINTS = { "p.ts": `console.log("p");\nexport {};` };
const json = (id: string, text: string): Program => adds(id, "", { "d.json": text }, `import "./d.json" with { type: "json" };`);
/** Node runs these: the error is false. */
const FALSE_ERROR: Program[] = [
  added("an added value, never read", `import { extra } from "@x/m";\nimport "./aug.ts";\nconsole.log("main");`),
  added("an added value, read in a function that is never called", `import { extra } from "@x/m";\nimport "./aug.ts";\nexport function f() { return extra; }\nconsole.log("main");`),
  added("an added value that the file gets from elsewhere", `import "./r.ts";\nimport "./aug.ts";\nconsole.log("main");`, {
    "r.ts": `export { extra } from "@x/m";`,
    "n.ts": `import d, { q as w } from "./o.ts";\nexport { w as extra, d as other };\nexport * from "./m.ts";`,
    "o.ts": `export default 5;\nexport const { q } = { q: 1 };`,
  }, `export const v: number = 1;\nexport * from "./n.ts";`),
  added("an added value that is a builtin's in the file", `import "./r.ts";\nimport "./aug.ts";\nconsole.log("main");`, { "r.ts": `export { extra } from "@x/m";` }, `import { sep } from "node:path";\nexport const v: number = 1;\nexport { sep as extra };`),
  added("an added value that two `export *` find in one place", UNREAD, { ...PASSES_ON, "n.ts": `export * from "./o.ts";`, "o.ts": `export { extra } from "./p.ts";`, "p.ts": `export const extra = 5;` },
    `export const v: number = 1;\nexport * from "./n.ts";\nexport * from "./o.ts";\nexport * from "./p.ts";`),
  added("an added value that two `export *` take from one builtin", UNREAD, { ...PASSES_ON, "n.ts": `export { sep as extra } from "node:path";`, "o.ts": `export { sep as extra } from "node:path";` },
    `export const v: number = 1;\nexport * from "./n.ts";\nexport * from "./o.ts";`),
  added("an added value that the file has beside a conflict it hides", UNREAD, { ...PASSES_ON, ...WITH_JS, "n.ts": `export const extra = 5;`, "o.js": `export const extra = 6;` }, `${STARS}\nexport const extra = 7;`),
  added("an added value of a JavaScript module", UNREAD, { ...PASSES_ON, ...WITH_JS, "n.ts": `export const w = 5;`, "o.js": `export const extra = 6;` }, STARS),
  added("an added value of a CommonJS module", UNREAD, { ...PASSES_ON, ...WITH_JS, "n.ts": `export const w = 5;`, "o.cjs": `exports.extra = 6;` }, STARS.replace("o.js", "o.cjs")),
  // The checker folds an enum's members to the block's.
  added("an added enum, never read", `import { E } from "@x/m";\nimport "./aug.ts";\nconsole.log("main");`, ENUM_AUG, ENUM_FILE),
  added("a member of an added enum", `import { E } from "@x/m";\nimport "./aug.ts";\nconsole.log("main", E.A);`, ENUM_AUG, ENUM_FILE),
  // What `@ts-ignore` hides here is no error of Node's.
  adds("a type error that nothing but the checker sees", ignored(`const t: "a" | "b" = "c";`)),
  adds("a name declared again that the loader's import drops", ignored(`import { q } from "./n.ts";`, `const q = 1;`), { "n.ts": `export const q = 5;` }),
];

/** An early error in a module. (`with`, `delete q`, a wrong regexp, a private
 * name of no class and a stray `break` are refused.) */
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
  [adds("a CommonJS module's", "", { "c.cjs": TWICE }, `import "./c.cjs";`), /'q' has already been declared/],
  [adds("another module's", "", { "aug.ts": `${EXTRA}\n${TWICE}` }), /'q' has already been declared/],
];
/** What else ends such a program: Node's error, and what Node prints before. */
const FAILS: [Program, RegExp, string?][] = [
  // CommonJS is a function's body, with five parameters.
  ...["require", "module", "exports", "__dirname", "__filename"].map((name): [Program, RegExp] =>
    [adds(`a CommonJS module declares \`${name}\``, "", { "c.cjs": `let ${name} = 1;` }, `import "./c.cjs";`), /SyntaxError: Identifier '\w+' has already been declared/]),
  [adds("the same, in a class", "", { "c.cjs": `class module {}` }, `import "./c.cjs";`), /'module' has already been declared/],
  [adds("the same, after a module that prints", "", { ...PRINTS, "c.cjs": `let require = 1;` }, `import "./p.ts";\nimport "./c.cjs";`), /'require' has already been declared/, "p\n"],
  [adds("the same, in one that another requires", "", { "c.cjs": `require("./d.cjs");`, "d.cjs": `const module = 1;` }, `import "./c.cjs";`), /'module' has already been declared/],
  [adds("the same, in a .cts file", "", { "c.cts": ignored(`const module: number = 1;`) }, `import "./c.cts";`), /'module' has already been declared/],
  [adds("the same, in a .ts file that is CommonJS", "", { ...CJS, "cj/c.ts": ignored(`const exports: number = 1;`) }, `import "./cj/c.ts";`), /'exports' has already been declared/],
  [adds("`await` at the top of a CommonJS module", "", { "c.cjs": `await 1;` }, `${IGNORE}import "./c.cjs";`), /SyntaxError/],
  [adds("two `let` in JavaScript that is CommonJS", "", { ...CJS, "cj/c.js": TWICE }, `import "./cj/c.js";`), /'q' has already been declared/],
  [adds("two `let` in a .cts file", "", { "c.cts": TWICE }, `import "./c.cts";`), /'q' has already been declared/],
  [adds("two `let` in a .mts file", "", { "t.mts": `export {};\n${TWICE}` }, `import "./t.mts";`), /'q' has already been declared/],
  [adds("two `let` in an .mjs file", "", { "t.mjs": `export {};\n${TWICE}` }, `import "./t.mjs";`), /'q' has already been declared/],
  [adds("an .mjs file exports what it does not have", "", { "t.mjs": ignored(`export { nope };`) }, `import "./t.mjs";`), /Export 'nope' is not defined in module/],
  [adds("a type in an .mjs file", "", { "t.mjs": ignored(`export const a: number = 1;`) }, `import "./t.mjs";`), /SyntaxError/],
  [json("JSON with a comment", `{ "a": 1 /* c */ }`), /SyntaxError/],
  [json("JSON with a trailing comma", `{ "a": 1, }`), /SyntaxError/],
  [json("JSON that is empty", ``), /SyntaxError/],
  [adds("JSON with a comment, passed on", "", { "p.ts": `export { default as d } from "./d.json" with { type: "json" };`, "d.json": `{ "a": 1 /* c */ }` }, `import "./p.ts";`), /SyntaxError/],
  [adds("JSON with a comment, after a module that prints", "", { ...PRINTS, "d.json": `{ "a": 1 /* c */ }` }, `import "./p.ts";\nimport "./d.json" with { type: "json" };`), /SyntaxError/],
  [adds("only a declaration file", "", { "q.d.ts": `export declare const a: number;` }, `import "./q.js";`), /ERR_MODULE_NOT_FOUND/],
  [adds("JavaScript with a declaration file does not parse", "", { "j.d.ts": `export {};`, "j.js": `${IGNORE}let q = 1; let q = 2;` }, `import "./j.js";`), /'q' has already been declared/],
  [adds("a .jsx file", "", { ...WITH_JS, "j.jsx": `export const a = 1;` }, `${IGNORE}import "./j.jsx";`), /ERR_UNKNOWN_FILE_EXTENSION/],
  // The loader's doing (SEMANTICS.md S130): it declares a `require` too.
  [adds("an ES module calls a `require` it imports", "", { "t.ts": `import { require } from "./n.ts";\nconsole.log(require("x"));`, "n.ts": `export const require = (s: string): string => s;` }, `import "./t.ts";`), /'require' has already been declared/],
  [adds("blocks nested too deep for the loader", `export function e(): void { ${"{".repeat(1500)}${"}".repeat(1500)} }`), /RangeError/],
  [adds("a chain of calls too long for the loader", `export function e(): string { return "a"${`.concat("b")`.repeat(1500)}; }`), /RangeError/],
  [adds("two `export *` of one name behind an `import * as`", "", { ...WITH_JS, "s.ts": `export * from "./a.ts";\n${IGNORE}export * from "./b.js";`, "a.ts": `export const z = 1;`, "b.js": `export const z = 2;`, "u.ts": `${IGNORE}export { z } from "./s.ts";` }, `import "./u.ts";`), /conflicting star exports/],
];
/** Two `export *` of the file find two values: no module of another kind
 * hides that from the import check. */
const CONFLICTS: Program[] = ([
  ["a JavaScript module", "o.js", `export const extra = 6;`],
  ["an .mjs module", "o.mjs", `export const extra = 6;`],
  ["a CommonJS module", "o.cjs", `exports.extra = 6;`],
  // `N.y` may be a type: whether the name is there is not known.
  ["a name of an `import =`", "o.ts", `namespace N { export const y = 6; }\nexport import extra = N.y;`],
  ["JavaScript with a declaration file", "o.js", `export const extra = 6;`, { "o.d.ts": `export declare const extra: number;` }],
] as [string, string, string, Record<string, string>?][]).map(([id, name, text, more]) =>
  added(id, UNREAD, { ...PASSES_ON, ...WITH_JS, "n.ts": `export const extra = 5;`, [name]: text, ...more }, STARS.replace("o.js", name)));
// The error taken back would uncover one that the check does not look for.
CONFLICTS.push(
  added("the name, and JavaScript without another name", `import "./q.ts";\n${UNREAD}`,
    { ...PASSES_ON, ...WITH_JS, "q.ts": `// @ts-ignore\nexport { gone } from "./o.js";`, "o.js": `export const other = 6;` }, `export const v: number = 1;\nexport const extra: number = 2;`),
  added("a default that names a type", UNREAD, { ...PASSES_ON, "n.ts": `interface I { a: number }\nexport default I;` },
    `// @ts-ignore\nimport d from "./n.ts";\nexport const v: number = 1;\nexport { d as extra };`),
);
/** The file has no `extra` when it runs: Node's error, before any output. */
const LACKS_EXTRA: Program[] = ([
  ["nothing of that name", ""],
  ["a type", `export type extra = number;`],
  ["an interface through `export *`", `export * from "./n.ts";`, `export interface extra { a: number }`],
  ["only a declaration", `export declare const extra: number;`],
  ["a name exported as a type", `const extra = 1;\nexport { type extra };`],
  ["a local name", `const extra = 1;\nconsole.log(extra);`],
  ["a default", `const extra = 1;\nexport default extra;`],
  ["a default through `export *`", `export * from "./n.ts";`, `export default function extra(): void {}`],
  ["modules that lead to each other", `export * from "./n.ts";`, `export * from "./m.ts";`],
] as [string, string, string?][]).map(([id, file, n]) =>
  added(id, UNREAD, { ...PASSES_ON, ...(n === undefined ? {} : { "n.ts": n }) }, `export const v: number = 1;\n${file}`));

/** A script's block can add a default, and `export *` passes none on. */
const NO_DEFAULT = added("the default of a module behind `export *`", `import "./r.ts";\nimport "./glob.ts";\nconsole.log("main");`, {
  "r.ts": `export { default as d } from "@x/m";`,
  "glob.ts": `declare module "@x/m" { export default function d(): number; }`,
  "n.ts": `export default 5;`,
}, `export const v: number = 1;\nexport * from "./n.ts";`);

/** Refused before GH #1107, as what they read has no form without the file.
 * Taken for the module, it would let them build, and end with the error. */
const READS: [Program, Node][] = [
  [added("a value that a block in a .ts file adds", `import { v, extra } from "@x/m";\nimport "./aug.ts";\nconsole.log(v, extra);`), "runs"],
  [added("a value that a block in the implementing file adds", `import { v, extra } from "@x/m";\nconsole.log(v, extra);`, {}, `${HAS_EXTRA}\ndeclare module "@x/m" { export const extra: number; }`), "runs"],
  [added("an added function", `import { f } from "@x/m";\nimport "./aug.ts";\nconsole.log(f());`, { "aug.ts": `export {};\ndeclare module "@x/m" { export function f(): number; }` }, `export const v: number = 1;\nexport function f(): number { return 3; }`), "runs"],
  [added("an added value, re-exported by name and by star", `import { a } from "./r.ts";\nimport { extra } from "./s.ts";\nimport "./aug.ts";\nconsole.log(a, extra);`, {
    "r.ts": `import { extra } from "@x/m";\nexport { extra as a };`,
    "s.ts": `export * from "@x/m";`,
  }), "runs"],
  [added("only the block's own value, beside a file that passes the added one on", `import { v } from "@x/m";\nimport "./r.ts";\nimport "./aug.ts";\nconsole.log(v);`, PASSES_ON), "runs"],
  [added("the same, and a module that Node does not parse", `import { v } from "@x/m";\nimport "./r.ts";\nimport "./aug.ts";\nconsole.log(v);`, { ...PASSES_ON, "aug.ts": `${EXTRA}\n${TWICE}` }), /'q' has already been declared/],
  [program("a file that is not there", `export const v: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\n${IGNORE}import "./gone.ts";\nconsole.log(v);`), /Cannot find module/],
  [program("a name that a CommonJS module lacks", `export const v: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\n${IGNORE}export { nope } from "./c.cjs";\nconsole.log(v);`, { ...WITH_JS, "c.cjs": `exports.a = 1;` }), /SyntaxError: .*'nope'/],
];

/** The words are those for a name that is not there. */
const LACK = (name: string): string => `SyntaxError: The requested module '@x/m' does not provide an export named '${name}'`;
const ENDS: [Program, Node, string?][] = [
  ...FALSE_ERROR.map((p): [Program, Node] => [p, "runs"]),
  ...EARLY,
  ...FAILS,
  ...CONFLICTS.map((p): [Program, Node] => [p, /SyntaxError: The requested module '@x\/m' contains conflicting star exports|'\.\/o\.js' does not provide an export named 'gone'|'\.\/n\.ts' does not provide an export named 'default'/]),
  ...LACKS_EXTRA.map((p): [Program, Node] => [p, /SyntaxError: The requested module '@x\/m' does not provide an export named 'extra'/]),
  [NO_DEFAULT, /SyntaxError: The requested module '@x\/m' does not provide an export named 'default'/],
];

/** Writes `p`, and holds what Node does with it. */
function asked(p: Program, does: Node, prints = ""): string {
  const entry = write(p);
  const node = nodeRun([entry]);
  if (does === "runs") expect([node.stderr, node.status]).toEqual(["", 0]);
  else {
    expect([node.stdout, node.status]).toEqual([prints, 1]);
    expect(node.stderr).toMatch(does);
  }
  return entry;
}
const inNode = (does: Node): string => (does === "runs" ? "Node runs it" : "Node ends it too");

for (const backend of ["wasm", "wasm-native"] as const satisfies readonly Backend[]) {
  describe(`a program with an error at startup (${backend})`, () => {
    for (const [p, does, prints] of ENDS) {
      test(`${p.id}: the SyntaxError about the name; ${inNode(does)}`, async () => {
        const got = await failed(await build(asked(p, does, prints), backend), p.id, backend);
        expect([got.stdout, got.exitCode]).toEqual(["", 1]);
        expect(got.stderr).toContain(LACK(p === NO_DEFAULT ? "default" : p.main.includes("{ E }") ? "E" : "extra"));
      }, 120_000);
    }
    for (const [p, does] of READS) {
      test(`${p.id}, read: refused; ${inNode(does)}`, async () => {
        const res = await build(asked(p, does), backend);
        expect(res.ok).toBe(false);
        expect(textOf(res)).toMatch(/^SC1090 /m);
        expect(textOf(res)).not.toMatch(/SC9001|'@x\/m' declares/);
      }, 120_000);
    }
  });
}
