/* GH #1107: a `declare module "x" { … }` block whose name a tsconfig path
 * leads to a file of the program, imported type-only everywhere: the block's
 * types are the program's (frontend/types/own-modules.ts, "a file of the
 * program"), in two rounds of their own (frontend/lowering/lowering-rounds.ts).
 * Such programs were refused with SC2011 before. Next to them the names that
 * stay foreign, and programs that build without the types and would stop with
 * them. The blocks without such a path: wasm-gh1106-own-modules.test.ts. The
 * programs that build and then stop: wasm-gh1107-type-only-stops.test.ts. The
 * names the code doesn't show: wasm-gh1107-requests.test.ts. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";
import { check } from "./two-lane-rows.js";

/** What each lowering of a program had on, and what it came to. */
const lowered = vi.hoisted(() => ({
  seen: [] as string[],
  /** The rounds whose module is to fail in the emitter. */
  breaks: [] as string[],
  /** The rounds that are to throw. */
  throws: [] as string[],
}));

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const on = ({ ownModules, refusalLifts }: import("../src/frontend/lowering/lowering-rounds.js").RoundSettings): string =>
    [ownModules.on && "own", refusalLifts.lifted("field of the records left") && "field", refusalLifts.lifted("getter for a method") && "getter", ownModules.files && "file"].filter(Boolean).join("+") || "none";
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower, step) =>
    real.lowerInRounds(program, options, refusalsStand, (round) => {
      let end = "stopped";
      try {
        if (lowered.throws.includes(on(round))) throw new Error("a test's");
        const r = lower(round);
        end = r.module === null ? "refused" : "built";
        if (r.module === null || !lowered.breaks.includes(on(round))) return r;
        end = "built, fails later";
        return { ...r, module: { ...r.module, functions: null as never } };
      } finally {
        lowered.seen.push(`${on(round)}: ${end}`);
      }
    }, step && {
      first: (round, as) => {
        const s = step.first(round, as);
        lowered.seen.push(`step, ${on(round)}: ${s.built === null ? "refused" : "built"}`);
        return s;
      },
      later: step.later,
    });
  return { ...real, lowerInRounds };
});
beforeEach(() => {
  Object.assign(lowered, { seen: [], breaks: [], throws: [] });
});

const scratch = scratchDir("gh1107");
const LANES = ["wasm", "wasm-native"] as const;

const BLOCK = `declare module "@x/math" {
  export type Vec3 = readonly [x: number, y: number, z: number];
  export interface Pt { x: number; y: number }
  export const vec3: { add(a: Vec3, b: Vec3): Vec3 };
  export function len(p: Pt): number;
}
`;
const MATH = `/// <reference path="./api.d.ts" />
import type * as M from "@x/math";
export const vec3: typeof M.vec3 = { add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]] };
export const len: typeof M.len = (p) => p.x + p.y;
`;
const tsconfig = (paths?: Record<string, string[]>): string => JSON.stringify({ compilerOptions: { strict: true, ...(paths ? { paths } : {}) } });
const PATH = { "@x/math": ["./math.ts"] };
const REF = `/// <reference path="./api.d.ts" />\n`;
const TYPES = `${REF}import type { Pt, Vec3 } from "@x/math";\n`;
const USE = `import { vec3, len } from "./math.ts";
class Body { v: Vec3 = [0, 0, 0]; push(by: Vec3): void { this.v = vec3.add(this.v, by); } }
const b = new Body(); b.push([1, 2, 3]); b.push([1, 0, 0]);
const p: Pt = { x: 1, y: 2 };
console.log(b.v[0], b.v[1], b.v[2], len(p), JSON.stringify(p));
`;
/** Uses the types, and no value of the file. */
const ONLY = `const p: Pt = { x: 1, y: 2 };\nconst v: Vec3 = [1, 2, 3];\nconsole.log(p.x + p.y, v[2], JSON.stringify(p));\n`;
const VALUE = `export const q = 1;\n`;

const row = (id: string, main: string, files: Record<string, string> = {}, paths: Record<string, string[]> = PATH): Row => ({
  id, nodeTypes: false, files: { "api.d.ts": BLOCK, "math.ts": MATH, "tsconfig.json": tsconfig(paths), "main.ts": main, ...files },
});

const OTHER = `declare module "@x/other" { export interface Q { a: number } }\n`;
const USES_OTHER = `import type { Q } from "@x/other";\nconst q: Q = { a: 7 };\nconsole.log(q.a);\n`;

