/* GH #214 H0: the dyn-array accessors' check mode (dyn-array.ts,
 * SCRIPTC_WASM_HOLE_CHECK=1). Each row is a program that drives one
 * family of accessor sites (the four classes, the ARR methods by file,
 * the object-model and printing walkers, `any[]`'s helper family). Built
 * plain and built with the check, it must match Node byte for byte both
 * ways: no null slot escapes through an `arrGet` or a checked `arrOwn`
 * (the check stops the program by name if one does), and the check build
 * really is instrumented (its bytes differ from the plain build's).
 * Rows run on the wasm lane; the first also on wasm-native. That the check
 * STOPS on a null slot is wasm-dyn-array-check-stop.test.ts's (no program
 * reaches one before H1). */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const run = promisify(execFile);
const CHECK = "SCRIPTC_WASM_HOLE_CHECK";
const scratch = mkdtempSync(join(tmpdir(), "tsinter-h0-check-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
  native?: boolean;
}
interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}
type Lane = "wasm" | "wasm-native";

function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function laneRun(lane: Lane, path: string): Promise<Out> {
  if (lane === "wasm") {
    const r = await runWasm(path);
    return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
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

/** Builds `row` on `lane`, plain or checked, from ONE entry path per row
 * and lane (a module embeds its path, so the two builds' bytes compare
 * only that way); the module's bytes (the C, on wasm-native) and its run. */
async function build(row: Row, lane: Lane, checked: boolean): Promise<{ bytes: Buffer; got: Out; entry: string }> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${lane}`);
  const out = join(dir, checked ? "check" : "plain");
  mkdirSync(out, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  const prev = process.env[CHECK];
  if (checked) process.env[CHECK] = "1";
  else delete process.env[CHECK];
  let res: Awaited<ReturnType<typeof compile>>;
  try {
    res = await compile(entry, { outPath: join(out, lane === "wasm" ? "p.wasm" : "program"), outDir: out, backend: lane });
  } finally {
    if (prev === undefined) delete process.env[CHECK];
    else process.env[CHECK] = prev;
  }
  if (!res.ok) throw new Error(`${row.id} refused on ${lane}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const bytes = readFileSync(lane === "wasm" ? res.binaryPath : res.cPath);
  return { bytes, got: await laneRun(lane, res.binaryPath), entry };
}

const ROWS: Row[] = [
  { id: "H0c-01 mutators: push, pop, shift, unshift, splice, reverse, fill", native: true, src: `
const a: any = JSON.parse('[1, "two", {"three": 3}]');
a.push(4, "five");
console.log(a.pop(), a.shift(), a.length);
a.unshift("u0", "u1");
console.log(a.splice(1, 2, "s1", "s2", "s3"), a);
a.reverse();
console.log(a, a.fill(0, 1, 3));
const e: any = JSON.parse("[]");
console.log(e.pop(), e.shift(), e.length);` },
  { id: "H0c-02 copies: slice, concat, flat, at, with, toReversed, for-of", src: `
const a: any = JSON.parse('[1, [2, [3, [4]]], "x"]');
console.log(a.slice(1), a.slice(-1), a.concat(JSON.parse("[9]"), 10));
console.log(a.flat(), a.flat(3), a.at(-1), a.at(7));
console.log(a.with(0, "w"), a.toReversed());
for (const x of a) console.log(typeof x);` },
  { id: "H0c-03 search and join: indexOf, lastIndexOf, includes, join", src: `
const a: any = JSON.parse('[1, "1", null, 1, {"k": 1}, [2, [3]]]');
console.log(a.indexOf(1), a.lastIndexOf(1), a.indexOf(1, 2), a.lastIndexOf(1, -3));
console.log(a.includes(null), a.indexOf(null), a.includes("2"), a.includes(1));
console.log(a.join("-"), String(a), a.toString());` },
  { id: "H0c-04 callbacks: forEach .. flatMap, reduce, findLast", src: `
const a: any = JSON.parse("[3, 1, 4, 1, 5, 9, 2, 6]");
let seen = "";
a.forEach((x: any, i: number) => { seen += i + ":" + x + " "; });
console.log(seen, a.length);
console.log(a.map((x: any) => x * 2), a.filter((x: any) => x % 2), a.some((x: any) => x > 8), a.every((x: any) => x > 0));
console.log(a.find((x: any) => x > 4), a.findIndex((x: any) => x > 4), a.findLast((x: any) => x < 3), a.findLastIndex((x: any) => x < 3));
console.log(a.reduce((s: any, x: any) => s + x), a.reduceRight((s: any, x: any) => s + "," + x, ""), a.flatMap((x: any) => [x, x]));` },
  { id: "H0c-05 sorting: sort, toSorted, with and without a comparator", src: `
const a: any = JSON.parse('[10, 9, 1, "b", "a", 2, null, 100]');
console.log(a.toSorted(), a.toSorted((x: any, y: any) => (Number(x) || 0) - (Number(y) || 0)));
a.sort();
console.log(a);
const objs: any = JSON.parse('[{"n": 3}, {"n": 1}, {"n": 2}]');
objs.sort((x: any, y: any) => x.n - y.n);
console.log(objs.map((o: any) => o.n));` },
  { id: "H0c-06 object model and printing: keys, entries, assign, JSON, inspect, deep equality", src: `
import * as assert from "node:assert";
import * as util from "node:util";
const a: any = JSON.parse('["x", {"y": [1, 2]}, [3, [4]]]');
console.log(Object.keys(a), Object.entries(a), Object.assign({}, a));
console.log(JSON.stringify(a), util.inspect(a, { depth: 0 }), a);
assert.deepStrictEqual(a, JSON.parse('["x", {"y": [1, 2]}, [3, [4]]]'));
try { assert.deepStrictEqual(a, JSON.parse('["x", {"y": [1, 3]}, [3, [4]]]')); } catch (e: any) { console.log(e.code); }
for (const k in a) console.log("key", k);` },
  { id: "H0c-07 any[]: the array<jsval> helper family", src: `
const a: any[] = [1, "two", { three: 3 }, [4], null];
a.push(5, "six");
console.log(a.length, a.indexOf("two"), a.includes(null), a.join("/"));
console.log(a.toReversed(), a.with(1, 2), a.slice(2, 4));
const b: any[] = [3, 1, 2];
b.sort();
console.log(b, b.shift(), b.pop(), b);
for (const x of a) console.log(typeof x);
console.log(JSON.stringify(a));` },
];

describe("dyn-array check mode (GH #214 H0)", () => {
  for (const row of ROWS) {
    const lanes: Lane[] = row.native === true ? ["wasm", "wasm-native"] : ["wasm"];
    for (const lane of lanes) {
      test(`${row.id} [${lane}]`, async () => {
        const plain = await build(row, lane, false);
        const checked = await build(row, lane, true);
        expect(checked.bytes.equals(plain.bytes), "the check build is instrumented").toBe(false);
        const node = nodeRun(plain.entry);
        expect(plain.got).toEqual(node);
        expect(checked.got).toEqual(node);
      }, 120_000);
    }
  }
});
