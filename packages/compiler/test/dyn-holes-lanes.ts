/* The two WasmGC lanes and Node, for the dynamic-array holes tests (GH
 * #214): `wasm-dyn-array-holes-matrix.test.ts` and
 * `wasm-dyn-array-holes-h3.test.ts`. A program is compiled on a lane and
 * run; Node runs the same source file as the oracle. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);

export interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}
export type Lane = "wasm" | "wasm-native";
export const LANES: Lane[] = ["wasm", "wasm-native"];

/** Node's run of `file` (TypeScript through its type stripping). */
export function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function laneRun(lane: Lane, path: string): Promise<Out> {
  if (lane === "wasm") {
    try {
      const r = await runWasm(path);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
    } catch (e) {
      if (!(e instanceof WebAssembly.RuntimeError)) throw e;
      // A trap is the tier's exit-1 channel (a named fence, S122): the
      // output that preceded it, exit 1, as the native lane reports it.
      const r = await runWasmToTrap(path);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 };
    }
  }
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

/** A compile refusal, or the program's run. */
export type Built = { refused: string } | { got: Out };

/** Compiles `src` (as `id`, under `scratch`) on `lane` and runs it; `js`
 * makes the entry a JavaScript file. */
export async function buildRun(scratch: string, id: string, src: string, lane: Lane, ext: "ts" | "js" | "cjs" = "ts"): Promise<{ built: Built; entry: string }> {
  const dir = join(scratch, `${id}-${lane}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, `main.${ext}`);
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, lane === "wasm" ? "p.wasm" : "program"), outDir: dir, backend: lane });
  if (!res.ok) return { built: { refused: res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ") }, entry };
  return { built: { got: await laneRun(lane, res.binaryPath) }, entry };
}

/** A test id as a directory name. */
export const slug = (s: string): string => s.replace(/[^A-Za-z0-9]+/g, "-");
