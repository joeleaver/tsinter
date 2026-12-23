/* GH #904: `k in u` on a typed array, Uint8Array or Buffer held in a
 * dynamic value answered false for every literal key of a Uint8Array, and
 * stopped under a run-time key. It answers the elements and the inherited
 * names; Object.hasOwn and hasOwnProperty.call answer the elements.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes; GH904-05 pins a named stop. The name lists are compared with the
 * running Node's prototypes. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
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
 * names run only where the compiler proves a Buffer: any other byte array
 * stops on them (GH904-05). */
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

/** Object.setPrototypeOf on every kind of byte array, with null, an object,
 * a chain, a null-prototype object and an ordinary one. A canonical numeric
 * string ("1.5", "-0") never asks the prototype. */
const PROTO = `const KS = JSON.parse('["slice","length","foo","bar","zzz","0","1","-0","1.5","NaN","Infinity","-1","1e21","01","copy","4294967296"]');
const bits = (a) => a.map((x) => (x ? 1 : 0)).join("");
const lit = (u) => bits(["slice" in u, "length" in u, "foo" in u, "bar" in u, "zzz" in u, 0 in u, 1 in u, "-0" in u, 1.5 in u, "NaN" in u, "Infinity" in u, -1 in u, "1e21" in u, "01" in u, "copy" in u, 4294967296 in u]);
const run = (u) => bits(KS.map((k) => k in u));
const own = (u) => bits(KS.map((k) => Object.hasOwn(u, k)));
const proto = { foo: 1, "0": 1, "1": 1, "-0": 1, "1.5": 1, NaN: 1, Infinity: 1, "-1": 1, "1e21": 1, "01": 1, copy: 1, "4294967296": 1 };
const child = Object.create(proto); child.bar = 2;
const bare = Object.create(null); bare.foo = undefined;
class P { constructor() { this.foo = 1; } bar() {} }
const make = [() => new Uint8Array(1), () => Buffer.from([1]), () => new Float64Array(1), () => new Int32Array(0), () => new Uint8Array([1, 2, 3]).subarray(1)];
function set(u, p) { Object.setPrototypeOf(u, p); return u; }
for (const m of make) for (const p of [null, proto, child, bare, {}, new P(), new Error("e")]) {
  const u = set(m(), p);
  console.log(lit(u), run(u), own(u));
}
function names(u) {
  console.log("toString" in u, "constructor" in u, "valueOf" in u, "foo" in u);
  for (const k of ["toString", "__proto__", "hasOwnProperty"]) console.log(k in u);
}
for (const m of make) for (const p of [proto, child, {}, new P(), Object.prototype]) names(set(m(), p));
const over = Object.create(null); over.toString = 1;
function mine(u) { console.log("toString" in set(u, over)); }
mine(new Uint8Array(1));
function live(u) {
  set(u, proto);
  console.log("bar" in u, "foo" in u);
  proto.bar = 1; delete proto.foo;
  console.log("bar" in u, "foo" in u);
  set(u, null);
  console.log("bar" in u, 0 in u, Object.hasOwn(u, 0));
}
live(new Uint8Array(1));
function frozen(u) { try { set(u, null); } catch (e) {} console.log("slice" in u); }
frozen(Object.freeze(new Uint8Array(0)));`;

/** Typed and dynamic references to one array, a view and a clone of it. */
const SHARED = `const u = new Uint8Array(2);
const rec = { u, n: 1 };
const views = [u.subarray(1)];
function set(x: any, p: any): void { Object.setPrototypeOf(x, p); }
function see(x: any, k: string): void { console.log("slice" in x, "foo" in x, 1 in x, k in x); }
see(u, "length");
set(u, { foo: 1 });
see(u, "length"); see(rec.u, "foo");
const v: Uint8Array = rec.u;
v[1] = 5;
see(v, "length"); console.log(v[1], v === u);
set(rec.u, null); see(u, "foo"); see(views[0], "length");
see(structuredClone(u), "length");`;

