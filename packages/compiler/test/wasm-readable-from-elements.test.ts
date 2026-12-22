/* Issue #47: Readable.from makes an object-mode stream, so every reader gets
 * the element itself: a string from strings (it arrived as a Buffer), a
 * Buffer from Buffers. The programs (readable-from-programs.ts) cover that
 * over string[], Buffer[], a single string and a single Buffer, with empty
 * and non-ASCII elements and lone surrogates, and the programs that call a
 * string chunk a Buffer in their types and are right all the same, because
 * they only take its text or its length.
 * Every row runs under Node (the oracle, spawned at test time) and on the
 * wasm and wasm-native lanes, byte for byte. */
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { READABLE_FROM_PROGRAMS } from "./readable-from-programs.js";
import { runWasm } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-readable-from-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function build(file: string, dir: string, backend: "wasm" | "wasm-native"): Promise<string> {
  const outPath = join(dir, backend === "wasm" ? "program.wasm" : "program");
  const res = await compile(file, { outPath, outDir: dir, backend });
  if (!res.ok) throw new Error(`refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return res.binaryPath;
}

describe("Readable.from hands over its elements as they are (#47)", () => {
  test.each(READABLE_FROM_PROGRAMS.map((r, i) => ({ ...r, id: `r${i}` })))("$name", { timeout: 300_000 }, async ({ id, ext, src }) => {
    const file = join(scratch, `${id}.${ext}`);
    writeFileSync(file, src);
    const node = (await run(process.execPath, ["--experimental-strip-types", "--no-warnings", file], { encoding: "utf8" })).stdout;
    expect(node.length).toBeGreaterThan(0);
    const wasm = await runWasm(await build(file, join(scratch, `${id}-wasm`), "wasm"));
    expect(wasm.stdout.toString()).toBe(node);
    expect(wasm.exitCode).toBe(0);
    const native = await run(await build(file, join(scratch, `${id}-native`), "wasm-native"), [], { encoding: "utf8" });
    expect(native.stdout).toBe(node);
  });
});