const LINK_M = { "node_modules/m": "../packages/m" };
const IN_M = { "@x/math": ["./packages/m/math.ts"] };

const FIXED: Row[] = [
  row("TP-01 a path to a .ts file", TYPES + USE),
  row("TP-02 the file has a type of that name and another shape", `${REF}import type { Vec3 } from "@x/math";
import { make, type Vec3 as Rec } from "./math.ts";
const t: Vec3 = [1, 2, 3];
const r: Rec = make(4);
console.log(t[1], r.y, JSON.stringify(t), JSON.stringify(r));
`, { "math.ts": `export interface Vec3 { x: number; y: number; z: number }\nexport const make = (n: number): Vec3 => ({ x: n, y: n, z: n });\n` }),
  row("TP-03 the file's value has another type than the block's", `${TYPES}import { len } from "./math.ts";\nconst p: Pt = { x: 1, y: 2 };\nconsole.log(len(p), typeof len(p));\n`, {
    "math.ts": `export const len = (p: { x: number }): string => "len " + p.x;\n`,
  }),
  row("TP-04 a dynamic value whose member is of another type", `${TYPES}const p: Pt = JSON.parse('{"x":"q","y":2}');\nconsole.log(p.x, p.y);\n`),
  row("TP-05 a dynamic value of the type", `${TYPES}const p: Pt = JSON.parse('{"x":3,"y":2}');\nconsole.log(p.x + p.y);\n`),
  row("TP-06 two targets, the first missing", TYPES + USE, {}, { "@x/math": ["./nope.ts", "./math.ts"] }),
  row("TP-07 a pattern", TYPES + USE, {}, { "@x/*": ["./*.ts"] }),
  row("TP-08 a target without an extension", TYPES + USE, {}, { "@x/math": ["./math"] }),
  row("TP-09 a .mts target", TYPES + USE.replace("math.ts", "math.mts"), { "math.mts": MATH }, { "@x/math": ["./math.mts"] }),
  // (A package whose exports are TypeScript source is program source, S130.)
  { ...row("TP-10 a workspace package of TypeScript source", `${TYPES}import { one } from "m";\n${ONLY}console.log(one);\n`, {
    "packages/m/package.json": `{"name":"m","type":"module","exports":"./index.ts"}`, "packages/m/index.ts": `export const one = 1;\n`, "packages/m/math.ts": VALUE,
  }, IN_M), links: LINK_M },
  row("TP-11 blocks in two files that lead to one", `/// <reference path="./more.d.ts" />\n${TYPES}${USE}`, { "more.d.ts": `declare module "@x/math" { export interface Pt { z?: number } }\n` }),
  row("TP-12 a further block in a .ts file", `${TYPES}declare module "@x/math" { interface Pt { z?: number } }\n${USE}`),
  row("TP-13 two such modules", `/// <reference path="./o.d.ts" />\n${TYPES}${USE}${USES_OTHER}`, { "o.d.ts": OTHER, "other.ts": VALUE }, { ...PATH, "@x/other": ["./other.ts"] }),
  row("TP-14 one such module and one without code", `/// <reference path="./o.d.ts" />\n${TYPES}${USE}${USES_OTHER}`, { "o.d.ts": OTHER }),
  row("TP-15 the types and a getter for a method", `${TYPES}${USE}interface Api { at(): Pt }\nconst api: Api = { get at() { return () => ({ x: 8, y: 9 }); } };\nconsole.log(api.at().y);\n`),
  row("TP-16 the types and a closed slot of the last step", `${TYPES}${USE}interface Reg { pick<T>(xs: T[], i: number): T }\nconst reg: Reg = { pick: (xs, i) => xs[i]! };\nconsole.log(reg.pick([1, 2], 1), reg.pick(["a", "b"], 0));\n`),
];

/** An ambient global of the block's type, written through globalThis: right
 * without the types, a stop (S115) with them. */
const GLOBAL = `declare var gp: import("@x/math").Pt;\n`;
const WRITE = `(globalThis as any).gp = { x: 1, w: 5 };\nconsole.log(gp.x, JSON.stringify(gp));\n`;
const globals = (id: string, main: string, more = ""): Row => row(id, `${REF}/// <reference path="./g.d.ts" />\n${main}${WRITE}`, { "g.d.ts": GLOBAL + more });
const FAMILY = `interface W { w: number }
interface S { w: number; s?: string }
const a: W = { w: 1 };
const list: S[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a, list[0]);
`;
const SLOT = `interface Reg { pick<T>(xs: T[], i: number): T }\nconst reg: Reg = { pick: (xs, i) => xs[i]! };\nconsole.log(reg.pick([1, 2], 1), reg.pick(["a", "b"], 0));\n`;
/** The lowerings each takes: none of the older ones is given up. A module that
 * can be linked to its file has its types with those of the own modules, so of
 * the rounds with "file" only those without the links are there
 * (lowering-rounds.ts). */
