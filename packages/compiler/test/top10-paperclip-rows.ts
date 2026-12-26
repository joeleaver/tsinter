/* Shared row runner for the paperclip blocker rows
 * (wasm-top10-paperclip-*.test.ts): each row is a tiny project, without
 * third-party code, that reproduces one construct the paperclip CLI
 * (tests/real-apps-top10) needed. It runs under Node (spawned at test
 * time) and on a WasmGC lane, and stdout, stderr and the exit code must
 * match byte for byte. Rows default to a project with @types/node (the
 * vendored copy in tests/fixtures/node-types), as paperclip has. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, expect } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const nodeTypes = join(import.meta.dirname, "../../../tests/fixtures/node-types/node_modules");
const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true } });

export interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface Row {
  id: string;
  /** file name → source; the entry is `main.ts` or `main.js`. */
  files: Record<string, string>;
  /** Default true: link the vendored @types/node into the project. */
  nodeTypes?: boolean;
  /** link path → target (relative to the link's directory), e.g. a
   * workspace member's node_modules symlink. */
  links?: Record<string, string>;
  /** No tsconfig.json at the project root (only the files' own). */
  noTsconfig?: boolean;
  /** The entry's path when it is not the `main.*` file written (e.g. the
   * same file reached through a symlinked directory). */
  entry?: string;
  /** --npm-static for the build: these packages' JavaScript compiles
   * statically (a package with shipped declarations types the program by
   * them, SEMANTICS.md S133). */
  npmStatic?: readonly string[] | "auto";
  /** runCrash's build takes --dynamic. */
  dynamic?: true;
  /** Environment changes for the run (Node's and the compiled program's
   * alike): a string sets the variable, undefined removes it. */
  env?: Record<string, string | undefined>;
}

/** The row's environment for the in-process wasm host. */
const hostEnvOf = (row: Row): { env: [string, string][] } | undefined =>
  row.env ? { env: Object.entries(row.env).filter((e): e is [string, string] => e[1] !== undefined) } : undefined;

function envOf(row: Row): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [k, v] of Object.entries(row.env ?? {})) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

export function scratchDir(tag: string): string {
  const scratch = mkdtempSync(join(tmpdir(), `tsinter-${tag}-`));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));
  return scratch;
}

function write(scratch: string, row: Row, backend: string): string {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  if (row.nodeTypes !== false) {
    if (Object.keys(row.files).some((f) => f.startsWith("node_modules/"))) {
      // The row ships packages of its own: a real node_modules holding
      // them, with the vendored @types/node entries linked in one by one
      // (never writing through a link into the shared fixture).
      mkdirSync(join(dir, "node_modules"), { recursive: true });
      for (const e of readdirSync(nodeTypes)) symlinkSync(join(nodeTypes, e), join(dir, "node_modules", e));
    } else {
      symlinkSync(nodeTypes, join(dir, "node_modules"));
    }
  }
  if (row.noTsconfig !== true) writeFileSync(join(dir, "tsconfig.json"), TSCONFIG);
  let entry = "";
  for (const [name, src] of Object.entries(row.files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), src + "\n");
    if (/(^|\/)main\.[cm]?[jt]s$/.test(name)) entry = join(dir, name);
  }
  for (const [link, target] of Object.entries(row.links ?? {})) {
    mkdirSync(join(dir, link, ".."), { recursive: true });
    symlinkSync(target, join(dir, link));
  }
  return row.entry !== undefined ? join(dir, row.entry) : entry;
}

function nodeRun(file: string, args: string[], env?: NodeJS.ProcessEnv): Out {
  const r = spawnSync(process.execPath, [file, ...args], { encoding: "utf8", input: "", ...(env ? { env } : {}) });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

export async function nativeRun(path: string, args: string[], env?: NodeJS.ProcessEnv): Promise<Out> {
  try {
    const p = run(path, args, { encoding: "utf8", ...(env ? { env } : {}) });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, exitCode: err.code };
  }
}

/** A row whose program must REFUSE at build time with a diagnostic whose
 * message contains `expected` (the loud-refusal half of a construct). */
export async function checkRefuses(scratch: string, row: Row, expected: string, absent?: string, backend: "wasm" | "wasm-native" = "wasm"): Promise<void> {
  const entry = write(scratch, row, `refuse-${backend}`);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend, ...(row.npmStatic !== undefined ? { npmStatic: row.npmStatic } : {}) });
  expect(res.ok, row.id).toBe(false);
  const text = res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n");
  expect(text).toContain(expected);
  if (absent !== undefined) expect(text).not.toContain(absent);
}

