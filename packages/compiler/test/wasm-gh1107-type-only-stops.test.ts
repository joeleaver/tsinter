/* GH #1107: the run-time stops of programs that build only with the types of
 * a `declare module` block whose tsconfig path leads to a file of the program
 * (wasm-gh1107-type-only-paths.test.ts). THE RULE: such a program stops only
 * where its twin stops the same way, the same program with the same types in
 * an ordinary .d.ts. So each row builds both at one path and asks for one
 * module, byte for byte, and one output and stop.
 * The kinds of stop are those the PR names; the twins were also run on
 * develop (4bb3eccb9), with the output and the text given here. A program
 * marked `direct` is the version of the one above it that develop builds. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { nativeRun, scratchDir } from "./top10-paperclip-rows.js";
import { runWasmToTrap } from "./wasm-host.js";

const scratch = scratchDir("gh1107-stops");
const LANES = ["wasm", "wasm-native"] as const;

const TYPES = `export type Vec3 = readonly [x: number, y: number, z: number];
export interface Pt { x: number; y: number }
export interface Box { x: number; held: null | { w: number } }
export interface Held { w: number }
export class Vec { constructor(x: number, y: number); x: number; y: number }
`;
const MATH = `export class Vec { x: number; y: number; constructor(x: number, y: number) { this.x = x; this.y = y; } }\n`;

interface Stop {
  id: string;
  /** The program; it names the types' module "@x/math". */
  main: string;
  /** Declarations of globals. */
  globals?: string;
  /** What it prints before it stops. */
  before: string;
  /** What Node prints after that. */
  after: string;
  stop: string;
}

const cannotStore = (slot: string): string => `Cannot store object into a '${slot}' slot (it takes only a value shared from a typed '${slot}') (SEMANTICS.md S115)`;
const PT = "declare var gp: import(\"@x/math\").Pt;\n";
const HELD = "declare var sk: import(\"@x/math\").Held;\n";
/** An untyped object with a member the type lacks goes into a global of it. */
const WRITE = `(globalThis as any).gp = { x: 1, w: 5 };\nconsole.log(gp.x, JSON.stringify(gp));\n`;
const WRITTEN = `1 {"x":1,"w":5}\n`;
const MAKE = `function gp0(): any { return { x: 4, y: 1 }; }\n`;
const INTO_GLOBAL: Stop[] = [
  { id: "TS-01 a closed slot that takes the type", globals: PT, before: "4 2\n", after: WRITTEN, stop: cannotStore("{ x: number; y: number }"),
    main: `interface S { f(p: import("@x/math").Pt): number; pick<T>(xs: T[], i: number): T }\nconst s: S = { f: (p) => p.x, pick: (xs, i) => xs[i]! };\nconsole.log(s.f(gp0()), s.pick([1, 2], 1));\n${MAKE}${WRITE}` },
  { id: "TS-02 the same, direct", globals: PT, before: "4 2\n", after: WRITTEN, stop: cannotStore("{ x: number; y: number }"),
    main: `const f = (p: import("@x/math").Pt): number => p.x;\nconst pick = <T>(xs: T[], i: number): T => xs[i]!;\nconsole.log(f(gp0()), pick([1, 2], 1));\n${MAKE}${WRITE}` },
  { id: "TS-03 a generic slot at the type", globals: PT, before: "4\n", after: WRITTEN, stop: cannotStore("{ x: number; y: number }"),
    main: `interface S { pick<T>(xs: T[], i: number): T }\nconst s: S = { pick: (xs, i) => xs[i]! };\nconst xs: import("@x/math").Pt[] = [JSON.parse('{"x":4,"y":1}')];\nconsole.log(s.pick(xs, 0).x);\n${WRITE}` },
  { id: "TS-04 the same, direct", globals: PT, before: "4\n", after: WRITTEN, stop: cannotStore("{ x: number; y: number }"),
    main: `const pick = <T>(xs: T[], i: number): T => xs[i]!;\nconst xs: import("@x/math").Pt[] = [JSON.parse('{"x":4,"y":1}')];\nconsole.log(pick(xs, 0).x);\n${WRITE}` },
  { id: "TS-05 an optional member of the type", globals: PT, before: "1 true\n", after: WRITTEN, stop: cannotStore("{ x: number; y: number }"),
    main: `interface R1 { n: number; at?: import("@x/math").Pt }\ninterface R2 { n: number }\nconst r: R2 = { n: 1 };\nconst q: R1 = r;\nconsole.log(q.n, q.at === undefined);\n${WRITE}` },
  { id: "TS-06 a call through an interface that takes the type", globals: `declare var gp: import("@x/math").Box;\n`, before: "7\n", after: `1\n1 {"x":1,"held":null,"w":5}\n`, stop: cannotStore("{ x: number; held: null | { w: number } }"),
    main: `console.log(7);\n(globalThis as any).gp = { x: 1, held: null, w: 5 };\ninterface Op { run(b: import("@x/math").Box): number }\nconst op: Op = { run: (b) => b.x };\nconsole.log(op.run(gp));\nconsole.log(gp.x, JSON.stringify(gp));\n` },
  // The slot in the text is the wide type's: with the narrowing, the two types
  // are one record family. Develop, which has none, refuses this one (S125).
  { id: "TS-07 a narrowed object compared with the global", globals: HELD, before: "", after: "false 1\n", stop: cannotStore("{ w: number; s?: string }"),
    main: `interface S { w: number; s?: string }\ninterface W { w: number }\nconst a: S = { w: 1, s: "q" };\nconst w: W = a;\n(globalThis as any).sk = { x: 1, held: null, w: 5 };\nconsole.log(sk === w, a.w);\nexport {};\n` },
  { id: "TS-08 the same, direct: without the narrowing", globals: HELD, before: "", after: "false 1\n", stop: cannotStore("{ w: number }"),
    main: `interface W { w: number }\nconst w: W = { w: 1 };\n(globalThis as any).sk = { x: 1, held: null, w: 5 };\nconsole.log(sk === w, w.w);\nexport {};\n` },
];