/** `in` with literal and run-time keys on a stream's chunk. */
const SEE = `const K = JSON.parse('["byteLength","0","9","foo","copy","slice"]');
const see = (n, c) => console.log(n, "byteLength" in c, 0 in c, 9 in c, "copy" in c, "foo" in c, K.map((k) => k in c).join(), Object.hasOwn(c, 0));`;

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
  { id: "GH904-06 a replaced prototype answers for the inherited names", file: "main.js", src: PROTO },
  { id: "GH904-07 every reference to one array sees its replaced prototype", file: "main.ts", src: SHARED },
  {
    id: "GH904-08 chunks of a PassThrough, by event and by for await",
    file: "main.js",
    src: `const { PassThrough } = require("node:stream");
${SEE}
const p = new PassThrough();
p.on("data", (c) => see("data", c));
p.on("end", async () => {
  const q = new PassThrough();
  q.end("hello");
  for await (const c of q) see("await", c);
});
p.end("xy");`,
  },
  {
    id: "GH904-09 a Readable's chunks",
    file: "main.js",
    src: `const { Readable } = require("node:stream");
${SEE}
const r = new Readable({ read() {} });
r.on("data", (c) => see("data", c));
r.push("abc"); r.push(null);`,
  },
  {
    id: "GH904-10 a chunk whose prototype was replaced",
    file: "main.js",
    src: `const { PassThrough } = require("node:stream");
const p = new PassThrough();
p.on("data", (c) => { Object.setPrototypeOf(c, null); console.log("byteLength" in c, 0 in c); });
p.end("xy");`,
  },
  {
    // (GH #900's methods: `fill` returns the receiver, the others a new array)
    id: "GH904-12 what a byte array's own methods return, beside Object.setPrototypeOf",
    file: "main.js",
    src: `const see = (tag, r, k) => console.log(tag, r.length, "map" in r, k in r, "mine" in r, 0 in r, 9 in r);
function run(u, k) {
  const made = [["map", u.map((x) => x + 1)], ["subarray", u.subarray(1)], ["toReversed", u.toReversed()], ["slice", u.slice(0, 2)]];
  const same = u.fill(7);
  for (const [tag, r] of made) see(tag, r, k);
  Object.setPrototypeOf(u, { mine: 1 });
  console.log(same === u, "map" in same, k in same, "mine" in same, 0 in same);
  for (const [tag, r] of made) see(tag, r, k);
  const m = made[0][1];
  Object.setPrototypeOf(m, null);
  console.log("map" in m, k in m, 0 in m, k in made[1][1]);
}
run(new Uint8Array([1, 2, 3]), "byteLength");
run(Buffer.from([1, 2, 3]), "byteLength");`,
  },
  {
    id: "GH904-13 what a stream chunk's own methods return",
    file: "main.js",
    src: `const { PassThrough } = require("node:stream");
console.log(new Uint8Array(2).length);
const p = new PassThrough();
p.on("data", (c) => {
  const s = c.subarray(1), m = c.map((x) => x + 1);
  Object.setPrototypeOf(c, null);
  for (const r of [c, s, m]) console.log("byteLength" in r, "map" in r, 0 in r, 1 in r);
});
p.end("xy");`,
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

/** The .ts files under `dir`. */
function sources(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => join(dir, f));
}

/** How many `structNew`s in `src` make a byte-array payload: ones given its
 * type directly, or through a local (or a copy of one) that holds it. */
function payloadMakers(src: string): number {
  const names = new Set(["typedT", "bytesPayloadT", "typedType", "bytesPayloadType"]);
  const of = (): string => String.raw`\s*(?:\w+[?!]?\.)*(?:${[...names].join("|")})\b`;
  for (let before = 0; before !== names.size; ) {
    before = names.size;
    for (const m of src.matchAll(new RegExp(String.raw`\b(\w+)(?:\s*:\s*\w+)?\s*=${of()}`, "g"))) names.add(m[1]!);
  }
  return [...src.matchAll(new RegExp(String.raw`\bstructNew(?:Default)?\(${of()}`, "g"))].length;
}

