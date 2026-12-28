/* GH #1107, SEMANTICS.md S130: a module the program declares in a
 * `declare module` block and implements in a file of its own, named by
 * tsconfig `paths` (frontend/implemented-modules.ts). The types are the
 * block's, the values the file's.
 *
 * Node runs each program through the loader S130 names. No row takes a
 * crash of the new code for a refusal: that would leave the refusal of the
 * lowerings without the links, so every row says which lowerings ran. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { compile, type CompileOptions } from "../src/index.js";
import { nativeRun, scratchDir } from "./top10-paperclip-rows.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

/* What each lowering of a program came to: "plain", or with the "links" to the
 * implementing files, and with the "types" of the blocks or not. Other lifts
 * (lowering-rounds.ts) are not named. */
const lowered = vi.hoisted(() => ({ seen: [] as string[] }));

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower) =>
    real.lowerInRounds(program, options, refusalsStand, (round) => {
      const { ownModules, refusalLifts } = round;
      const which = (refusalLifts.lifted("module implemented by a file") ? "links" : "plain") + (ownModules.on ? "+types" : "");
      let end = "threw";
      try {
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
  lowered.seen = [];
});

type Backend = "wasm" | "wasm-native";
interface Program {
  id: string;
  /** The body of the block for "@x/m". */
  block: string;
  /** m.ts, the file `paths` names for it. */
  file: string;
  main: string;
  /** Other files; "@x/n" leads to n.ts. */
  more?: Record<string, string>;
  /** The lowerings it takes, where not those its table expects. */
  lowerings?: string[];
}
/** Built with the links alone, and with the types of the block besides. */
const WITH_LINKS = ["plain: refused", "links: built"];
const WITH_TYPES = ["plain: refused", "links: refused", "links+types: built"];
const program = (id: string, block: string, file: string, main: string, more: Record<string, string> = {}): Program => ({ id, block, file, main, more });

const LOADER = pathToFileURL(join(import.meta.dirname, "../../../tests/real-apps-top10/harness/node-src-loader.mjs")).href;
const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, target: "es2022", module: "nodenext", allowImportingTsExtensions: true, noEmit: true, paths: { "@x/m": ["./m.ts"], "@x/n": ["./n.ts"] } },
  files: ["api.d.ts", "main.ts"],
});
const scratch = scratchDir("gh1107");
let count = 0;

function write(p: Program): string {
  const dir = join(scratch, `p${count++}`);
  const files: Record<string, string> = {
    "package.json": `{"type":"module"}`,
    "tsconfig.json": TSCONFIG,
    "api.d.ts": `declare module "@x/m" {\n${p.block}\n}\n`,
    "m.ts": p.file,
    "main.ts": p.main,
    ...p.more,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text + "\n");
  }
  return join(dir, "main.ts");
}

function nodeRun(args: string[]): { stdout: string; stderr: string; status: number | null } {
  return spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", LOADER, ...args], { encoding: "utf8", input: "" });
}

const build = (entry: string, backend: Backend, more: Partial<CompileOptions> = {}): ReturnType<typeof compile> =>
  compile(entry, { outPath: join(dirname(entry), backend === "wasm" ? "p.wasm" : "program"), outDir: dirname(entry), backend, ...more });

type Built = Awaited<ReturnType<typeof compile>>;
const textOf = (res: Built): string => res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n");

async function outputOf(res: Built, id: string, backend: Backend): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  if (!res.ok) throw new Error(`${id} refused on ${backend}: ${textOf(res)}`);
  if (backend === "wasm-native") return nativeRun(res.binaryPath, []);
  const r = await runWasm(res.binaryPath);
  return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
}

/** Refused without the links, built with them, and equal to Node. */
async function checkRuns(p: Program, backend: Backend): Promise<void> {
  const entry = write(p);
  const node = nodeRun([entry]);
  expect(node.stderr, `${p.id}: Node`).toBe("");
  const got = await outputOf(await build(entry, backend), p.id, backend);
  expect(got).toEqual({ stdout: node.stdout, stderr: "", exitCode: node.status });
  expect(lowered.seen).toEqual(p.lowerings ?? (NEEDS_TYPES.has(p.id) ? WITH_TYPES : WITH_LINKS));
}

/** Refused with the links too, and with these diagnostics. */
async function checkRefused(p: Program, says: RegExp, backend: Backend): Promise<void> {
  const res = await build(write(p), backend);
  expect(res.ok, p.id).toBe(false);
  expect(textOf(res)).toMatch(says);
  // Each lowering ran to its end.
  expect(lowered.seen[0]).toBe("plain: refused");
  expect(lowered.seen.filter((x) => !x.endsWith(": refused"))).toEqual([]);
  expect(lowered.seen.at(-1)).toMatch(/^links/);
}

/** Built without the links, so the build is what it was without them. */
async function checkKept(p: Program, backend: Backend, more: Partial<CompileOptions> = {}): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const got = await outputOf(await build(write(p), backend, more), p.id, backend);
  expect(lowered.seen).toEqual(p.lowerings ?? ["plain: built"]);
  return got;
}

const MATH = `export interface V { x: number; y: number }
export const vec: { add(a: V, b: V): V; readonly zero: V; len(a: V): number };`;
const MATH_FILE = `import type * as M from "@x/m";
console.log("m runs");
export const vec: typeof M.vec = {
  add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; },
  zero: { x: 0, y: 0 },
  len: (a) => Math.hypot(a.x, a.y),
};`;
/* A module with a default export: the checker gives every `import * as` of
 * one a module symbol of its own. */
const WITH_DEFAULT = `export const v: number | string;
const d: { q: number; f(a: number): number };
export default d;`;
const WITH_DEFAULT_FILE = `import type * as M from "@x/m";
export const v: number | string = 7 as number | string;
const d: typeof M.default = { q: 9, f: (a) => a + 1 };
export default d;`;
const EL = `export interface El { tag: string; kids: El[] }
export function row(...kids: El[]): El;
export function row(gap: number, ...kids: El[]): El;
export function label(text: string): El;`;
const EL_FILE = `import type { El } from "@x/m";
export function label(text: string): El { return { tag: text, kids: [] }; }
export function row(...kids: El[]): El;
export function row(gap: number, ...kids: El[]): El;
export function row(...a: (number | El)[]): El { return { tag: "row", kids: a.filter((k) => typeof k !== "number") }; }`;