const KEPT: [Row, string[]][] = [
  [globals("TP-30 a program the first round builds", ""), ["none: built"]],
  [globals("TP-31 one that needs the types of another module", USES_OTHER, OTHER), ["none: refused", "own: built"]],
  [globals("TP-32 the same, and a call through an interface", `${USES_OTHER}interface Op { run(n: number): number }\nconst op: Op = { run: (n) => n + 1 };\nconst use = (o: Op): number => o.run(2);\nconsole.log(use(op));\n`, OTHER), ["none: refused", "own: built"]],
  [globals("TP-33 one that needs the getter lift", `interface Api { at(): number }\nlet n = 0;\nconst api: Api = { get at() { n++; return () => n; } };\nconsole.log(api.at(), n);\n`), ["none: refused", "field+getter: built"]],
  [globals("TP-34 one that needs the field lift", `interface P2 { x: number; y: number }\ninterface P3 { x: number; z: string }\nconst at = (p: number | P2 | P3): number => (typeof p === "number" ? p : p.x);\nconsole.log(at({ x: 1, y: 2 }), at({ x: 3, z: "z" }), at(5));\n`), ["none: refused", "field: built"]],
  [globals("TP-35 one that a closed slot builds", SLOT), ["none: refused", "field+getter: refused", "own+field+getter: refused", "field+getter+file: refused", "step, none: built"]],
  [globals("TP-36 one that a record family builds", FAMILY), ["none: refused", "field+getter: refused", "own+field+getter: refused", "field+getter+file: refused", "step, none: built"]],
  [globals("TP-37 another module's types and a closed slot", USES_OTHER + SLOT, OTHER), ["none: refused", "own: refused", "field+getter: refused", "own+field+getter: refused", "field+getter+file: refused", "own+field+getter+file: refused", "step, none: refused", "step, own: built"]],
];

const BUILT = { "packages/m/package.json": `{"name":"m","type":"module","exports":{"types":"./i.d.ts","default":"./i.js"}}`, "packages/m/i.js": VALUE, "packages/m/i.d.ts": `export interface One { a: number }\n`, "packages/m/math.ts": VALUE };
/** Node finds the file by tsconfig `paths` only through the project's loader
 * (S130). */
const WITH_LOADER = { NODE_OPTIONS: `--import ${new URL("../../../tests/real-apps-top10/harness/node-src-loader.mjs", import.meta.url).href}` };
/** Refused with the types alone (own-modules.ts "a file of the program"), as a
 * value could come in under the name or the file is a package's. The link to
 * the file gives an import the file's value (implemented-modules.ts). */
const LINKED: Row[] = [
  { ...row("TP-50 a value import", `${REF}import { len } from "@x/math";\n${TYPES.replace(REF, "")}${ONLY}console.log(len(p));\n`), env: WITH_LOADER },
  { ...row("TP-51 an import without `type`", `${REF}import { Pt, Vec3 } from "@x/math";\n${ONLY}`), env: WITH_LOADER },
  { ...row("TP-52 an import with `type` on each name", `${REF}import { type Pt, type Vec3 } from "@x/math";\n${ONLY}`), env: WITH_LOADER },
  row("TP-58 a path into node_modules", TYPES + ONLY, { "node_modules/y/i.ts": VALUE, "node_modules/y/package.json": `{"name":"y"}` }, { "@x/math": ["./node_modules/y/i.ts"] }),
  row("TP-62 blocks whose tsconfigs lead to two files", `/// <reference path="./sub/more.d.ts" />\n${TYPES}import { q } from "./sub/other.ts";\n${ONLY}console.log(q);\n`, {
    "sub/more.d.ts": `declare module "@x/math" { export interface Pt { z?: number } }\n`, "sub/tsconfig.json": tsconfig({ "@x/math": ["./other.ts"] }), "sub/other.ts": VALUE,
  }),
  { ...row("TP-72 a path into node_modules through a symlink", TYPES + ONLY, { "node_modules/y/math.ts": VALUE, "node_modules/y/package.json": `{"name":"y"}` }, { "@x/math": ["./ln/math.ts"] }), links: { ln: "node_modules/y" } },
];
/** Refused as before: a value could come in under the name, or it is not a
 * file of the program that the path names. */
