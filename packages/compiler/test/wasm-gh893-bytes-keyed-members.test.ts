/* GH #893: a member a Uint8Array, Buffer or DataView inherits, read off a
 * dynamic value, never reads `undefined`: a method reads as Node's function,
 * an accessor gives Node's answer or stops by name, and so does a call
 * (SEMANTICS.md S015's GH #893 amendment). Names Node does not have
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

/** Passes `args` to `body`, a function of a JavaScript source or, with its
 * parameters `any`, of a TypeScript one: dynamic values in both. */
const inBoth = (id: string, params: string, body: string, args: string, rest: Omit<Row, "id" | "src" | "entry"> = {}): Row[] => [
  { id: `${id}-js`, entry: "main.js", src: `function go(${params}) {\n${body}\n}\ngo(${args});`, ...rest },
  { id: `${id}-ts`, src: `function go(${params.split(", ").map((p) => `${p}: any`).join(", ")}): any {\n${body}\n}\ngo(${args});`, ...rest },
];

/** Reads accessor `key`, which stops, after printing `typeof length`. */
const stop = (id: string, value: string, key: string, cls: string, noun: string): Row => ({
  id,
  src: `const u: any = ${value};
const names: any[] = ["byteLength", ${JSON.stringify(key)}];
for (const k of names) console.log(k, typeof u[k]);`,
  fence: { text: new RegExp(`'${cls}\\.prototype\\.${key}' on ${noun} held in a dynamic value is not supported yet`), stdout: "byteLength number\n" },
});

/** Every member name of the prototypes in question, and near misses. */
const MEMBER_NAMES = ((): string[] => {
  const names = new Set<string>();
  for (const p of [Buffer.prototype, Object.getPrototypeOf(Uint8Array.prototype), DataView.prototype, Object.prototype, Array.prototype]) {
    for (const k of Object.getOwnPropertyNames(p)) names.add(k);
  }
  for (const k of [...names]) for (const near of [`${k}x`, k.slice(0, -1), k.toLowerCase(), k.toUpperCase(), k.replace("I", "i"), k.replace("i", "I")]) names.add(near);
  // stops (rows 02 to 05), or answered elsewhere
  for (const k of ["constructor", "buffer", "parent", "__proto__", "length", "byteLength"]) names.delete(k);
  return [...names];
})();

/** For each value: every function member's name, length and identity, and
 * which names share one function. */
const survey = (values: string): string => `function go(names, values) {
  const first = [];
  for (const u of values) {
    const seen = [];
    const at = [];
    for (const k of names) {
      const f = u[k];
      if (k === "byteOffset" || k === "offset") { console.log(k, typeof f); continue; }
      if (typeof f !== "function") { if (f !== undefined) console.log(k, "is", f); continue; }
      console.log(k, JSON.stringify(f.name), f.length, f === u[k]);
      let j = 0;
      for (const g of seen) { if (g === f) console.log(k, "is", at[j]); j++; }
      seen.push(f);
      at.push(k);
      if (first.length > 0) console.log(first[0][k] === f);
    }
    first.push(u);
  }
}
go(${JSON.stringify(MEMBER_NAMES)}, [${values}]);`;

const NOT_YET = /this operation on a typed array or .* held in a dynamic value is not supported yet/;

