/* GH #914: after `Object.setPrototypeOf` on a typed array, Uint8Array or
 * Buffer held in a dynamic value, conversion to a string or number,
 * JSON.stringify, `for…in`, util.inspect, assertion messages and errors that
 * name the value kept answering with the prototype it was made with. They
 * answer with the new one.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes; the GH914-7x rows pin named stops. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh914p-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  file: "main.js" | "main.ts";
  src: string;
}

/** Every kind of byte array, `t(name, f)` printing f's answer or error. */
const HEAD = `const make = [() => new Uint8Array([7, 8, 9]), () => Buffer.from([7, 8, 9]), () => new Float64Array([1.5, -0, NaN]), () => new Int32Array([7]), () => new Uint8Array(0), () => new Float64Array(0)];
const set = (u, p) => Object.setPrototypeOf(u, p);
const names = (u) => { const out = []; for (const k in u) out.push(k); return out.join(); };
function t(name, f) { let v; try { v = f(); } catch (e) { v = "threw " + e.name + ": " + e.message; } console.log(name, typeof v, v); }
`;

const ROWS: Row[] = [
  { id: "GH914-51 toString and valueOf", file: "main.js", src: `${HEAD}
function read(l, u) {
  t(l + " str", () => String(u)); t("tpl", () => \`<\${u}>\`); t("plus", () => u + "!"); if (l !== "obj" && l !== "none") t("call", () => u.toString());
  t("num", () => Number(u)); t("key", () => { const o = {}; o[u] = 1; return Object.keys(o).join(); }); t("join", () => [u, u].join("+"));
}
let n = 0;
for (const m of make) {
  read("plain", set(m(), { a: 1 })); read("null", set(m(), null)); read("bare", set(m(), Object.create(null)));
  read("ts", set(m(), { toString() { return "T" + this[0] + ++n; } })); read("vo", set(m(), { valueOf() { return 42; } }));
  read("obj", set(m(), { toString() { return {}; }, valueOf() { return "V"; } })); read("none", set(m(), { toString() { return {}; }, valueOf() { return {}; } }));
  read("throws", set(m(), { toString() { throw new RangeError("boom"); } })); read("get", set(m(), { get toString() { throw new RangeError("get"); } }));
  read("notfn", set(m(), { toString: 5, valueOf: 6 })); read("err", set(m(), new TypeError("bad")));
  const u = set(m(), { toString() { return "first"; } }); set(u, { toString() { return "second"; } }); read("twice", u);
}` },
  { id: "GH914-52 JSON.stringify", file: "main.js", src: `${HEAD}
function read(l, u) { t(l, () => String(JSON.stringify(u))); t("in", () => JSON.stringify({ a: u, b: [u, 1], c: 2 })); t("ind", () => JSON.stringify([u], null, 2)); }
for (const m of make) {
  read("plain", set(m(), { a: 1 })); read("null", set(m(), null)); read("err", set(m(), new Error("x")));
  read("key", set(m(), { toJSON(k) { return [k, this[0], this.length]; } })); read("self", set(m(), { toJSON() { return this; } }));
  read("undef", set(m(), { toJSON() {} })); read("nested", set(m(), { toJSON() { return JSON.stringify({ q: [this[0]] }); } }));
  read("throws", set(m(), { toJSON() { throw new RangeError("boom"); } })); read("get", set(m(), { get toJSON() { throw new RangeError("get"); } }));
  read("notfn", set(m(), { toJSON: 5 }));
  const p = {}; const u = set(m(), p); p.me = u; read("self-reference", u);
  const c = JSON.parse("{}"); c.v = set(m(), { toJSON() { return c; } }); t("cycle", () => JSON.stringify(c));
}` },
  { id: "GH914-53 for-in", file: "main.js", src: `${HEAD}
class A { constructor() { this.x = 1; } m() {} }
const chain = Object.create({ c: 1, b: 2, 1: "z" }); chain.b = 3; chain[0] = "y"; chain[5] = "five";
const hidden = Object.create({ h: 1, i: 2 }, { h: { value: 1, enumerable: false } });
for (const m of make) for (const p of [{ a: 1 }, null, {}, chain, new A(), Object.create(null), hidden]) { const u = set(m(), p); t("in", () => names(u)); set(u, { last: 1 }); t("again", () => names(u)); }` },
  { id: "GH914-54 printing", file: "main.js", src: `${HEAD}
const util = require("util");
class A { constructor() { this.x = 1; } }
class B extends A {}
function F() {}
for (const m of make) for (const p of [{ a: 1 }, {}, new A(), new B(), new F(), Object.create({ q: 1 }), { constructor: F }, { constructor: 5 }, F.prototype]) {
  const u = set(m(), p); console.log(u, [u], { k: u }); console.log("%s %O %j", u, u, u); console.log(util.inspect({ a: { b: { c: u } } }), util.inspect(u, { depth: -1 }));
}
for (const m of [() => new Uint8Array([7, 8]), () => Buffer.from([7]), () => new Uint8Array(0), () => new Uint8Array(120)]) { const u = set(m(), null); console.log(u, [u], { a: { b: { c: u } } }); }
const big = set(new Uint8Array(150), {}); console.log(big);` },
  { id: "GH914-55 assertion and argument errors", file: "main.js", src: `${HEAD}
const assert = require("assert"), path = require("path");
class A { constructor() { this.x = 1; } }
for (const m of make) for (const p of [{ a: 1 }, new A(), null, Object.create(null), new TypeError("q")]) { const u = set(m(), p); t("path", () => path.basename(u)); t("from", () => Buffer.from("a").equals(u)); }
for (const m of [make[0], make[1], make[4]]) for (const p of [{ a: 1 }, new A(), null]) { const u = set(m(), p); t("eq", () => assert.strictEqual(u, 1)); t("deep", () => assert.deepStrictEqual({ q: u }, { q: 1 })); }
for (const p of [new Error("x"), new Map(), Object.create(null)]) { const u = set(make[0](), p); t("unread", () => { try { assert.strictEqual(u, 1); } catch { return "caught"; } }); }` },
  { id: "GH914-56 methods Object.prototype has", file: "main.js", src: `${HEAD}
for (const m of [make[0], make[1], make[4]]) for (const p of [{ a: 1 }, { hasOwnProperty() { return "mine"; } }]) {
  const u = set(m(), p); t("own", () => [u.hasOwnProperty("0"), u.hasOwnProperty("a"), u.hasOwnProperty(9), u.hasOwnProperty("length")]);
  t("enum", () => [u.propertyIsEnumerable("0"), u.propertyIsEnumerable("a")]); t("has", () => [Object.hasOwn(u, "0"), Object.hasOwn(u, "a")]);
}` },
];

