/* GH #1075: a slot typed as a record can hold undefined (`xs[i]!`, `m[id]` of
 * a missing key, SEMANTICS.md S119). Where an optional field
 * makes the type's records keep their own key order, `{ ...old, k }` and
 * `Object.assign(t, old)` read the order of a record that was not there and
 * died; a missing source has no keys, as in Node.
 *
 * Every row equals Node (spawned at test time), on both lanes, but for the
 * `null` ones: null never reaches such a slot, the program stops by name
 * where it would. Rows with `guarded: false` were so before the fix. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { ROWS, type MissingRow } from "./gh1075-missing-record-rows.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh1075-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function nativeRun(path: string): Promise<Out> {
  try {
    const p = run(path, [], { encoding: "utf8" });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, exitCode: err.code };
  }
}

async function wasmRun(path: string): Promise<Out> {
  try {
    const r = await runWasm(path);
    return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
  } catch {
    // A trap: compare what it printed.
    const r = await runWasmToTrap(path);
    return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 };
  }
}

async function check(row: MissingRow, backend: "wasm" | "wasm-native"): Promise<void> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = nodeRun(entry);
  expect(node.exitCode).toBe(0);
  if (row.stops !== undefined) {
    const got = backend === "wasm" ? await runWasmToTrap(res.binaryPath!) : await nativeRun(res.binaryPath!);
    expect(String(got.stdout), row.id).toBe(row.stops);
    expect(String(got.stderr), row.id).toMatch(/^tsinter: unsupported: null is not representable in a /);
    return;
  }
  expect(await (backend === "wasm" ? wasmRun : nativeRun)(res.binaryPath!), row.id).toEqual(node);
}

describe.each(["wasm", "wasm-native"] as const)("GH #1075: a missing record as a source of keys (%s lane vs Node)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, backend);
  }, 600_000);
});
