/* GH #901: a byte array carries its class. Each program makes one value the
 * way one source of the runtime does and reads its class back: directly,
 * through an object field, a function that takes a Uint8Array, a `subarray`,
 * a `slice` and an `await`. The runtime marks a Buffer where it makes it, so
 * a source that forgets prints "72,105,33" where Node prints "Hi!".
 *
 * One source per program: a second would mark for the first. Every row equals
 * Node (spawned at test time) on the wasm and wasm-native lanes, files and
 * sockets on wasm-native. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh901-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const DATA = join(scratch, "data.txt");
writeFileSync(DATA, "Hi!");

const READER = `
function show(tag: string, u: any): void {
  console.log(tag, u.constructor.name, String(u), JSON.stringify(u), u instanceof Uint8Array);
  console.log(u);
}
function typed(b: Uint8Array): Uint8Array { return b; }
async function later(b: Uint8Array): Promise<Uint8Array> { await null; return b; }
function go(v: Uint8Array): void {
  const held: { bytes: Uint8Array } = { bytes: v };
  show("direct", v); show("field", held.bytes); show("typed", typed(v));
  show("subarray", v.subarray(1)); show("slice", v.slice(1, 3));
  later(v).then((x) => show("await", x));
}
`;
const JS_READER = READER.replace(/: (?:string|any|void|Uint8Array|Promise<Uint8Array>|\{ bytes: Uint8Array \})(?=[,)\s])/g, "");

/** A value made in one expression. */
const VALUES: [id: string, imports: string, expr: string][] = [
  ["01 Buffer.from a string", "", `Buffer.from("Hi!")`],
  ["02 Buffer.alloc", "", `Buffer.alloc(3, 65)`],
  ["03 Buffer.from a Uint8Array", "", `Buffer.from(new Uint8Array([72, 105, 33]))`],
  ["04 Buffer.from an ArrayBuffer", "", `Buffer.from(new Uint8Array([72, 105, 33]).buffer)`],
  ["05 Buffer.concat", "", `Buffer.concat([new Uint8Array([72]), new Uint8Array([105, 33])])`],
  ["06 fs.readFileSync", `import { readFileSync } from "node:fs";`, `readFileSync("DATA")`],
  ["07 crypto.randomBytes", `import { randomBytes } from "node:crypto";`, `randomBytes(3).fill(65)`],
  ["08 new Uint8Array of a list", "", `new Uint8Array([72, 105, 33])`],
  ["09 new Uint8Array of a Buffer", "", `new Uint8Array(Buffer.from("Hi!"))`],
  ["10 Uint8Array.from a Buffer", "", `Uint8Array.from(Buffer.from("Hi!"))`],
  ["11 TextEncoder, beside a Buffer", "", `new TextEncoder().encode(Buffer.from("Hi!").toString())`],
  ["12 Buffer.toReversed", "", `Buffer.from("!iH").toReversed()`],
  ["13 Buffer.with", "", `Buffer.from("Hi?").with(2, 33)`],
  ["14 structuredClone of a Buffer", "", `structuredClone(Buffer.from("Hi!"))`],
];

/** A value a callback or a promise hands over; untyped where the shipped
 * declarations take no Uint8Array. */