const REFUSED: [Row, string][] = [
  [row("TP-53 import() of the name", `${TYPES}${ONLY}export const later = async () => (await import("@x/math")).len(p);\n`), "SC2011"],
  // That no value enters under the name rests on this refusal
  // (own-modules.ts): under the project's loader such an import() gives the
  // file. If it ever compiles, a module like this one is no longer the
  // program's own by its type-only imports alone.
  [row("TP-54 import() of a computed name", `${TYPES}${ONLY}const name = ["@x", "math"].join("/");\nconst m = await import(name);\nconsole.log(m.len(p));\n`), "SC2012 'import()'"],
  [row("TP-55 a path to a .d.ts", TYPES + ONLY, { "t/math.d.ts": `export declare const q: number;\n` }, { "@x/math": ["./t/math.d.ts"] }), "SC2011"],
  [row("TP-56 a path to a .js that the program runs", `${TYPES}import { q } from "./impl.js";\n${ONLY}console.log(q);\n`, { "impl.js": VALUE }, { "@x/math": ["./impl.js"] }), "SC2011 values of type 'Pt'"],
  [row("TP-57 two targets, a .js before the .ts", TYPES + ONLY, { "impl.js": VALUE }, { "@x/math": ["./impl.js", "./math.ts"] }), "SC2011"],
  [row("TP-59 an installed package of that name", TYPES + ONLY, { "node_modules/@x/math/package.json": `{"name":"@x/math","main":"i.js"}`, "node_modules/@x/math/i.js": `exports.q = 1;\n` }), "SC2011"],
  [{ ...row("TP-60 a path into a workspace package that Node runs as built", `${TYPES}import type { One } from "m";\n${ONLY}export const one: One = { a: 1 };\n`, BUILT, IN_M), links: LINK_M }, "SC2013 values from the 'm' package"],
  [row("TP-61 the program's own package, whose built file is missing", TYPES + ONLY, { "package.json": `{"name":"@x/math","type":"module","exports":"./dist/math.js"}`, "src/math.ts": VALUE }, {}), "SC2011"],
  [row("TP-71 two blocks, and only the folder of one has the entry", `/// <reference path="./sub/more.d.ts" />\n${TYPES}${ONLY}`, {
    "sub/more.d.ts": `declare module "@x/math" { export interface Pt { z?: number } }\n`, "sub/tsconfig.json": tsconfig({ "@x/math": ["./other.ts"] }), "sub/other.ts": VALUE,
  }, {}), "SC2011"],
  [row("TP-63 a block that a .d.ts with exports adds", `/// <reference path="./aug.d.ts" />\n${TYPES}${ONLY}`, { "aug.d.ts": `export {};\ndeclare module "@x/math" { interface Pt { z?: number } }\n` }), "SC2011"],
  [row("TP-64 only such a block: the types are the file's", `/// <reference path="./aug.d.ts" />\nimport type { Pt } from "@x/math";\nimport { mk } from "./math.ts";\nconst p: Pt = mk(3);\np.z = 4;\nconsole.log(p.x, p.z);\n`, {
    "math.ts": `export interface Pt { x: number; y: number }\nexport const mk = (x: number): Pt => ({ x, y: 1 });\n`, "aug.d.ts": `export {};\ndeclare module "@x/math" { interface Pt { z?: number } }\n`,
  }), "SC2011"],
  [row("TP-65 importers whose tsconfigs lead to two files", `${TYPES}import { o } from "./sub/b.ts";\nconsole.log(o.y);\n${ONLY}`, {
    "sub/tsconfig.json": tsconfig({ "@x/math": ["./other.ts"] }), "sub/other.ts": VALUE, "sub/b.ts": `import type { Pt } from "@x/math";\nexport const o: Pt = { x: 5, y: 6 };\n`,
  }), "SC1010"],
  [row("TP-66 a type that only the file has", `${REF}import type { OnlyFile } from "@x/math";\nconst t: OnlyFile = { a: 1 };\nconsole.log(t.a);\n`, { "math.ts": `export interface OnlyFile { a: number }\n` }), "OnlyFile"],
  // (No program has a .tsx module: the checker refuses each import of one.)
  [row("TP-69 a path to a .tsx", TYPES + ONLY, { "view.tsx": VALUE }, { "@x/math": ["./view.tsx"] }), "SC2011"],
  [row("TP-70 a path that only the block's folder has, to a file no import leads to", `/// <reference path="./sub/api.d.ts" />\nimport type { Pt, Vec3 } from "@x/math";\n${ONLY}`, {
    "api.d.ts": "", "sub/api.d.ts": BLOCK, "sub/tsconfig.json": tsconfig({ "@x/math": ["./impl.ts"] }), "sub/impl.ts": VALUE,
  }, {}), "SC2011"],
  [globals("TP-67 a slot that returns the type from a dynamic value", `interface S { mk(): import("@x/math").Pt }\nconst s: S = { mk: () => JSON.parse('{"x":4,"y":1}') };\nconsole.log(s.mk().x);\n`), "SEMANTICS.md S115"],
];

