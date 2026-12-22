/* GH #904: `k in u` on a typed array, Uint8Array or Buffer held in a
 * dynamic value answered false for every literal key of a Uint8Array, and
 * stopped under a run-time key. It answers the elements and the inherited
 * names; Object.hasOwn and hasOwnProperty.call answer the elements.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes; the last pins a named stop. The name lists are compared with the
 * running Node's prototypes. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { BUFFER_ONLY_NAMES } from "../src/backend/wasm/dynb/buffer-names.js";
import { BYTE_ARRAY_IN_NAMES } from "../src/backend/wasm/dynb/bytes-has.js";
import { SYM_KEY_PREFIX } from "../src/backend/wasm/om/layout.js";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh904-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  file: "main.js" | "main.ts";
  src: string;
}

/** Literal and run-time keys over every kind of byte array. A Buffer's own
 * names run only on a marked Buffer: a Uint8Array stops on them (GH904-05). */
const ALL = `const KS = JSON.parse('[0,1,2,5,-1,1.5,"0","1","-0","01","NaN","length","byteLength","slice","constructor","toString","__proto__","BYTES_PER_ELEMENT","foo","","copy fill","cop","copy","toJSON","parent","offset","readUInt8"]');
const bits = (a) => a.map((x) => (x ? 1 : 0)).join("");
function lit(u) {
  return bits([0 in u, 1 in u, 2 in u, 5 in u, -1 in u, 1.5 in u, "0" in u, "-0" in u, "01" in u, "NaN" in u, "length" in u, "byteLength" in u, "slice" in u, "constructor" in u, "toString" in u, "valueOf" in u, "copy" in u, "toJSON" in u, "parent" in u, "foo" in u]);
}
function run(u, buf) {
  let s = Symbol("x") in u ? "S" : "-";
  for (const k of KS) {
    if (!buf && (k === "copy" || k === "toJSON" || k === "parent" || k === "offset" || k === "readUInt8")) { s += "-"; continue; }
    s += k in u ? "1" : "0";
  }
  return s;
}
function isBuf(v) { return "copy" in v; }
function own(u) {
  return bits(KS.map((k) => Object.hasOwn(u, k))) + " " + bits([Object.hasOwn(u, 0), Object.hasOwn(u, "length"), Object.prototype.hasOwnProperty.call(u, 1), Object.prototype.hasOwnProperty.call(u, "length"), Object.hasOwn(u, 5), Object.hasOwn(u, "copy")]);
}
const all = [new Uint8Array([7, 8]), Buffer.from([7, 8]), new Float64Array(2), new Int32Array(2), new Uint32Array(0), new Float32Array(2), new Uint8Array(0), new Uint8Array([1, 2, 3]).subarray(1), Buffer.from([1, 2, 3]).subarray(2), new Float64Array(4).subarray(2)];
for (const u of all) console.log(lit(u), run(u, isBuf(u)), own(u));`;

const ROWS: Row[] = [
  {
    id: "GH904-01 the issue's program",
    file: "main.js",
    src: `function f(u) { console.log(0 in u, 5 in u, "length" in u); }
f(new Uint8Array([7, 8]));`,
  },
  { id: "GH904-02 literal and run-time keys over every kind, JavaScript", file: "main.js", src: ALL },
  {
    id: "GH904-03 a TypeScript source",
    file: "main.ts",
    src: `function f(u: any, k: string): void {
  console.log(0 in u, 5 in u, "length" in u, "toString" in u, "foo" in u, k in u, Object.hasOwn(u, k), Object.prototype.hasOwnProperty.call(u, 0));
}
f(new Uint8Array([7, 8]), "slice");
f(new Float32Array(1), "0");
f(new Int32Array(0), "nothing");`,
  },
  {
    id: "GH904-04 for-in walks the elements",
    file: "main.js",
    src: `function f(u) { for (const k in u) console.log(k, k in u); }
f(new Uint8Array([7, 8]));`,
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

async function build(row: Row, backend: "wasm" | "wasm-native"): Promise<{ entry: string; run: () => Promise<Out>; path: string }> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, row.file);
  writeFileSync(entry, row.src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const run = async (): Promise<Out> => {
    if (backend !== "wasm") return spawned(res.binaryPath!, []);
    const r = await runWasm(res.binaryPath!);
    return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
  };
  return { entry, run, path: res.binaryPath! };
}

describe("GH #904: the name lists are Node's", () => {
  const u = new Uint8Array(0);
  const chain = (o: object | null): string[] => (o === null ? [] : [...Object.getOwnPropertyNames(o), ...chain(Object.getPrototypeOf(o) as object | null)]);

  test("the names a Uint8Array inherits", () => {
    const names = [...BYTE_ARRAY_IN_NAMES].filter((n) => !n.startsWith(SYM_KEY_PREFIX));
    expect(names.sort()).toEqual([...new Set(chain(Object.getPrototypeOf(u) as object))].sort());
  });

  test("the names only a Buffer has", () => {
    const names = Object.getOwnPropertyNames(Buffer.prototype).filter((n) => !(n in u));
    expect([...BUFFER_ONLY_NAMES].sort()).toEqual(names.sort());
  });
});

describe.for(["wasm", "wasm-native"] as const)("GH #904: `in` on a dynamic byte array (%s lane vs Node)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const built = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", built.entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await built.run(), row.id).toEqual(node);
  }, 600_000);

  test("GH904-05 a run-time Buffer name on a Uint8Array stops by name", async () => {
    const built = await build({ id: `GH904-05 stop`, file: "main.js", src: `function f(u, k) { console.log(k in u); }
f(new Uint8Array(1), "copy");` }, backend);
    // (an uncaught fence traps the module)
    const got = backend === "wasm" ? await runWasmToTrap(built.path) : await built.run();
    expect(got.stderr).toContain("'in' with the key 'copy', a Buffer method's name, on a Uint8Array held in a dynamic value is not supported yet");
  }, 600_000);
});
