/* The programs of GH #928's tests: helpers they may call, and the run of each
 * row on the wasm and wasm-native lanes against Node (spawned at test time).
 * A row's programs run one after another in one program, except the crashing
 * and the `alone` ones. They call `later`, never setTimeout: no output
 * depends on how fast the machine is. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

/** Helpers and imports, added to a program only where it uses them. */
const HELPERS: [string, string][] = [
  [
    "log",
    `const log = (...a: any[]): void => { console.log(a.map(String).join(" ")); };`,
  ],
  // A clock of its own: the steps run one after another in the order of their
  // times, equal times in the order they were asked for, each in a turn of
  // its own. Real timers a few ms apart may swap or meet on a busy machine.
  [
    "later",
    `interface Step { due: number; run: () => void; }
const steps: Step[] = [];
let clock = 0;
let ticking = false;
function nextStep(): void {
  const step = steps.shift();
  if (step === undefined) { ticking = false; return; }
  setTimeout(nextStep, 1);
  clock = step.due;
  step.run();
}
function later(run: () => void, ms: number): void {
  const due = clock + ms;
  let i = steps.length;
  while (i > 0 && steps[i - 1]!.due > due) i--;
  steps.splice(i, 0, { due, run });
  if (!ticking) { ticking = true; setTimeout(nextStep, 1); }
}`,
  ],
  [
    "sleep",
    `const sleep = (ms: number): Promise<void> => new Promise<void>((r) => { later(() => r(), ms); });`,
  ],
  [
    "ev",
    `const ev = (n: string, s: Readable): void => { s.on("close", () => log(n, "close")); s.on("end", () => log(n, "end")); };`,
  ],
  [
    "er",
    `const er = (n: string, s: Readable): void => { s.on("error", (e: Error) => log(n, "error", e.name, e.message)); };`,
  ],
  [
    "st",
    `const st = (s: Readable): string => [s.destroyed, s.readableEnded, s.errored ? s.errored.message : "null"].join("/");`,
  ],
  [
    "loop",
    `async function loop(n: string, s: Readable): Promise<void> {
  try { for await (const c of s) { log(n, "chunk", c.toString()); } log(n, "done", st(s)); }
  catch (e) { log(n, "caught", (e as Error).name, (e as Error).message, st(s)); }
}`,
  ],
  [
    "plain",
    `async function plain(n: string, s: Readable): Promise<void> {
  try { for await (const c of s) { log(n, "chunk", c.toString()); } log(n, "done"); }
  catch (e) { log(n, "caught", (e as Error).name, (e as Error).message); }
}`,
  ],
  [
    "loopB",
    `async function loopB(n: string, s: Readable, body: (c: string) => void): Promise<void> {
  try { for await (const c of s) { log(n, "chunk", c.toString()); body(c.toString()); } log(n, "done", st(s)); }
  catch (e) { log(n, "caught", (e as Error).name, (e as Error).message, st(s)); }
}`,
  ],
  [
    "slow",
    `async function slow(n: string, s: Readable, ms: number): Promise<void> {
  try { for await (const c of s) { log(n, "chunk", c.toString()); await sleep(ms); log(n, "body end"); } log(n, "done", st(s)); }
  catch (e) { log(n, "caught", (e as Error).name, (e as Error).message, st(s)); }
}`,
  ],
];
const STREAM_NAMES = ["Readable", "Writable", "PassThrough", "Transform", "Duplex", "pipeline", "finished"];

function withHelpers(body: string): string {
  let text = body;
  for (const [name, source] of [...HELPERS].reverse()) if (new RegExp(`\\b${name}\\(`).test(text)) text = `${source}\n${text}`;
  const names = STREAM_NAMES.filter((n) => new RegExp(`\\b${n}\\b`).test(text));
  return `import { ${names.join(", ")} } from "node:stream";\n${text}\n`;
}

export interface Row {
  id: string;
  /** The program ends with an uncaught error in Node. */
  crashes: boolean;
  cases: string[];
  /** The one case runs at the top level, not from a timer. */
  alone?: true;
  /** The one case is a whole CommonJS program. */
  js?: true;
}

interface Out {
  stdout: string;
  exitCode: number;
}

function spawned(cmd: string, args: string[]): Out & { stderr: string } {
  const r = spawnSync(cmd, args, { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

function source(row: Row): string {
  for (const c of row.cases) if (c.includes("setTimeout")) throw new Error(`${row.id}: use later(), not setTimeout`);
  if (row.js) return row.cases[0]!;
  if (row.crashes || row.alone) return withHelpers(row.cases.join("\n"));
  const fns = row.cases.map((c, i) => `function case${i}(): void {\n${c}\n}\nlater(() => { log("-- ${i}"); case${i}(); }, ${i * 1000});`);
  return withHelpers(fns.join("\n"));
}

/** Runs every row on both lanes against Node. Call once, at a test file's top
 * level. */
export function testRows(title: string, rows: Row[]): void {
  const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh928-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));
  describe.for(["wasm", "wasm-native"] as const)(`${title} (%s lane)`, (backend) => {
    test.for(rows.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
      const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
      mkdirSync(dir, { recursive: true });
      const entry = join(dir, row.js ? "main.cjs" : "main.ts");
      writeFileSync(entry, source(row));
      const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
      if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
      const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
      expect(node.exitCode !== 0, node.stderr).toBe(row.crashes);
      if (backend === "wasm-native") {
        const own = spawned(res.binaryPath!, []);
        expect(own.stdout).toBe(node.stdout);
        expect(own.exitCode !== 0, own.stderr).toBe(row.crashes);
      } else {
        // Each throws where the other is expected.
        const own = row.crashes ? await runWasmToTrap(res.binaryPath!) : await runWasm(res.binaryPath!);
        expect(own.stdout).toBe(node.stdout);
      }
    }, 600_000);
  });
}