/* An object of functions that several files import and call, beside files that
 * import only types of its module. */
const SHARED_MAIN = `import { vec } from "@x/m";
import type { V } from "@x/m";
import { mid } from "./a.ts";
import { long } from "./b.ts";
import { show } from "./c.ts";
const p: V = { x: 1, y: 2 };
console.log(show(mid(p, vec.add(p, p))), long([3, 4]), vec.len(p) > 2, vec.zero);`;
const SHARED = {
  "a.ts": `import { vec } from "@x/m";\nimport type { V } from "@x/m";\nexport function mid(a: V, b: V): V { return vec.add(vec.add(a, b), vec.zero); }`,
  "b.ts": `import { vec } from "@x/m";\nexport const long = (xs: number[]): number => vec.len({ x: xs[0]!, y: xs[1]! });`,
  "c.ts": `import type { V } from "@x/m";\nexport const show = (v: V): string => \`\${v.x}/\${v.y}\`;`,
};

/** The rows whose code asks for a type of the block's own making. */
const NEEDS_TYPES: ReadonlySet<string> = new Set([
  "a library's object, typed by its block",
  "the same, imported by several files",
  "one module, imported relatively and by name",
  "types by name, values relatively",
  "import * as, of a module with a default export",
  "exports renamed in the block and in the file",
  "a name that is a type and a value",
  "a name that is a number and a type",
  "an array that its type lets no one write to",
  "a union written out in the file",
  "a union with a tag that only the block has",
  "overloaded functions",
  "`any` on both sides",
  "the module only runs, a type of its block is used",
  "each other new form, of the module's own values",
]);

const RUNS: Program[] = [
  program("a library's object, typed by its block", MATH, MATH_FILE, `import { vec, type V } from "@x/m";
const s: V = vec.add(vec.zero, { x: 1, y: 2 });
console.log(s, vec.len(vec.add({ x: 3, y: 0 }, { x: 0, y: 4 })), vec.zero);`),
  // It runs once, and its objects are the same objects.
  program("one module, imported relatively and by name", MATH, MATH_FILE, `import { vec } from "@x/m";
import { same, twice } from "./lib.ts";
console.log(vec === same, twice({ x: 1, y: 1 }));`, {
    "lib.ts": `import { vec } from "./m.ts";
import type { V } from "@x/m";
console.log("lib runs");
export const twice = (a: V): V => vec.add(a, a);
export const same = vec;`,
  }),
  program("types by name, values relatively", `export interface P { a: number }\nexport function mk(a: number): P;`, `import type { P } from "@x/m";
export function mk(a: number): P { return { a }; }`, `import type { P } from "@x/m";
import { mk } from "./m.ts";
const p: P = mk(1);
console.log(p.a);`),
  program("two modules in one declaration file", `export const v: number;\n}\ndeclare module "@x/n" {\n  export const w: string;`, `export const v: number = 1;`, `import { v } from "@x/m";
import { w } from "@x/n";
console.log(v, w);`, { "n.ts": `export const w: string = "n";` }),
  program("a file that takes its export from another implemented module", `export const b: number;\nexport function c(): number;\n}\ndeclare module "@x/n" {\n  export const b: number;\n  export function c(): number;`,
    `export { b } from "@x/n";\nexport * from "@x/n";`, `import { b, c } from "@x/m";\nconsole.log(b, c());`, { "n.ts": `export const b: number = 4;\nexport function c(): number { return 5; }` }),
  program("a cycle", `export function f(): number;`, `import { k } from "./main.ts";\nexport function f(): number { return k() + 1; }`, `import { f } from "@x/m";
export const k = (): number => 3;
console.log(f());`),
  program("a constant read before it is made", `export const v: number;`, `import { early } from "./e.ts";
export const v: number = 4;
console.log(early());`, `import { v } from "@x/m";\nconsole.log(v);`, {
    "e.ts": `import { v } from "@x/m";
import * as M from "@x/m";
let s = "";
try { s = "ran " + v; } catch (e) { s = (e as Error).name; }
let t = "";
try { t = "ran " + M.v; } catch (e) { t = (e as Error).name; }
export function early(): string { return s + t + v; }`,
  }),
  program("import * as, of a module with a default export", WITH_DEFAULT, WITH_DEFAULT_FILE, `import * as M from "@x/m";
import d from "@x/m";
import { s } from "./s.ts";
console.log(M.v, M.default.q, M.default.f(1), d === M.default, s);`, {
    "s.ts": `import * as K from "@x/m";\nimport * as J from "./m.ts";\nexport const s = K.default === J.default ? "one" : "two";`,
  }),
  program("re-exports", `export const v: number;\nconst z: string;\nexport default z;`, `export const v: number = 1;\nconst z: string = "z";\nexport default z;`, `import { v, w, d } from "./r.ts";
import * as R from "./r.ts";
import { N } from "./s.ts";
console.log(v, w, d, R.v, N.v, R.w, N.default);`, {
    "r.ts": `export * from "@x/m";\nexport { v as w, default as d } from "@x/m";`,
    "s.ts": `export * as N from "@x/m";`,
  }),
  program("a default function", `export default function f(a: number): number;`, `export default function f(a: number): number { return a * 2; }`, `import f from "@x/m";\nconsole.log(f(4));`),
  // `export default n` copies n as it is then.
  program("a default that copies a variable", `const d: number;\nexport default d;\nexport let n: number;\nexport function bump(): void;`, `let n = 1;
export default n;
export { n };
export function bump(): void { n++; }`, `import d, { bump, n } from "@x/m";
import * as M from "@x/m";
bump();
console.log(d, n, M.default, M.n);`),
  program("a variable that changes", `export let n: number;\nexport function bump(): void;`, `export let n: number = 1;\nexport function bump(): void { n++; }`, `import { n, bump } from "@x/m";
import * as M from "@x/m";
console.log(n, M.n);
bump();
const c = (): number => n;
bump();
console.log(n, M.n, c());`),
  program("exports renamed in the block and in the file", `function inner(): number;\nconst k: number;\nexport { inner as a, inner as c, k as b };`, `const q: number = 8;
function w(): number { return q; }
export { w as a, q as b };
export function c(): number { return 2; }`, `import { a, b, c } from "@x/m";\nconsole.log(a(), b, c());`),
  program("a name that is a type and a value", `export interface quat { w: number }\nexport const quat: { id: quat; mul(a: quat, b: quat): quat };`, `import type * as M from "@x/m";
export const quat: typeof M.quat = { id: { w: 1 }, mul: (a, b) => ({ w: a.w * b.w }) };`, `import { quat } from "@x/m";
const q: quat = quat.id;
console.log(q.w, quat.mul(q, q));`),
  program("overloaded functions", EL, EL_FILE, `import { label, row } from "@x/m";
import * as M from "@x/m";
console.log(JSON.stringify(row(2, label("a"))), JSON.stringify(M.row(label("b"))));`),
  program("a declared union, written out in the file", `export const v: number | string;`, `export const v: number | string = 1;`, `import { v } from "@x/m";\nconsole.log(v, typeof v);`),
  program("`any` on both sides", `export const v: { a: any };`, `export const v: { a: any } = { a: "s" };`, `import { v } from "@x/m";\nconsole.log(v.a + 1);`),
  program("the module only runs, a type of its block is used", `export interface P { a: number }\nexport const p: P;`, `console.log("m runs");\nexport const p = { a: 1, b: 2 };`, `import type { P } from "@x/m";
import "@x/m";
const q: P = { a: 3 };
console.log(q.a);`),
  // Node looks for no export that is not asked for.
  program("a gap and a mismatch that no one uses", `export const v: number;\nexport const gone: number;\nexport const other: number;`, `export const v: number = 1;\nexport const other = "s";`, `import { v } from "@x/m";\nconsole.log(v);`),
  program("JavaScript reads it too", `export const v: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\nimport { j } from "./j.js";\nconsole.log(v, j);`, { "j.js": `import { v } from "@x/m";\nexport const j = v + 1;` }),
];