/** app/ and lib/, each with a tsconfig of its own that leads the name to the
 * file given or has no `paths`; the block is in app/. */
const layers = (id: string, app: string | null, lib: string | null, files: Record<string, string> = {}, uses = ""): Row => {
  const own = (to: string | null): string => tsconfig(to === null ? undefined : { "@x/math": [to] });
  return {
    id, nodeTypes: false, noTsconfig: true,
    files: {
      "package.json": `{"type":"module"}`, "app/api.d.ts": BLOCK, "app/tsconfig.json": own(app), "lib/tsconfig.json": own(lib),
      "lib/math.ts": MATH.replace("./api.d.ts", "../app/api.d.ts"),
      "app/main.ts": TYPES + USE.replace("./math.ts", "../lib/math.ts") + uses, ...files,
    },
  };
};
const PLAIN = { "lib/math.ts": `export const vec3 = { add: (a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] => [a[0] + b[0], a[1] + b[1], a[2] + b[2]] };\nexport const len = (p: { x: number; y: number }): number => p.x + p.y;\n` };
const LAYERS_BUILT: Row[] = [
  layers("TP-80 two tsconfigs that lead to one file", "../lib/math.ts", "./math.ts"),
  layers("TP-81 one of the two has the entry, and only its folder imports the name", "../lib/math.ts", null, PLAIN),
  // The importer without the entry asks for types only, and the name leads
  // nowhere from it: it takes no part (dev-graph.ts, S130).
  layers("TP-82 only the importing folder has the entry", "../lib/math.ts", null),
  layers("TP-83 the same, and values of the type go both ways", "../lib/math.ts", null, {
    "lib/shift.ts": `/// <reference path="../app/api.d.ts" />\nimport type { Pt } from "@x/math";\nexport const origin: Pt = { x: 10, y: 20 };\nexport const shift = (p: Pt): Pt => ({ x: p.x + origin.x, y: p.y });\n`,
  }, `import { shift, origin } from "../lib/shift.ts";\norigin.x = p.x;\nconsole.log(len(shift(p)));\n`),
  layers("TP-84 only the folder of the file has the entry", null, "./math.ts"),
];
/** Importers whose tsconfigs lead the name to two files: refused before any
 * lowering, type-only imports too (dev-graph.ts, S130). So a block's types are
 * never taken where one importer means another module. */
const LAYERS_REFUSED: Row[] = [
  layers("TP-85 the entries lead to two files", "./own.ts", "./math.ts", { "app/own.ts": VALUE }),
];

