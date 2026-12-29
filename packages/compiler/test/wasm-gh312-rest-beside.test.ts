/* GH #312 (SEMANTICS.md S125's GH #312 amendment): what a rest that asks its
 * original leaves alone in the program beside it. The time a build takes, the
 * `try` an exception reaches, what shows of a value that can be wrong here
 * (the program is then built as without the rests, the same bytes), and the
 * defaults the program keeps (GH #1026). Node the oracle. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { emissionChoices } from "../src/backend/wasm/emitter.js";
import { compile } from "../src/index.js";
import type { IrModule } from "../src/ir/nodes.js";
import { CHAINS } from "./gh312-chains.js";
import { check, type Row } from "./two-lane-rows.js";
import { runWasm } from "./wasm-host.js";

/** What the builds of a test may add to the plain lowering, what they
 * lowered, and the two modules the rests' lowering was judged by. */
const build = vi.hoisted(() => ({
  rests: true,
  defaults: true,
  /** "<k if defaults were to be kept><r if rests were to ask>" of each. */
  lowerings: [] as string[],
  compared: null as null | { before: unknown; after: unknown; kept: boolean },
}));
vi.mock("../src/frontend/lowering/lowering-choice.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-choice.js")>();
  const chooseLowering: typeof real.chooseLowering = (options, hasJs, lower) =>
    real.chooseLowering({ ...options, ...(build.rests ? {} : { lostFields: false }), ...(build.defaults ? {} : { keptDefaults: false }) }, hasJs, (settings) => {
      const lowered = lower(settings);
      build.lowerings.push(`${lowered.keptDefaults === true ? "k" : ""}${settings.lostFields ? "r" : ""}`);
      return lowered;
    });
  return { ...real, chooseLowering };
});
vi.mock("../src/driver/ambient-union-build.js", async (original) => {
  const real = await original<typeof import("../src/driver/ambient-union-build.js")>();
  const restsGrowth: typeof real.restsGrowth = (before, after) => {
    const grown = real.restsGrowth(before, after);
    build.compared = { before, after: { ...after, ...grown }, kept: grown !== null };
    return grown;
  };
  return { ...real, restsGrowth };
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh312-beside-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
/** A fault of the compiler's own is a warning, and none is due here. */
const warned = vi.spyOn(process, "emitWarning");
beforeEach(() => {
  Object.assign(build, { rests: true, defaults: true, lowerings: [], compared: null });
  warned.mockClear();
});
afterEach(() => expect(warned.mock.calls.filter(([, o]) => (o as { code?: string } | undefined)?.code === "TSINTER_INTERNAL")).toEqual([]));

const write = (id: string, src: string): { entry: string; dir: string } => {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.ts"), `${src}\nexport {};\n`);
  if (src.includes('"node:') && !existsSync(join(dir, "node_modules"))) {
    symlinkSync(join(import.meta.dirname, "../../../tests/fixtures/node-types/node_modules"), join(dir, "node_modules"));
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true } }));
  }
  return { entry: join(dir, "main.ts"), dir };
};
const nodeSays = (entry: string): string => spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry], { encoding: "utf8" }).stdout;

interface Built {
  /** The module, or what the build refused. */
  made: string;
  lowerings: string;
}
/** The program built with what `on` names, in the same folder each time. */
async function built(id: string, src: string, on: { rests: boolean; defaults: boolean }): Promise<Built> {
  const { entry, dir } = write(id, src);
  Object.assign(build, on, { lowerings: [], compared: null });
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
  const lowerings = build.lowerings.join(",");
  if (!res.ok) return { made: JSON.stringify(res.diagnostics), lowerings };
  return { made: readFileSync(res.binaryPath!).toString("base64"), lowerings };
}
const ALL = { rests: true, defaults: true };
const NO_RESTS = { rests: false, defaults: true };
const NO_DEFAULTS = { rests: true, defaults: false };
const NEITHER = { rests: false, defaults: false };
/** (Not `toBe` on the bytes: a difference would print both modules.) */
const same = (a: Built, b: Built): boolean => a.made === b.made;

