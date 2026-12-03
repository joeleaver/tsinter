/* One process of the pool: builds a program with the compiler named on the command line, runs it and Node, and answers
 * with the verdict. It may crash or hang: the pool watches it. */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { AssertResult, Class, Diagnostic, Run, Verdict } from "./classify.js";
import type { Task } from "./pool.js";

const { classifyRefusal, classifyRun } = (await import("./classify.js")) as typeof import("./classify.js");
const [compilerPath, dir, limit, mode] = process.argv.slice(2) as [string, string, string, "assert" | "overlay" | "plain"];
const RUN_LIMIT_MS = Number(limit);
const ASSERT = mode === "assert";
const OVERLAY = mode === "overlay";

type AssertStats = Omit<AssertResult, "fired" | "unitsGivenUp"> & { unitsGivenUp: readonly string[] };
type Compile = (
  entry: string,
  options: { outPath: string; outDir: string; backend: "wasm-native"; narrowingAssert?: boolean; narrowingOverlay?: boolean },
) => Promise<{ ok: true; binaryPath: string; narrowingAssert?: AssertStats } | { ok: false; diagnostics: Diagnostic[] }>;
const { compile } = (await import(pathToFileURL(compilerPath).href)) as { compile: Compile };

function execute(file: string, args: string[]): Promise<Run> {
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, RUN_LIMIT_MS);
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => err.push(d));
    const done = (status: number | null, signal: string | null, extra = ""): void => {
      clearTimeout(timer);
      resolve({ stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() + extra, status, signal, timedOut });
    };
    child.on("error", (e) => done(null, "SPAWN", String(e)));
    child.on("close", done);
  });
}

async function judge(source: string): Promise<Verdict> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, source);
  const built = await compile(entry, { outPath: join(dir, "prog"), outDir: dir, backend: "wasm-native", ...(ASSERT ? { narrowingAssert: true } : {}), ...(OVERLAY ? { narrowingOverlay: true } : {}) });
  if (!built.ok) return classifyRefusal(built.diagnostics);
  const flags = ["--experimental-transform-types", "--disable-warning=ExperimentalWarning"];
  const [node, ours] = await Promise.all([execute(process.execPath, [...flags, entry]), execute(built.binaryPath, [])]);
  const verdict = classifyRun(node, ours);
  if (!ASSERT) return verdict;
  const stats = built.narrowingAssert;
  if (stats === undefined) return { class: "crash", detail: "assert mode: the build reported no counts" };
  const fired = /[^\n]*\[SC9003[^\n]*/.exec(ours.stderr)?.[0] ?? null;
  const caught = /[^\n]*\[SC9004[^\n]*/.exec(ours.stderr)?.[0] ?? null;
  return { ...verdict, assert: { ...stats, unitsGivenUp: stats.unitsGivenUp.length, fired, caught } };
}

process.on("message", (task: Task) => {
  judge(task.source)
    .catch((e): Verdict => ({ class: "crash" satisfies Class, detail: String(e).replace(/\s+/g, " ").slice(0, 300) }))
    .then((verdict) => process.send!({ name: task.name, verdict }));
});
process.on("disconnect", () => process.exit(0));
process.send!("ready");
