/* SEMANTICS.md S122: a user type predicate (`x is T` in an `if`, a
 * `.filter` callback, or an `asserts x is T` function) that answers true for
 * a value of another union member ends the program by name, at the narrowed
 * read or at the filter's retention of that element, where Node carries on
 * with the value. An honest predicate is Node-exact (corpus 3191, 3224).
 *
 * Every row equals Node (spawned at test time), or stops at the named
 * fence after printing Node's prefix, on the wasm lane and, in the second
 * describe, on the wasm-native lane. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-lying-pred-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface Row {
  id: string;
  /** The entry's source (written as main.ts unless `entry` names another). */
  src: string;
  entry?: string;
  /** Ends at a run-time fence whose message matches, after printing
   * exactly `stdout` (a prefix of Node's). */
  fence?: { text: RegExp; stdout: string };
}

const STOP = (line: number): RegExp =>
  new RegExp(`a value narrowed to one member of a union holds another member .*a type predicate \\('x is T'\\) answered true for a value of another member.*SEMANTICS\\.md S122\\) \\[SC1100 at .*main\\.ts:${line}\\]`);

/** The stop of a read over a union's array arms (exprs/array-union-read.ts). */
const ARRAY_STOP = (what: string, line: number): RegExp =>
  new RegExp(`${what} of a value narrowed to an array that holds another member of its union .*a type predicate \\('x is T'\\) answered true.*SEMANTICS\\.md S122\\) \\[SC1100 at .*main\\.ts:${line}\\]`);

const ROWS: Row[] = [
  {
    id: "PRED-01 a lying filter predicate stops at the element it keeps (Node keeps null in a string[])",
    src: `const a: (string | null)[] = ["a", null, "b"];
console.log("start");
const q = a.filter((x, i): x is string => i >= 0);
console.log(q.length);`,
    fence: { text: STOP(3), stdout: "start\n" },
  },
  {
    id: "PRED-02 a lying predicate VALUE in filter stops the same way",
    src: `function isStr(x: string | null): x is string {
  return true;
}
const a: (string | null)[] = ["a", null];
console.log("start");
console.log(a.filter(isStr).length);`,
    fence: { text: STOP(6), stdout: "start\n" },
  },
  {
    id: "PRED-03 a lying predicate in an if stops at the narrowed read (Node prints object null!)",
    src: `const isStr = (x: string | null): x is string => true;
const a: (string | null)[] = ["a", null];
for (const x of a) {
  if (isStr(x)) console.log(typeof x, x === null ? "null!" : x.length);
}`,
    fence: { text: STOP(4), stdout: "string 1\n" },
  },
  {
    id: "PRED-04 a lying assertion function stops at the narrowed read",
    src: `function assertStr(x: string | null): asserts x is string {}
const a: (string | null)[] = [null];
console.log("start");
const x = a[0] !== undefined ? a[0] : "z";
assertStr(x);
console.log(x === null ? "null!" : x.length);`,
    fence: { text: STOP(6), stdout: "start\n" },
  },
  {
    id: "PRED-05 an honest written predicate with the index matches Node",
    src: `const a: (string | null)[] = ["a", null, "b", "c"];
const q = a.filter((x, i): x is string => x !== null && i !== 2);
console.log(q, q.map((s) => s.length));`,
  },
  {
    id: "PRED-06 a lying list predicate over two tuple arms stops at .length of a string (Node prints 3)",
    src: `const isList = (v: unknown): v is readonly unknown[] => true;
type V = readonly [number, number, number] | readonly [number, number, number, number] | string;
const size = (v: V): string => {
  return isList(v) ? "list " + v.length : "no";
};
console.log(size([1, 2, 3, 4]));
console.log(size("abc"));`,
    fence: { text: ARRAY_STOP("reading 'length'", 4), stdout: "list 4\n" },
  },
  {
    id: "PRED-07 a lying list predicate over two array arms stops at an element read of a string",
    src: `const isList = (v: unknown): v is readonly unknown[] => true;
const at = (v: readonly number[] | readonly boolean[] | string, i: number): string => {
  return isList(v) ? "at " + v[i] : "no";
};
console.log(at([true, false], 1));
console.log(at("abc", 1));`,
    fence: { text: ARRAY_STOP("reading an element", 3), stdout: "at false\n" },
  },
  {
    id: "PRED-08 a lying list predicate over one array arm stops at for...of over a string",
    src: `const isList = (v: unknown): v is readonly unknown[] => true;
const sum = (v: readonly number[] | string): string => {
  if (!isList(v)) return "no";
  let s = "";
  for (const x of v) s += x;
  return s;
};
console.log(sum([1, 2]));
console.log(sum("xy"));`,
    fence: { text: STOP(5), stdout: "12\n" },
  },
  {
    id: "PRED-09 a string written through the name Array.isArray narrowed to any[] never lands in a number[] (S115)",
    src: `const poke = (p: readonly number[]): string => {
  if (!Array.isArray(p)) return "no";
  console.log(p.length);
  p[0] = "x";
  return p.join();
};
console.log(poke([1, 2]));`,
    fence: { text: /Cannot store a value that is not a number into a 'number\[\]' element .*SEMANTICS\.md S115\) \[SC1090/, stdout: "2\n" },
  },
];

function write(row: Row, backend: string): string {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, row.entry ?? "main.ts");
  writeFileSync(entry, row.src + "\n");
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

async function check(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const entry = write(row, backend);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = nodeRun(entry);
  expect(node.exitCode).toBe(0);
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
  expect(got, row.id).toEqual(node);
}

describe("S122: a lying user type predicate (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("S122: a lying user type predicate (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
