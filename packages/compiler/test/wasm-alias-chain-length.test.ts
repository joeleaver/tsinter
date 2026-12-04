/* Re-export chains of any length (CheckerFacade.rawAliasChain).
 *
 * Node links an import through any number of `export { a as b } from`
 * hops. The walks that follow such a chain one checker hop at a time
 * (module-tdz.ts ownedDefaultHop, strip-model.ts exportLeavesBinding,
 * stripped-exports.ts's namespace reads) once stopped after 32 hops and
 * resolved a longer chain past what it names: an import of a stored
 * `export default k` (a `declare const`) failed at startup with a
 * SyntaxError Node does not throw, and a namespace read of an erased
 * member went unrefused. Each row here runs a chain of 40 hops, past the
 * old limit. Not corpus rows: 40 generated modules each.
 *
 * The runtime row runs on wasm (this package's host) and wasm-native. */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-alias-chain-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const HOPS = 40;
const G = "(globalThis as unknown as Record<string, unknown>)";

/** A row's directory: `files` plus HOPS re-export modules h0..h{HOPS-1},
 * h0 re-exporting `first` (a `from` clause body) and each next one the
 * previous one's names. Returns main.ts. */
function writeChain(id: string, first: string, names: readonly string[], files: Record<string, string>): string {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, "h0.ts"), `${first}\n`);
  for (let i = 1; i < HOPS; i++) writeFileSync(join(dir, `h${i}.ts`), `export { ${names.join(", ")} } from "./h${i - 1}.ts";\n`);
  return join(dir, "main.ts");
}

describe(`a ${HOPS}-hop re-export chain to a stored default`, () => {
  // The defaults of a `declare const` and of a `let`, each captured when
  // its export statement ran: the import reads 9 and 1, never the global
  // object's property spelled like the import, nor the later writes.
  const main = writeChain("defaults", 'export { default as k } from "./ak.ts";\nexport { default as v } from "./alet.ts";', ["k", "v"], {
    "ak.ts": `declare const k: number;\n${G}.k = 9;\nexport default k;\n${G}.k = 10;\n`,
    "alet.ts": "let v = 1;\nexport default v;\nv = 2;\n",
    "main.ts": `import { k as x, v as y } from "./h${HOPS - 1}.ts";\n${G}.x = "decoy x";\n${G}.y = "decoy y";\nconsole.log(x, y);\n`,
  });

  test("node", async () => {
    expect((await run("node", ["--experimental-strip-types", "--no-warnings", main], { encoding: "utf8" })).stdout).toBe("9 1\n");
  });

  for (const lane of ["wasm", "wasm-native"] as const) {
    test(lane, async () => {
      const dir = join(main, "..", `out-${lane}`);
      const res = await compile(main, { outPath: join(dir, lane === "wasm" ? "program.wasm" : "program"), outDir: dir, backend: lane });
      if (!res.ok) throw new Error(`refused on ${lane}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
      const out = lane === "wasm" ? await runWasm(res.binaryPath) : await run(res.binaryPath, [], { encoding: "utf8" });
      expect(out.stdout).toBe("9 1\n");
      expect(out.stderr).toBe("");
    }, 600_000);
  }
});

test(`a namespace read of an erased member through a ${HOPS}-hop chain refuses by name (wasm)`, async () => {
  const main = writeChain("namespace", 'export * as ns from "./a.ts";', ["ns"], {
    "a.ts": "export declare const ek: number;\nexport const ok = 1;\n",
    "main.ts": `import { ns } from "./h${HOPS - 1}.ts";\nconsole.log(ns.ok, ns.ek);\n`,
  });
  const dir = join(main, "..", "out");
  const res = await compile(main, { outPath: join(dir, "program.wasm"), outDir: dir, backend: "wasm" });
  expect(res.ok).toBe(false);
  expect(res.diagnostics.map((d) => `${d.code} ${d.message}`)).toEqual([
    "SC1090 reading 'ek' through the namespace of './a.ts', whose every declaration of it is erased by type stripping " +
      "(the module does not export it, so Node reads undefined) is not supported yet",
  ]);
}, 120_000);
