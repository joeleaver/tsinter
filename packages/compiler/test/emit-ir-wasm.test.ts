/* `emitIr` on the wasm lane: the IR is written whenever the frontend
 * finishes, so a program the backend refuses leaves its IR too and the
 * refusal names it (driver/compile.ts). scripts/split-equiv.mjs relies on
 * this to compare the frontend's output for every corpus program, the
 * refused ones included. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { deserializeModule } from "../src/ir/serialize.js";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-emit-ir-wasm-"));
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function build(name: string, src: string, emitIr: boolean) {
  const dir = join(scratch, `${name}-${emitIr ? "ir" : "noir"}`);
  const entry = join(dir, "main.ts");
  await (await import("node:fs/promises")).mkdir(dir, { recursive: true });
  await writeFile(entry, src);
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr });
  return { dir, res };
}

// A policy refusal (regex modifiers), the durable one wasm-emitter.test.ts
// also uses: it outlives implementation-gap refusals.
const REFUSED = 'const re = /(?i:a)/; console.log(re.test("A"));\n';

test("a backend refusal under emitIr names the IR it wrote, and the IR is the program's", async () => {
  const { dir, res } = await build("refused", REFUSED, true);
  expect(res.ok).toBe(false);
  if (res.ok) return;
  expect(res.diagnostics.map((d) => d.code)).toEqual(["SC3001"]);
  expect(res.wasmSurvey).toContain("expr:regexLit:modifiers");
  expect(res.irPath).toBe(join(dir, "main.ir.json"));
  const ir = deserializeModule(await readFile(res.irPath!, "utf8"));
  expect(ir.sourceFile.endsWith("main.ts")).toBe(true);
  expect(ir.functions.length).toBeGreaterThan(0);
  expect(existsSync(join(dir, "p.wasm"))).toBe(false);
});

test("without emitIr a backend refusal writes no IR", async () => {
  const { dir, res } = await build("refused", REFUSED, false);
  expect(res.ok).toBe(false);
  if (res.ok) return;
  expect(res.irPath).toBeUndefined();
  expect(existsSync(join(dir, "main.ir.json"))).toBe(false);
});

test("a successful build under emitIr still names its IR beside the module", async () => {
  const { dir, res } = await build("ok", 'console.log("hi");\n', true);
  if (!res.ok) throw new Error(`refused: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join("; ")}`);
  expect(res.irPath).toBe(join(dir, "main.ir.json"));
  expect(existsSync(res.binaryPath)).toBe(true);
  deserializeModule(await readFile(res.irPath!, "utf8"));
});