const ROWS: Row[] = [
  { id: "GH893-01 every member of a Uint8Array, Buffer and DataView", entry: "main.js", src: survey('new Uint8Array([1]), Buffer.from("ab"), new DataView(new ArrayBuffer(2)), new Uint8Array([2])') },
  stop("GH893-02 Uint8Array buffer", "new Uint8Array([1, 2, 3])", "buffer", "TypedArray", "a typed array"),
  stop("GH893-03 Buffer parent", 'Buffer.from("abc")', "parent", "Buffer", "a Buffer"),
  stop("GH893-04 DataView buffer", "new DataView(new ArrayBuffer(4))", "buffer", "DataView", "a DataView"),
  stop("GH893-05 Uint8Array __proto__", "new Uint8Array([1, 2, 3])", "__proto__", "Object", "a typed array"),
  { id: "GH893-06 every member of the other typed arrays", entry: "main.js", src: survey("new Uint32Array([1]), new Float64Array([2])") },
  {
    id: "GH893-07 the issue's call through a run-time key",
    src: `const u: any = new Uint8Array([1, 2, 3]);
const k: any = ["indexOf"][0];
console.log(u.length);
console.log(u[k](2));`,
    fence: { text: NOT_YET, stdout: "3\n" },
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
  ...inBoth("GH893-09 the toJSON test", "v, w", `for (const x of [v, w, { toJSON() { return 7; } }]) {
  let y = x;
  if (y && typeof y.toJSON === "function") y = y.toJSON();
  console.log(JSON.stringify(y));
}`, 'Buffer.from("ab"), new Uint8Array([1, 2])'),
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
    id: "GH893-11 slice and at run where node:net brings them",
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
  ...inBoth("GH893-12 the map test", "v, w", `for (const x of [v, w]) console.log(typeof x.entries === "function" && typeof x.get === "function" ? "map" : "other");`, 'new Uint8Array(2), Buffer.from("a")'),
  ...inBoth("GH893-13 the valueOf test", "v, w, z", `for (const x of [v, w, z]) {
  const p = typeof x.valueOf === "function" ? x.valueOf() : x;
  console.log(p.length, p === x);
}`, 'new Uint8Array([1, 2]), Buffer.from("abc"), new Float64Array([1])'),
  ...inBoth("GH893-14 the is-buffer test", "v, w, z", `for (const x of [v, w, z]) console.log(typeof x.copy === "function" && typeof x.fill === "function" && typeof x.write === "function");`, 'Buffer.from("a"), new Uint8Array(1), { copy: 1 }'),
  ...inBoth("GH893-15 calls through a variable and .call", "b, u", `const j = b.toJSON;
console.log(j.call(b), j.name, j.length);
const f = u.valueOf;
console.log(f.call(u) === u, f.call(b) === b);
try { f(); } catch (e) { console.log(e instanceof TypeError, String(e)); }`, 'Buffer.from("xy"), new Uint8Array([1, 2])'),
  ...inBoth("GH893-16 a native method's text", "u, b", "console.log(String(u.indexOf), `${u.valueOf}`, b.every + '', u.slice, b.slice, b.readUInt8);", 'new Uint8Array(1), Buffer.from("a")'),
  ...inBoth("GH893-17 a Buffer method's text", "b", 'console.log(typeof b.slice);\nconsole.log(String(b.slice));', 'Buffer.from("a")', {
    fence: { text: /converting a compiled function to a string .*SEMANTICS\.md S019/, stdout: "function\n" },
  }),
  {
    id: "GH893-18 a Buffer method's text where node:net brings slice",
    src: `import * as net from "node:net";
const b: any = Buffer.from("a");
console.log(typeof b.slice);
console.log(String(b.slice));
if (process.argv.length > 7) net.createServer(() => {}).close();`,
    fence: { text: /converting a compiled function to a string .*SEMANTICS\.md S019/, stdout: "function\n" },
  },
  ...inBoth("GH893-19 a method without a body, through .call", "u", 'const f = u.indexOf;\nconsole.log(typeof f);\nconsole.log(f.call(u, 2));', "new Uint8Array([1, 2])", {
    fence: { text: NOT_YET, stdout: "function\n" },
  }),
  ...inBoth("GH893-20 a method without a body, on no receiver", "u", 'const f = u.indexOf;\nconsole.log(typeof f);\nconsole.log(f(2));', "new Uint8Array([1, 2])", {
    nodeExit: 1,
    fence: { text: /calling 'indexOf', read from a byte array, on another receiver is not supported yet/, stdout: "function\n" },
  }),
  ...inBoth("GH893-21 a method without a body, on another typed array", "u", 'const f = u.indexOf;\nconsole.log(typeof f);\nconsole.log(f.call(u, 2));', "new Uint32Array([1, 2])", {
    fence: { text: /calling 'indexOf' on a typed array held in a dynamic value is not supported yet/, stdout: "function\n" },
  }),
  ...inBoth("GH893-22 offsets", "u, d, f", "console.log(u.byteOffset, u.offset, d.byteOffset, d.offset, f.byteOffset);", "new Uint8Array(new ArrayBuffer(8), 2, 3), new DataView(new ArrayBuffer(8), 4), new Float64Array(new ArrayBuffer(32), 8, 2)"),
  ...inBoth("GH893-24 typeof toJSON, by dot and by a key in a variable", "u, b, k", `for (const v of [u, b]) {
  console.log(typeof v.toJSON, typeof v[k], v.toJSON === v[k]);
  if (typeof v[k] === "function") console.log(v[k]());
}`, 'new Uint8Array([1, 2]), Buffer.from("ab"), "toJSON"'),
  // a call that would stop, in code that does not run
  ...inBoth("GH893-25 a method without a body that is never called", "u, b, never", `for (const v of [u, b]) {
  if (never) console.log(v.indexOf(2), v.forEach(() => 1), v.equals(v), v["map"](() => 2));
  console.log(typeof v.indexOf, typeof v.equals);
}`, 'new Uint8Array([1, 2]), Buffer.from("ab"), false'),
  {
    id: "GH893-23 what the runtime reads itself",
    src: `import assert from "node:assert";
async function main(): Promise<void> {
  const u: any = new Uint8Array([1, 2]);
  const b: any = Buffer.from("xy");
  console.log(u, b, { u, b });
  console.log(JSON.stringify(u), JSON.stringify(b), JSON.stringify({ u, b: [b] }));
  console.log(String(u), \`\${b}\`, u + "", Object.keys(u));
  console.log({ ...u }, (await u) === u, (await Promise.resolve(b)) === b);
  assert.deepStrictEqual(u, new Uint8Array([1, 2]) as any);
  assert.deepStrictEqual(b, Buffer.from("xy") as any);
}
main();`,
  },
];

function write(row: Row, backend: string): string {
  const dir = join(scratch, `${row.id.replace(/\W+/g, "-")}-${backend}`);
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
