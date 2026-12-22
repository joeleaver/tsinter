/* GH #914: after `Object.setPrototypeOf` on a typed array, Uint8Array or
 * Buffer held in a dynamic value, member reads and calls, `__proto__`,
 * `constructor`, `Object.getPrototypeOf` and `instanceof` kept answering
 * with the prototype it was made with. They answer with the new one.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes; the GH914-2x rows pin named stops. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh914-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  file: "main.js" | "main.ts";
  src: string;
}

/** Every kind of byte array, `t(name, f)` printing f's answer or error. */
const HEAD = `const make = [() => new Uint8Array([7, 8, 9]), () => Buffer.from([7, 8, 9]), () => new Int32Array([7, 8, 9]), () => new Float64Array([7, 8, 9])];
const set = (u, p) => Object.setPrototypeOf(u, p);
const same = (a, b) => a === b;
const dyn = (u) => u;
const key = (k) => JSON.parse(JSON.stringify(k));
function t(name, f) { let v; try { v = f(); } catch (e) { v = "threw " + String(e); } console.log(name, typeof v, v); }
`;

const ROWS: Row[] = [
  { id: "GH914-01 members by a literal and a run-time key", file: "main.js", src: `${HEAD}
function read(u) {
  t("foo", () => u.foo); t("foo k", () => u[key("foo")]); t("len", () => u.length); t("len k", () => u[key("length")]);
  t("bl", () => u.byteLength); t("slice", () => typeof u.slice); t("slice k", () => typeof u[key("slice")]); t("zz", () => u.zz);
  t("el", () => [u[0], u[2], u[3], u[key("1")], u[key(1)], u[key("9")]]);
  t("num", () => [u["1.5"], u["-0"], u.NaN, u[key("Infinity")], u[-1], u["01"]]);
}
const plain = { foo: 1, slice: 5, 0: "no", 9: "no", "1.5": "no", "-0": "no", NaN: "no", Infinity: "no", "-1": "no", "01": "yes" };
const child = Object.create(plain); child.zz = "own";
const bare = Object.create(null); bare.length = 77;
for (const m of make) for (const p of [plain, child, bare, null, {}, Object.create({ length: "L" })]) read(set(m(), p));` },
  { id: "GH914-02 calls, getters and `this`", file: "main.js", src: `${HEAD}
const p = {
  m(a, b) { return [this[0], this.length, a, b]; },
  slice(a) { return ["mine", a, this[1]]; },
  get g() { return [this[0], this.m(1, 2).length]; },
  get f() { return function (x) { return [this[2], x]; }; },
  get boom() { throw new RangeError("boom"); },
  length: 40, five: 5, then(x) { return ["then", x, this[0]]; },
};
for (const m of make) {
  const u = set(m(), p);
  t("m", () => u.m(1, 2)); t("m k", () => u[key("m")](1, 2)); t("m b", () => u["m"](1)); t("slice", () => u.slice(1));
  t("then", () => u.then(5)); t("g", () => u.g); t("g k", () => u[key("g")]); t("f", () => u.f(6)); t("this", () => { const self = set(m(), { me() { return this; } }); return same(self.me(), self); });
  t("boom", () => u.boom); t("boom()", () => u.boom()); t("five()", () => u.five()); t("five k()", () => u[key("five")]());
  t("at", () => u.at(0)); t("map", () => u.map((x) => x)); t("nope", () => u.nope()); t("at k", () => typeof u[key("at")]);
}` },
  { id: "GH914-03 a Buffer's own methods", file: "main.js", src: `${HEAD}
function run(b) {
t("before", () => b.readUInt8(1)); t("before k", () => b["readUInt8"](1));
set(b, {});
t("after", () => b.readUInt8(1)); t("after k", () => b["readUInt8"](1)); t("copy", () => typeof b.copy); t("el", () => b[1]);
set(b, { readUInt8(i) { return ["mine", this[i]]; } });
t("own", () => b.readUInt8(2)); t("own k", () => b["readUInt8"](2));
}
run(Buffer.from([7, 8, 9]));` },
  { id: "GH914-04 the prototype, the constructor and instanceof", file: "main.js", src: `${HEAD}
function F() {} F.prototype.k = 1;
const fp = new F();
class A { constructor() { this.x = 1; } }
class B extends A {}
class E1 extends Error {}
const protos = { obj: { q: 1 }, chain: Object.create({ r: 1 }), own: { constructor: 5 }, f: fp, a: new A(), b: new B(), e: new Error("m"), te: new TypeError("m"), e1: new E1("m") };
for (const m of make) for (const [n, p] of Object.entries(protos)) {
  const u = set(m(), p);
  t(n, () => Object.getPrototypeOf(u) === p);
  t("__proto__", () => [u.__proto__ === p, u[key("__proto__")] === p, u.__proto__ === undefined]);
  t("ctor", () => [u.constructor === Uint8Array, u.constructor === Object, u[key("constructor")] === Object, u.constructor === u.constructor]);
  if (n !== "own") t("ctor name", () => u.constructor.name);
  t("bytes", () => [u instanceof Uint8Array, u instanceof Int32Array, u instanceof Float64Array]);
  t("class", () => [u instanceof A, u instanceof B, u instanceof F]);
  t("error", () => [u instanceof Error, u instanceof TypeError, u instanceof E1]);
  t("in", () => ["toString" in u, "x" in u]);
  t("members", () => [u.x, u.message, u.name, u.cause, u.k, u[0]]);
}
for (const m of make) for (const p of [null, Object.create(null)]) {
  const u = set(m(), p);
  t("null end", () => [Object.getPrototypeOf(u) === p, u.__proto__ === undefined, u[key("__proto__")] === undefined, u.constructor === undefined, u instanceof Uint8Array, u instanceof A, u instanceof Error, u[1]]);
}
const plain = dyn(new Uint8Array(1));
t("untouched", () => [plain instanceof Uint8Array, plain.constructor === Uint8Array, plain instanceof A, plain instanceof Error, plain.length]);` },
  { id: "GH914-05 twice, across calls, and from an argument or a getter", file: "main.js", src: `${HEAD}
function away(u) { return { v: u, foo: u.foo }; }
for (const m of make) {
  const u = dyn(m());
  const early = away(u);
  t("0", () => [early.foo, early.v.length]);
  set(u, { foo: 1 });
  t("1", () => [early.v.foo, early.v.length, away(u).foo, away(early.v).v.foo]);
  t("ret", () => same(set(u, { foo: 2, bar: 3 }), u));
  t("2", () => [early.v.foo, u.bar]);
  set(u, null);
  t("3", () => [early.v.foo, u.bar, u[1]]);
  const w = set(m(), { get swap() { set(this, { swap: "second" }); return "first"; } });
  t("swap", () => [w.swap, w.swap]);
  for (let i = 0, o = { foo: "o" }; i < 4; i++) { const x = i % 2 ? o : set(m(), { foo: i }); t("site", () => x.foo); }
}
// (an Int32Array's own indexOf stops by name with or without a new prototype)
for (const m of make.slice(0, 2)) {
  const v = dyn(m());
  t("arg", () => v.indexOf((set(v, { indexOf() { return "new"; } }), 8)));
  t("arg2", () => v.indexOf((set(v, {}), 8)));
  t("arg3", () => v.indexOf(8));
}` },
  { id: "GH914-06 an array that is not extensible", file: "main.js", src: `${HEAD}
class A {}
for (const m of make) {
  const u = dyn(m()); Object.preventExtensions(u);
  t("obj", () => set(u, { a: 1 })); t("null", () => set(u, null)); t("still", () => [u.length, u.a]);
  const p = { a: 1 }; const v = set(m(), p); Object.preventExtensions(v);
  t("same", () => same(set(v, p), v)); t("other", () => set(v, { a: 2 })); t("null", () => set(v, null)); t("still", () => [v.a, v[0]]);
  const n = set(m(), null); Object.preventExtensions(n);
  t("same null", () => same(set(n, null), n)); t("from null", () => set(n, {}));
  const c = set(m(), new A()); Object.preventExtensions(c);
  t("class", () => set(c, {}));
}
t("self", () => { const u = new Uint8Array(1); return set(u, u); });
t("prim", () => set(new Uint8Array(1), 5));` },
  { id: "GH914-07 TypeScript: records, classes and typed code", file: "main.ts", src: `
class A { x = 1; }
class B extends A { y = 2; }
class E1 extends Error { code = 5; }
function mk(p: any): any { const u: any = new Uint8Array([7, 8]); Object.setPrototypeOf(u, p); return u; }
function t(n: string, f: () => unknown): void { try { console.log(n, f()); } catch (e) { console.log(n, "threw", String(e)); } }
const rec: { a: number; s: string } = { a: 1, s: "q" };
const b: A = new B();
const r = mk(rec), v = mk(b), e = mk(new E1("m"));
t("r", () => [r.a, r.s, r.zz, r[0], r.constructor === Object, Object.getPrototypeOf(r) === rec]);
t("v", () => [v.x, v.y, v.zz, v.constructor.name, v.constructor === v.constructor, v instanceof A, v instanceof B, v instanceof Error]);
t("e", () => [e.message, e.code, e.zz, e instanceof Error, e instanceof E1, e instanceof TypeError, e.constructor.name]);
const typed = new Uint8Array([1, 2, 3]);
const boxed: any = typed;
Object.setPrototypeOf(boxed, { foo: "bar" });
t("typed", () => [boxed.foo, typed[1], boxed.length]);
let sum = 0; for (let i = 0; i < 3; i++) sum += typed[i]!;
t("sum", () => sum);
const c = mk({ constructor(a: any) { return ["c", a]; } });
t("c", () => c.constructor(4));` },
];

/** Rows that end at a named stop, after the output Node also prints. */
const STOPS: { id: string; src: string; stdout: string; stderr: string }[] = [
  { id: "GH914-20 a class instance's method", src: `class A { hi() { return "hi"; } }
function f(u) { Object.setPrototypeOf(u, new A()); console.log(u[0]); u.hi(); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "reading 'hi' of a typed array or Buffer held in a dynamic value, which inherits it from a class instance after Object.setPrototypeOf, is not supported yet" },
  { id: "GH914-21 Object.prototype's method read as a value", src: `function f(u) { Object.setPrototypeOf(u, {}); console.log(u.foo); console.log(typeof u.valueOf); }
f(new Uint8Array([7]));`, stdout: "undefined\n", stderr: "reading 'valueOf' of a typed array or Buffer" },
  { id: "GH914-22 a Map's member", src: `function f(u) { Object.setPrototypeOf(u, new Map()); console.log(u.foo); console.log(typeof u.get); }
f(new Uint8Array([7]));`, stdout: "undefined\n", stderr: "reading 'get' of a typed array or Buffer" },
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

describe.for(["wasm", "wasm-native"] as const)("GH #914: a dynamic byte array's replaced prototype (%s lane)", (backend) => {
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