const runs = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};`, ...more });
/** `const r`, what a copy's rest is of an original that also has `fields`. */
const top = (fields: string, before = ""): string => `${before}const mk = (): { n: number } => { const o = { n: 1, ${fields} }; return o; };\nconst { n, ...r } = mk();\n`;

describe("GH #312, the time a build takes", () => {
  // (Each took twice as long per step, or lost the rest's fields to a full stack.)
  test.each(Object.entries(CHAINS))("RBT %s, 40 steps", async (name, chain) => {
    const { entry, dir } = write(`rbt-${name}`, chain(40));
    const out = join(dir, "p.wasm");
    const ended = spawnSync(process.execPath, ["--import", "tsx", join(import.meta.dirname, "gh312-chain-build.mts"), entry, out], { encoding: "utf8", timeout: 100_000, killSignal: "SIGKILL" });
    expect(ended).toMatchObject({ status: 0, stderr: "" });
    expect(String((await runWasm(out)).stdout)).toBe(nodeSays(entry));
  }, 150_000);
});

/** A call after which an exception is pending that nothing notices until the
 * parse (GH #1051). */
const PENDING = 'const ws = new WeakSet<object>(); const bad: any = JSON.parse("1"); function add(): void { ws.add(bad); }\n';
const IN_TRY = `function run(q: { n: number }): void {
  try { add(); try { const { n, ...r } = q; seen = r; } catch { console.log("inner"); } JSON.parse("1"); } catch { console.log("outer"); }
}
let seen: object = {}; run(o); console.log("end");`;

/** Which `try` an exception reaches. */
const THROWS: Row[] = [
  runs("RBX-01 a rest with a getter, after an exception nothing noticed", `const o = { n: 1, get e(): number { return 2; } };\n${PENDING}${IN_TRY}`),
  runs("RBX-02 the same at the top level", `const o = { n: 1, get e(): number { return 2; } };\n${PENDING}const q: { n: number } = ((): { n: number } => o)();
try { add(); try { const { n, ...r } = q; } catch { console.log("inner"); } JSON.parse("1"); } catch { console.log("outer"); }\nconsole.log("end");`),
  runs("RBX-03 a getter that may throw, after such an exception", `let k = 0; const o = { n: 1, get e(): number { if (k > 5) throw new Error("e"); return 2; } };\n${PENDING}${IN_TRY}`),
];

describe.each(["wasm", "wasm-native"] as const)("GH #312, exceptions beside a rest, %s", (backend) => {
  test.each(THROWS.map((r) => [r.id, r] as const))("%s", (_, row) => check(row, backend), 120_000);
});

test("RBX-05 a getter that may throw leaves the program as without the rests; one that may not is asked", async () => {
  for (const [row, asks] of [[THROWS[0]!, true], [THROWS[2]!, false]] as const) {
    const id = row.id.split(" ")[0]!;
    const [on, off] = [await built(id, row.src, ALL), await built(id, row.src, NO_RESTS)];
    expect(on.lowerings, row.id).toBe(",r");
    expect(same(on, off), row.id).toBe(!asks);
  }
}, 120_000);

test("RBX-06 no function tests for a pending exception more often, or less, with the rests", async () => {
  const programs = [
    THROWS[0]!.src,
    `${top('e: 2, g: (a: number): number => { if (a > 9) throw new Error("g"); return a; }')}function keys(q: object): number { return Object.keys(q).length; } try { console.log(keys(r), typeof (r as any).g); } catch { console.log(0); }`,
    `${top("e: 2, in: { x: 1 }")}${PENDING}try { add(); console.log(r); JSON.parse("1"); } catch { console.log(Object.keys(r)); }`,
  ];
  for (const [i, src] of programs.entries()) {
    await built(`rbx-06-${i}`, src, ALL);
    expect(build.compared, src).not.toBeNull();
    const { before, after, kept } = build.compared!;
    expect(kept, src).toBe(true);
    const tests = (m: unknown): Map<string, number> => new Map(((JSON.parse(emissionChoices(m as IrModule, false)!) as unknown[]).at(-1) as string[]).map((e) => JSON.parse(e) as [string, number]));
    const [had, has] = [tests(before), tests(after)];
    const shared = (before as IrModule).functions.map((f) => f.name).filter((name) => !name.startsWith("%") && (after as IrModule).functions.some((f) => f.name === name));
    expect(shared.length).toBeGreaterThan(0);
    expect(shared.map((name) => [name, has.get(name) ?? 0])).toEqual(shared.map((name) => [name, had.get(name) ?? 0]));
  }
}, 120_000);

/** Right without the rest's fields, and what the rest would show of them is
 * wrong here for any typed value made dynamic. */
const WRONG_TEXT: Record<string, string> = {
  "RBW-01 an async function": `import { inspect } from "node:util";\n${top("h: async (): Promise<number> => 1")}console.log(inspect(r).includes("[Function: h]"), n);`,
  "RBW-02 a named function in a list": `import { inspect } from "node:util";\n${top("fs: [(): number => 1, function nm(): void {}]")}console.log(inspect(r).split("(anonymous)").length > 2, n);`,
  "RBW-03 a nested record that is a copy itself (GH #313)": `const mk2 = (): { m: number } => { const i = { m: 1, lost: 2 }; return i; };\n${top("a: mk2(), b: 1")}console.log(JSON.stringify(r).includes('{"m":1}'), n);`,
  "RBW-05 the error for a value that holds itself": `interface C { n: number; me: C | null }\nconst mk = (): { n: number } => { const c: C = { n: 1, me: null }; c.me = c; return c; };\nconst { n, ...r } = mk();