const HANDED: [id: string, body: string][] = [
  ["20 fs.promises.readFile", `import { readFile } from "node:fs/promises";\nreadFile("DATA").then((v) => go(v));`],
  ["21 readable.read()", `import { PassThrough } from "node:stream";\nconst p = new PassThrough();\np.on("readable", () => { const v = p.read(); if (v !== null) go(v); });\np.end("Hi!");`],
  ["22 a PassThrough's data, from a string", `import { PassThrough } from "node:stream";\nconst p = new PassThrough();\np.on("data", (v: Buffer) => go(v));\np.end("Hi!");`],
  ["23 a PassThrough's data, from a Uint8Array", `import { PassThrough } from "node:stream";\nconst p = new PassThrough();\np.on("data", (v: Buffer) => go(v));\np.end(new Uint8Array([72, 105, 33]));`],
  ["24 a pushed Uint8Array", `import { Readable } from "node:stream";\nconst r = new Readable({ read() {} });\nr.on("data", (v: Buffer) => go(v));\nr.push(new Uint8Array([72, 105, 33])); r.push(null);`],
  ["25 a Writable's chunk, from a string", `import { Writable } from "node:stream";\nconst w = new Writable({ write(v: Buffer, _e, cb) { go(v); cb(); } });\nw.end("Hi!");`],
  ["26 a Writable's chunk, from a Uint8Array", `import { Writable } from "node:stream";\nconst w = new Writable({ write(v: Buffer, _e, cb) { go(v); cb(); } });\nw.end(new Uint8Array([72, 105, 33]));`],
  ["27 a Transform's chunk", `import { Transform } from "node:stream";\nconst t = new Transform({ transform(v: Buffer, _e, cb) { go(v); cb(); } });\nt.end(new Uint8Array([72, 105, 33]));`],
  ["28 for await over a PassThrough", `import { PassThrough } from "node:stream";\nconst p = new PassThrough();\np.end(new Uint8Array([72, 105, 33]));\nasync function run(): Promise<void> { for await (const v of p) go(v as Buffer); }\nrun();`],
  ["29 consumers.buffer", `import { PassThrough } from "node:stream";\nimport { buffer } from "node:stream/consumers";\nconst p = new PassThrough();\nbuffer(p).then((v) => go(v));\np.end(new Uint8Array([72, 105, 33]));`],
  ["30 a socket's data", `import { createServer, connect } from "node:net";\nconst s = createServer((c) => { c.on("data", (v: Buffer) => { go(v); c.end(); s.close(); }); });\ns.listen(0, "127.0.0.1", () => { connect(s.address().port, "127.0.0.1").end("Hi!"); });`],
];

const untyped = (body: string): string => body.replace(/^import .*\n/gm, "").replaceAll("v: Buffer", "v").replace("v as Buffer", "v").replace("(): Promise<void>", "()");
const imports = (body: string): string => (body.match(/^import .*\n/gm) ?? []).join("");

/** Prints what a call made, or its error. */
const TRIES = `function box(x) { return x; }
function named(x) { return x.constructor.name + ":" + x.join(); }
const t = (n, f) => { try { const r = f(); console.log(n, r instanceof Uint8Array ? named(r) : typeof r + ":" + String(r)); } catch (e) { console.log(n, e.name, e.code, e.message.split("\\n")[0]); } };`;