/* A value that a block in a .ts file adds to the module. */
const EXTRA = `export {};\ndeclare module "@x/m" { export const extra: number; }`;
const HAS_EXTRA = `export const v: number = 1;\nexport const extra: number = 2;`;
const added = (id: string, main: string, more: Record<string, string> = {}, file = HAS_EXTRA): Program =>
  program(id, `export const v: number;`, file, main, { "aug.ts": EXTRA, ...more });
/** Every kind of member, and values that differ from the file's. */
const ENUM_AUG = { "aug.ts": `export {};\ndeclare module "@x/m" { export enum E { A = 1, B = "b", C = 3 } }` };
const ENUM_FILE = `export const v: number = 1;\nexport enum E { A = 2, B = "c" }`;
/** Nothing else in such a program refuses it. Read through the block these would be 1, "b", 3 and so on, silently. */
const readsAdded = (id: string, use: string, aug: string, file: string, says: RegExp): [Program, RegExp] =>
  [added(id, `import "./aug.ts";\n${use}`, { "aug.ts": `export {};\ndeclare module "@x/m" { ${aug} }` }, `export const v: number = 1;\n${file}`), says];
RUNS.push(
  program("the same, imported by several files", MATH, MATH_FILE, SHARED_MAIN, SHARED),
  // TypeScript lets a block name no file, so another name in `paths` does.
  program("an object that the block types by the file, imported by several files", `import type * as M from "@x/n";\nexport type V = M.V;\nexport const vec: typeof M.vec;`,
    MATH_FILE.replace('import type * as M from "@x/m";', "export interface V { x: number; y: number }").replace(": typeof M.vec", "").replace("add(a, b)", "add(a: V, b: V): V").replace("(a) =>", "(a: V): number =>"),
    SHARED_MAIN, { ...SHARED, "tsconfig.json": TSCONFIG.replace("./n.ts", "./m.ts") }),
  added("a value that a block in a .ts file adds", `import { v, extra } from "@x/m";\nimport "./aug.ts";\nconsole.log(v, extra);`),
  added("a value that a block in the implementing file adds", `import { v, extra } from "@x/m";\nconsole.log(v, extra);`, {}, `${HAS_EXTRA}\ndeclare module "@x/m" { export const extra: number; }`),
  added("an added function", `import { f } from "@x/m";\nimport "./aug.ts";\nconsole.log(f());`, { "aug.ts": `export {};\ndeclare module "@x/m" { export function f(): number; }` }, `export const v: number = 1;\nexport function f(): number { return 3; }`),
  added("an added value, re-exported by name and by star", `import { a } from "./r.ts";\nimport { extra } from "./s.ts";\nimport "./aug.ts";\nconsole.log(a, extra);`, {
    "r.ts": `import { extra } from "@x/m";\nexport { extra as a };`,
    "s.ts": `export * from "@x/m";`,
  }),
  program("names of a pattern", `export const a: number;\nexport const b: string;\nexport const c: number;\nexport let d: number;`, `const mk = (): { a: number; o: { b: string } } => ({ a: 1, o: { b: "b" } });
export const { a, o: { b } } = mk();
export const [c] = [3];
export let { d } = { d: 4 };`, `import { a, b, c, d } from "@x/m";\nconsole.log(a, b, c, d);`),
  program("an array that its type lets no one write to", `export const v: readonly number[];\nexport const w: { l: readonly { x?: number }[] };`, `export const v: number[] = [1, 2];
export const w: { l: { x?: number }[] } = { l: [{ x: 3 }, {}] };`, `import { v, w } from "@x/m";\nconsole.log(v.length, v[1], v, w.l.map((e) => "x" in e));`),
  program("a union written out in the file", `export const v: ({ k: "a"; x?: number } | { k: "b"; x: number | undefined })[];`, `export const v: ({ k: "b"; x: number | undefined } | { k: "a"; x?: number })[] = [{ k: "b", x: undefined }, { k: "a", x: 1 }];`, `import { v } from "@x/m";
for (const e of v) console.log(e.k, e.x, e.k === "b" ? "x" in e : "");`),
  // No value of the file has the tag "b": that member needs no partner.
  program("a union with a tag that only the block has", `export const v: { k: "a"; x?: number } | { k: "b"; x?: number };`, `const mk = (): { k: "a"; x?: number } => ({ k: "a", x: 1 });\nexport const v = mk();`, `import { v } from "@x/m";\nconsole.log(v.k === "a" ? v.x : 0);`),
  // As a value the name is the file's; as a type it is still the block's, so
  // the lowering without the block's types refuses it.
  program("a name that is a number and a type", `export interface size { w: number }\nexport const size: number;`, `export const size: number = 4;`, `import { size } from "@x/m";
const s: size = { w: 2 };
console.log(s.w, size);`),
);