for (const backend of LANES) {
  describe(`a declare module block for a file of the program (${backend})`, () => {
    for (const r of FIXED) test(`fixed: ${r.id}`, () => checkRow(scratch, r, backend), 120_000);
    for (const [r, seen] of KEPT) {
      test(`kept: ${r.id}`, async () => {
        await checkRow(scratch, r, backend);
        expect(lowered.seen).toEqual(seen);
      }, 120_000);
    }
    for (const [r, code] of REFUSED) test(`refused: ${r.id}`, () => checkRefuses(scratch, r, code, undefined, backend), 120_000);
    for (const r of LINKED) test(`linked: ${r.id}`, () => checkRow(scratch, r, backend), 120_000);
    for (const r of LAYERS_BUILT) test(`fixed: ${r.id}`, () => checkRow(scratch, r, backend), 120_000);
    for (const r of LAYERS_REFUSED) test(`refused: ${r.id}`, () => checkRefuses(scratch, r, "its importers resolve it to different modules", "SC2011", backend), 120_000);
    // As the same type outside a block is: no engine is what it lacks.
    test("refused: TP-68 an overloaded function type of the block", () => checkRefuses(scratch, row("TP-68", `${REF}import type { Over } from "@x/math";\nconst f = (o: Over): number => o(1);\nconsole.log(typeof f);\nexport const o: Over = JSON.parse("null");\n`, {
      "api.d.ts": `declare module "@x/math" { export interface Over { (a: number): number; (a: string): string } }\n`, "math.ts": VALUE,
    }), "SC2007", "SC2011", backend), 120_000);
    test("kept: TP-38 with --dynamic the types are the engine's", async () => {
      await check({ id: "TP-38", files: { "api.d.ts": BLOCK, "math.ts": VALUE }, tsconfig: tsconfig(PATH), src: TYPES + ONLY, dynamic: true }, backend);
      expect(lowered.seen.filter((s) => s.includes("file"))).toEqual([]);
    }, 120_000);
    test("TP-20 the module without the other types fails after the lowering: the round with them is next", async () => {
      lowered.breaks = ["field+getter+file"];
      // (A .cts file has no link, so its module needs the rounds with "file".)
      await checkRow(scratch, row("TP-20", `/// <reference path="./o.d.ts" />\n${TYPES}${ONLY}const never = (q: import("@x/other").Q): number => q.a;\n`, { "o.d.ts": OTHER, "math.cts": `const q = 1;\n` }, { "@x/math": ["./math.cts"] }), backend);
      expect(lowered.seen).toEqual(["none: refused", "own: refused", "field+getter+file: built, fails later", "own+field+getter+file: built"]);
    }, 120_000);
  });
}

/** Writes `files` and builds `main.ts` there. */
async function build(id: string, files: Record<string, string>, library?: { profilePath: string }): Promise<Awaited<ReturnType<typeof compile>>> {
  const dir = join(scratch, id);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return compile(join(dir, "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", ...(library ? { library: { profilePath: join(dir, library.profilePath) } } : {}) });
}

test("a library with a profile", async () => {
  const profile = { profile_format: 2, emission: "wasm", exports: { run: { params: [["n", "f64"]], result: "f64" } }, imports: { pw: { log: { params: [["msg", "string"]] }, report: { params: [["code", "u32"], ["text", "string"]] } } }, report: { module: "pw", name: "report" } };
  const res = await build("library", {
    "api.d.ts": BLOCK, "math.ts": MATH, "tsconfig.json": tsconfig(PATH), "profile.json": JSON.stringify(profile),
    "pw.d.ts": `declare module "pw" { export function log(msg: string): void; export function report(code: number, text: string): void }\n`,
    "main.ts": `/// <reference path="./pw.d.ts" />\n${TYPES}import { vec3, len } from "./math.ts";\nexport function run(n: number): number {\n  const v: Vec3 = vec3.add([n, 1, 2], [1, 1, 1]);\n  const p: Pt = { x: v[0], y: v[2] };\n  return len(p);\n}\n`,
  }, { profilePath: "profile.json" });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  const module = new WebAssembly.Module(readFileSync(res.binaryPath));
  const none = Object.fromEntries(WebAssembly.Module.imports(module).map((i) => [i.name, () => 0]));
  const { exports } = new WebAssembly.Instance(module, Object.fromEntries(WebAssembly.Module.imports(module).map((i) => [i.module, none])));
  (exports["_initialize"] as (() => void) | undefined)?.();
  expect((exports["run"] as (n: number) => number)(4)).toBe(8);
}, 120_000);

describe("a program without such a path has none of the two rounds", () => {
  const files = (paths?: Record<string, string[]>): Record<string, string> => ({ "api.d.ts": BLOCK, "math.ts": VALUE, "tsconfig.json": tsconfig(paths), "main.ts": `${TYPES}import { b } from "./no.ts";\n${ONLY}console.log(b);\n`, "no.ts": `interface Over { (a: number): number; (a: string): string }\nexport const b: Over = JSON.parse("null");\n` });
  const older = ["field", "own", "own+field", "field+getter", "own+field+getter"];
  test("not after rounds that threw either", async () => {
    lowered.throws = older;
    await build("no-path", files()).catch(() => null);
    expect(lowered.seen.filter((s) => s.includes("file"))).toEqual([]);
    expect(lowered.seen).toContain("own+field+getter: stopped");
  }, 120_000);
  test("one with such a path has them there", async () => {
    lowered.throws = older;
    await build("path", files(PATH)).catch(() => null);
    expect(lowered.seen).toContain("field+getter+file: refused");
  }, 120_000);
});
