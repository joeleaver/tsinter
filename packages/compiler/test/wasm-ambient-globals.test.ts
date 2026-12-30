/* Ambient globals (ambient-globals.ts): the rows Node cannot oracle.
 *
 * The differential corpus (2990–2993) pins every use that lowers: reads,
 * calls, member chains and writes (compound, element, delete included)
 * through the global object, the
 * ReferenceError of a name nothing set, caught and uncaught. What lives
 * here is the out-of-tier side, both ways:
 *
 *   - a use whose declared type has no checked crossing from a dynamic
 *     value (here, an interface a local .d.ts declares, used as a whole
 *     value) keeps the never-defined lowering: while nothing set the name
 *     it throws Node's catchable ReferenceError, and once the global
 *     object defines it the use stops by name (a runtime fence, SC1090,
 *     SEMANTICS.md S122) instead of throwing what Node would not;
 *   - a whole value that would be a copy of a heap value the global
 *     object still holds (a record, S115) does the same;
 *   - a call's array result that is no view of exactly the declared type
 *     (a 'number[]' behind a tuple declaration, another element type, an
 *     array dynamic code built) stops by name (GH #713; corpus 3268 pins
 *     the results that come back as themselves), and only the call's own
 *     callee hands its view: a builtin callee's compiled callbacks hand it
 *     copies it may write anything into;
 *   - the names the global object inherits from Object.prototype refuse
 *     at build time, on every path (a use with no checked crossing too:
 *     its defined-test sees own properties only);
 *   - a namespace import's read of an ambient-only export (`ns.ek`, where
 *     a.ts has `export declare const ek`) refuses by name: Node's namespace
 *     has no such member. So does one through `export * as ns`, however
 *     it is reached. (A named import of one is Node's link-time
 *     SyntaxError, pinned by corpus 2994–2996 and, with its text, by
 *     wasm-stripped-startup.test.ts.)
 *
 * The runtime rows run on wasm (this package's host) and wasm-native
 * (whose runner follows a fence with its trap text, S117 (d)). */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { checkRow, type Row } from "./top10-paperclip-rows.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-ambient-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const GLOBALS_DTS = `interface PwApi {
  count: number;
}
declare const pw: PwApi;
`;

/** Writes a row's files (globals.d.ts and any `extra` modules beside
 * main.ts) and returns main.ts. */
function writeRow(id: string, main: string, dts = GLOBALS_DTS, extra: Record<string, string> = {}): string {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "globals.d.ts"), dts);
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(dir, name), text);
  const file = join(dir, "main.ts");
  writeFileSync(file, `/// <reference path="./globals.d.ts" />\n${main}`);
  return file;
}

type Lane = "wasm" | "wasm-native";
interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

