/* Math.hypot with a spread (GH #1078), and Math.max / Math.min with a
 * spread beside other arguments or several spreads (GH #1079). Every program
 * runs under this process's Node and on both lanes; the output must be
 * equal. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { HYPOT_VECTORS, ROWS, VECTORS } from "./math-spread-rows.js";
import { runWasm } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-math-spread-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
type Lane = "wasm" | "wasm-native";
const LANES: Lane[] = ["wasm", "wasm-native"];

async function build(id: string, src: string, lane: Lane): Promise<{ entry: string; res: Awaited<ReturnType<typeof compile>> }> {
  const dir = join(scratch, `${id}-${lane}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, `${src}\nexport {};\n`);
  return { entry, res: await compile(entry, { outPath: join(dir, lane === "wasm" ? "p.wasm" : "program"), outDir: dir, backend: lane }) };
}

/** The program's stdout on the lane and under Node; both must end cleanly. */
async function both(id: string, src: string, lane: Lane): Promise<{ out: string; node: string }> {
  const { entry, res } = await build(id, src, lane);
  if (!res.ok) throw new Error(`${id} refused on ${lane}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry], { encoding: "utf8", maxBuffer: 64 << 20 });
  expect([node.status, node.stderr]).toEqual([0, ""]);
  if (lane === "wasm") {
    const r = await runWasm(res.binaryPath);
    expect([r.exitCode, String(r.stderr)]).toEqual([0, ""]);
    return { out: String(r.stdout), node: node.stdout };
  }
  const r = await run(res.binaryPath, [], { encoding: "utf8", maxBuffer: 64 << 20 });
  expect(r.stderr).toBe("");
  return { out: r.stdout, node: node.stdout };
}

describe.each(LANES)("spreads in Math.max, Math.min and Math.hypot (%s lane vs Node)", (lane) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const { out, node } = await both(row.id, row.src, lane);
    expect(out).toBe(node);
  }, 600_000);

  test("hypot of seeded vectors, bit for bit", async () => {
    const { out, node } = await both("vectors", HYPOT_VECTORS, lane);
    const got = out.trimEnd().split("\n");
    const want = node.trimEnd().split("\n");
    expect(want.length).toBe(VECTORS + 1);
    expect(got.flatMap((l, i) => (l === want[i] ? [] : [`${i}: ${l} | Node ${want[i]}`])).slice(0, 5)).toEqual([]);
    expect(got.length).toBe(want.length);
    // the vectors tell V8's compensated sum from a plain scaled one
    expect(Number(want.at(-1))).toBeGreaterThan(200);
  }, 600_000);
});

test.for([
  ["a generator", "function* g(): Generator<number> { yield 1; }\nconsole.log(Math.max(0, ...g()));"],
  ["a dynamic value", 'const v: any = JSON.parse("[1]");\nconsole.log(Math.hypot(...v));'],
  ["a tuple with an optional element", "const v: [number, number?] = [1];\nconsole.log(Math.max(0, ...(v as [number, number])), Math.max(0, ...(v as any)));"],
] as const)("%s as the source is refused by name", async ([what, src]) => {
  const { res } = await build(what.replaceAll(" ", "-"), src, "wasm");
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n")).toMatch(/SC1090 spreading '.*' into Math\.(max|hypot) \(only a number\[\]/);
});