describe("GH #904: a module knows whether a dynamic value can be a byte array (dynb/bytes-dyn.ts)", () => {
  const root = fileURLToPath(new URL("../src/backend/wasm", import.meta.url));
  const hits = (re: RegExp): string[] =>
    sources(root).flatMap((f) => [...readFileSync(f, "utf8").matchAll(re)].map(() => relative(root, f))).sort();

  test("only the two reporting methods make a byte-array payload", () => {
    // pushNewBytesPayload, which only boxU8 (bytes-mark.ts) calls, and
    // boxTyped. A new maker reports there too, or `in` answers false for
    // what it boxes.
    const makers = sources(root).flatMap((f) => Array<string>(payloadMakers(readFileSync(f, "utf8"))).fill(relative(root, f)));
    expect(makers).toEqual(["dynb/typed-url.ts", "dynb/typed-url.ts"]);
    expect(hits(/bytesDyn\.made = true/g)).toEqual(["bytes-mark.ts", "dynb/typed-url.ts"]);
    expect([...new Set(hits(/\.pushNewBytesPayload\(/g))]).toEqual(["bytes-mark.ts"]);
  });

  test.for([
    ["c.structNew(d.bytesPayloadT());", 1],
    ["const t = d.bytesPayloadT();\nc.structNew(t);", 1],
    ["const t: number = this.dyn.typedT(), n = 1;\nconst u = t;\nc.structNew(\n  u,\n);", 1],
    ["const t = d.bytesPayloadT();\nc.refCast(t);\nc.structNew(d.dynT());", 0],
  ] as const)("the maker scan of %j finds %i", ([src, n]) => {
    expect(payloadMakers(src)).toBe(n);
  });

  test("only what a dynamic byte array's own methods and constructor make, and structured clones, do not count", () => {
    expect([...new Set(hits(/\bderived: true\b/g))]).toEqual(["assembler/structured-clone/clone.ts", "dyn-buffer-ctor.ts", "dyn-buffer-from-object.ts", "dyn-bytes-invoke.ts"]);
  });

  const IN = `function f(o, k) { console.log("a" in o, k in o); }\nf({ a: 1 }, "b");`;
  test.for([
    ["no byte array", IN, false],
    ["a typed array that never becomes dynamic (first guess: yes)", `const b = new Uint8Array(3); console.log(b.length);\n${IN}`, false],
    ["a stream's chunks, which no IR type names (first guess: no)", `const { PassThrough } = require("node:stream");\nnew PassThrough().on("data", (c) => f(c, "b"));\n${IN}`, true],
  ] as const)("%s", async ([, src, carries], { task }) => {
    const built = await build({ id: `GH904-carry${task.id.replace(/\W/g, "_")} x`, file: "main.js", src }, "wasm");
    // (the run-time key's list of Buffer names)
    expect(readFileSync(built.path).includes(Buffer.from("swap16 swap32", "utf16le"))).toBe(carries);
  }, 600_000);
});

describe.for(["wasm", "wasm-native"] as const)("GH #904: `in` on a dynamic byte array (%s lane vs Node)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const built = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", built.entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await built.run(), row.id).toEqual(node);
  }, 600_000);

  test("GH904-11 an Object.prototype name on a prototype chain that ends at null stops by name (S015)", async () => {
    const built = await build({ id: `GH904-11 stop`, file: "main.js", src: `function f(u) { Object.setPrototypeOf(u, null); console.log("slice" in u); console.log("toString" in u); }
f(new Uint8Array(1));` }, backend);
    const got = backend === "wasm" ? await runWasmToTrap(built.path) : await built.run();
    expect(String(got.stdout)).toBe("false\n");
    expect(got.stderr).toContain("'in' with a key naming an Object.prototype member the object does not own");
  }, 600_000);

  test("GH904-05 a run-time Buffer name on a Uint8Array stops by name", async () => {
    const built = await build({ id: `GH904-05 stop`, file: "main.js", src: `function f(u, k) { console.log(k in u); }
f(new Uint8Array(1), "copy");` }, backend);
    // (an uncaught fence traps the module)
    const got = backend === "wasm" ? await runWasmToTrap(built.path) : await built.run();
    expect(got.stderr).toContain("'in' with the key 'copy', a Buffer method's name, on a Uint8Array held in a dynamic value is not supported yet");
  }, 600_000);
});
