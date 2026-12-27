/* A row of a GH #171 suite: one program that, on a WasmGC lane, equals Node
 * (spawned at test time), stops at the named fence after printing Node's
 * prefix, prints a known wrong answer, or refuses the build. */
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, expect } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const NODE_TYPES = join(import.meta.dirname, "../../../tests/fixtures/node-types/node_modules");
const NODE_TYPES_TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true } });
const scratch = mkdtempSync(join(tmpdir(), "tsinter-rows-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface Row {
  id: string;
  /** The entry's source (written as main.ts unless `entry` names another). */
  src: string;
  entry?: string;
  /** A tsconfig.json written beside the entry (its compiler options). */
  tsconfig?: string;
  /** Other files written beside the entry (a tsconfig.json, a module), by name. */
  files?: Record<string, string>;
  /** The project has @types/node (the vendored tests/fixtures/node-types). */
  nodeTypes?: true;
  /** Ends at a run-time fence whose message matches, after printing
   * exactly `stdout` (a prefix of Node's). */
  fence?: { text: RegExp; stdout: string };
  /** A known gap: prints exactly `stdout`, where Node prints something else.
   * Whoever closes `issue` drops this from the row, which then equals Node. */
  gap?: { issue: string; stdout: string; /** Exactly what Node prints, where the row is to show it. */ node?: string; /** Ends with exit 1, saying this. */ raises?: RegExp; /** Ends with this code, not 0. */ exit?: number };
  /** Node ends with this code, not 0. What stands on stderr is then only
   * asked for as such: an uncaught error is reported in other words. */
  exit?: number;
  /** With exit: what both say on stderr, where it matters which error it is. */
  says?: RegExp;
  /** The build stops with a diagnostic matching this. */
  refuses?: RegExp;
  /** With refuses: what the diagnostics' messages must say. */
  refusesText?: RegExp;
  /** With refuses: what each diagnostic's message must match. */
  refusesWith?: RegExp;
  /** With refuses: what the diagnostics' hints must say. */
  refusesHint?: RegExp;
  /** Built with --dynamic (CompileOptions.dynamic). */
  dynamic?: true;
  /** Built in narrowing assert mode (CompileOptions.narrowingAssert). */
  narrowingAssert?: true;
  /** Built with the narrowing overlay (CompileOptions.narrowingOverlay). */
  narrowingOverlay?: true;
  /** With narrowingOverlay: what the build's overlay stats must include. */
  overlay?: { widened?: number; putBack?: number; putBackByLowering?: number };
}

function write(row: Row, backend: string): string {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, row.entry ?? "main.ts");
  writeFileSync(entry, row.src + "\n");
  if (row.tsconfig !== undefined) writeFileSync(join(dir, "tsconfig.json"), row.tsconfig + "\n");
  for (const [name, text] of Object.entries(row.files ?? {})) writeFileSync(join(dir, name), text);
  if (row.nodeTypes) {
    if (row.tsconfig === undefined) writeFileSync(join(dir, "tsconfig.json"), NODE_TYPES_TSCONFIG);
    // A row that runs with the overlay off and on writes its project twice.
    if (!existsSync(join(dir, "node_modules"))) symlinkSync(NODE_TYPES, join(dir, "node_modules"));
  }
  return entry;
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

export async function check(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const entry = write(row, backend);
  const dir = join(entry, "..");
  const res = await compile(entry, {
    outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"),
    outDir: dir,
    backend,
    dynamic: row.dynamic,
    narrowingAssert: row.narrowingAssert,
    narrowingOverlay: row.narrowingOverlay,
  });
  if (row.overlay !== undefined) expect(res.ok ? res.narrowingOverlay : undefined, row.id).toMatchObject(row.overlay);
  if (row.refuses !== undefined) {
    expect(res.ok).toBe(false);
    expect(res.ok ? "" : res.diagnostics.map((d) => d.code).join(" ")).toMatch(row.refuses);
    if (row.refusesText !== undefined) expect(res.ok ? "" : res.diagnostics.map((d) => d.message).join("\n")).toMatch(row.refusesText);
    if (row.refusesWith !== undefined) for (const d of res.ok ? [] : res.diagnostics) expect(d.message).toMatch(row.refusesWith);
    if (row.refusesHint !== undefined) expect(res.ok ? "" : res.diagnostics.map((d) => d.hint ?? "").join("\n"), row.id).toMatch(row.refusesHint);
    return;
  }
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = nodeRun(entry);
  expect(node.exitCode).toBe(row.exit ?? 0);
  if (row.fence !== undefined) {
    const got: Out = backend === "wasm"
      ? await runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 }))
      : await nativeRun(res.binaryPath!);
    expect(got.exitCode).toBe(1);
    expect(got.stdout).toBe(row.fence.stdout);
    expect(node.stdout.startsWith(got.stdout)).toBe(true);
    expect(got.stderr.split("\n")[0]).toMatch(/^tsinter: unsupported: /);
    expect(got.stderr.split("\n")[0]).toMatch(row.fence.text);
    return;
  }
  const got: Out = backend === "wasm"
    ? await runWasm(res.binaryPath!).then(
        (r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }),
        // A trap is the tier's exit-1 channel: compare what it printed.
        () => runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 })),
      )
    : await nativeRun(res.binaryPath!);
  if (row.gap !== undefined) {
    const known = `${row.id}: a known gap, ${row.gap.issue}; once that is closed, drop the row's \`gap\``;
    expect(node.stdout, known).not.toBe(row.gap.stdout);
    if (row.gap.node !== undefined) expect(node.stdout, row.id).toBe(row.gap.node);
    if (row.gap.raises !== undefined) {
      expect({ ...got, stderr: "" }, known).toEqual({ stdout: row.gap.stdout, stderr: "", exitCode: 1 });
      expect(got.stderr, known).toMatch(row.gap.raises);
      return;
    }
    expect(got, known).toEqual({ stdout: row.gap.stdout, stderr: "", exitCode: row.gap.exit ?? 0 });
    return;
  }
  const seen = (o: Out): Out => (row.exit === undefined ? o : { ...o, stderr: o.stderr === "" ? "" : "(something)" });
  expect(seen(got), row.id).toEqual(seen(node));
  if (row.says !== undefined) for (const o of [node, got]) expect(o.stderr, row.id).toMatch(row.says);
}
