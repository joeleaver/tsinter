/* GH #919: a required number of a typed byte-array method that holds its
 * slot's undefined (an array read past the end, a missing map key) counted
 * as a number: a RangeError for a size, offset or byte length, a search for
 * the byte 0, and the slot's own NaN bits stored by a float write.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh919-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
}

/** `t(n, f)` prints what `f` answers or throws, then the bytes of `b`. */
const PRE = `const ns: number[] = [0];
const mp = new Map<string, number>();
const b = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
function t(n: number, f: () => unknown): void {
  try { console.log(n, String(f()), b.toString("hex")); }
  catch (e) { const x = e as NodeJS.ErrnoException; console.log(n, x.name, x.code, x.message, b.toString("hex")); }
}
`;

const ROWS: Row[] = [
  {
    id: "GH919-01 a size",
    src: `${PRE}function id(x: number): number { return x; }
t(1, () => Buffer.alloc(ns[5]!).length);
t(2, () => Buffer.allocUnsafe(ns[5]!).length);
t(3, () => Buffer.alloc(ns[5]!, 7));
t(4, () => Buffer.alloc(ns[5]!, "ab"));
t(5, () => Buffer.alloc(mp.get("q")!));
t(6, () => Buffer.alloc(undefined!));
t(7, () => new Uint8Array(ns[5]!).length);
t(8, () => new Float64Array(ns[5]!).length);
t(9, () => Buffer.alloc(NaN));
t(10, () => Buffer.alloc(id(-1)));
t(11, () => Buffer.alloc(id(2)).length);`,
  },
  {
    id: "GH919-02 the offset and byte length of a variable-width read or write, in Node's order",
    src: `${PRE}
t(12, () => b.readUIntLE(ns[5]!, 2));
t(13, () => b.readUIntLE(1, ns[5]!));
t(14, () => b.readUIntLE(ns[5]!, ns[5]!));
t(15, () => b.readUIntLE(ns[5]!, 9));
t(16, () => b.readUIntLE(1, 2));
t(17, () => b.writeUIntLE(1, ns[5]!, 2));
t(18, () => b.writeUIntLE(1, 1, ns[5]!));
t(19, () => b.writeUIntLE(1, ns[5]!, ns[5]!));
t(20, () => b.writeUIntLE(1000, ns[5]!, 1));
t(21, () => b.writeUIntLE(1000, ns[5]!, 2));
t(22, () => b.writeUIntLE(70000, ns[5]!, 2));
t(23, () => b.writeUIntLE(1, ns[5]!, 9));
t(24, () => b.writeUIntLE(1000, 9, ns[5]!));
t(25, () => b.writeUIntLE(ns[5]!, ns[5]!, 2));
t(26, () => b.writeUIntLE(ns[5]!, 1, 2));
t(27, () => b.readUIntBE(ns[5]!, 2));
t(28, () => b.readUIntBE(1, ns[5]!));
t(29, () => b.readUIntBE(ns[5]!, ns[5]!));
t(30, () => b.readUIntBE(ns[5]!, 9));
t(31, () => b.readUIntBE(1, 2));
t(32, () => b.writeUIntBE(1, ns[5]!, 2));
t(33, () => b.writeUIntBE(1, 1, ns[5]!));
t(34, () => b.writeUIntBE(1, ns[5]!, ns[5]!));
t(35, () => b.writeUIntBE(1000, ns[5]!, 1));
t(36, () => b.writeUIntBE(1000, ns[5]!, 2));
t(37, () => b.writeUIntBE(70000, ns[5]!, 2));
t(38, () => b.writeUIntBE(1, ns[5]!, 9));
t(39, () => b.writeUIntBE(1000, 9, ns[5]!));
t(40, () => b.writeUIntBE(ns[5]!, ns[5]!, 2));
t(41, () => b.writeUIntBE(ns[5]!, 1, 2));
t(42, () => b.readIntLE(ns[5]!, 2));
t(43, () => b.readIntLE(1, ns[5]!));
t(44, () => b.readIntLE(ns[5]!, ns[5]!));
t(45, () => b.readIntLE(ns[5]!, 9));
t(46, () => b.readIntLE(1, 2));
t(47, () => b.writeIntLE(1, ns[5]!, 2));
t(48, () => b.writeIntLE(1, 1, ns[5]!));
t(49, () => b.writeIntLE(1, ns[5]!, ns[5]!));
t(50, () => b.writeIntLE(1000, ns[5]!, 1));
t(51, () => b.writeIntLE(1000, ns[5]!, 2));
t(52, () => b.writeIntLE(70000, ns[5]!, 2));
t(53, () => b.writeIntLE(1, ns[5]!, 9));
t(54, () => b.writeIntLE(1000, 9, ns[5]!));
t(55, () => b.writeIntLE(ns[5]!, ns[5]!, 2));
t(56, () => b.writeIntLE(ns[5]!, 1, 2));
t(57, () => b.readIntBE(ns[5]!, 2));
t(58, () => b.readIntBE(1, ns[5]!));
t(59, () => b.readIntBE(ns[5]!, ns[5]!));
t(60, () => b.readIntBE(ns[5]!, 9));
t(61, () => b.readIntBE(1, 2));
t(62, () => b.writeIntBE(1, ns[5]!, 2));
t(63, () => b.writeIntBE(1, 1, ns[5]!));
t(64, () => b.writeIntBE(1, ns[5]!, ns[5]!));
t(65, () => b.writeIntBE(1000, ns[5]!, 1));
t(66, () => b.writeIntBE(1000, ns[5]!, 2));
t(67, () => b.writeIntBE(70000, ns[5]!, 2));
t(68, () => b.writeIntBE(1, ns[5]!, 9));
t(69, () => b.writeIntBE(1000, 9, ns[5]!));
t(70, () => b.writeIntBE(ns[5]!, ns[5]!, 2));
t(71, () => b.writeIntBE(ns[5]!, 1, 2));`,
  },
  {
    id: "GH919-03 a number searched for",
    src: `${PRE}function id(x: number): number { return x; }
function find(): number { return b.indexOf(ns[5]!); }
function has(v: number): boolean { return b.includes(v); }
t(72, () => b.indexOf(ns[5]!));
t(73, () => b.indexOf(ns[5]!, 1));
t(74, () => b.indexOf(ns[5]!, ns[5]!));
t(75, () => b.indexOf(ns[5]!, 1, "latin1"));
t(76, () => b.indexOf(2, ns[5]!));
t(77, () => b.indexOf(mp.get("q")!));
t(78, () => b.indexOf(0));
t(79, () => b.lastIndexOf(ns[5]!));
t(80, () => b.lastIndexOf(ns[5]!, 1));
t(81, () => b.lastIndexOf(ns[5]!, ns[5]!));
t(82, () => b.lastIndexOf(ns[5]!, 1, "latin1"));
t(83, () => b.lastIndexOf(2, ns[5]!));
t(84, () => b.lastIndexOf(mp.get("q")!));
t(85, () => b.lastIndexOf(0));
t(86, () => b.includes(ns[5]!));
t(87, () => b.includes(ns[5]!, 1));
t(88, () => b.includes(ns[5]!, ns[5]!));
t(89, () => b.includes(ns[5]!, 1, "latin1"));
t(90, () => b.includes(2, ns[5]!));
t(91, () => b.includes(mp.get("q")!));
t(92, () => b.includes(0));
t(93, () => find());
t(94, () => has(id(2)));`,
  },
  {
    id: "GH919-04 a number stored in a float's bytes",
    src: `${PRE}function hex(d: DataView): string { let s = ""; for (let i = 0; i < d.byteLength; i++) s += d.getUint8(i) + "."; return s; }
function bytes(f: (d: DataView) => void): string { const d = new DataView(new ArrayBuffer(10)); f(d); return hex(d); }
function floats(f: (a: Float64Array) => void): string { const a = new Float64Array(2); f(a); return hex(new DataView(a.buffer)); }
function singles(f: (a: Float32Array) => void): string { const a = new Float32Array(2); f(a); return hex(new DataView(a.buffer)); }
t(95, () => b.writeFloatLE(ns[5]!, 0));
t(96, () => b.writeFloatLE(ns[5]!, ns[5]!));
t(97, () => b.writeFloatBE(ns[5]!, 0));
t(98, () => b.writeFloatBE(ns[5]!, ns[5]!));
t(99, () => b.writeDoubleLE(ns[5]!, 0));
t(100, () => b.writeDoubleLE(ns[5]!, ns[5]!));
t(101, () => b.writeDoubleBE(ns[5]!, 0));
t(102, () => b.writeDoubleBE(ns[5]!, ns[5]!));
t(103, () => bytes((d) => d.setFloat32(1, ns[5]!)));
t(104, () => bytes((d) => d.setFloat64(1, ns[5]!, true)));
t(105, () => floats((f) => { f.fill(ns[5]!); }));
t(106, () => floats((f) => { f.set([ns[5]!, 2]); }));
t(107, () => singles((f) => { f.fill(ns[5]!); }));
t(108, () => singles((f) => { f.set([ns[5]!, 2]); }));`,
  },
  {
    id: "GH919-05 across an await",
    src: `${PRE}
async function main(): Promise<void> {
  try { Buffer.alloc(await Promise.resolve(ns[5]!)); } catch (e) { console.log((e as Error).message); }
  try { b.indexOf(await Promise.resolve(ns[5]!)); } catch (e) { console.log((e as Error).message); }
  try { b.writeUIntBE(1, await Promise.resolve(0), await Promise.resolve(mp.get("q")!)); } catch (e) { console.log((e as Error).message); }
}
void main();`,
  },
];

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function spawned(cmd: string, args: string[]): Out {
  const r = spawnSync(cmd, args, { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function build(row: Row, backend: "wasm" | "wasm-native"): Promise<{ entry: string; run: () => Promise<Out> }> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return {
    entry,
    run: async () => {
      if (backend === "wasm-native") return spawned(res.binaryPath!, []);
      const r = await runWasm(res.binaryPath!);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
    },
  };
}

describe.for(["wasm", "wasm-native"] as const)("GH #919: an undefined required number of a byte-array method (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const { entry, run } = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await run()).toEqual(node);
  }, 600_000);
});