/** A row whose program BUILDS for `backend` (the wasm lane's in-process
 * host has no real child_process, so child rows only build there). */
export async function checkBuilds(scratch: string, row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const entry = write(scratch, row, `${backend}-build`);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend, ...(row.npmStatic !== undefined ? { npmStatic: row.npmStatic } : {}) });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
}

/** A row whose program runs as Node does up to a construct this build
 * stops at by name (SEMANTICS.md S122): our stdout is Node's up to the
 * fence (`nodeStdoutPrefix`, checked against Node's own run), stderr
 * names the fence, and the exit code is 1 (on the wasm lane: the program
 * traps after writing that stderr line). */
export async function checkFenced(scratch: string, row: Row, backend: "wasm" | "wasm-native", nodeStdoutPrefix: string, fence: string): Promise<void> {
  const entry = write(scratch, row, `${backend}-fence`);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend, ...(row.npmStatic !== undefined ? { npmStatic: row.npmStatic } : {}) });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = nodeRun(entry, []);
  expect(node.stdout.startsWith(nodeStdoutPrefix), `${row.id}: Node's stdout ${JSON.stringify(node.stdout)}`).toBe(true);
  // On the wasm lane the fence is a trap, the tier's exit-1 channel.
  const got: Out = backend === "wasm"
    ? await runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 }))
    : await nativeRun(res.binaryPath!, []);
  expect(got.stdout, row.id).toBe(nodeStdoutPrefix);
  expect(got.stderr, row.id).toContain(`tsinter: unsupported: ${fence}`);
  expect(got.exitCode, row.id).toBe(1);
}

/** A fenced row's report names `suffix` (e.g. "main.ts:8]": the line of
 * the construct that stopped it). */
export async function checkFencedLine(scratch: string, row: Row, suffix: string): Promise<void> {
  const entry = write(scratch, row, "wasm-native-line");
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, "program"), outDir: dir, backend: "wasm-native", ...(row.npmStatic !== undefined ? { npmStatic: row.npmStatic } : {}) });
  if (!res.ok) throw new Error(`${row.id} refused: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const got = await nativeRun(res.binaryPath!, []);
  const line = got.stderr.split("\n").find((l) => l.startsWith("tsinter: unsupported: ")) ?? "";
  expect(line.endsWith(suffix), `${row.id}: ${line}`).toBe(true);
}

/** What Node and the compiled program print and exit with. */
export async function runBoth(scratch: string, row: Row, backend: "wasm" | "wasm-native"): Promise<{ node: Out; got: Out }> {
  const entry = write(scratch, row, backend);
  const dir = join(entry, "..");
  const args: string[] = [];
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend, ...(row.npmStatic !== undefined ? { npmStatic: row.npmStatic } : {}) });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = nodeRun(entry, args, envOf(row));
  const got: Out = backend === "wasm"
    ? await runWasm(res.binaryPath!, hostEnvOf(row)).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }))
    : await nativeRun(res.binaryPath!, args, envOf(row));
  return { node, got };
}

export async function checkRow(scratch: string, row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const { node, got } = await runBoth(scratch, row, backend);
  expect(got, row.id).toEqual(node);
}

/** A row where a registered difference (SEMANTICS.md) shows: Node prints
 * `nodeStdout`, the compiled program `ours`, and both end normally. */
export async function checkDiffers(scratch: string, row: Row, backend: "wasm" | "wasm-native", nodeStdout: string, ours: string): Promise<void> {
  const { node, got } = await runBoth(scratch, row, backend);
  expect(node, `${row.id}: Node`).toEqual({ stdout: nodeStdout, stderr: "", exitCode: 0 });
  expect(got, row.id).toEqual({ stdout: ours, stderr: "", exitCode: 0 });
}

/** A row whose program an error ends, in Node and here: both runs. The wasm
 * lane's exit-1 channel is a trap. */
export async function runCrash(scratch: string, row: Row, backend: "wasm" | "wasm-native"): Promise<{ node: Out; got: Out }> {
  const entry = write(scratch, row, `${backend}-crash`);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend, dynamic: row.dynamic });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const got: Out = backend === "wasm"
    ? await runWasmToTrap(res.binaryPath!, hostEnvOf(row)).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 }))
    : await nativeRun(res.binaryPath!, [], envOf(row));
  return { node: nodeRun(entry, [], envOf(row)), got };
}