/* The other new forms of the same rounds. */
const SPREAD = `interface Piece { kind: string; at: number[] }
const out: Piece[] = [];
out.push(...walls);
console.log(out.length, out[0]!.kind);`;
const WALLS = `const walls = [{ kind: "a", at: [1], along: [3] }];\n`;
const INDEX = `const g = (): { a: number; b: number } => r as { a: number; b: number };
console.log(g().a, g());`;
const HAS = `const has = (r: number | { n: number } | { n: number; s: string }): boolean => typeof r === "object" && "s" in r;
console.log(has({ n: 1, s: "q" }), has({ n: 1 }), has(4));`;
const WITH_FORMS: Program[] = [
  program("beside each other new form", `export const v: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\n${WALLS}const r: Record<string, number> = { a: 8, b: 1 };\n${SPREAD}\n${INDEX}\n${HAS}\nconsole.log(v);`),
  program("each other new form, of the module's own values", `export const walls: { kind: string; at: number[]; along: number[] }[];\nexport const r: Record<string, number>;`,
    `export const walls: { kind: string; at: number[]; along: number[] }[] = [{ kind: "a", at: [1], along: [3] }];\nexport const r: Record<string, number> = { a: 8, b: 1 };`, `import { r, walls } from "@x/m";\n${SPREAD}\n${INDEX}\n${HAS}`),
  { ...program("beside a constant that stops the first lowering", `export const v: number;\n}\ndeclare module "@x/lib" {\n  export const vec: { a: number };`, `export const v: number = 1;`, `import { v } from "@x/m";\nimport { vec } from "./lib.ts";\nconsole.log(v, vec.a);`, { "lib.ts": `import type * as L from "@x/lib";\nexport const vec: typeof L.vec = { a: 1 };` }),
    lowerings: ["plain: threw", "plain+types: refused", "links+types: built"] },
  // One export of one builtin: the file and the block name the same value.
  program("a builtin's value on both sides, beside `in`", `import { sep } from "node:path";\nexport { sep as v };`, `export { sep as v } from "path";`, `import { v } from "@x/m";\nimport * as M from "@x/m";\n${HAS}\nconsole.log(v, M.v);`),
];

const S130 = "\\(SEMANTICS\\.md S130\\)";
const says = (text: string): RegExp => new RegExp(`^SC1013 ${text.replace(/[|()[\]{}.*+?$^\\]/g, "\\$&")} ${S130}`, "m");
/** A program that prints `v`, whose types in the block and the file differ. */
const pair = (id: string, block: string, file: string, text: string, use = "console.log(v);"): [Program, RegExp] =>
  [program(id, block, file, `import { v } from "@x/m";\n${use}`), says(text)];
const apart = (declared: string, made: string, how: string): string => `'@x/m' declares 'v' as '${declared}', and m.ts exports '${made}', which is ${how}`;
const DIFFERS = "stored differently";
const NOT = "not assignable to it";
const object = (what: string): string => `the module object of '@x/m' is used as a value, and it holds every export of the file that implements it, ${what}: that may not agree with what the block declares`;

