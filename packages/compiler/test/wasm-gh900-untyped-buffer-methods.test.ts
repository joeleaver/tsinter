/* GH #900: the methods only a Buffer has, and toString with arguments, on a
 * Buffer held in a dynamic value: equals, compare, copy, write, toJSON,
 * swap16/32/64 and the number reads and writes. Every call threw "is not a
 * function", or stopped (SC1090). An untyped argument meets the checks
 * lib/buffer.js makes and typed code skips, so the rows print each error
 * whole, in Node's order. Rows 07 and 08 are the byte arrays the runtime
 * makes in a module that names none, and typed code.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes, but the stops. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh900b-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
  ext: "js" | "ts";
}

/** What the grids share: `t` prints a call's answer or its whole error, the
 * receiver's bytes after it, and which conversions ran. */
const PRELUDE = `const box = {}; function hold(x) { box.v = x; return box.v; }
class P { constructor() { this.k = 1; } }
let log = "";
function show(r) { return typeof r === "string" ? JSON.stringify(r) : r === 0 && 1 / r < 0 ? "-0" : r !== null && typeof r === "object" ? JSON.stringify(r) : String(r); }
function t(n, b, f) { let s; try { const r = f(); s = r === b ? "SELF" : show(r); } catch (e) { s = "! " + String(e) + " " + e.name + " " + e.code; } console.log(n, s, hold(b).join(), log); log = ""; }
const conv = (v) => ({ valueOf() { log += "c" + String(v); return v; } });
const thr = (v) => ({ valueOf() { log += "t"; if (v) throw new RangeError("mine"); return v; } });
const V = [VALUES];
const ARGS = [SOME];
const mk = [() => Buffer.alloc(0), () => Buffer.from([200]), () => Buffer.from([1, 130, 3, 132, 5, 134, 7, 136]), () => Buffer.from([9, 9, 255, 254, 253, 252, 251, 250, 249, 128, 9]).subarray(2, 10)];
const R = mk.map((f, i) => ({ n: "b" + i, f: () => hold(f()) }));
`;

const VALUES = [
  "undefined", "null", '"2"', '""', "true", "0", "-0", "1", "2.5", "-0.5", "NaN", "Infinity", "-1", "3", "7", "8", "9",
  "127", "128", "255.5", "256", "-128", "-129", "65535", "65536", "-32769", "4294967295", "4294967296", "-2147483649",
  "549755813888", "281474976710656", "-140737488355329", "1.1", "3.4e38", 'Symbol("q")', "5n", "[3]", "{ a: 1 }", "new P()",
  "conv(1)", "thr(1)", "Buffer.from([1])", "new Uint32Array(1)", "new Float64Array(2)", 'new TypeError("e")', "new Map()", "/a/",
  "Object.create(null)", '{ constructor: { name: "zz" } }', "{ constructor: null }", "Promise.resolve(1)", '"a string longer than twenty-eight"',
];
const SOME = ["undefined", "null", "0", "1", "2.5", "-1", "6", "7", "9", "NaN", "new P()", "conv(1)", "thr(1)", 'Symbol("q")', "true", "new Uint32Array(1)"];

const table = (values: readonly string[]): string =>
  values.map((v) => `{ n: ${JSON.stringify(v)}, f: () => hold(${v.startsWith("{") ? `(${v})` : v}) }`).join(", ");
const prelude = PRELUDE.replace("VALUES", () => table(VALUES)).replace("SOME", () => table(SOME));

/** The fixed-width and variable-width names, `Uint` spellings included. */
const WORDS = ["UInt", "Uint", "Int"];
const ENDS = ["LE", "BE"];
const fixed = (op: string): string[] => [
  ...WORDS.flatMap((w) => [`${op}${w}8`, ...["16", "32"].flatMap((n) => ENDS.map((e) => `${op}${w}${n}${e}`))]),
  ...["Float", "Double"].flatMap((w) => ENDS.map((e) => `${op}${w}${e}`)),
];
const variable = (op: string): string[] => WORDS.flatMap((w) => ENDS.map((e) => `${op}${w}${e}`));