/** Two further kinds, with no untyped value in the program. */
const WIDER_PARAMETER: Stop[] = [ // #1055
  { id: "TS-10 a wider parameter where the slot takes the tuple", before: "a\n", after: "3\n",
    stop: "a '(number[]) => number' function invoked through a '([number, number, number]) => number' slot (the parameter types cannot convert",
    main: `interface S { f(p: import("@x/math").Vec3): number }\nconst s: S = { f: (p: readonly number[]) => p.length };\nconsole.log("a");\nconsole.log(s.f([1, 2, 3]));\n` },
  { id: "TS-11 a parameter with fewer members than the type", before: "a\n", after: "3\n",
    stop: "a '({ x: number }) => number' function invoked through a '({ x: number; y: number }) => number' slot (the parameter types cannot convert",
    main: `interface S { f(p: import("@x/math").Pt): number }\nconst s: S = { f: (p: { x: number }) => p.x };\nconsole.log("a");\nconsole.log(s.f({ x: 3, y: 4 }));\n` },
];
const PRINTED_CLASS: Stop[] = [ // S115 (v)
  { id: "TS-12 an instance of the block's class printed", before: "3\n", after: "Vec { x: 3, y: 4 }\n",
    stop: "printing a 'Vec' instance shared with dynamic code is not supported yet (SEMANTICS.md S115)",
    main: `import { Vec } from "./math.ts";\nconst v: import("@x/math").Vec = new Vec(3, 4);\nconsole.log(v.x);\nconsole.log(v);\n` },
];

const strict = (paths?: Record<string, string[]>): string => JSON.stringify({ compilerOptions: { strict: true, ...(paths ? { paths } : {}) } });
const REFS = `/// <reference path="./api.d.ts" />\n/// <reference path="./g.d.ts" />\n`;
/** The program with the block, and its twin. */
const versions = (s: Stop): Record<string, string>[] => {
  const files = { "math.ts": MATH, "g.d.ts": s.globals ?? "", "main.ts": REFS + s.main };
  const plain = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replaceAll(`"@x/math"`, `"./types"`)]));
  return [
    { ...files, "tsconfig.json": strict({ "@x/math": ["./math.ts"] }), "api.d.ts": `declare module "@x/math" {\n${TYPES}}\n` },
    { ...plain, "tsconfig.json": strict(), "api.d.ts": "", "types.d.ts": TYPES },
  ];
};

for (const backend of LANES) {
  describe(`a stop is the twin's too (${backend})`, () => {
    for (const s of [...INTO_GLOBAL, ...WIDER_PARAMETER, ...PRINTED_CLASS]) {
      test(s.id, async () => {
        const modules: Buffer[] = [], ends: { stdout: string; stderr: string }[] = [];
        for (const files of versions(s)) {
          // (One path: a module holds the names of its source files.)
          const dir = join(scratch, `${s.id.split(" ")[0]}-${backend}`);
          rmSync(dir, { recursive: true, force: true });
          mkdirSync(dir);
          for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
          const entry = join(dir, "main.ts");
          const node = spawnSync(process.execPath, [entry], { encoding: "utf8" });
          expect({ stdout: node.stdout, status: node.status }).toEqual({ stdout: s.before + s.after, status: 0 });
          const res = await compile(entry, { outPath: join(dir, "program"), outDir: dir, backend });
          if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
          modules.push(readFileSync(res.binaryPath));
          const got = backend === "wasm" ? { ...(await runWasmToTrap(res.binaryPath)), exitCode: 1 } : await nativeRun(res.binaryPath, []);
          expect(got.exitCode).toBe(1);
          ends.push({ stdout: String(got.stdout), stderr: String(got.stderr) });
        }
        expect(ends[0]!.stdout).toBe(s.before);
        expect(ends[0]!.stderr).toContain(`tsinter: unsupported: ${s.stop}`);
        expect(ends[1]).toEqual(ends[0]);
        expect(modules[1]!.equals(modules[0]!)).toBe(true);
      }, 120_000);
    }
  });
}