interface Row {
  id: string;
  src: string;
  ext: "js" | "ts";
}
const ROWS: Row[] = [
  ...VALUES.flatMap(([id, imports, expr]): Row[] => [
    { id: `GH901-${id}`, ext: "ts", src: `${imports}${READER}go(${expr});` },
    { id: `GH901-${id.slice(0, 2)}j${id.slice(2)}, untyped`, ext: "js", src: `${imports}${JS_READER}go(${expr});` },
  ]),
  ...HANDED.map(([id, body]): Row => (/new Uint8Array|node:net/.test(body)
    ? { id: `GH901-${id}`, ext: "js", src: `${imports(body)}${JS_READER}${untyped(body)}` }
    : { id: `GH901-${id}`, ext: "ts", src: READER + body })),
  {
    id: "GH901-40 a byte stream's Buffer over a Uint8Array shares its memory, and a Buffer is itself",
    ext: "js",
    src: `import { Writable } from "node:stream";
function same(a, b) { return a === b; }
const plain = new Uint8Array([72, 105, 33]), own = Buffer.from("own");
const seen = [];
const w = new Writable({ write(v, _e, cb) { seen.push(v); v[0] = 74; cb(); } });
w.write(plain); w.write(own); w.end();
w.on("finish", () => { console.log(same(seen[0], plain), same(seen[1], own), plain[0], own[0], String(seen[0]), String(seen[1])); });`,
  },
  {
    id: "GH901-41 map and filter keep the class, untyped",
    ext: "js",
    src: `function see(v) { console.log(v.constructor.name, String(v)); }
function run(v) { see(v.map((x) => x + 1)); see(v.filter((x) => x > 72)); see(v.toSorted()); see(v.with(0, 74)); }
run(Buffer.from("Hi!")); run(new Uint8Array([72, 105, 33]));`,
  },
  {
    id: "GH901-42 a listener that is no function is named by its class",
    ext: "js",
    src: `import { EventEmitter } from "node:events";
const e = new EventEmitter();
try { e.on("x", Buffer.from("Hi!")); } catch (err) { console.log(err.name, err.code, err.message); }
try { e.on("x", new Uint8Array([72, 105, 33])); } catch (err) { console.log(err.name, err.code, err.message); }`,
  },
  {
    id: "GH901-43 a Uint8Array as the listener, in a module that makes no Buffer",
    ext: "js",
    src: `import { EventEmitter } from "node:events";
const e = new EventEmitter();
try { e.on("x", new Uint8Array([72, 105, 33])); } catch (err) { console.log(err.name, err.code, err.message); }`,
  },
  {
    id: "GH901-44 a Buffer's constructor makes Buffers, with new and without",
    ext: "js",
    src: `${TRIES}
const v = box(Buffer.from("Hi!")), C = v.constructor;
const args = [[3], [0], [2.5], [-1], [NaN], [1e17], [5, "utf8"], ["6869", "hex"], ["aGk=", "BASE64"], ["h\\u00e9"], ["h\\u00e9", "latin1"], ["hi", "utf16le"], ["", "bad"],
  ["a", 5], ["a", ""], [], [undefined], [null], [true], [v], [[1, 2, 300]], [["7", null, 1.9]], [new Uint8Array([5, 6])]];
args.forEach((a, i) => { t("new " + i, () => a.length === 0 ? new C() : a.length === 1 ? new C(a[0]) : new C(a[0], a[1])); t("call " + i, () => a.length === 0 ? C() : a.length === 1 ? C(a[0]) : C(a[0], a[1])); });
const w = new C(v); w[0] = 74; console.log(v[0], w[0]);`,
  },
  {
    id: "GH901-45 write checks its offsets, then the encoding, then the text",
    ext: "js",
    src: `${TRIES}
const v = box(Buffer.from("Hi!"));
function withText(f) { const o = {}; o.toString = f; return o; }
t(1, () => v.write(5)); t(2, () => v.write(null)); t(3, () => v.write({})); t(4, () => v.write(5, "bad")); t(5, () => v.write({}, 9));
t(6, () => v.write("a", 0, 1, {})); t(7, () => v.write("a", 0, 1, [])); t(8, () => v.write("6a", 0, 1, ["hex"])); t(9, () => v.write("6b", 0, 1, withText(() => "hex")));
t(10, () => v.write("a", 0, 1, withText(() => "nope"))); t(11, () => v.write("a", 0, 1, 7)); t(12, () => v.write("a", 0, 1, { x: 1 })); t(13, () => v.write("a", 0, 1, withText(() => { throw new Error("mine"); })));
console.log(v.join());`,
  },
  {
    id: "GH901-46 a replaced prototype takes the class away",
    ext: "js",
    src: `import assert from "node:assert";
${TRIES}
const eq = (a, b) => { try { assert.deepStrictEqual(a, b); console.log("equal"); } catch (e) { console.log(e.code); } };
const b = box(Buffer.from("Hi!")), u = box(new Uint8Array([72, 105, 33])), p = {}, q = {};
eq(b, u); eq(b, b.slice(0)); console.log(JSON.stringify(b));
Object.setPrototypeOf(b, p); console.log(JSON.stringify([b])); eq(b, u); eq(u, b); eq(b, Buffer.from("Hi!"));
Object.setPrototypeOf(u, p); eq(b, u); Object.setPrototypeOf(u, q); eq(b, u); Object.setPrototypeOf(b, null); Object.setPrototypeOf(u, null); eq(b, u);`,
  },
  {
    id: "GH901-47 two replaced prototypes are equal where Node reads one constructor and one tag",
    ext: "js",
    src: `import assert from "node:assert";
${TRIES}
const mk = (p) => Object.setPrototypeOf(box(new Uint8Array([72, 105, 33])), p);
const one = (a, b) => { try { assert.deepStrictEqual(a, b); return "same"; } catch (e) { return e.code ?? e.message; } };
const eq = (n, a, b) => console.log(n, one(a, b), one(b, a));
eq("two {}", mk({}), mk({})); eq("two nulls", mk(null), mk(null)); eq("{} and null", mk({}), mk(null));
eq("null and its own", mk(null), box(new Uint8Array([72, 105, 33]))); eq("{} and its own", mk({}), box(new Uint8Array([72, 105, 33])));
eq("other bytes", mk({}), Object.setPrototypeOf(box(new Uint8Array([1])), {}));
eq("Uint8Array read off {}", mk({ constructor: Uint8Array }), box(new Uint8Array([72, 105, 33])));
const none = { constructor: undefined };
eq("undefined twice", mk({ constructor: undefined }), mk({ constructor: undefined })); eq("undefined once", mk(none), mk(none));
eq("one text", mk({ constructor: "a" }), mk({ constructor: "a" })); eq("two texts", mk({ constructor: "a" }), mk({ constructor: "b" }));
eq("a map", mk(new Map()), mk(new Map())); eq("a map and {}", mk(new Map()), mk({}));
class A {} class B extends A {}
eq("one class", mk(new A()), mk(new A())); eq("two classes", mk(new A()), mk(new B()));
eq("errors", mk(new Error("a")), mk(new Error("b"))); eq("two error classes", mk(new Error("a")), mk(new TypeError("a")));
const bad = {}; Object.defineProperty(bad, "constructor", { get() { throw new Error("boom"); } }); eq("a getter that throws", mk(bad), mk(bad));`,
  },
  {
    id: "GH901-49 a Buffer's constructor reads an argument with a replaced prototype as an object",
    ext: "js",
    src: `${TRIES}
const mk = (p) => Object.setPrototypeOf(box(Buffer.from("Hi!")), p);
const v = box(Buffer.from("x"));
const go = (n, p) => t(n, () => new v.constructor(mk(p)));
go("length", { length: 3 }); go("no length", {}); go("null", null); go("length 0", { length: 0 }); go("length 2", { length: 2 }); go("length text", { length: "3" });
const s = {}; s.valueOf = () => "abc"; go("valueOf text", s); const a = {}; a.valueOf = () => [1, 2]; go("valueOf array", a);
const o = {}; o.valueOf = () => ({ length: 2, 0: 7, 1: "8" }); go("valueOf array-like", o); const i = { length: 3 }; i.valueOf = function () { return this; }; go("valueOf itself", i);
const bad = {}; bad.valueOf = () => { throw new RangeError("boom"); }; go("valueOf throws", bad); go("a Buffer's JSON", { type: "Buffer", data: [9, 8] });`,
  },
  {
    id: "GH901-48 JSON calls the toJSON a replaced prototype has",
    ext: "js",
    src: `${TRIES}
const mk = (p) => Object.setPrototypeOf(box(new Uint8Array([72, 105, 33])), p);
const js = (n, f) => t(n, () => JSON.stringify(f()));
const p = {}; p.toJSON = function (k) { return [typeof k, k, this.length, this[1]].join(); };
js("root", () => mk(p)); js("member", () => ({ a: mk(p), b: 1 })); js("element", () => [1, mk(p)]);
const far = mk(Object.create(p)); js("inherited", () => [far]);
const bad = {}; bad.toJSON = () => { throw new RangeError("boom"); }; js("throws", () => ({ a: mk(bad) }));
let n = 0; const g = {}; Object.defineProperty(g, "toJSON", { get() { n++; return (k) => "got " + k + n; } }); js("getter", () => ({ a: mk(g) })); console.log(n);
const gb = {}; Object.defineProperty(gb, "toJSON", { get() { throw new Error("get"); } }); js("getter throws", () => [mk(gb)]);
js("no function", () => [mk({ toJSON: 1 })]); js("null", () => [mk(null)]);
const self = {}; self.toJSON = function () { return this; }; js("itself", () => [mk(self)]);
const gone = {}; gone.toJSON = () => undefined; js("undefined", () => ({ a: mk(gone), b: [mk(gone)] }));`,
  },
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

describe.for(["wasm", "wasm-native"] as const)("GH #901: a byte array knows its class (%s lane)", (backend) => {
  // (the test host of the wasm lane has no files and no sockets)
  const rows = ROWS.filter((r) => backend === "wasm-native" || !/DATA|node:net/.test(r.src));
  test.for(rows.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
    mkdirSync(dir, { recursive: true });
    const entry = join(dir, `main.${row.ext === "js" && row.src.startsWith("import") ? "mjs" : row.ext}`);
    writeFileSync(entry, row.src.replaceAll("DATA", DATA) + "\n");
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", "--disable-warning=DEP0005", entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
    if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
    if (backend === "wasm-native") return expect(spawned(res.binaryPath!, [])).toEqual(node);
    const r = await runWasm(res.binaryPath!);
    expect({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }).toEqual(node);
  }, 600_000);
});

