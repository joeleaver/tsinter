/* Number keys in Map and Set (#1206): the hash spreads them over the bucket
 * table, and a changed hash leaves every answer and the iteration order as
 * Node has them.
 *
 * The first part builds the two emitted number hashes (`emitHashKey`, the
 * Map<number> and Set<number> helpers' inline one, and `%w.key.f64Hash`, for
 * numbers inside union and dynamic keys) into a module of their own and
 * counts the keys per home bucket. The second compares programs with Node on
 * both lanes. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { keysHashEqPart } from "../src/backend/wasm/assembler/keys/hash-eq.js";
import { Code } from "../src/backend/wasm/code.js";
import type { Assembler } from "../src/backend/wasm/emitter.js";
import { mapHashPart } from "../src/backend/wasm/map/hash.js";
import type { MapBuilder, MapInfo } from "../src/backend/wasm/maps.js";
import { F64, I32, ModuleBuilder, type ValType } from "../src/backend/wasm/module.js";
import { runWasm } from "./wasm-host.js";

type Hash = (n: number) => number;

async function hashes(): Promise<{ map: Hash; key: Hash }> {
  const mb = new ModuleBuilder();
  const type = mb.funcType([F64], [I32]);
  const inline = mb.declareFunc(type, "map");
  const c = new Code();
  mapHashPart.emitHashKey.call({} as MapBuilder, c, { keyKind: "f64" } as MapInfo, 0, 1, -1, -1, -1);
  mb.setBody(inline, [F64], c.bytes());
  mb.exportFunc("map", inline);
  const helper = {
    keyFn(name: string, params: ValType[], locals: ValType[], body: (c: Code) => void): number {
      const idx = mb.declareFunc(mb.funcType(params, [I32]), name);
      const k = new Code();
      body(k);
      mb.setBody(idx, locals, k.bytes());
      return idx;
    },
  };
  mb.exportFunc("key", keysHashEqPart.keyF64HashFn.call(helper as unknown as Assembler));
  const { instance } = await WebAssembly.instantiate(mb.emit() as Uint8Array<ArrayBuffer>, {});
  return instance.exports as unknown as { map: Hash; key: Hash };
}

/** The most keys that start at one bucket, with the table's real choice:
 * the hash's low bits, over the smallest power of two that is at least 16
 * and twice the keys (map/insert.ts, reserveAppend). */
function longestChain(hash: Hash, keys: number[]): number {
  let buckets = 16;
  while (buckets < 2 * keys.length) buckets *= 2;
  const home = new Int32Array(buckets);
  let max = 0;
  for (const k of keys) max = Math.max(max, ++home[hash(k) & (buckets - 1)]!);
  return max;
}

const range = (n: number, f: (i: number) => number): number[] => Array.from({ length: n }, (_, i) => f(i));

const KEY_SETS: [string, number[]][] = [
  ...[16, 256, 1024, 4096, 65536].map((n): [string, number[]] => [`0..${n - 1}`, range(n, (i) => i)]),
  ...([
    ["multiples of 8", 8],
    ["multiples of 1024", 1024],
    ["multiples of 2^20", 2 ** 20],
    ["multiples of 2^32", 2 ** 32],
    ["halves", 0.5],
    ["tenths", 0.1],
    ["negatives", -1],
  ] as const).flatMap(([name, k]) => [1024, 65536].map((n): [string, number[]] => [`${name}, ${n}`, range(n, (i) => i * k)])),
  ["x*1024+y", range(65536, (i) => (i >> 8) * 1024 + (i & 255))],
  ["2^32+i", range(65536, (i) => 2 ** 32 + i)],
  ["i*(2^32+1)", range(1024, (i) => i * (2 ** 32 + 1))],
  ["i+0.5", range(65536, (i) => i + 0.5)],
  ["powers of two", range(1024, (i) => 2 ** (i - 512))],
  ["millisecond stamps", range(65536, (i) => 1.7e12 + i * 1000)],
];

/** No set above has more keys than this at one bucket. */
const CHAIN_BOUND = 8;

describe("the number hash spreads keys over the buckets (#1206)", () => {
  let h: { map: Hash; key: Hash };
  beforeAll(async () => {
    h = await hashes();
  });

  test.for(KEY_SETS)("%s", ([, keys]) => {
    expect(longestChain(h.map, keys), "Map<number> and Set<number>").toBeLessThanOrEqual(CHAIN_BOUND);
    expect(longestChain(h.key, keys), "numbers in union and dynamic keys").toBeLessThanOrEqual(CHAIN_BOUND);
  });

  test("the two hashes agree, and equal keys hash alike", () => {
    for (const k of [0, 1, -1, 7, 0.5, 0.1, 1e300, 5e-324, 2 ** 53, Infinity, -Infinity]) expect(h.map(k), String(k)).toBe(h.key(k));
    for (const hash of [h.map, h.key]) {
      expect(hash(-0)).toBe(hash(0));
      const bits = new DataView(new ArrayBuffer(8));
      for (const pattern of [0x7ff8000000000000n, 0xfff8000000000000n, 0x7ff0000000000001n, 0xffffffffffffffffn]) {
        bits.setBigUint64(0, pattern);
        expect(hash(bits.getFloat64(0)), pattern.toString(16)).toBe(hash(NaN));
      }
    }
  });
});