async function runOn(lane: Lane, file: string, traps: boolean): Promise<Out> {
  const dir = join(file, "..", `out-${lane}`);
  const res = await compile(file, { outPath: join(dir, lane === "wasm" ? "program.wasm" : "program"), outDir: dir, backend: lane });
  if (!res.ok) throw new Error(`refused on ${lane}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const strip = (s: string): string => s.split(file).join("<ROW>");
  if (lane === "wasm") {
    const r = traps ? await runWasmToTrap(res.binaryPath) : await runWasm(res.binaryPath);
    return { stdout: r.stdout, stderr: strip(r.stderr), exitCode: traps ? 1 : r.exitCode };
  }
  try {
    const p = run(res.binaryPath, [], { encoding: "utf8" });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: strip(r.stderr), exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: strip(err.stderr), exitCode: err.code };
  }
}

/* A record-typed use takes only the program's own view (SEMANTICS.md S115,
 * ambient-global note): a value dynamic code built stops at S115's fence. */
const SHARED_FENCE = (t: string): string =>
  `tsinter: unsupported: Cannot store object into a '${t}' slot (it takes only a value shared from a typed '${t}') (SEMANTICS.md S115) [SC1090]\n`;

interface RunRow {
  id: string;
  src: string;
  expect: Out;
}

// main.ts line numbers count the `/// <reference>` line writeRow adds.
const RUN_ROWS: RunRow[] = [
  {
    // Defined by a value the program did not share as a 'PwApi': the
    // whole-value use stops by name (no copy is taken).
    id: "defined-fence",
    src: `(globalThis as unknown as Record<string, unknown>).pw = { count: 1 };
console.log("before", pw.count);
try {
  const p: PwApi = pw;
  console.log("after", p.count);
} catch (e) {
  console.log("caught", (e as Error).message);
}
`,
    expect: { stdout: "before 1\n", stderr: SHARED_FENCE("{ count: number }"), exitCode: 1 },
  },
  {
    // Never defined: the same use throws Node's ReferenceError, which the
    // program catches (Node prints exactly this).
    id: "undefined-throws",
    src: `try {
  const p: PwApi = pw;
  console.log("after", p.count);
} catch (e) {
  console.log("caught", (e as Error).name, (e as Error).message);
}
console.log("end", typeof pw);
`,
    expect: { stdout: "caught ReferenceError pw is not defined\nend undefined\n", stderr: "", exitCode: 0 },
  },
  {
    // A record-typed whole value is taken only as the program's own view
    // (S115): a copy of the object the global object still holds is never
    // taken, so this one stops by name; its members (a primitive leaf)
    // still read live.
    id: "record-defined-fence",
    src: `declare const cfg: { x: number };
(globalThis as unknown as Record<string, unknown>).cfg = { x: 4 };
console.log("member", cfg.x);
const c = cfg;
console.log("after", c.x);
`,
    expect: { stdout: "member 4\n", stderr: SHARED_FENCE("{ x: number }"), exitCode: 1 },
  },
  {
    // Not a corpus row because the corpus runs as ES modules: here, with no
    // package.json "type", the file is a sloppy CommonJS script (Node
    // prints exactly this), and a plain assignment to a name nothing set
    // creates the global.
    id: "sloppy-assignment-creates",
    src: `declare let fresh: number;
console.log(typeof fresh);
fresh = 3;
console.log(fresh, (globalThis as unknown as Record<string, unknown>).fresh);
`,
    expect: { stdout: "undefined\n3 3\n", stderr: "", exitCode: 0 },
  },
  // GH #713: a call's array result comes back as the program's own array
  // (corpus 3268); one that is not a view of exactly the declared type
  // stops by name, never a copy.
  {
    // A 'number[]' array behind a tuple declaration (GH #727, Playweft's
    // pw_getVec3): the tuple is that array (SEMANTICS.md S164).
    id: "tuple-declared-array-returned",
    src: `declare function vec(): [number, number, number];
(globalThis as any).vec = (): number[] => [1, 2, 3];
console.log("before");
const v = vec();
v[0] = 9;
console.log("after", v[0], v.length);
`,
    expect: { stdout: "before\nafter 9 3\n", stderr: "", exitCode: 0 },
  },
  {
    // The wrong element type.
    id: "wrong-element-type",
    src: `declare function nums(): number[];
(globalThis as any).nums = (): string[] => ["a"];
console.log("before");
const v = nums();
console.log("after", v[0]);
`,
    expect: { stdout: "before\n", stderr: SHARED_FENCE("number[]"), exitCode: 1 },
  },
  {
    // An array dynamic code built (an 'any' result) is no typed array.
    id: "dynamic-array-returned",
    src: `declare function nums(): number[];
(globalThis as any).nums = (): any => [1, 2];
console.log("before");
const v = nums();
console.log("after", v[0]);
`,
    expect: { stdout: "before\n", stderr: SHARED_FENCE("number[]"), exitCode: 1 },
  },
  // GH #713 review: the view goes only to the function the call targets.
  // A builtin callee's compiled callbacks answer the builtin the copy any
  // dynamic caller gets, which it may write anything into; the builtin's
  // own array result is no view and stops at the fence, as on develop.
  {
    // The accumulator the builtin hands back is the callback's copy: a
    // string pushed into it is a plain write, not S115's.
    id: "builtin-callee-reduce",
    src: `declare const arrObj: { reduce(f: (acc: any, x: number) => number[] | undefined, init: number): number[] | undefined };
const cb = (acc: any, x: number): number[] | undefined => {
  if (Array.isArray(acc)) acc.push("s");
  return x === 1 ? [x] : undefined;
};
(globalThis as any).arrObj = JSON.parse("[1,2]");
console.log("red", JSON.stringify(arrObj.reduce(cb, 0)));
`,
    expect: { stdout: "red undefined\n", stderr: "", exitCode: 0 },
  },
  {
    id: "builtin-callee-reduce-right",
    src: `declare const arrObj: { reduceRight(f: (acc: any, x: number) => number[], init: number): number[] };
const cb = (acc: any, x: number): number[] => {
  if (Array.isArray(acc)) acc.push("r");
  console.log("acc", JSON.stringify(acc));
  return [x];
};
(globalThis as any).arrObj = JSON.parse("[1,2]");
console.log("right", JSON.stringify(arrObj.reduceRight(cb, 0)));
`,
    expect: { stdout: 'acc 0\nacc [2,"r"]\n', stderr: SHARED_FENCE("number[]"), exitCode: 1 },
  },
  {
    // A '.map' callback, and a compiled function it calls through 'any'.
    id: "builtin-callee-map",
    src: `declare const arrObj: { map(f: (x: number) => number[]): number[][] };
const G = globalThis as any;
G.pair = (a: number): number[] => [a];
G.arrObj = JSON.parse("[1,2]");
const cb = (x: number): number[] => {
  const p: any = G.pair(x);
  p.push("m");
  console.log("cb", JSON.stringify(p));
  return [x];
};
console.log("after", arrObj.map(cb).length);
`,
    expect: { stdout: 'cb [1,"m"]\ncb [2,"m"]\n', stderr: SHARED_FENCE("number[][]"), exitCode: 1 },
  },
  {
    // A sort comparator, and a compiled function it calls through 'any'.
    id: "builtin-callee-sort-comparator",
    src: `declare const sorter: { sort(f: (a: number, b: number) => number): number[] };
const G = globalThis as any;
G.pair = (a: number): number[] => [a];
G.sorter = JSON.parse("[1,3]");
const cmp = (a: number, b: number): number => {
  const p: any = G.pair(a);
  p.push("c");
  console.log("cmp", JSON.stringify(p));
  return b - a;
};
console.log("after", sorter.sort(cmp).length);
`,
    expect: { stdout: 'cmp [3,"c"]\n', stderr: SHARED_FENCE("number[]"), exitCode: 1 },
  },
  // GH #633 × #713: a typed result handing on a literal (a conditional,
  // `&&`, `||`) crosses whole, as the program's own view, so the call
  // through the declaration takes back either operand by reference, and a
  // caller through 'any' sees the same object, its keys in their order
  // (not Node-oracled by the corpus: no ambient declaration runs there).
  {
    id: "typed-result-record-array-conditional",
    src: `type R = { a: number; b: number };
declare function pickR(b: boolean): R[];
const G = globalThis as any;
const keepR: R[] = [{ a: 0, b: 0 }];
G.pickR = (b: boolean): R[] => (b ? keepR : [{ a: 1, b: 2 }]);
const r1 = pickR(true);
r1.push({ a: 9, b: 9 });
const r2 = pickR(false);
r2.push({ a: 3, b: 3 });
console.log(r1 === keepR, keepR.length, JSON.stringify(r2), JSON.stringify(G.pickR(false)));
`,
    expect: { stdout: 'true 2 [{"a":1,"b":2},{"a":3,"b":3}] [{"a":1,"b":2}]\n', stderr: "", exitCode: 0 },
  },
  {
    id: "typed-result-record-array-and-or",
    src: `type R = { a: number; b: number };
declare function orR(b: boolean): R[];
const G = globalThis as any;
const keepR: R[] = [{ a: 0, b: 0 }];
G.orR = (b: boolean): R[] => (b && keepR) || [{ a: 3, b: 4 }];
const r1 = orR(true);
r1.push({ a: 9, b: 9 });
console.log(r1 === keepR, keepR.length, JSON.stringify(orR(false)), JSON.stringify(G.orR(false)));
`,
    expect: { stdout: 'true 2 [{"a":3,"b":4}] [{"a":3,"b":4}]\n', stderr: "", exitCode: 0 },
  },
  {
    // A spread over a record built in another order than its type: Node's
    // order through either caller, and the copy is its own object.
    id: "typed-result-spread-conditional",
    src: `type R = { a: number; b: number };
declare function spR(b: boolean): R[];
declare function spO(b: boolean): R;
const G = globalThis as any;
const keepR: R[] = [{ a: 0, b: 0 }];
const keepO: R = { a: 5, b: 5 };
const src: R = { b: 7, a: 8 };
G.spR = (b: boolean): R[] => (b ? keepR : [{ ...src }]);
G.spO = (b: boolean): R => (b ? keepO : { ...src });
const r1 = spR(true);
r1.push({ a: 9, b: 9 });
const s = spR(false);
src.a = 1;
console.log(r1 === keepR, keepR.length, JSON.stringify(s), Object.keys(s[0]!).join(), JSON.stringify(G.spR(false)));
console.log(spO(true) === keepO, JSON.stringify(spO(false)), JSON.stringify(G.spO(false)));
`,
    expect: {
      stdout: 'true 2 [{"b":7,"a":8}] b,a [{"b":7,"a":1}]\ntrue {"b":7,"a":1} {"b":7,"a":1}\n',
      stderr: "",
      exitCode: 0,
    },
  },
];

for (const lane of ["wasm", "wasm-native"] as const) {
  describe(`ambient globals: a use with no checked crossing (${lane})`, () => {
    test.for(RUN_ROWS.map((r) => [r.id, r] as const))("%s", async ([id, row]) => {
      const file = writeRow(`${id}-${lane}`, row.src);
      // a fence's line is its whole report on both lanes (GH #585)
      expect(await runOn(lane, file, row.expect.exitCode === 1)).toEqual(row.expect);
    }, 600_000);
  });
}

interface RefuseRow {
  id: string;
  src: string;
  dts?: string;
  /** other modules beside main.ts, by file name */
  extra?: Record<string, string>;
  /** the refusal's message, up to " is not supported yet" */
  message: string;
}

const PROTO = (name: string): string =>
  `the ambient global '${name}' (the global object inherits Object.prototype's '${name}', whose lookup is not modeled)`;

const REFUSE_ROWS: RefuseRow[] = [
  { id: "object-prototype-call", src: "console.log(valueOf());\n", dts: "declare function valueOf(): number;\n", message: PROTO("valueOf") },
  { id: "object-prototype-read", src: "console.log(toString);\n", dts: "declare const toString: string;\n", message: PROTO("toString") },
  {
    // A use with no checked crossing (an interface value) takes the
    // never-defined lowering; Node reads Object.prototype's valueOf there.
    id: "object-prototype-unclaimed",
    src: "const q = valueOf;\nconsole.log(typeof q);\n",
    dts: "interface V {\n  a: number;\n}\ndeclare const valueOf: V;\n",
    message: PROTO("valueOf"),
  },
  {
    id: "namespace-read-of-ambient-only-export",
    src: 'import * as a from "./a.ts";\nconsole.log(a.ok, a.ek);\n',
    extra: { "a.ts": "export declare const ek: number;\nexport const ok = 1;\n" },
    message:
      "reading 'ek' through the namespace of './a.ts', whose every declaration of it is erased by type stripping " +
      "(the module does not export it, so Node reads undefined)",
  },
  // The same read through `export * as ns` (corpus 3006 pins the live
  // members): imported by name, through a namespace import of the
  // re-exporter, and re-exported again.
  ...(
    [
      ["export-star-as-named-import", 'import { ns } from "./mid.ts";\nconsole.log(ns.ok, ns.ek);\n'],
      ["export-star-as-through-namespace", 'import * as m from "./mid.ts";\nconsole.log(m.ns.ok, m.ns.ek);\n'],
      ["export-star-as-reexported", 'import { ns } from "./outer.ts";\nconsole.log(ns.ok, ns.ek);\n'],
    ] as const
  ).map(([id, src]) => ({
    id,
    src,
    extra: {
      "a.ts": "export declare const ek: number;\nexport const ok = 1;\n",
      "mid.ts": 'export * as ns from "./a.ts";\n',
      "outer.ts": 'export { ns } from "./mid.ts";\n',
    },
    message:
      "reading 'ek' through the namespace of './a.ts', whose every declaration of it is erased by type stripping " +
      "(the module does not export it, so Node reads undefined)",
  })),
];

describe("ambient globals: build-time refusals (wasm)", () => {
  test.for(REFUSE_ROWS.map((r) => [r.id, r] as const))("%s", async ([id, row]) => {
    const file = writeRow(`refuse-${id}`, row.src, row.dts, row.extra);
    const dir = join(file, "..", "out");
    const res = await compile(file, { outPath: join(dir, "program.wasm"), outDir: dir, backend: "wasm" });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.map((d) => `${d.code} ${d.message}`)).toEqual([`SC1090 ${row.message} is not supported yet`]);
  }, 120_000);
});

/* Playweft's generated project shape: a side-effect import of the library
 * first, each game file's `import { pw }` as its last line, an ambient `pw`
 * that nothing sets, and a file only its types are imported from, which
 * reads the ambient one in functions that never run. Node is the oracle. */
const PW_IMPORT = `import { pw } from "../engine/stdlib/pw.ts";`;
const PW_PROJECT: Record<string, string> = {
  "package.json": `{"type":"module"}`,
  "tsconfig.json": `{"compilerOptions":{"strict":true,"allowImportingTsExtensions":true,"noEmit":true,"target":"es2022","module":"esnext","moduleResolution":"bundler"},"include":["**/*.ts"]}`,
  "pw-global.d.ts": `import type { PwStdlib } from "./engine/stdlib/pw.ts";
declare global {
  var pw: PwStdlib & { sound(name: string): void };
}`,
  "engine/stdlib/math.ts": `console.log("math.ts");
export const clamp = (n: number, hi: number): number => (n > hi ? hi : n);`,
  "engine/stdlib/pw.ts": `import { clamp } from "./math.ts";
export interface PwStdlib { log(s: string): void; clamp(n: number, hi: number): number }
console.log("pw.ts");
export const pw: PwStdlib = { log: (s) => console.log("pw.log " + s), clamp };`,
};

const PW_ROWS: Row[] = [
  {
    id: "PW-01 modules run in Node's order, pw used above the line that imports it",
    nodeTypes: false,
    files: {
      ...PW_PROJECT,
      "games/intro.ts": `console.log("intro.ts");
export const intro = 1;`,
      "games/score.ts": `console.log("score.ts");
export const score = pw.clamp(12, 10);
pw.log("score " + score);
${PW_IMPORT}`,
      "games/board.ts": `import { score } from "./score.ts";
pw.log("board " + score);
export const board = score + 1;
${PW_IMPORT}`,
      "main.ts": `import "./engine/stdlib/pw.ts";
import { intro } from "./games/intro.ts";
import { board } from "./games/board.ts";
console.log("main.ts", intro, board);`,
    },
  },
  {
    id: "PW-02 a file only `import type` reaches reads the ambient pw and never runs",
    nodeTypes: false,
    files: {
      ...PW_PROJECT,
      "components/thing.ts": `console.log("thing.ts");
export interface Thing { name: string }
export function ring(t: Thing): void {
  pw.sound(t.name);
  pw.log(t.name);
}`,
      "games/use.ts": `import type { Thing } from "../components/thing.ts";
function show(t: Thing): void {
  pw.log(t.name);
}
show({ name: "bell" });
export const used = 1;
${PW_IMPORT}`,
      "main.ts": `import "./engine/stdlib/pw.ts";
import { used } from "./games/use.ts";
console.log("main.ts", used);`,
    },
  },
];

describe("ambient pw beside the pw a module exports", () => {
  test.for(PW_ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await checkRow(scratch, row, "wasm");
    await checkRow(scratch, row, "wasm-native");
  }, 600_000);
});