const fixedGrid = (op: string): string => prelude + fixed(op).map((m) => `
for (const r of R) {
  { const b = r.f(); t("${m} " + r.n, b, () => b.${m}()); }
  for (const a of V) { const b = r.f(), x = a.f(); t("${m} " + r.n + " " + a.n, b, () => b.${m}(x)); }
}
for (const a of ARGS) for (const a2 of ARGS) { const b = R[2].f(), x = a.f(), y = a2.f(); t("${m} " + a.n + ", " + a2.n, b, () => b.${m}(x, y)); }
for (const a of ARGS) { const b = R[3].f(), x = a.f(); t("${m} 1e99, " + a.n, b, () => b.${m}(1e99, x, 1, 2)); }`).join("");

const variableGrid = (op: string): string => prelude + variable(op).map((m) => `
for (const r of [R[0], R[3]]) for (const a of V) {
  const x = a.f();
  const go = (l, f) => { const b = r.f(); t("${m} " + r.n + " " + l + " " + a.n, b, () => f(b)); };
  go("x", (b) => b.${m}(x)); go("0,x", (b) => b.${m}(0, x)); go("3,1,x", (b) => b.${m}(3, 1, x)); go("3,x,2", (b) => b.${m}(3, x, 2));
  go("300,x,1", (b) => b.${m}(300, x, 1)); go("1e99,x,5", (b) => b.${m}(1e99, x, 5));
  for (const w of [1, 2, 3, 4, 5, 6]) go("x,0," + w, (b) => b.${m}(x, 0, w));
}
for (const a of ARGS) for (const a2 of ARGS) { const b = R[2].f(), x = a.f(), y = a2.f(); t("${m} " + a.n + ", " + a2.n, b, () => b.${m}(x, y)); }`).join("");

/** The names row 37 tries on every other kind of value. `write`, which a
 * stream has too, stops on a byte array with no mark. */
const NAMES = ["equals", "compare", "copy", "readUInt8", "readUint16LE", "writeUIntLE", "writeFloatBE", "swap16", "toJSON"];

