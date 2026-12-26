/* Shared harness of the width-identity rows (wasm-width-identity*.test.ts):
 * an exact row equals Node (spawned at test time) on the wasm and
 * wasm-native lanes; a `refused` row compiles to SC1090 naming S125 on
 * both, and a `stops` row builds and stops by name on both. The helpers are wasm-undef-observers.test.ts's. */
import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-width-identity-"));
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

const S125 = /^a '.*' value where '.*' is expected.*: the slot would hold a COPY where JavaScript shares the object, and .* \(SEMANTICS\.md S125\) (is|are) not supported yet$/;

type Built = { ok: true; path: string } | { ok: false; diags: { code: string; message: string }[] };

async function build(id: string, file: string, backend: "wasm" | "wasm-native"): Promise<Built> {
  const dir = join(scratch, `${id}-${backend}`);
  const res = await compile(file, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) return { ok: false, diags: res.diagnostics.map((d) => ({ code: d.code, message: d.message })) };
  return { ok: true, path: res.binaryPath! };
}

async function wasmRun(path: string, stops: boolean): Promise<Out> {
  const r = await (stops ? runWasmToTrap : runWasm)(path);
  return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: stops ? 1 : r.exitCode };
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

export interface Row {
  id: string;
  src: string;
  /** The copy the program could observe refuses by name: how many S125
   * diagnostics ("some": at least one). Absent: the row
   * compiles and equals Node. */
  refused?: number | "some";
  /** The program builds, and stops by name while it runs (SEMANTICS.md
   * S122) where Node goes on: what it printed until then, and the message. */
  stops?: { stdout: string; text: RegExp };
}

async function check(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const file = join(scratch, `${row.id}-${backend}.ts`);
  writeFileSync(file, row.src + "\n");
  const built = await build(row.id, file, backend);
  if (row.refused !== undefined) {
    expect(built.ok).toBe(false);
    if (built.ok) return;
    const s125 = built.diags.filter((d) => d.code === "SC1090" && S125.test(d.message));
    if (row.refused === "some") {
      expect(s125.length, JSON.stringify(built.diags)).toBeGreaterThan(0);
    } else {
      expect(s125.length, JSON.stringify(built.diags)).toBe(row.refused);
    }
    return;
  }
  if (!built.ok) throw new Error(`${row.id} refused on ${backend}: ${built.diags.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = nodeRun(file);
  expect(node.exitCode, node.stderr).toBe(0);
  const got = backend === "wasm" ? await wasmRun(built.path, row.stops !== undefined) : await nativeRun(built.path);
  if (row.stops !== undefined) {
    expect(node.stdout.startsWith(row.stops.stdout) && node.stdout !== row.stops.stdout, node.stdout).toBe(true);
    expect({ stdout: got.stdout, exitCode: got.exitCode }, got.stderr).toEqual({ stdout: row.stops.stdout, exitCode: 1 });
    expect(got.stderr).toMatch(/^tsinter: unsupported: /);
    expect(got.stderr).toMatch(row.stops.text);
    return;
  }
  expect(got).toEqual(node);
}
/** Runs `rows` on both lanes against Node. */
export function defineWidthRows(title: string, rows: readonly Row[]): void {
  describe(`${title} (wasm lane vs Node)`, () => {
    test.for(rows.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
      await check(row, "wasm");
    });
  });
  describe(`${title} (wasm-native lane vs Node)`, () => {
    test.for(rows.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
      await check(row, "wasm-native");
    }, 600_000);
  });
}
