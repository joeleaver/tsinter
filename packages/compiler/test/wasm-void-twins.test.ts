/* A closed slot adds no silent loss of its own (SEMANTICS.md S172).
 *
 * develop loses some values silently that become void. A program that needs a
 * closed slot is checked for that, and the check misses a few of the same
 * losses. This holds the line between the two: each program of
 * void-twins-rows.ts is compiled behind a member that only a closed slot
 * compiles. It must print what Node prints, stop by name or be refused. Where
 * it does none of these, its twin is compiled too, the same program behind a
 * plain member: it must be wrong in exactly the same way, and the program
 * marked with the issue of that loss.
 *
 * What fails here:
 *   - a program with no mark that is wrong. Where its twin is right, stops or
 *     is refused, the loss is the closed slot's own: fix that, don't mark it;
 *   - a marked program that is no longer wrong: take its mark off;
 *   - one that is wrong in another way than its twin. */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { TWINS, type Twin } from "./void-twins-rows.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const CLOSED = `interface Field { readonly name: string; readonly names?: string }
interface Api { choice<N extends string>(name: string): Field & { readonly names?: N } }
const api: Api = { choice(name: string) { return { name }; } };
console.log(api.choice<"a" | "b">("team").name);
`;
const PLAIN = `interface Field { readonly name: string }
interface Api { choice(name: string): Field }
const api: Api = { choice(name: string) { return { name }; } };
console.log(api.choice("team").name);
`;

type Lane = "wasm" | "wasm-native";
interface Out {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}
type Built = Out | "refused";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-void-twins-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function write(dir: string, src: string): string {
  mkdirSync(join(scratch, dir), { recursive: true });
  const entry = join(scratch, dir, "main.ts");
  writeFileSync(entry, `${src}\nexport {};\n`);
  return entry;
}

const run = (file: string, args: string[]): Promise<Out> =>
  new Promise((resolve, reject) => {
    const child = execFile(file, args, { encoding: "utf8" }, (error, stdout, stderr) => {
      if (error !== null && typeof error.code !== "number") reject(error);
      else resolve({ stdout, stderr, exitCode: error === null ? 0 : Number(error.code) });
    });
    child.stdin?.end();
  });

/** Node's answer: one for both lanes. */
const answers = new Map<string, Promise<Out>>();
function nodeRun({ id, body }: Twin): Promise<Out> {
  let answer = answers.get(id);
  if (answer === undefined) {
    answer = run(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", write(`${id}-node`, CLOSED + body)]);
    answers.set(id, answer);
  }
  return answer;
}

async function buildAndRun(dir: string, src: string, backend: Lane): Promise<Built> {
  const entry = write(dir, src);
  const outDir = join(entry, "..");
  const res = await compile(entry, { outPath: join(outDir, backend === "wasm" ? "p.wasm" : "program"), outDir, backend });
  if (!res.ok) return "refused";
  if (backend === "wasm-native") return run(res.binaryPath, []);
  const text = (r: { stdout: unknown; stderr: unknown }, exitCode: number): Out => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode });
  return runWasm(res.binaryPath).then((r) => text(r, r.exitCode), () => runWasmToTrap(res.binaryPath).then((r) => text(r, 1)));
}

type Kind = "right" | "stopped" | "refused" | "wrong";
function kindOf(node: Out, got: Built): Kind {
  if (got === "refused") return "refused";
  if (got.stdout === node.stdout && got.stderr === node.stderr && got.exitCode === node.exitCode) return "right";
  return got.exitCode === 1 && got.stderr.startsWith("tsinter: unsupported: ") && node.stdout.startsWith(got.stdout) ? "stopped" : "wrong";
}

/** What is against the line above, or null. `runTwin` is asked only where the
 * answer depends on the twin. */
async function against(node: Out, closed: Built, runTwin: () => Promise<Built>, loses: number | undefined): Promise<string | null> {
  const kind = kindOf(node, closed);
  if (kind !== "wrong") return loses === undefined ? null : `it is ${kind} now, and loses nothing: take the mark #${loses} off ${JSON.stringify({ node, closed })}`;
  const twin = await runTwin();
  const twinKind = kindOf(node, twin);
  const shown = JSON.stringify({ node, closed, twin });
  if (twinKind !== "wrong") return `it is wrong, and ${twinKind} without a closed slot: a loss of the closed slot's own ${shown}`;
  if (JSON.stringify(closed) !== JSON.stringify(twin)) return `it is wrong in another way than without a closed slot ${shown}`;
  return loses === undefined ? `it is wrong, with and without a closed slot, and has no mark ${shown}` : null;
}

describe("the line", () => {
  const out = (stdout: string, exitCode = 0, stderr = ""): Out => ({ stdout, stderr, exitCode });
  const node = out("team\n5\n");
  const lost = out("team\nundefined\n");
  const stop = out("team\n", 1, "tsinter: unsupported: a value may be lost\n");
  test.each([
    { id: "right", closed: node, twin: lost, says: null },
    { id: "stopped", closed: stop, twin: lost, says: null },
    { id: "refused", closed: "refused" as const, twin: lost, says: null },
    { id: "lost alike, marked", closed: lost, twin: lost, loses: 1, says: null },
    { id: "lost alike, not marked", closed: lost, twin: lost, says: /has no mark/ },
    { id: "lost, and right without", closed: lost, twin: node, loses: 1, says: /the closed slot's own/ },
    { id: "lost, and stopped without", closed: lost, twin: stop, loses: 1, says: /the closed slot's own/ },
    { id: "lost, and refused without", closed: lost, twin: "refused" as const, loses: 1, says: /the closed slot's own/ },
    { id: "lost in another way", closed: lost, twin: out("team\n0\n"), loses: 1, says: /in another way/ },
    { id: "marked and right", closed: node, twin: node, loses: 1, says: /take the mark #1 off/ },
    { id: "marked and stopped", closed: stop, twin: lost, loses: 1, says: /take the mark #1 off/ },
    { id: "a stop after a wrong line", closed: out("team\n0\n", 1, stop.stderr), twin: node, says: /the closed slot's own/ },
    { id: "a crash", closed: out("team\n", 1, "boom\n"), twin: node, says: /the closed slot's own/ },
  ])("$id", async ({ closed, twin, loses, says }) => {
    const said = await against(node, closed, () => Promise.resolve(twin), loses);
    if (says === null) expect(said).toBeNull();
    else expect(said).toMatch(says);
  });
});

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  // The members themselves: neither prints anything the other doesn't.
  test("both members compile", async () => {
    const team = { stdout: "team\n", stderr: "", exitCode: 0 };
    expect(await buildAndRun(`members-${backend}`, CLOSED, backend)).toEqual(team);
    expect(await buildAndRun(`members-${backend}-twin`, PLAIN, backend)).toEqual(team);
  });

  test.each(TWINS)("$id", async (row) => {
    const node = await nodeRun(row);
    expect(node.exitCode).toBe(0);
    const closed = await buildAndRun(`${row.id}-${backend}`, CLOSED + row.body, backend);
    const runTwin = (): Promise<Built> => buildAndRun(`${row.id}-${backend}-twin`, PLAIN + row.body, backend);
    expect(await against(node, closed, runTwin, row.loses)).toBeNull();
  });
});