const REFUSED: [Program, RegExp][] = [
  pair("an export the file lacks", `export const v: number;`, `export const w = 1;`, "'@x/m' declares 'v', but m.ts does not export a value of that name"),
  pair("an export the file has as a type", `export const v: number;`, `export type v = number;`, "'@x/m' declares 'v', but m.ts does not export a value of that name", "console.log(typeof v);"),
  pair("an export the file only declares", `export const v: number;`, `export declare const v: number;`, "'@x/m' declares 'v', but m.ts does not export a value of that name", "console.log(typeof v);"),
  pair("an export the file exports as a type only", `export const v: number;`, `const v: number = 1;\nexport { type v };`, "'@x/m' declares 'v', but m.ts does not export a value of that name", "console.log(typeof v);"),
  pair("a builtin's value", `export const v: string;`, `export { sep as v } from "node:path";`, "'@x/m' declares 'v', and m.ts exports a value of that name which no file of the program makes: whether the two agree is not checked yet for such a value"),
  // The first lowering meets no use of `load` but m.ts's own, which is awaited:
  // what it noted then does not hold with the links (dyn-arm-async.ts).
  [program("an async function whose promise only an importer sees", `export let seen: unknown;\nexport function load(text: string): Promise<Record<string, unknown>>;`, `export let seen: unknown = null;
export async function load(text: string): Promise<Record<string, unknown>> {
  await Promise.resolve();
  const value: unknown = JSON.parse(text);
  seen = value;
  if (!value || typeof value !== "object") throw new Error("bad");
  return value as Record<string, unknown>;
}
export const first = async (): Promise<void> => { const d = await load('{"a":1}'); d.w = 1; console.log(d); };
first();`, `import "./m.ts";\nimport { load, seen } from "@x/m";\nload('{"b":2}').then((v) => { v.x = 1; console.log(v, v === seen); });`), /result arm \(S125 \(L\)\) was not taken: 'load' is used other than as `await load\(…\)`/],
  pair("a type that is not assignable", `export const v: number;`, `export const v = "s";`, apart("number", `"s"`, NOT)),
  pair("a wider type in the file", `export const v: number;`, `export const v: number | string = 1;`, apart("number", "string | number", NOT)),
  pair("a union, and one member of it", `export const v: number | string;`, `export const v = 1;`, apart("string | number", "1", DIFFERS)),
  pair("`any` in the file, inside the type", `export const v: { a: number };`, `export const v: { a: any } = { a: "s" };`, apart("{ a: number; }", "{ a: any; }", DIFFERS)),
  pair("`any` in the file", `export const v: number;`, `export const v: any = "s";`, apart("number", "any", DIFFERS)),
  // One declaration in Node's types stands for both.
  pair("another builtin's value of the same name", `import { sep } from "node:path/posix";\nexport { sep as v };`, `export { sep as v } from "node:path/win32";`, "'@x/m' declares 'v', and m.ts exports a value of that name which no file of the program makes: whether the two agree is not checked yet for such a value", `${HAS}\nconsole.log(v);`),
  // `new-forms` built this one before (the PR of GH #1107 names the kinds).
  pair("a mismatch, never read, beside `in`", `export const v: number;`, `export const v = "s";`, apart("number", `"s"`, NOT), HAS),
  pair("a variable of a pattern", `export const v: number;`, `export let { v } = { v: 1 };`, "'@x/m' declares 'v' as a constant, but m.ts exports a variable that can change"),
  pair("more properties than declared", `export const v: { a: number };`, `export const v = { a: 1, b: 2 };`, apart("{ a: number; }", "{ a: number; b: number; }", DIFFERS)),
  // One record type on both sides: only the optional marks tell.
  pair("`x?` declared, `undefined` made", `export const v: { x?: number };`, `export const v: { x: number | undefined } = { x: undefined };`, apart("{ x?: number | undefined; }", "{ x: number | undefined; }", DIFFERS), `console.log("x" in v);`),
  pair("`undefined` declared, `x?` made", `export const v: { x: number | undefined };`, `export const v: { x?: number } = {};`, apart("{ x: number | undefined; }", "{ x?: number | undefined; }", NOT), `console.log("x" in v);`),
  pair("`x?` against `undefined`, in an array", `export const v: { x?: number }[];`, `export const v: { x: number | undefined }[] = [{ x: undefined }];`, apart("{ x?: number | undefined; }[]", "{ x: number | undefined; }[]", DIFFERS), `console.log("x" in v[0]!);`),
  pair("`x?` against `undefined`, in an array beside null", `export const v: readonly { x?: number }[] | null;`, `export const v: { x: number | undefined }[] | null = [{ x: undefined }] as { x: number | undefined }[] | null;`, apart("readonly { x?: number | undefined; }[] | null", "{ x: number | undefined; }[] | null", DIFFERS), `console.log(v !== null && "x" in v[0]!);`),
  pair("`x?` against `undefined`, in a result", `export const v: () => { x?: number };`, `export const v: () => { x: number | undefined } = () => ({ x: undefined });`, apart("() => { x?: number | undefined; }", "() => { x: number | undefined; }", DIFFERS), `console.log("x" in v());`),
  pair("`x?` against `undefined`, in a union without a tag", `export function v(): { x?: number } | { x: number | undefined };`, `export function v(): { x: number | undefined } { return { x: undefined }; }`, apart("() => { x?: number | undefined; } | { x: number | undefined; }", "() => { x: number | undefined; }", DIFFERS), `console.log("x" in v(), v());`),
  // Each member would agree with one of another tag.
  pair("`x?` against `undefined`, in one member of a union", `export function v(): { k: "a"; x?: number } | { k: "b"; x: number | undefined } | { k: "c"; x?: number };`, `export function v(): { k: "a"; x: number | undefined } | { k: "b"; x: number | undefined } | { k: "c"; x?: number } { return { k: "a", x: undefined }; }`,
    apart(`() => { k: "a"; x?: number | undefined; } | { k: "b"; x: number | undefined; } | { k: "c"; x?: number | undefined; }`, `() => { k: "a"; x: number | undefined; } | { k: "b"; x: number | undefined; } | { k: "c"; x?: number | undefined; }`, DIFFERS), `console.log("x" in v());`),
  // The tags are a level down, and lead through the types themselves.
  pair("the same, with the tag inside a property", `export function v(): { t: { k: "a" }; x?: number } | { t: { k: "b" }; x: number | undefined } | { t: { k: "c" }; x?: number };`, `export function v(): { t: { k: "a" }; x: number | undefined } | { t: { k: "b" }; x: number | undefined } | { t: { k: "c" }; x?: number } { return { t: { k: "a" }, x: undefined }; }`,
    apart(`() => { t: { k: "a"; }; x?: number | undefined; } | { t: { k: "b"; }; x: number | undefined; } | { t: { k: "c"; }; x?: number | undefined; }`, `() => { t: { k: "a"; }; x: number | undefined; } | { t: { k: "b"; }; x: number | undefined; } | { t: { k: "c"; }; x?: number | undefined; }`, DIFFERS), `console.log("x" in v());`),
  pair("`x?` against `undefined`, in an intersection", `export const v: { a: number } & { x?: number };`, `export const v: { a: number } & { x: number | undefined } = { a: 1, x: undefined };`, apart("{ a: number; } & { x?: number | undefined; }", "{ a: number; } & { x: number | undefined; }", DIFFERS), `console.log("x" in v);`),
  pair("a method with a narrower parameter", `export const v: { m(a: number | string): string };`, `export const v: { m(a: number): string } = { m(a) { return a.toFixed(1); } };`, apart("{ m(a: string | number): string; }", "{ m(a: number): string; }", DIFFERS), `console.log(v.m("s"));`),
  pair("a parameter that may be left out, and one that may be undefined", `export function v(a?: number): number;`, `export function v(a: number | undefined): number { return a ?? 2; }`, apart("(a?: number | undefined) => number", "(a: number | undefined) => number", DIFFERS), "console.log(v());"),
  pair("a generic function", `export function v<T>(a: T): T;`, `export function v<T>(a: T): T { return a; }`, apart("<T>(a: T) => T", "<T>(a: T) => T", DIFFERS), "console.log(v(1));"),
  pair("overloads in another order", `export function v(a: number): number;\nexport function v(a: string): string;`, `export function v(a: string): string;
export function v(a: number): number;
export function v(a: number | string): number | string { return a; }`, apart("{ (a: number): number; (a: string): string; }", "{ (a: string): string; (a: number): number; }", DIFFERS), `console.log(v(1), v("a"));`),
  pair("a constant declared, a variable made", `export const v: number;`, `export let v: number = 1;`, "'@x/m' declares 'v' as a constant, but m.ts exports a variable that can change"),
  pair("a class", `export class v { n: number }`, `export class v { n = 1; }`, "'@x/m' declares 'v' as a class, and m.ts exports a class: whether the two agree is not checked yet for a class", "console.log(new v().n);"),
  pair("an enum", `export enum v { A }`, `export enum v { A }`, "'@x/m' declares 'v' as an enum, and m.ts exports an enum: whether the two agree is not checked yet for an enum", "console.log(Object.keys(v));"),
  [program("the module object as a value", `export const v: number;`, `export const v: number = 1;\nexport const w = 2;`, `import * as M from "@x/m";\nconsole.log(Object.keys(M));`), says(object("declared or not"))],
  [program("the module object as a value, with a default export", WITH_DEFAULT, WITH_DEFAULT_FILE, `import * as M from "@x/m";\nconsole.log(Object.keys(M));`), says(object("declared or not"))],
  [program("two modules that take an export from each other", `export const b: number;\n}\ndeclare module "@x/n" {\n  export const b: number;`, `export { b } from "@x/n";`, `import { b } from "@x/m";\nconsole.log(b);`, { "n.ts": `export { b } from "@x/m";` }),
    says("'@x/m' declares 'b', but m.ts does not export a value of that name")],
];