const STOPS: { id: string; src: string; stdout: string; stderr: string }[] = [
  { id: "GH914-71 a class's toString", src: `class A { toString() { return "A"; } }
function f(u) { Object.setPrototypeOf(u, new A()); console.log(u[0]); console.log(String(u)); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "reading 'toString' of a typed array or Buffer held in a dynamic value" },
  { id: "GH914-72 printing under an error", src: `function f(u) { Object.setPrototypeOf(u, new Error("x")); console.log(u[0]); console.log(u); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "inspecting a typed array or Buffer held in a dynamic value whose prototype Object.setPrototypeOf replaced by an error is not supported yet" },
  { id: "GH914-73 printing under a chain that ends in null", src: `function f(u) { Object.setPrototypeOf(u, Object.create(null)); console.log(u[0]); console.log(u); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "replaced by an object whose prototype chain ends in null is not supported yet" },
  { id: "GH914-74 a typed array's inherited then", src: `function f(u) { Object.setPrototypeOf(u, { then(r) { r(5); } }); console.log(u[0]); return Promise.resolve(u); }
f(new Float64Array([7])).then((v) => console.log(typeof v));`, stdout: "7\n", stderr: "resolving a promise with a non-promise thenable is not supported yet" },
];

async function build(row: Pick<Row, "id" | "file" | "src">, backend: "wasm" | "wasm-native") {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, row.file);
  writeFileSync(entry, row.src);
  const path = join(dir, backend === "wasm" ? "p.wasm" : "program");
  const result = await compile(entry, { outPath: path, outDir: dir, backend });
  if (!result.ok) throw new Error(`${row.id} refused on ${backend}: ${result.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return { entry, path: result.binaryPath! };
}

function spawned(cmd: string, args: string[]) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 60_000 });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status };
}

describe.for(["wasm", "wasm-native"] as const)("GH #914: converting and printing a dynamic byte array with a replaced prototype (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const built = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", built.entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    const got = backend === "wasm" ? await runWasm(built.path) : spawned(built.path, []);
    expect(got.stdout, got.stderr).toBe(node.stdout);
    expect(got.exitCode).toBe(0);
  }, 600_000);

  test.for(STOPS.map((r) => [r.id, r] as const))("%s stops by name", async ([, row]) => {
    const built = await build({ id: row.id, file: "main.js", src: row.src }, backend);
    const got = backend === "wasm" ? await runWasmToTrap(built.path) : spawned(built.path, []);
    expect(got.stdout).toBe(row.stdout);
    expect(got.stderr).toContain(row.stderr);
  }, 600_000);
});
