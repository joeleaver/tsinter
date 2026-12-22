/* GH #934: a number slot holding undefined (an array read past the end)
 * stored the slot's own NaN bits in a Float64Array, a Float32Array or a
 * DataView, where Node writes the ordinary NaN.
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

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh934-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
}

const ROWS: Row[] = [
  {
    id: "GH934-01 every store of an empty slot in a float array, a DataView or a Buffer",
    src: `const ns: number[] = [0];
function show(label: string, a: Float64Array | Float32Array): void {
  console.log(label, Array.from(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).join("."));
}
const f = new Float64Array(1); f[0] = ns[5]!; show("set64", f);
const g = new Float32Array(1); g[0] = ns[5]!; show("set32", g);
const c = new Float64Array(1); c[0] += ns[5]!; show("compound", c);
const c2 = new Float64Array(1); c2[0] ||= ns[5]!; show("oreq", c2);
let h = 0; const a1 = new Float64Array(1); const r = (a1[0] = ns[5]!); show("assignExpr", a1); console.log(r, typeof r);
show("lit64", new Float64Array([ns[5]!]));
show("lit32", new Float32Array([ns[5]!]));
const holes: number[] = [ns[5]!, 1];
show("arr64", new Float64Array(holes));
show("arr32", new Float32Array(holes));
show("from64", Float64Array.from([ns[5]!]));
show("from32", Float32Array.from(holes));
show("fromMap64", Float64Array.from([1], (x) => ns[5]!));
show("fromMap32", Float32Array.from([1], () => ns[5]!));
show("fill64", new Float64Array(1).fill(ns[5]!));
show("fill32", new Float32Array(1).fill(ns[5]!));
const s = new Float64Array(2); s.set(holes); show("setArr64", s);
const s3 = new Float32Array(2); s3.set([ns[5]!]); show("setArr32", s3);
const d = new Uint8Array(8); const dv = new DataView(d.buffer);
dv.setFloat64(0, ns[5]!); console.log("dv64", Array.from(d).join("."));
dv.setFloat64(0, ns[5]!, true); console.log("dv64le", Array.from(d).join("."));
d.set([0,0,0,0,0,0,0,0]); dv.setFloat32(0, ns[5]!, true); console.log("dv32", Array.from(d).join("."));
const b = Buffer.alloc(12); b.writeDoubleLE(ns[5]!, 0); b.writeFloatLE(ns[5]!, 8); console.log("buf", Array.from(b).join("."));
b.writeDoubleBE(ns[5]!, 0); b.writeFloatBE(ns[5]!, 8); console.log("bufbe", Array.from(b).join("."));`,
  },
  {
    id: "GH934-02 through arithmetic, a local, a field, a copy and a sort",
    src: `const ns: number[] = [0];
const src: number[] = [1, 2];
function hex(a: Float64Array | Float32Array): string { return Array.from(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).join("."); }
const f = new Float64Array(1);
function p(x: number): void { f[0] = x; console.log("param", hex(f)); }
p(ns[5]!);
f[0] = ns[5]! + 1; console.log("add", hex(f));
f[0] = ns[5]!; f[0] *= src[0]!; console.log("mul", hex(f));
f[0] = 2; f[0] -= ns[5]!; console.log("sub", hex(f));
f[0] = Math.abs(ns[5]!); console.log("abs", hex(f));
f[0] = Math.sin(ns[5]!); console.log("sin", hex(f));
f[0] = src.length > 1 ? ns[5]! : 1; console.log("tern", hex(f));
let v = ns[5]!; f[0] = v; console.log("local", hex(f));
v += 1; f[0] = v; console.log("localadd", hex(f));
let k = 0; k = ns[5]!; f[0] = k++; console.log("incdec", hex(f));
class C { n: number = ns[5]!; }
f[0] = new C().n; console.log("field", hex(f));
console.log("litmix", hex(new Float64Array([1, ns[5]! + 1])));
const q: number[] = [ns[5]! + 1];
console.log("arradd", hex(new Float32Array(q)));
const t = new Float64Array(1); t.set(q); console.log("setadd", hex(t));
console.log("sort", hex(new Float64Array([3, ns[5]!, 1]).sort()));
console.log("sortc", hex(new Float64Array([3, 1, 2]).sort((a, b) => a - b)));
console.log("cross", hex(new Float32Array(new Float64Array([ns[5]!]))));
let s = 0; for (let i = 0; i < 3; i++) s += i; f[0] = s; console.log("sum", hex(f), f[0]);`,
  },
  {
    id: "GH934-03 through untyped code",
    src: `const ns: number[] = [0];
function show(label: string, a: Float64Array | Float32Array): void {
  console.log(label, Array.from(new Uint8Array(a.buffer)).join("."));
}
const v: any = ns[5];
const w: any = undefined;
const f: any = new Float64Array(1); f[0] = v; show("set64", f);
const g: any = new Float32Array(1); g[0] = w; show("set32", g);
const c: any = new Float64Array(1); c[0] += v; show("compound", c);
show("lit64", new Float64Array([v]));
show("lit32", new Float32Array([w]));
const arr: any = [v, w];
show("arr64", new Float64Array(arr));`,
  },
  {
    id: "GH934-04 an element read back is a number",
    src: `const ns: number[] = [0];
function d(x: number = 7): string { return String(x); }
for (const f of [new Float64Array(1)]) {
  f[0] = ns[5]!;
  console.log(typeof f[0], f[0] === undefined, f[0] ?? 1, String(f[0]), [f[0]], d(f[0]));
  const x: number = f[0]; console.log(typeof x, x === undefined, x ?? 1);
}
const g = new Float32Array(1);
g[0] = ns[5]!;
console.log(typeof g[0], g[0] === undefined, g[0] ?? 1, String(g[0]), [g[0]], d(g[0]));
const m = new Float64Array(1);
const u = new Uint8Array(m.buffer);
u.set([0, 0x66, 0x65, 0x64, 0x6e, 0x75, 0xf4, 0xff]);
console.log(typeof m[0], m[0] === undefined, m[0] ?? 1, String(m[0]), [m[0]], d(m[0]), Array.from(u).join("."));
const w = new Float32Array(1);
new Uint8Array(w.buffer).set([0x73, 0xab, 0xe3, 0xff]);
console.log(typeof w[0], w[0] === undefined, w[0] ?? 1, [w[0]], d(w[0]));
const dv = new DataView(u.buffer);
const y: number = dv.getFloat64(0, true); console.log(typeof y, y === undefined, [y], d(y));`,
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

describe.for(["wasm", "wasm-native"] as const)("GH #934: an empty number slot stored in float bytes (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const { entry, run } = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await run()).toEqual(node);
  }, 600_000);
});