const ADDED_ENUM = /'@x\/m' declares 'E' as an enum, and m\.ts exports an? (enum|value): whether/;
const E_FILE = `export enum E { A = 2, B = "c" }`;
REFUSED.push(
  readsAdded("a member of an added enum", `import { E } from "@x/m";\nconsole.log(E.A);`, `export enum E { A = 1, B = "b" }`, E_FILE, ADDED_ENUM),
  readsAdded("a text of an added enum", `import { E } from "@x/m";\nconsole.log(E.B);`, `export enum E { A = 1, B = "b" }`, E_FILE, ADDED_ENUM),
  readsAdded("a member of an added const enum", `import { E } from "@x/m";\nconsole.log(E["A"]);`, `export const enum E { A = 1 }`, E_FILE, ADDED_ENUM),
  readsAdded("a member of an added enum that the file lacks", `import { E } from "@x/m";\nconsole.log(E.C);`, `export enum E { A = 2, C = 3 }`, E_FILE, ADDED_ENUM),
  readsAdded("a member of an added enum that is an object in the file", `import { E } from "@x/m";\nconsole.log(E.A);`, `export enum E { A = 1 }`, `export const E = { A: 2 } as const;`, ADDED_ENUM),
  readsAdded("an added namespace", `import { N } from "@x/m";\nconsole.log(N.a);`, `export namespace N { const a: number; }`, `export const N = { a: 2 };`, /'@x\/m' declares 'N' as a namespace/),
);

/** Preflight cannot see it: the blocks end its walk. */
const STAR_CONFLICT = program("two implemented modules that export one name through `export *`", `export const v: number;\n}\ndeclare module "@x/n" {\n  export const v: number;`, `export const v: number = 1;`, `import { v } from "./r.ts";\nconsole.log(v);`, {
  "n.ts": `export const v: number = 2;`,
  "r.ts": `// @ts-ignore\nexport * from "@x/m";\n// @ts-ignore\nexport * from "@x/n";`,
});

/* No module that a file implements: the refusal is the one from before. */
const NOT_LINKED: Program[] = [
  program("another file asks for it by import()", `export const v: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\nconsole.log(v);\nexport const later = async () => (await import("@x/m")).v;`),
  program("a folder whose tsconfig has no such path", `export const v: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\nimport { w } from "./sub/s.ts";\nconsole.log(v, w);`, {
    "sub/tsconfig.json": `{"compilerOptions":{"strict":true}}`,
    "sub/s.ts": `import { v } from "@x/m";\nexport const w = v;`,
  }),
  // Folded to the block's 1, it would build.
  added("one asked for by import() too, with an enum that a block in a .ts file adds", `import { E } from "@x/m";\nimport "./aug.ts";\nconsole.log(E.A);\nexport async function later() { return import("@x/m"); }`, ENUM_AUG, ENUM_FILE),
  program("a block that takes its exports from elsewhere", `export * from "@x/n";\n}\ndeclare module "@x/n" {\n  export const v: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\nconsole.log(v);`, { "n.ts": `export const v: number = 2;` }),
];

/* Built before too, and the same program still. Two such programs that are
 * wrong are not pinned here: GH #1151. */
const API = `export const v: number;\nexport interface P { a: number }\nexport const none: number;`;
const API_FILE = `console.log("m runs");\nexport const v: number = 1;`;
const KEPT: Program[] = [
  // Only the last pair of rounds has the links; the lift for a getter is older.
  { ...program("a mismatch, never read, beside a getter for a method", `export const v: number;`, `export const v = "s";`, `import { v } from "@x/m";
interface Dev { press(): number; readonly version: number }
const dev: Dev = { get press() { return () => 7; }, version: 1 };
console.log(dev.press());`), lowerings: ["plain: refused", "plain: built"] },
  program("read only in a function that is never called", API, API_FILE, `import { v } from "@x/m";\nexport function f(): number { return v; }\nconsole.log("main");`),
  program("a side-effect import", API, API_FILE, `import "@x/m";\nconsole.log("main");`),
];

/* GH #1230: the import check takes no declaration in a block for the file's
 * lack of the name. */