const ROWS: [string, string][] = [
  [
    "NH-01 special numbers: get, has, set, delete and set again",
    `const view = new DataView(new ArrayBuffer(8));
function pattern(hi: number, lo: number): number { view.setUint32(0, hi); view.setUint32(4, lo); return view.getFloat64(0); }
const none: number[] = [];
const keys = [0, -0, 1, -1, 2, 0.5, -0.5, 0.1, 0.2, 0.30000000000000004, 0.3, 1e300, -1e300, 5e-324, 1e-300, 2 ** 31, 2 ** 32, 2 ** 32 + 1, 2 ** 53, -(2 ** 53), Number.MAX_VALUE, Infinity, -Infinity, NaN, 0 / 0, pattern(0x7ff80000, 1), pattern(0xfff80000, 0), pattern(0x7ff00000, 1), pattern(0xffffffff, 0xffffffff), none[3]!];
const m = new Map<number, number>();
const s = new Set<number>();
keys.forEach((k, i) => { m.set(k, i); s.add(k); });
console.log(m.size, s.size);
console.log(m);
console.log(s);
for (const k of keys) console.log(k, m.get(k), m.has(k), s.has(k), 1 / k);
console.log(m.has(3), s.has(-2), m.get(0.25), m.get(NaN), m.get(none[0]!));
for (let i = 0; i < keys.length; i += 2) console.log(m.delete(keys[i]!), s.delete(keys[i]!));
console.log(m.size, s.size, m.has(-0), s.has(NaN));
keys.forEach((k, i) => { m.set(k, -i); s.add(k); });
console.log(m);
console.log(s);`,
  ],
  [
    "NH-02 growth: whole numbers, multiples, fractions and negatives",
    `const m = new Map<number, number>();
const s = new Set<number>();
const key = (i: number) => [i, i * 8, i * 1024, i * 2 ** 20, i + 0.5, i / 10, -i, i * 1024 + (i % 7)][i % 8]!;
for (const n of [5, 16, 17, 100, 1025, 5000]) {
  for (let i = m.size; i < n; i++) { m.set(key(i), i); s.add(key(i)); }
  let sum = 0, hits = 0;
  for (let i = 0; i < n + 50; i++) { sum += m.get(key(i)) ?? 0; if (s.has(key(i))) hits++; }
  console.log(n, m.size, s.size, sum, hits);
}
for (let i = 0; i < 5000; i += 3) { m.delete(key(i)); s.delete(key(i)); }
for (let i = 0; i < 5000; i += 6) { m.set(key(i), -i); s.add(key(i)); }
let order = 0, at = 0;
for (const [k, v] of m) order = (order * 31 + k * 10 + v + at++) % 1000003;
for (const k of s) order = (order * 31 + k * 10) % 1000003;
console.log(m.size, s.size, order);`,
  ],
  [
    "NH-03 iteration while changing",
    `const s = new Set<number>([0, 1, 2, 3]);
const seen: number[] = [];
for (const x of s) { seen.push(x); if (x < 40) s.add(x + 4); if (x % 3 === 0) s.delete(x); if (x === 20) { s.delete(21); s.add(21); } }
console.log(seen.join(), s.size);
console.log(s);
const m = new Map<number, number>([[0, 0]]);
m.forEach((v, k) => { if (k < 60) { m.set(k + 1, v + 1); m.set(-k - 1, v); } if (k % 2 === 0) m.delete(k); });
console.log(m.size);
console.log([...m.keys()].join());`,
  ],
  [
    "NH-04 numbers beside other keys: a union and unknown",
    `const u = new Map<number | string, number>();
const a = new Map<unknown, number>();
const t = new Set<number | boolean>();
const keys: (number | string)[] = [];
for (let i = 0; i < 300; i++) keys.push(i, String(i), i + 0.5, -i);
keys.push(NaN, Infinity, -Infinity, 1e300, 5e-324, -0);
keys.forEach((k, i) => { u.set(k, i); a.set(k, i); if (typeof k === "number") t.add(k); });
t.add(true); t.add(false);
let su = 0, sa = 0, ht = 0;
for (const k of keys) { su += u.get(k)!; sa += a.get(k)!; if (typeof k === "number" && t.has(k)) ht++; }
console.log(u.size, a.size, t.size, su, sa, ht, t.has(true), t.has(1), t.has(0), t.has(-0), t.has(NaN));
console.log(u.get(0), u.get(-0), u.get("0"), u.get(NaN), a.get(0 / 0), a.has(true), a.get(1.5), a.get("1.5"));
for (let i = 0; i < 300; i += 2) { u.delete(i); a.delete(i); t.delete(i); }
for (let i = 0; i < 300; i += 4) { u.set(i, -i); a.set(i, -i); t.add(i); }
console.log(u.size, a.size, t.size);
console.log([...u.keys()].slice(-90).join());
console.log([...a.keys()].slice(-90).join());
console.log([...t].slice(-90).join());`,
  ],
];

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-numkey-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

async function nativeRun(path: string): Promise<Out> {
  try {
    const r = await run(path, [], { encoding: "utf8" });
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, exitCode: err.code };
  }
}

async function check(id: string, src: string, backend: "wasm" | "wasm-native"): Promise<void> {
  const dir = join(scratch, `${id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry], { encoding: "utf8", timeout: 60_000 });
  expect(node.status).toBe(0);
  const got: Out = backend === "wasm"
    ? await runWasm(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }))
    : await nativeRun(res.binaryPath!);
  expect(got, id).toEqual({ stdout: node.stdout, stderr: node.stderr, exitCode: 0 });
}

describe.each(["wasm", "wasm-native"] as const)("number keys against Node (%s lane)", (backend) => {
  test.for(ROWS)("%s", async ([id, src]) => {
    await check(id, src, backend);
  }, 600_000);
});