/** Where Node is not matched (SEMANTICS.md S037 (f), (h)): the output is
 * pinned instead. */
const PINNED: [id: string, src: string, lines: string[]][] = [
  ["51 `in` with a Buffer's own name follows the compiler's proof, not the class", `import { randomBytes } from "node:crypto";
function f(v) { console.log("equals" in v, "parent" in v, "map" in v, v.constructor.name, v.equals(v)); }
f(Buffer.from("Hi!")); f(randomBytes(3)); f(Buffer.from("Hi!").subarray(1)); f(randomBytes(3).subarray(1));
function part(v) { f(v.subarray(1)); }
part(Buffer.from("Hi!")); part(randomBytes(3));`,
  ["true true true Buffer true", "false false true Buffer true", "true true true Buffer true", "false false true Buffer true", "true true true Buffer true", "false false true Buffer true"]],
  ["52 a class instance's toJSON is not called on the bytes", `import { randomBytes } from "node:crypto";
class A { toJSON(k) { return "A " + k; } }
function f(v) { v[0] = 72; Object.setPrototypeOf(v, new A()); console.log(JSON.stringify({ a: v })); }
f(new Uint8Array([72, 105])); f(Buffer.from("Hi")); f(randomBytes(1));`,
  [`{"a":{"0":72,"1":105}}`, `{"a":{"type":"Buffer","data":[72,105]}}`, `{"a":{"0":72}}`]],
];
describe.for(["wasm", "wasm-native"] as const)("GH #901: pinned differences from Node (%s lane)", (backend) => {
  test.for(PINNED)("GH901-%s", async ([id, src, lines]) => {
    const dir = join(scratch, `${id.split(" ")[0]}-${backend}`);
    mkdirSync(dir, { recursive: true });
    const entry = join(dir, "main.mjs");
    writeFileSync(entry, src + "\n");
    const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
    if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
    const got = backend === "wasm-native" ? spawned(res.binaryPath!, []) : await runWasm(res.binaryPath!);
    expect({ stdout: String(got.stdout), stderr: String(got.stderr), exitCode: got.exitCode }).toEqual({ stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0 });
  }, 600_000);
});

