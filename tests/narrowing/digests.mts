/* The WasmGC module every corpus program builds to, by digest: for showing that a change leaves the emitted bytes as
 * they were (narrowing units N1 and N2, "bytes identical with the mode off"). Run it with each compiler and compare:
 *
 *   tsx tests/narrowing/digests.mts [--compiler <dist/index.js>] [--assert] > digests.txt
 *
 * One line per program, `<path>\t<sha256 of the .wasm>`, or `<path>\trefused <code>` for one the lane refuses; a
 * program builds as tests/harness/wasm-differential.test.ts builds it (`// @dynamic` on its first two lines makes it a
 * --dynamic build). `--assert` builds in narrowing assert mode. Lines come in path order, whatever the processes'. */
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ROOT = join(import.meta.dirname, "../..");
const CORPUS = join(ROOT, "tests/corpus");
const { values } = parseArgs({
  options: { compiler: { type: "string" }, assert: { type: "boolean" }, shard: { type: "string" } },
});
const compiler = values.compiler ?? join(ROOT, "packages/compiler/dist/index.js");

const EXTS = ["ts", "js", "mjs", "cjs"];
const programs = EXTS.flatMap((ext) => [...globSync(join(CORPUS, `*.${ext}`)), ...globSync(join(CORPUS, `*/main.${ext}`))]).sort();

type Compile = (
  entry: string,
  options: { outPath: string; outDir: string; backend: "wasm"; dynamic: boolean; narrowingAssert?: boolean },
) => Promise<{ ok: true; binaryPath: string } | { ok: false; diagnostics: { code: string }[] }>;

if (values.shard !== undefined) {
  // One process: the programs whose index is this shard's, modulo the count.
  const [i, n] = values.shard.split("/").map(Number) as [number, number];
  const { compile } = (await import(pathToFileURL(compiler).href)) as { compile: Compile };
  const dir = mkdtempSync(join(tmpdir(), "digests-"));
  for (let k = i; k < programs.length; k += n) {
    const file = programs[k]!;
    const dynamic = readFileSync(file, "utf8").split("\n", 2).some((l) => /^\/\/ @dynamic\s*$/.test(l));
    const out = join(dir, String(k));
    let line: string;
    try {
      const r = await compile(file, { outPath: join(out, "p.wasm"), outDir: out, backend: "wasm", dynamic, ...(values.assert === true ? { narrowingAssert: true } : {}) });
      line = r.ok ? createHash("sha256").update(readFileSync(r.binaryPath)).digest("hex") : `refused ${r.diagnostics.map((d) => d.code).join(",")}`;
    } catch (e) {
      line = `threw ${String(e).replace(/\s+/g, " ").slice(0, 200)}`;
    }
    rmSync(out, { recursive: true, force: true });
    process.send!({ k, line });
  }
  rmSync(dir, { recursive: true, force: true });
  process.exit(0);
}

const env = Number(process.env["SCRIPTC_NARROWING_WORKERS"]);
const n = Math.min(env > 0 ? env : availableParallelism(), programs.length);
const lines = new Array<string | undefined>(programs.length);
await Promise.all(
  Array.from({ length: n }, (_, i) =>
    new Promise<void>((resolve, reject) => {
      const args = ["--shard", `${i}/${n}`, "--compiler", compiler, ...(values.assert === true ? ["--assert"] : [])];
      const child = fork(import.meta.filename, args, { execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"] });
      child.on("message", (m: { k: number; line: string }) => {
        lines[m.k] = m.line;
      });
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`shard ${i}/${n} ended with ${code}`))));
    }),
  ),
);
for (let k = 0; k < programs.length; k++) {
  console.log(`${programs[k]!.slice(CORPUS.length + 1)}\t${lines[k] ?? "missing"}`);
}
