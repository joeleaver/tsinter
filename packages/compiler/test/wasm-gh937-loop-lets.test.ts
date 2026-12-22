/* GH #937: a `let` without a value in a loop body starts as `undefined` on
 * every turn in Node; its slot kept what the previous turn stored. The
 * declaration empties the slot where every use of the variable is on a list
 * of safe ones (frontend/lowering/stmts/loop-lets.ts, SEMANTICS.md S167).
 * Every other variable keeps today's behavior, pinned here.
 *
 * Node runs each program at test time; both lanes are held to it. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";
import { DECLARATIONS, KEPT_USES, OTHER_USES, SAFE_USES, SLOT_USES, STOPS, WHOLE_PROGRAMS, type Use } from "./gh937-programs.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh937-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const LANES = ["wasm", "wasm-native"] as const;
const LIMIT = 600_000;

/** `src` written to a folder of its own and built for the lane. */
async function build(name: string, src: string, backend: (typeof LANES)[number]): Promise<{ entry: string; program: string }> {
  const dir = join(scratch, `${name}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${name} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return { entry, program: res.binaryPath! };
}

/** `src`'s standard output in Node and on the lane; both exit 0. */
async function outputs(name: string, src: string, backend: (typeof LANES)[number]): Promise<{ node: string; lane: string }> {
  const { entry, program } = await build(name, src, backend);
  const node = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry], { encoding: "utf8" });
  expect(node.status, node.stderr).toBe(0);
  if (backend === "wasm") {
    const r = await runWasm(program);
    expect(r.exitCode, String(r.stderr)).toBe(0);
    return { node: node.stdout, lane: String(r.stdout) };
  }
  const r = spawnSync(program, [], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return { node: node.stdout, lane: r.stdout };
}

/** One program that runs every use in a function of its own, under a
 * heading; the output is split at the headings. */
function together(uses: readonly Use[]): string {
  const fns = uses.map((u, i) => `async function u${i}(): Promise<void> { ${u.body} }`);
  const calls = uses.map((_, i) => `  console.log("== ${i}"); await u${i}();`);
  return `${DECLARATIONS}\n${fns.join("\n")}\nasync function main(): Promise<void> {\n${calls.join("\n")}\n}\nmain();`;
}

function sections(out: string): string[] {
  return out.split(/^== \d+\n/m).slice(1);
}

describe.for(LANES)("GH #937 (%s lane)", (backend) => {
  describe.for([["safe uses", SAFE_USES], ["slot types", SLOT_USES], ["other uses", OTHER_USES], ["kept uses", KEPT_USES]] as const)("%s", ([title, uses]) => {
    let node: string[] = [];
    let lane: string[] = [];
    beforeAll(async () => {
      const out = await outputs(title.replace(" ", "-"), together(uses), backend);
      node = sections(out.node);
      lane = sections(out.lane);
    }, LIMIT);
    test("every use ran", () => {
      expect(node).toHaveLength(uses.length);
      expect(lane).toHaveLength(uses.length);
    });
    test.for(uses.map((u, i) => [u.id, u, i] as const))("%s", ([, use, i]) => {
      if (use.kept === undefined) expect(lane[i]).toBe(node[i]);
      else {
        expect(lane[i]).toBe(use.kept);
        expect(node[i], "as Node now: drop `kept`").not.toBe(use.kept);
      }
    });
  });

  test.for(WHOLE_PROGRAMS.map((p) => [p.id, p] as const))("%s", async ([, p]) => {
    const { node, lane } = await outputs(p.id.split(" ")[0]!, p.body, backend);
    if (p.kept === undefined) expect(lane).toBe(node);
    else {
      expect(lane).toBe(p.kept);
      expect(node, "as Node now: drop `kept`").not.toBe(p.kept);
    }
  }, LIMIT);

  test("a string stops where a number is wanted, before console.log", async () => {
    const { program } = await build("stops", STOPS, backend);
    if (backend === "wasm") {
      await expect(runWasm(program)).rejects.toThrow("unreachable");
      return;
    }
    const r = spawnSync(program, [], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("turn 0\n");
    expect(r.stderr).toContain("expected number, got string");
  }, LIMIT);
});
