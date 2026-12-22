/* GH #893: a member a Uint8Array, Buffer or DataView inherits, read off a
 * dynamic value, never reads `undefined`: it gives Node's answer, or stops
 * by name (SEMANTICS.md S015's GH #893 amendment). Names Node does not have
 * and out-of-range indexes stay `undefined`. Every row runs against Node
 * (spawned at test time), on the wasm lane and on wasm-native. A stop ends
 * the program, so each stop is a row of its own. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh893-"));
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
  /** Node's own exit code, where the read throws there too (default 0). */
  nodeExit?: number;
  /** Ends at a run-time fence whose message matches, after printing
   * exactly `stdout` (a prefix of Node's). */
  fence?: { text: RegExp; stdout: string };
}

/** Holds `value` in an `any` and reads member `key` of it by a run-time key,
 * after printing its `typeof length`. */
const keyed = (value: string, key: string): string =>
  `const u: any = ${value};
const names: any[] = ["length", ${JSON.stringify(key)}];
for (const k of names) console.log(k, typeof u[k]);`;

const stop = (id: string, value: string, key: string, cls: string, noun: string, length = "number"): Row => ({
  id,
  src: keyed(value, key),
  fence: { text: new RegExp(`'${cls}\\.prototype\\.${key}' on ${noun} held in a dynamic value is not supported yet`), stdout: `length ${length}\n` },
});

const ROWS: Row[] = [
  stop("GH893-01 Uint8Array slice", "new Uint8Array([1, 2, 3])", "slice", "TypedArray", "a typed array"),
  stop("GH893-02 Uint8Array buffer", "new Uint8Array([1, 2, 3])", "buffer", "TypedArray", "a typed array"),
  stop("GH893-03 Uint8Array __defineGetter__", "new Uint8Array([1, 2, 3])", "__defineGetter__", "TypedArray", "a typed array"),
  stop("GH893-04 Buffer readUInt8", 'Buffer.from("abc")', "readUInt8", "Buffer", "a Buffer"),
  stop("GH893-05 Buffer fill", 'Buffer.from("abc")', "fill", "TypedArray", "a typed array"),
  {
    id: "GH893-06 DataView getInt8",
    src: `const u: any = new DataView(new ArrayBuffer(4));
const names: any[] = ["byteLength", "BYTES_PER_ELEMENT", "readUInt8", "slice", "getInt8"];
for (const k of names) console.log(k, typeof u[k]);`,
    fence: {
      text: /'DataView\.prototype\.getInt8' on a DataView held in a dynamic value is not supported yet/,
      stdout: "byteLength number\nBYTES_PER_ELEMENT undefined\nreadUInt8 undefined\nslice undefined\n",
    },
  },
  {
    id: "GH893-07 the issue's call through a run-time key",
    src: `const u: any = new Uint8Array([1, 2, 3]);
const k: any = ["indexOf"][0];
console.log(u.length);
console.log(u[k](2));`,
    fence: { text: /'TypedArray\.prototype\.indexOf' on a typed array held in a dynamic value is not supported yet/, stdout: "3\n" },
  },
  {
    // Node throws a TypeError: a strict function has no `caller` to read.
    id: "GH893-08 a function's caller under a run-time key",
    nodeExit: 1,
    src: `const f: any = () => 1;
const names: any[] = ["length", "caller"];
for (const k of names) console.log(k, typeof f[k]);`,
    fence: { text: /reading 'caller' of a function held as a dynamic value/, stdout: "length number\n" },
  },
  {
    id: "GH893-09 a JavaScript source stops too, by key",
    entry: "main.js",
    src: `function go(o, k) { console.log(typeof o[k]); }
const u = new Uint8Array([1, 2]);
go(u, "length");
go(u, "nope");
go(u, "fill");`,
    fence: { text: /'TypedArray\.prototype\.fill' on a typed array held in a dynamic value is not supported yet/, stdout: "number\nundefined\n" },
  },
  {
    id: "GH893-10 names Node does not have, indexes and BYTES_PER_ELEMENT",
    src: `const values: any[] = [new Uint8Array([7, 8]), Buffer.from("ab")];
const names: any[] = ["BYTES_PER_ELEMENT", "nope", "Slice", "", "getInt8", "size", "then", 0, "1", 2, 99, "2", "length", "byteLength"];
for (const u of values) for (const k of names) console.log(k, u[k]);
const u: any = values[0];
console.log(u.nope, u["nope"], u.BYTES_PER_ELEMENT);
const plain: any = JSON.parse('{"slice": 1, "buffer": 2}');
for (const k of ["slice", "buffer", "readUInt8"] as any[]) console.log(plain[k]);`,
  },
  {
    id: "GH893-11 slice and at are functions where node:net brings them",
    src: `import * as net from "node:net";
const values: any[] = [Buffer.from("hello"), new Uint8Array([1, 2, 3, 4])];
const s: any = "slice";
const a: any = "at";
for (const u of values) {
  const r = u[s](1, 3);
  r[0] = 65;
  console.log(typeof u[s], r, u, u[a](-1), u[a](9), u[s] === u[s], u[s].name, u[s].length, u[a].name, u[a].length);
}
console.log(values[0][s] === values[1][s], values[0][a] === values[1][a], String(values[1][s]));
const m = values[0][s];
console.log(m.call(values[0], 2).length);
if (process.argv.length > 7) net.createServer(() => {}).close();`,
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
  expect(node.exitCode).toBe(row.nodeExit ?? 0);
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

describe("GH #893: inherited members of a dynamic byte array (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("GH #893: inherited members of a dynamic byte array (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