KEPT.push(
  added("an added value, never read", `import { extra } from "@x/m";\nimport "./aug.ts";\nconsole.log("main");`),
  added("an added value, read in a function that is never called", `import { extra } from "@x/m";\nimport "./aug.ts";\nexport function f() { return extra; }\nconsole.log("main");`),
  added("an added value that the file gets from elsewhere", `import "./r.ts";\nimport "./aug.ts";\nconsole.log("main");`, {
    "r.ts": `export { extra } from "@x/m";`,
    "n.ts": `import d, { q as w } from "./o.ts";\nexport { w as extra, d as other };\nexport * from "./m.ts";`,
    "o.ts": `export default 5;\nexport const { q } = { q: 1 };`,
  }, `export const v: number = 1;\nexport * from "./n.ts";`),
  added("an added value that is a builtin's in the file", `import "./r.ts";\nimport "./aug.ts";\nconsole.log("main");`, { "r.ts": `export { extra } from "@x/m";` }, `import { sep } from "node:path";\nexport const v: number = 1;\nexport { sep as extra };`),
);
const PASSES_ON = { "r.ts": `export { extra } from "@x/m";` };
const UNREAD = `import "./r.ts";\nimport "./aug.ts";\nconsole.log("main");`;
const WITH_JS = { "tsconfig.json": TSCONFIG.replace('"strict"', '"allowJs":true,"strict"') };
const STARS = `export const v: number = 1;\nexport * from "./n.ts";\n// @ts-ignore\nexport * from "./o.js";`;
KEPT.push(
  added("an added value that two `export *` find in one place", UNREAD, { ...PASSES_ON, "n.ts": `export * from "./o.ts";`, "o.ts": `export { extra } from "./p.ts";`, "p.ts": `export const extra = 5;` },
    `export const v: number = 1;\nexport * from "./n.ts";\nexport * from "./o.ts";\nexport * from "./p.ts";`),
  added("an added value that two `export *` take from one builtin", UNREAD, { ...PASSES_ON, "n.ts": `export { sep as extra } from "node:path";`, "o.ts": `export { sep as extra } from "node:path";` },
    `export const v: number = 1;\nexport * from "./n.ts";\nexport * from "./o.ts";`),
  added("an added value that the file has beside a conflict it hides", UNREAD, { ...PASSES_ON, ...WITH_JS, "n.ts": `export const extra = 5;`, "o.js": `export const extra = 6;` }, `${STARS}\nexport const extra = 7;`),
  added("an added value of a JavaScript module", UNREAD, { ...PASSES_ON, ...WITH_JS, "n.ts": `export const w = 5;`, "o.js": `export const extra = 6;` }, STARS),
  added("an added value of a CommonJS module", UNREAD, { ...PASSES_ON, ...WITH_JS, "n.ts": `export const w = 5;`, "o.cjs": `exports.extra = 6;` }, STARS.replace("o.js", "o.cjs")),
  // The checker folds an enum's members, and looks a namespace up as a global:
  // read, they are refused (REFUSED).
  added("an added enum, never read", `import { E } from "@x/m";\nimport "./aug.ts";\nconsole.log("main");`, ENUM_AUG, ENUM_FILE),
  added("an added enum, read in a function that is never called", `import { E } from "@x/m";\nimport "./aug.ts";\nexport function f() { return E.A; }\nconsole.log("main");`, ENUM_AUG, ENUM_FILE),
);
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

/* Refused at first, and built with the types of another block of the program:
 * by then the links are not there yet, and what does not go with the block is
 * no fault of the program's, which never comes to it. */
const PLAIN_TYPES = ["plain: refused", "plain+types: built"];
const LIB = { "lib.ts": `import type * as L from "@x/lib";\nexport const vec: typeof L.vec = { a: 1 };` };
/** `use` beside a constant typed by "@x/lib"; its registration stops the first
 * lowering, which Node knows nothing of. */
const besideLib = (id: string, block: string, file: string, imports: string, use = ""): Program =>
  ({ ...program(id, `${block}\n}\ndeclare module "@x/lib" {\n  export const vec: { a: number };`, file, `import { vec } from "./lib.ts";\n${imports} from "@x/m";\n${use}\nconsole.log("main", vec.a);`, LIB), lowerings: ["plain: threw", "plain+types: built"] });
const besidePt = (id: string, block: string, file: string, imports: string, use = ""): Program =>
  ({ ...program(id, `${block}\n}\ndeclare module "@x/lib" {\n  export interface Pt { x: number }`, file, `import type { Pt } from "@x/lib";\n${imports} from "@x/m";\n${use}\nconst p: Pt = { x: 1 };\nconsole.log(p.x);`), lowerings: PLAIN_TYPES });