let said = ""; try { JSON.stringify(r); } catch (e) { said = (e as Error).message; } console.log(said.includes("call stack"), n);`,
  "RBW-04 one in a list": `const mk2 = (): { m: number }[] => { const i = [{ m: 1, lost: 2 }]; return i; };\n${top("a: mk2(), b: 1")}console.log(JSON.stringify(r).includes('{"m":1}'), n);`,
};
describe("GH #312, what a rest would show wrongly", () => {
  test.each(Object.entries(WRONG_TEXT))("%s: the program is as without the rests", async (name, src) => {
    const row: Row = runs(name, src, src.includes('"node:') ? { nodeTypes: true } : {});
    for (const backend of ["wasm", "wasm-native"] as const) await check(row, backend);
    const id = name.split(" ")[0]!;
    expect(same(await built(id, src, ALL), await built(id, src, NO_RESTS))).toBe(true);
  }, 120_000);
});

/** A default kept (GH #1026), and one that is not: `h` may throw with it. */
const TUPLE = "type T = [number, number]; const l: T[] = []; const d = [0];\n";
const KEPT = `${TUPLE}const z: number[] = (l[0] as T | undefined) ?? d; console.log(z === d); z.push(4); console.log(d);\n`;
const NOT_KEPT = `type T = [number, number]; const l: T[] = [[1, 2]]; ${PENDING}let keep = (): number[] => []; let last: number[] = [];
function h(): void { keep = () => (l[0] as T | undefined) ?? d; const d = [0]; last = d; }
try { add(); try { h(); } catch { console.log("inner"); } JSON.parse("1"); } catch { console.log("outer"); }\n`;
/** A rest that asks, and one that cannot be asked for its use, or for what it holds. */
const ASKS = `${top('e: 2, s: "two"')}console.log(r);`;
const NO_USE = `${top('e: "two"')}const w: { e?: number } = r; console.log(n, w === undefined);`;
const NO_KIND = `${top("m: new Map([[1, 2]])")}console.log(n, typeof r);`;
const GENERIC = "const g: { a: any; b: number } = { a: <X>(x: X): X => x, b: 1 }; console.log(g.b);\n";

describe("GH #312, beside a default that is kept (GH #1026)", () => {
  const programs: [string, string, { lowerings: string; rests: boolean; defaults: boolean }][] = [
    ["RBD-01 both", KEPT + ASKS, { lowerings: ",k,kr", rests: true, defaults: true }],
    ["RBD-02 the rest over what holds the default", `${TUPLE}const z: number[] = (l[0] as T | undefined) ?? d;\n${top("e: z, f: z === d")}console.log(r, (r as any).e === d);`, { lowerings: ",k,kr", rests: true, defaults: true }],
    ["RBD-03 a default alone", KEPT, { lowerings: ",k", rests: false, defaults: true }],
    ["RBD-04 a rest alone", ASKS, { lowerings: ",r", rests: true, defaults: false }],
    ["RBD-05 a rest that is left out", KEPT + NO_USE, { lowerings: ",k,kr", rests: false, defaults: true }],
    ["RBD-06 a rest that is never asked", KEPT + NO_KIND, { lowerings: ",k", rests: false, defaults: true }],
    ["RBD-07 a default that is left out", NOT_KEPT + ASKS, { lowerings: ",k,r", rests: true, defaults: false }],
    ["RBD-08 both left out", NOT_KEPT + NO_USE, { lowerings: ",k,r", rests: false, defaults: false }],
    // (A default is not tried where the build may go on to another module.)
    ["RBD-09 a generic function in an any slot", GENERIC + KEPT.replace("const l: T[] = []", "const l: T[] = [[1, 2]]") + ASKS, { lowerings: ",r", rests: true, defaults: false }],
  ];
  test.each(programs)("%s", async (name, src, has) => {
    const id = name.split(" ")[0]!;
    for (const backend of ["wasm", "wasm-native"] as const) await check(runs(id, src), backend);
    const all = await built(id, src, ALL);
    expect(all.lowerings).toBe(has.lowerings);
    // Each is in the program, or the program is the one without it.
    expect({ rests: !same(all, await built(id, src, NO_RESTS)), defaults: !same(all, await built(id, src, NO_DEFAULTS)) }).toEqual({ rests: has.rests, defaults: has.defaults });
    if (!has.rests && !has.defaults) expect(same(all, await built(id, src, NEITHER))).toBe(true);
  }, 120_000);
});