/** A library's boundary has one class, list<u8>, for both; the declaration
 * says which the program holds. Node cannot be asked: its host passes the
 * object itself. */
test("GH901-50 a library's parameters and host results are Buffers where they are declared so", async () => {
  const dir = join(scratch, "lib");
  mkdirSync(dir);
  writeFileSync(join(dir, "pw.d.ts"), `declare module "pw" {\n  export function buf(): Buffer;\n  export function bytes(): Uint8Array;\n}\n`);
  writeFileSync(join(dir, "tsconfig.json"), `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "noEmit": true }, "include": ["*.ts"] }`);
  const entry = join(dir, "main.ts");
  writeFileSync(entry, `import * as pw from "pw";
function isText(u: unknown): number { return String(u) === "Hi!" ? 1 : String(u) === "72,105,33" ? 2 : 0; }
export function second(a: Uint8Array, b: Buffer): number { return isText(a) * 10 + isText(b); }
export function hosted(): number { return isText(pw.buf()) * 10 + isText(pw.bytes()); }
`);
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", library: {} });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
  let at = 0;
  const { instance } = await WebAssembly.instantiate(readFileSync(res.binaryPath!), { pw: { buf: () => [at, 3], bytes: () => [at, 3] } });
  const memory = instance.exports["memory"] as WebAssembly.Memory;
  at = memory.grow(1) * 65536;
  new Uint8Array(memory.buffer).set([72, 105, 33], at);
  expect((instance.exports["second"] as (...a: number[]) => number)(at, 3, at, 3)).toBe(21);
  expect((instance.exports["hosted"] as () => number)()).toBe(12);
}, 600_000);