const ROWS: Row[] = [
  { id: "GH900-31 fixed-width and float reads", ext: "js", src: fixedGrid("read") },
  { id: "GH900-32 fixed-width and float writes", ext: "js", src: fixedGrid("write") },
  { id: "GH900-33 variable-width reads", ext: "js", src: variableGrid("read") },
  { id: "GH900-34 variable-width writes", ext: "js", src: variableGrid("write") },
  {
    id: "GH900-35 equals, compare, copy, toJSON and swap",
    ext: "js",
    src: `${prelude}
const dvBuf = new ArrayBuffer(8); const dvU8 = new Uint8Array(dvBuf);
const T = [
  { n: "same", f: () => null }, { n: "eq", f: () => hold(Buffer.from([1, 130, 3, 132, 5, 134, 7, 136])) }, { n: "u8", f: () => hold(new Uint8Array([1, 130, 3, 131])) },
  { n: "view", f: () => hold(Buffer.from([0, 1, 130, 3, 132, 5, 134, 7, 136, 0]).subarray(1, 9)) }, { n: "empty", f: () => hold(Buffer.alloc(0)) },
  { n: "u32", f: () => hold(new Uint32Array(3)) }, { n: "i32", f: () => hold(new Int32Array([1, -1])) }, { n: "f32", f: () => hold(new Float32Array([1, 1.5])) },
  { n: "f64", f: () => hold(new Float64Array([1, 1.5])) }, { n: "u32v", f: () => hold(new Uint32Array(new ArrayBuffer(16), 4, 2)) },
  { n: "dv", f: () => { for (let i = 0; i < 8; i++) dvU8[i] = 0; return hold(new DataView(dvBuf, 2, 4)); } },
];
const after = (x, n) => (x === null ? "" : n === "dv" ? dvU8.join() : x.length + ":" + x[0] + "," + x[1] + "," + x[2]);
for (const r of R) {
  { const b = r.f(); t("e", b, () => b.equals()); t("c", b, () => b.compare()); t("p", b, () => b.copy()); t("j", b, () => b.toJSON()); }
  for (const w of [2, 4, 8]) { const b = r.f(); t("swap" + w, b, () => (w === 2 ? b.swap16() : w === 4 ? b.swap32() : b.swap64(1))); }
  for (const a of V) { const b = r.f(), x = a.f(); t("equals " + a.n, b, () => b.equals(x)); t("compare " + a.n, b, () => b.compare(x)); t("copy " + a.n, b, () => b.copy(x)); }
  for (const k of T) {
    const go = (l, f) => { const b = r.f(), x = k.f(); t(r.n + " " + k.n + " " + l, b, () => f(b, x === null ? b : x)); console.log(after(x, k.n)); };
    go("eq", (b, x) => b.equals(x, 1)); go("cmp", (b, x) => b.compare(x)); go("copy", (b, x) => b.copy(x)); go("copy1", (b, x) => b.copy(x, 1)); go("copy2", (b, x) => b.copy(x, 1, 2, 5)); go("copy3", (b, x) => b.copy(x, 0, 1)); go("copy4", (b, x) => b.copy(x, 2, 0, 6, 9));
    for (const a of ARGS) {
      const y = a.f();
      go("cmp1 " + a.n, (b, x) => b.compare(x, y)); go("cmp2 " + a.n, (b, x) => b.compare(x, undefined, y)); go("cmp3 " + a.n, (b, x) => b.compare(x, 1, 3, y)); go("cmp4 " + a.n, (b, x) => b.compare(x, 0, 4, 1, y));
      go("cp1 " + a.n, (b, x) => b.copy(x, y)); go("cp2 " + a.n, (b, x) => b.copy(x, undefined, y)); go("cp3 " + a.n, (b, x) => b.copy(x, 1, 1, y)); go("cp4 " + a.n, (b, x) => b.copy(x, y, y, y)); go("cp5 " + a.n, (b, x) => b.copy(x, -1, y));
    }
  }
}
`,
  },
  {
    id: "GH900-36 write and toString, every encoding",
    ext: "js",
    src: `${prelude}
const E = ["utf8", "UTF-8", "hex", "HEX", "base64", "base64url", "latin1", "Binary", "ascii", "utf16le", "UTF-16LE", "ucs2", "ucs-2", "zz", "", "utf8 ", "null", undefined, null, 0, 1, true, false];
const S = ["", "h\\u00e9llo w\\u00f6rld", "\\u20ac\\u20ac\\u20ac", "\\ud83d\\ude00\\ud83d\\ude00", "\\ud83d", "68656c6c6f", "6865zz", "aGVsbG8_-w=="];
const N = [undefined, null, "", "1", "x", 0, 1, 2.5, 3, 7, 8, 9, -1, -0.5, NaN, Infinity, true];
const B = [() => Buffer.alloc(0), () => Buffer.alloc(8), () => Buffer.alloc(20).subarray(3, 16), () => Buffer.from("h\\u00e9llo \\u20ac \\ud83d\\ude00 \\u0000\\u00ff"), () => Buffer.from([0xff, 0xfe, 0xf0, 0x9f, 0x98, 0, 1, 0x80])];
B.forEach((make, i) => {
  const r = () => hold(make());
  const go = (l, f) => { const b = r(); t(l + i, b, () => f(b)); };
  go("ts", (b) => b["toString"]()); go("tl", (b) => b["toLocaleString"]());
  for (const e0 of E) {
    const e = hold(e0), n = String(e) + " ";
    go("ts1 " + n, (b) => b["toString"](e)); go("tl1 " + n, (b) => b["toLocaleString"](e));
    for (const m0 of N) { const m = hold(m0); go("ts2 " + n + String(m), (b) => b["toString"](e, m)); go("ts3 " + n + String(m), (b) => b["toString"](e, 1, m)); go("ts4 " + n + String(m), (b) => b.toString(e, m, 6)); }
    for (const s0 of S) {
      const s = hold(s0);
      go("w1 " + n, (b) => b.write(s)); go("w2 " + n, (b) => b.write(s, e)); go("w3 " + n, (b) => b.write(s, 1, e)); go("w4 " + n, (b) => b.write(s, 1, 5, e)); go("w5 " + n, (b) => b.write(s, undefined, undefined, e)); go("w6 " + n, (b) => b["write"](s, 0, undefined, e, 9)); go("w7 " + n, (b) => b.write(s, e, 2));
    }
  }
  for (const n0 of N) for (const m0 of N) { const n = hold(n0), m = hold(m0); go("wn " + String(n) + "," + String(m), (b) => b.write("abcdefghijklmnop", n, m)); go("wl " + String(n) + "," + String(m), (b) => b.write("abcdefghijklmnop", n, m, "latin1")); }
  for (const a of ARGS) { const x = a.f(); if (x !== undefined) { go("wo " + a.n, (b) => b.write("abc", x)); go("wp " + a.n, (b) => b.write("abc", 0, x)); } }
});
`,
  },
  {
    id: "GH900-37 the same names on what is no marked Buffer, called and read",
    ext: "js",
    src: `${prelude}
class Q { constructor() { this.k = 7; } ${NAMES.map((n) => `${n}(a, b) { return "${n}" + a + b + this.k; }`).join(" ")} }
const own = { k: 3, ${NAMES.map((n) => `${n}(a, b) { return "own ${n}" + a + b + this.k; }`).join(", ")} };
let ev = "";
const arg = () => { ev += "a"; return hold(1); };
function u(n, f) { let s; try { s = String(f()); } catch (e) { s = "! " + String(e); } console.log(n, s, ev); ev = ""; }
hold(Buffer.from([1]));
${[
    ["dv", "new DataView(new ArrayBuffer(4))"], ["u8", "new Uint8Array(4)"], ["u32", "new Uint32Array(4)"], ["f64", "new Float64Array(2)"],
    ["sym", 'Symbol("q")'], ["str", '"abc"'], ["num", "5"], ["nul", "null"], ["und", "undefined"], ["bool", "true"], ["fn", "function foo() {}"],
    ["arr", "[1, 2]"], ["map", "new Map()"], ["re", "/a/"], ["err", 'new Error("x")'], ["prom", "Promise.resolve(1)"], ["inst", "new Q()"],
    ["nullp", "Object.create(null)"], ["own", "own"],
  ].map(([k, e]) => `{ const v = hold(${e});\n${NAMES.map((n) => `u("${k}.${n}", () => v.${n}(arg(), 2)); u("${k}.${n}()", () => v.${n}()); u("${k} read ${n}", () => (v === null || v === undefined ? "none" : typeof v.${n}));`).join("\n")}\n}`).join("\n")}
`,
  },
  {
    id: "GH900-38 a stream's chunks, in a module that names no byte array",
    ext: "js",
    src: `const { PassThrough } = require("node:stream");
const p = new PassThrough();
const t = (n, f) => { try { console.log(n, String(f())); } catch (e) { console.log(n, String(e)); } };
p.on("data", (chunk) => {
  t("slice", () => chunk.slice(1)); t("at", () => chunk.at(1)); t("subarray", () => chunk.subarray(1).length);
  t("read", () => chunk.readUInt16BE(1)); t("write", () => chunk.writeUInt8(65, 0)); t("equals", () => chunk.equals(chunk)); t("not", () => chunk.equals("Aello"));
  t("text", () => chunk.toString("hex", 1, 3)); t("view", () => { chunk.slice(1).writeUInt8(66, 0); return chunk; });
});
p.on("end", () => console.log("end"));
p.write("hello"); p.end();
`,
  },
  {
    id: "GH900-39 typed: a negative fraction's high bytes, and a byte length of -0",
    ext: "ts",
    src: `for (const v of [-0.5, -1.5, -4294967296.5, -4294967295.5, 0.5, 4294967296.5, -140737488355327.5]) for (const w of [1, 2, 3, 4, 5, 6]) {
  const b = Buffer.alloc(6);
  try { b.writeIntLE(v, 0, w); b.writeIntBE(v, 0, w); } catch (e) { console.log(String(e)); }
  console.log(v, w, b.toString("hex"));
}
try { Buffer.alloc(6).readUIntLE(0, -0); } catch (e) { console.log(String(e)); }
`,
  },
  {
    id: "GH900-40 from TypeScript, and a search and a fill for an object",
    ext: "ts",
    src: `function f(v: any): void {
  console.log(v.equals(Buffer.from([1, 2, 3, 4])), v.compare(v), v.readUInt16BE(1), v.readUint8());
  console.log(v.write("ab", 1), v.toString("hex"), v.toString("latin1", 1, 3), JSON.stringify(v.toJSON()), v.swap16() === v, v["readInt32BE"](0), v["equals"](v));
  for (const g of [() => v.indexOf({ a: 1 }), () => v.includes(new Error("x")), () => v.fill(1, {}), () => v.fill(1, 0, new Uint32Array(1)), () => v.equals({})]) {
    try { console.log(g()); } catch (e) { console.log(String(e)); }
  }
}
f(Buffer.from([1, 2, 3, 4]));
`,
  },
  {
    id: "GH900-43 a Uint8Array has none of a Buffer's own methods",
    ext: "js",
    src: `function box(x) { return x; }
const v = box(new Uint8Array([3, 1, 2]));
for (const f of [() => v["toString"]("hex"), () => v["equals"](v), () => v.equals(v), () => v.write("a"), () => v.readUInt8(0), () => v.toJSON()]) {
  try { console.log(String(f())); } catch (e) { console.log(String(e)); }
}
`,
  },
];