const NUM = `export const v: number;`;
const ONE = `export const v: number = 1;`;
const RETURNS_V = `export function f() { return v; }`;
const KEPT_WITH_TYPES: Program[] = [
  besideLib("a missing export, never read", `export const none: number;`, ONE, `import { none }`),
  besidePt("a missing export, never read, beside an interface", `export const none: number;`, ONE, `import { none }`),
  besideLib("a mismatch, never read", NUM, `export const v = "s";`, `import { v }`),
  besideLib("a constant and a variable, never read", NUM, `export let v: number = 1;`, `import { v }`),
  besideLib("a generic function, never read", `export function id<T>(a: T): T;`, `export function id<T>(a: T): T { return a; }`, `import { id }`),
  besideLib("a mismatch, in a function never called", NUM, `export const v = "s";`, `import { v }`, RETURNS_V),
  besideLib("stored differently, in a function never called", `export const v: number | string;`, `export const v = 1;`, `import { v }`, RETURNS_V),
  besideLib("a class, in a function never called", `export class K { a: number }`, `export class K { a = 1; }`, `import { K }`, `export function f() { return new K(); }`),
  besideLib("an enum, in a function never called", `export enum E { A }`, `export enum E { A }`, `import { E }`, `export function f() { return E.A; }`),
  besideLib("the module object, in a function never called", NUM, ONE, `import * as M`, `export function f() { return M; }`),
  besidePt("the module object, in a function never called, beside an interface", NUM, ONE, `import * as M`, `export function f() { return M; }`),
  besideLib("a builtin's value on both sides, read", `import { sep } from "node:path";\nexport { sep as v };`, `export { sep as v } from "node:path";`, `import { v }`, `console.log(v);`),
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a module the program declares and implements (${backend})`, () => {
    for (const p of [...RUNS, ...WITH_FORMS]) test(`as Node: ${p.id}`, () => checkRuns(p, backend), 120_000);
    for (const [p, text] of REFUSED) test(`refused: ${p.id}`, () => checkRefused(p, text, backend), 120_000);
    test(`refused: ${STAR_CONFLICT.id}`, () => checkRefused(STAR_CONFLICT, /^SC1013 importing 'v' from '\.\/r\.ts', which two of its `export \*` sources both export/m, backend), 120_000);
    for (const p of NOT_LINKED) {
      test(`not taken for one: ${p.id}`, async () => {
        const res = await build(write(p), backend);
        expect(res.ok).toBe(false);
        expect(textOf(res)).not.toMatch(/'@x\/m' declares|SC9001/);
        expect(lowered.seen.filter((x) => x.startsWith("links"))).toEqual([]);
      }, 120_000);
    }
    for (const p of [...KEPT, ...KEPT_WITH_TYPES]) {
      test(`kept: ${p.id}`, async () => {
        const node = nodeRun([write(p)]);
        expect(node.stderr).toBe("");
        expect(await checkKept(p, backend)).toEqual({ stdout: node.stdout, stderr: "", exitCode: 0 });
      }, 120_000);
    }
    for (const [p, name] of [...LACKS_EXTRA.map((q) => [q, "extra"] as const), [NO_DEFAULT, "default"] as const]) {
      test(`a block adds a value, and the file has ${p.id}: Node's SyntaxError`, async () => {
        const error = "SyntaxError: The requested module '@x/m' does not provide an export named '" + name + "'";
        const entry = write(p);
        const node = nodeRun([entry]);
        expect([node.stdout, node.status]).toEqual(["", 1]);
        expect(node.stderr).toContain(error);
        const res = await build(entry, backend);
        if (!res.ok) throw new Error(textOf(res));
        const got = backend === "wasm" ? { ...(await runWasmToTrap(res.binaryPath)), exitCode: 1 } : await nativeRun(res.binaryPath, []);
        expect([String(got.stdout), got.exitCode]).toEqual(["", 1]);
        expect(String(got.stderr)).toContain(`Uncaught ${error}`);
      }, 120_000);
    }
    for (const p of CONFLICTS) {
      test(`an error that stays, ${p.id}: a SyntaxError as in Node`, async () => {
        const entry = write(p);
        const node = nodeRun([entry]);
        expect([node.stdout, node.status]).toEqual(["", 1]);
        expect(node.stderr).toMatch(/SyntaxError: The requested module '@x\/m' contains conflicting star exports|'\.\/o\.js' does not provide an export named 'gone'|'\.\/n\.ts' does not provide an export named 'default'/);
        const res = await build(entry, backend);
        if (!res.ok) throw new Error(textOf(res));
        const got = backend === "wasm" ? { ...(await runWasmToTrap(res.binaryPath)), exitCode: 1 } : await nativeRun(res.binaryPath, []);
        expect([String(got.stdout), got.exitCode]).toEqual(["", 1]);
        // The words are those for a name that is not there, as before.
        expect(String(got.stderr)).toContain("Uncaught SyntaxError: The requested module '@x/m' does not provide an export named");
      }, 120_000);
    }
    test("with --dynamic no file is taken for the module", async () => {
      const res = await build(write(program("dynamic", `export const v: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\nconsole.log(v);`)), backend, { dynamic: true });
      expect(res.ok).toBe(false);
      expect(textOf(res)).not.toMatch(/SC9001|S130/);
      expect(lowered.seen).toEqual(["plain: refused"]);
    }, 120_000);
    // SEMANTICS.md S177: with a block or without one, beside a read or not.
    test("an import nobody reads runs its file, where the loader drops it", async () => {
      const alone = program("alone", API, API_FILE, `import { v } from "@x/m";\nconsole.log("main");`);
      expect(nodeRun([write(alone)]).stdout).toBe("main\n");
      expect((await checkKept(alone, backend)).stdout).toBe("m runs\nmain\n");
      lowered.seen = [];
      const beside = program("beside", `export const v: number;\n}\ndeclare module "@x/n" {\n  export const w: number;`, `export const v: number = 1;`, `import { v } from "@x/m";\nimport { w } from "@x/n";\nconsole.log(v);`, { "n.ts": `console.log("n runs");\nexport const w: number = 1;` });
      expect(nodeRun([write(beside)]).stdout).toBe("1\n");
      expect((await outputOf(await build(write(beside), backend), beside.id, backend)).stdout).toBe("n runs\n1\n");
      expect(lowered.seen).toEqual(WITH_LINKS);
    }, 120_000);
  });
}

describe("a library", () => {
  const LIB = program("library", `export function f(a: number): number;`, `export function f(a: number): number { return a + 1; }`, `import { f } from "@x/m";\nexport function twice(a: number): number { return f(f(a)); }`);
  const load = async (library: { profilePath?: string }, entry: string, imports: WebAssembly.Imports): Promise<(a: number) => number> => {
    const res = await build(entry, "wasm", { library });
    if (!res.ok) throw new Error(textOf(res));
    const { instance } = (await WebAssembly.instantiate(readFileSync(res.binaryPath), imports)) as unknown as { instance: WebAssembly.Instance };
    // Exported without a profile only; the module runs at the first call.
    (instance.exports["_initialize"] as (() => void) | undefined)?.();
    return instance.exports["twice"] as (a: number) => number;
  };

  test("with a profile that does not name the module, the file is the module", async () => {
    const entry = write(LIB);
    const profilePath = join(dirname(entry), "profile.json");
    writeFileSync(profilePath, JSON.stringify({ profile_format: 2, emission: "wasm", exports: { twice: { params: [["a", "f64"]], result: "f64" } } }));
    writeFileSync(join(dirname(entry), "drive.ts"), `import { twice } from "./main.ts";\nconsole.log(twice(5));\n`);
    const twice = await load({ profilePath }, entry, {});
    expect(`${twice(5)}\n`).toBe(nodeRun([join(dirname(entry), "drive.ts")]).stdout);
    expect(lowered.seen).toEqual(WITH_LINKS);
  }, 120_000);

  test("without a profile every block is a module of the host, as before", async () => {
    const twice = await load({}, write(LIB), { "@x/m": { f: (a: number) => a * 10 } });
    expect(twice(5)).toBe(500);
    expect(lowered.seen).toEqual(["plain: built"]);
  }, 120_000);

  // P has no form without the types of the block: taking the file for the
  // module would build this, with the file's f in place of the host's.
  test("without a profile, a refused one is not built from the file either", async () => {
    const p = program("library-refused", `export interface P { a: number }\nexport function f(a: number): number;`, `export function f(a: number): number { return a + 1; }`, `import { f, type P } from "@x/m";\nexport function twice(a: number): number { const p: P = { a }; return f(f(p.a)); }`);
    const res = await build(write(p), "wasm", { library: {} });
    expect(res.ok).toBe(false);
    expect(lowered.seen).toEqual(["plain: refused"]);
  }, 120_000);
});
