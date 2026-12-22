/* A chunk of a stream made from strings (SEMANTICS.md S166): the string,
 * and in a slot the program's types call a Buffer, a Buffer that answers as
 * the string wherever a use does not work on its bytes.
 *
 * READ_PROGRAMS run in Node (the oracle, spawned at test time) and on the
 * wasm and wasm-native lanes, byte for byte. The difference rows check both
 * sides on the wasm lane: Node's output and tsinter's, so a row that comes
 * to agree with Node, or changes in Node, fails here. */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { BUFFER_SLOTS, BUFFER_SLOT_ROWS, READ_PROGRAMS } from "./readable-from-read-programs.js";
import { runWasm } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-readable-read-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
function source(ext: "ts" | "js", src: string): { file: string; dir: string } {
  const dir = join(scratch, `p${made++}`);
  mkdirSync(dir);
  const file = join(dir, `p.${ext}`);
  writeFileSync(file, src);
  return { file, dir };
}

async function node(file: string): Promise<string> {
  return (await run(process.execPath, ["--experimental-strip-types", "--no-warnings", file], { encoding: "utf8" })).stdout;
}

async function build(file: string, dir: string, backend: "wasm" | "wasm-native"): Promise<string> {
  const outDir = join(dir, backend);
  mkdirSync(outDir);
  const res = await compile(file, { outPath: join(outDir, backend === "wasm" ? "p.wasm" : "p"), outDir, backend });
  if (!res.ok) throw new Error(`refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return res.binaryPath;
}

async function onWasm(file: string, dir: string): Promise<string> {
  const out = await runWasm(await build(file, dir, "wasm"));
  expect(out.exitCode).toBe(0);
  return out.stdout.toString();
}

describe("programs that print what Node prints", () => {
  test.each(READ_PROGRAMS)("$name", { timeout: 300_000 }, async ({ ext, src }) => {
    const { file, dir } = source(ext, src);
    const want = await node(file);
    expect(want.length).toBeGreaterThan(0);
    expect(await onWasm(file, dir)).toBe(want);
    const native = await run(await build(file, dir, "wasm-native"), [], { encoding: "utf8" });
    expect(native.stdout).toBe(want);
  });
});

const HEAD = 'import { Readable } from "node:stream";\n';

describe("a string in a slot typed Buffer (S166)", () => {
  const rows = BUFFER_SLOTS.flatMap((slot) => BUFFER_SLOT_ROWS.map((row) => ({ ...row, slot: slot.name, src: slot.program(JSON.stringify(row.el), row.use) })));
  test.each(rows)("$name, in $slot", { timeout: 120_000 }, async ({ src, node: inNode, tsinter }) => {
    const { file, dir } = source("ts", HEAD + src);
    expect(await node(file)).toBe(inNode);
    expect(await onWasm(file, dir)).toBe(tsinter);
  });
});