/** What still stops: forms with no body yet. */
const STOPS: [id: string, call: string, says: string][] = [
  ["GH900-41 a text that is no string", 'box(Buffer.from("a")).write(5)', "'Buffer.prototype.write' with a text that is no string"],
  ["GH900-42 an encoding that is an object", 'box(Buffer.from("a"))["toString"]({})', "'Buffer.prototype.toString' with an encoding that is no string"],
];

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function spawned(cmd: string, args: string[]): Out {
  const r = spawnSync(cmd, args, { encoding: "utf8", input: "", maxBuffer: 1 << 28 });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function build(row: Row, backend: "wasm" | "wasm-native"): Promise<{ entry: string; run: (stops?: boolean) => Promise<Out> }> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, `main.${row.ext}`);
  writeFileSync(entry, row.src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return {
    entry,
    run: async (stops = false) => {
      if (backend === "wasm-native") return spawned(res.binaryPath!, []);
      const r = await (stops ? runWasmToTrap : runWasm)(res.binaryPath!);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
    },
  };
}

describe.for(["wasm", "wasm-native"] as const)("GH #900: a Buffer's own methods, untyped (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const { entry, run } = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await run()).toEqual(node);
  }, 600_000);

  test.for(STOPS)("%s: stops by name", async ([id, call, says]) => {
    const src = `function box(x) { return x; }\nfunction f(v) { return ${call}; }\nconsole.log("before");\ntry { f(new Uint8Array([3, 1, 2])); } catch { console.log("caught"); }`;
    const { run } = await build({ id, src, ext: "js" }, backend);
    const got = await run(true);
    expect(got.stdout).toBe("before\n");
    expect(got.stderr).toContain(says);
    if (backend === "wasm-native") expect(got.exitCode).toBe(1);
  }, 600_000);
});
