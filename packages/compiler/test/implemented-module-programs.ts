/* The programs of GH #1107's suites: a `declare module "@x/m"` block, the file
 * m.ts that tsconfig `paths` names for it, and a main.ts. Node runs each one
 * through the loader that SEMANTICS.md S130 names. */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { compile, type CompileOptions } from "../src/index.js";
import { nativeRun, scratchDir } from "./top10-paperclip-rows.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

export type Backend = "wasm" | "wasm-native";
export interface Program {
  id: string;
  /** The body of the block for "@x/m". */
  block: string;
  /** m.ts, the file `paths` names for it. */
  file: string;
  main: string;
  /** Other files; "@x/n" leads to n.ts. */
  more?: Record<string, string>;
  /** The lowerings it takes, where not those its table expects
   * (wasm-gh1107-implemented-modules.test.ts). */
  lowerings?: string[];
}
export const program = (id: string, block: string, file: string, main: string, more: Record<string, string> = {}): Program => ({ id, block, file, main, more });

const LOADER = pathToFileURL(join(import.meta.dirname, "../../../tests/real-apps-top10/harness/node-src-loader.mjs")).href;
export const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, target: "es2022", module: "nodenext", allowImportingTsExtensions: true, noEmit: true, paths: { "@x/m": ["./m.ts"], "@x/n": ["./n.ts"] } },
  files: ["api.d.ts", "main.ts"],
});
const scratch = scratchDir("gh1107");
let count = 0;

export function write(p: Program): string {
  const dir = join(scratch, `p${count++}`);
  const files: Record<string, string> = {
    "package.json": `{"type":"module"}`,
    "tsconfig.json": TSCONFIG,
    "api.d.ts": `declare module "@x/m" {\n${p.block}\n}\n`,
    "m.ts": p.file,
    "main.ts": p.main,
    ...p.more,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text + "\n");
  }
  return join(dir, "main.ts");
}

export function nodeRun(args: string[]): { stdout: string; stderr: string; status: number | null } {
  return spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", LOADER, ...args], { encoding: "utf8", input: "" });
}

export const build = (entry: string, backend: Backend, more: Partial<CompileOptions> = {}): ReturnType<typeof compile> =>
  compile(entry, { outPath: join(dirname(entry), backend === "wasm" ? "p.wasm" : "program"), outDir: dirname(entry), backend, ...more });

export type Built = Awaited<ReturnType<typeof compile>>;
export const textOf = (res: Built): string => res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n");

export async function outputOf(res: Built, id: string, backend: Backend): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  if (!res.ok) throw new Error(`${id} refused on ${backend}: ${textOf(res)}`);
  if (backend === "wasm-native") return nativeRun(res.binaryPath, []);
  const r = await runWasm(res.binaryPath);
  return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
}

/** What a program that ends with exit 1 printed. */
export async function failed(res: Built, id: string, backend: Backend): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  if (!res.ok || backend === "wasm-native") return outputOf(res, id, backend);
  const r = await runWasmToTrap(res.binaryPath);
  return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 };
}
