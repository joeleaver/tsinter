/* GH #914: after `Object.setPrototypeOf` on a typed array, Uint8Array or
 * Buffer held in a dynamic value, conversion to a string or number,
 * JSON.stringify, `for…in`, util.inspect, assertion messages and errors that
 * name the value kept answering with the prototype it was made with. They
 * answer with the new one.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes; the GH914-7x and GH914-8x rows pin named stops. */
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
  nativeOnly?: true;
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
for (const m of [make[0], make[1], make[4]]) for (const p of [{ a: 1 }, new A(), null]) { const u = set(m(), p); t("eq", () => assert.strictEqual(u, 1)); t("deep", () => assert.deepStrictEqual({ q: u }, { q: 1 })); }` },
  { id: "GH914-56 methods Object.prototype has", file: "main.js", src: `${HEAD}
for (const m of [make[0], make[1], make[4]]) for (const p of [{ a: 1 }, { hasOwnProperty() { return "mine"; } }]) {
  const u = set(m(), p); t("own", () => [u.hasOwnProperty("0"), u.hasOwnProperty("a"), u.hasOwnProperty(9), u.hasOwnProperty("length")]);
  t("enum", () => [u.propertyIsEnumerable("0"), u.propertyIsEnumerable("a")]); t("has", () => [Object.hasOwn(u, "0"), Object.hasOwn(u, "a")]);
}` },
  { id: "GH914-57 an assertion whose message is not read", file: "main.js", src: `${HEAD}
const assert = require("assert");
for (const m of [make[0], make[1], make[4]]) for (const p of [new Error("x"), new Map(), /a/, Object.create(null)]) {
  const u = set(m(), p);
  t("equal", () => { try { assert.strictEqual(u, 1); } catch (e) { return [e.name, e.code, e instanceof Error].join(); } });
  t("deep", () => { try { assert.deepStrictEqual({ q: u }, { q: 1 }); } catch (e) { return e.code; } });
}` },
  { id: "GH914-58 the program's toString gets its argument", file: "main.js", src: `${HEAD}
const T = { toString(...a) { return a.length + ":" + a.map((x) => typeof x + String(x)).join("|") + this[0]; } };
/** @param {"hex"} e */
function typed(u, e) { return u.toString(e); }
for (const m of make) {
  const u = set(m(), T);
  t("args", () => [u.toString(), u.toString("hex"), u.toString("HEX"), typed(u, "hex"), u.toString(16), u.toString("utf8", 0, 1)].join());
  t("plain", () => set(m(), { a: 1 }).toString("hex")); t("null", () => { const n = set(m(), null); return n.toString("hex"); });
  t("notfn", () => { const n = set(m(), { toString: 5 }); return n.toString("hex"); }); t("throws", () => set(m(), { toString(e) { throw new RangeError("no " + e); } }).toString("hex"));
  t("get", () => set(m(), { get toString() { return (e) => "got " + e; } }).toString("latin1"));
}
function hex(enc) { let s = ""; for (let i = 0; this[i] !== undefined; i++) s += this[i].toString(16).padStart(2, "0"); return enc === "hex" ? s : "?"; }
console.log(set(Buffer.from([7, 8, 255]), { toString: hex }).toString("hex"));` },
  { id: "GH914-59 printing under a chain that ends in null", file: "main.js", src: `${HEAD}
const { inspect } = require("util"), assert = require("assert");
const obj = (text) => JSON.parse(text);
function F() {}
const bare = () => set(obj("{}"), null), full = () => set(obj('{"a":1}'), null);
const protos = [bare, full, () => set(obj("{}"), bare()), () => set(obj('{"b":1}'), full()), () => set(obj("{}"), set(obj("{}"), bare())), () => { const p = bare(); p.constructor = F; return p; }];
for (const m of [...make, () => new Uint8Array(130)]) for (const p of protos) {
  const u = set(m(), p()); console.log(u, [u, u], { a: { b: { u } } }, { a: { b: { c: { u } } } }); console.log("%s|%O|%j", u, u, u);
  console.log(inspect(u, { depth: 0 }), inspect({ a: u }, { depth: 0 }), inspect(u, { depth: -1 }), inspect({ a: { b: { c: { d: u } } } }, { depth: null }));
  t("eq", () => assert.strictEqual(u, 1));
}
const e = set(new Uint8Array(0), null); console.log(inspect({ a: { b: { c: { d: e } } } }, { depth: null }));
const shared = bare(), x = set(new Uint8Array([1]), shared), y = set(Buffer.from([2]), shared);
console.log(x, y); shared.k = 1; console.log(x, y); shared.x = x; console.log(shared); set(x, { q: 1 }); console.log(x, y);` },
  { id: "GH914-60 printing under a symbol key, a WeakMap or a RegExp", file: "main.js", src: `${HEAD}
const { inspect } = require("util"), assert = require("assert");
const s = Symbol("s");
const own = () => { const o = JSON.parse("{}"); o[s] = 1; return o; }, fn = () => { const o = JSON.parse("{}"); o[s] = () => 1; return o; };
const reg = () => { const o = JSON.parse("{}"); o[Symbol.for("foo")] = 1; return o; }, five = () => { const o = JSON.parse("{}"); o[Symbol.for("nodejs.util.inspect.custom")] = 5; return o; };
const protos = [own, fn, reg, five, () => set(own(), null), () => set(JSON.parse("{}"), set(own(), null)), () => new WeakMap(), () => new WeakSet(), () => /a/g, () => set(JSON.parse("{}"), new WeakMap())];
for (const m of make) for (const p of protos) {
  const u = set(m(), p()); console.log(u, [u], { a: { b: { c: u } } }, inspect(u, { depth: -1 })); t("eq", () => assert.strictEqual(u, 1));
}
for (const p of [new WeakMap(), new WeakSet(), new Map()]) t("str", () => String(set(make[0](), p)));` },
  { id: "GH914-61 a constructor getter", file: "main.js", src: `${HEAD}
const path = require("path");
function Foo() {}
let runs = 0;
for (const m of make) for (const u of [set(m(), { get constructor() { runs++; return Foo; } }), set(m(), { constructor: Foo }), set(m(), { constructor: null }), set(m(), { constructor: { name: "Zed" } }), set(m(), set(JSON.parse("{}"), null)), set(m(), Foo.prototype)]) { t("path", () => path.join(u)); console.log(u); }
console.log(runs);` },
  // The wasm lane's test host has no file system.
  { id: "GH914-64 a Buffer a file gave", file: "main.js", nativeOnly: true, src: `${HEAD}
const fs = require("fs"), { inspect } = require("util");
function Foo() {}
const read = () => { const o = JSON.parse("{}"); o.b = fs.readFileSync(__filename).subarray(0, 3); return o.b; };
for (const p of [{ a: 1 }, new Foo(), set(JSON.parse("{}"), null), { toString(e) { return \`\${e}\${this[1]}\`; } }]) { const u = set(read(), p); console.log(u, [u], inspect({ a: u }, { depth: 0 })); t("str", () => u.toString("hex")); }` },
  { id: "GH914-62 a stop in code that does not run", file: "main.js", src: `${HEAD}
class Key { toString() { return "K" + this[0]; } }
const dead = (u) => { if (process.argv.length > 9) { console.log(u, String(u), +u, \`\${u}\`, JSON.stringify(u)); u.toString("hex"); } console.log(u[0]); };
dead(set(make[0](), new Key())); dead(set(make[0](), new Error("x"))); dead(set(make[0](), new Map())); dead(set(make[0](), /a/)); dead(set(make[0](), new URL("http://a/")));` },
  { id: "GH914-63 a constructor function called Uint8Array", file: "main.js", src: `const util = require("node:util");
function U() {} 
const mk = () => { const o = {}; function Uint8Array() {} ; Uint8Array.prototype = o; o.constructor = Uint8Array; o[Symbol("s")] = 1; return o; };
function f(u) { Object.setPrototypeOf(u, mk()); console.log({ a: { b: { c: u } } }); }
f(new Uint8Array([7, 8]));` },
  { id: "GH914-65 a nested toJSON that answers nothing", file: "main.js", src: `const set = (u, p) => Object.setPrototypeOf(u, p);
const make = [() => new Uint8Array([7, 8]), () => Buffer.from([7]), () => new Float64Array([1.5])];
const q = [];
function t(name, f) { let v; try { v = f(); } catch (e) { v = "threw " + e.name + ": " + e.message; } console.log(name, typeof v, v, q.join("|")); q.length = 0; }
function each(p, m) {
  const mk = () => set(m(), p), o = JSON.parse('{"a":0,"b":0,"c":{"d":0,"e":[1,0]}}');
  t("only", () => JSON.stringify({ a: mk() })); t("first", () => JSON.stringify({ a: mk(), z: 1 })); t("last", () => JSON.stringify({ z: 1, b: mk() })); t("mid", () => JSON.stringify({ x: 1, a: mk(), z: 2 }, null, 2));
  t("arr", () => JSON.stringify([mk(), 1, [mk()]])); o.a = mk(); o.b = [mk()]; o.c.d = mk(); o.c.e[1] = mk();
  t("deep", () => JSON.stringify(o)); t("deep2", () => JSON.stringify(o, null, "-")); t("root", () => String(JSON.stringify(mk())));
}
for (const m of make) {
  each({ toJSON(k) { q.push("u" + k); } }, m); each({ toJSON(k) { q.push("f" + k); return () => 1; } }, m); each({ toJSON() { return Symbol("s"); } }, m); each({ toJSON() { return null; } }, m);
  each({ toJSON(k) { if (k === "b") throw new RangeError("at " + k); return k; } }, m); each({ toJSON(k) { return { k, n: [this[0]] }; } }, m);
  each({ get toJSON() { q.push("get"); return undefined; } }, m); each({ a: 1 }, m);
}
const rec = {}; rec.a = set(make[0](), { toJSON() {} }); rec.b = 1; rec["c"] = set(make[0](), { toJSON(k) { return k; } }); t("rec", () => JSON.stringify(rec));` },
  { id: "GH914-66 a toString that answers a symbol, as a key", file: "main.js", src: `const set = (u, p) => Object.setPrototypeOf(u, p);
const q = Symbol("q"); let n = 0;
const mk = (b) => set(b, { toString() { n++; return q; } });
function t(name, f) { let v; try { v = f(); } catch (e) { v = "threw " + e.name + ": " + e.message; } console.log(name, typeof v, String(v), n); n = 0; }
function keys(u, o) {
  t("absent", () => [o[u], u in o, o.hasOwnProperty(u), Object.hasOwn(o, u), o.propertyIsEnumerable(u), delete o[u]].join());
  t("write", () => { o[u] = 1; return [Object.keys(o).length, o[q], q in o].join(); });
  t("read", () => o[u]); t("in", () => u in o); t("own", () => o.hasOwnProperty(u)); t("hasOwn", () => Object.hasOwn(o, u)); t("enum", () => o.propertyIsEnumerable(u));
  t("print", () => { console.log(o); return Object.getOwnPropertySymbols(o).length; });
  t("add", () => (o[u] = o[u] + 1)); t("inc", () => o[u]++); t("value", () => o[q]);
  t("delete", () => delete o[u]); t("after", () => [q in o, u in o, o.hasOwnProperty(u), Object.hasOwn(o, u), o[u]].join());
  t("literal", () => { const z = { [u]: 7 }; return z[q]; }); t("define", () => { const z = {}; Object.defineProperty(z, u, { value: 3 }); return z[q]; });
  t("method", () => { const z = JSON.parse("{}"); z[q] = (x) => x + 1; return z[u](4); });
  t("text", () => String(u)); t("template", () => \`<\${u}>\`); t("plus", () => u + "!"); t("number", () => Number(u)); t("join", () => [u].join());
}
for (const m of [() => new Uint8Array([7]), () => Buffer.from([7]), () => new Float64Array([1])]) keys(mk(m()), JSON.parse('{"a":1}'));` },
  { id: "GH914-67 a toString that throws, as a key", file: "main.js", src: `${HEAD}
for (const m of make) {
  const u = set(m(), { toString() { throw new RangeError("no text"); } }), o = JSON.parse('{"a":1}'), list = JSON.parse("[1]");
  t("own", () => o.hasOwnProperty(u)); t("enum", () => o.propertyIsEnumerable(u)); t("hasOwn", () => Object.hasOwn(o, u)); t("in", () => u in o);
  t("read", () => o[u]); t("write", () => { o[u] = 1; }); t("delete", () => delete o[u]); t("array", () => list.hasOwnProperty(u)); o.b = new Uint8Array(2); t("bytes", () => o.b.hasOwnProperty(u));
}` },
  { id: "GH914-68 call and apply on names that are no array's method", file: "main.js", src: `const o = JSON.parse('{"0":1,"length":1}'), list = JSON.parse("[3]"), none = o.missing; let n = 0;
const t = (l, f) => { let v; try { v = f(); } catch (e) { v = e.name; } console.log(l, v, n); };
o.own = JSON.parse("{}"); o.own.join = function (x) { return "own" + x; };
t("object", () => o.join.call(n++)); t("unknown", () => [].nope.call(o)); t("unknown any", () => list.nope.apply(o)); t("own", () => o.own.join.call(o, "-")); t("own apply", () => o.own.join.apply(o, ["-"]));
t("no this", () => [].slice.call()); t("undefined", () => [].slice.call(none)); t("null", () => [].join.apply(null, ["-"])); const bump = () => { n++; return none; }; t("order", () => [].join.call(bump()));
t("callback", () => list.forEach.call(o, 5)); t("callback apply", () => list.forEach.apply(o, [5])); t("no list", () => list.some.apply(o));
function bound(x) { const slice = [].slice; return slice.call(x); }
t("bound", () => bound(none));
t("reads", () => [typeof [].nope, [].nope === undefined, typeof list.nope].join());` },
];

const STOPS: { id: string; src: string; stdout: string; stderr: string }[] = [
  { id: "GH914-71 a class's toString", src: `class A { toString() { return "A"; } }
function f(u) { Object.setPrototypeOf(u, new A()); console.log(u[0]); console.log(String(u)); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "reading 'toString' of a typed array or Buffer held in a dynamic value" },
  { id: "GH914-72 printing under an error", src: `function f(u) { Object.setPrototypeOf(u, new Error("x")); console.log(u[0]); console.log(u); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "inspecting a typed array or Buffer held in a dynamic value whose prototype Object.setPrototypeOf replaced by an error is not supported yet" },
  { id: "GH914-73 printing under a Map", src: `function f(u) { Object.setPrototypeOf(u, new Map()); console.log(u[0]); console.log(u); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "replaced by a Map is not supported yet" },
  { id: "GH914-74 a typed array's inherited then", src: `function f(u) { Object.setPrototypeOf(u, { then(r) { r(5); } }); console.log(u[0]); return Promise.resolve(u); }
f(new Float64Array([7])).then((v) => console.log(typeof v));`, stdout: "7\n", stderr: "resolving a promise with a non-promise thenable is not supported yet" },
  // The message shows the array as with its old prototype, not Node's text
  // (SEMANTICS.md S043); printing the array itself stops.
  { id: "GH914-75 an assertion message under an error", src: `function f(u) { Object.setPrototypeOf(u, new Error("x")); try { require("assert").strictEqual(u, 1); } catch (e) { console.log(e.message); } console.log(u); }
f(new Uint8Array([7]));`, stdout: "Expected values to be strictly equal:\n+ actual - expected\n\n+ Uint8Array(1) [\n+   7\n+ ]\n- 1\n\n", stderr: "replaced by an error is not supported yet" },
  // Matched Node before, by counting under the elements (GH #944).
  { id: "GH914-76 a class's toString as a key nothing reads", src: `class Key { toString() { return "K" + this[0]; } }
function f(u) { const counts = JSON.parse("{}"); Object.setPrototypeOf(u, new Key()); console.log(u[0]); counts[u] = (counts[u] || 0) + 1; console.log("done"); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "reading 'toString' of a typed array or Buffer held in a dynamic value, which inherits it from a class instance after Object.setPrototypeOf, is not supported yet" },
  { id: "GH914-77 a custom inspect function", src: `function f(u) { const p = JSON.parse("{}"); p[Symbol.for("nodejs.util.inspect.custom")] = () => "X"; Object.setPrototypeOf(u, p); console.log(u[0]); console.log(u); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "replaced by an object with a custom inspect function is not supported yet" },
  { id: "GH914-78 a constructor getter that throws", src: `function f(u) { Object.setPrototypeOf(u, { get constructor() { throw new RangeError("c"); } }); console.log(u[0]); require("path").join(u); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "a constructor getter that throws is not supported yet" },
  { id: "GH914-79 a class with an iterator", src: `class It { *[Symbol.iterator]() { yield 1; } }
function f(u) { Object.setPrototypeOf(u, new It()); console.log(u[0]); console.log(u); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "replaced by an instance of a class with a Symbol.iterator member is not supported yet" },
  { id: "GH914-80 toString() answering a number", src: `function f(u) { Object.setPrototypeOf(u, { toString() { return 5; } }); console.log(u["toString"]() + 1); console.log(u.toString()); }
f(new Uint8Array([7]));`, stdout: "6\n", stderr: "a toString that answers a non-string value, called as a method of a typed array or Buffer" },
  { id: "GH914-81 a builtin reached by call in the toString", src: `function f(u) { Object.setPrototypeOf(u, { toString() { return Array.prototype.join.call(this, "-"); } }); console.log(u[0]); console.log(String(u)); }
f(new Uint8Array([7]));`, stdout: "7\n", stderr: "Function.prototype.call on a compiled function value" },
  { id: "GH914-82 a symbol key on a typed object", src: `const q = Symbol("q"), set = (u, p) => Object.setPrototypeOf(u, p);
function f(u) { const r = { a: 1, b: 2 }; console.log(u[0]); r[u] = 2; console.log(Object.keys(r).join()); }
f(set(new Uint8Array([7]), { toString() { return q; } }));`, stdout: "7\n", stderr: "a symbol as the key of a typed object, from the toString of a typed array or Buffer" },
  { id: "GH914-83 a symbol key on an array", src: `const q = Symbol("q"), set = (u, p) => Object.setPrototypeOf(u, p);
function f(u) { const z = JSON.parse("[1]"); console.log(u in z); z[u] = 2; console.log("unreached"); }
f(set(new Uint8Array([7]), { toString() { return q; } }));`, stdout: "false\n", stderr: "Cannot create property 'Symbol(q)' on array" },
  { id: "GH914-84 a method read off an array, reached by call in the toString", src: `function f(u) { Object.setPrototypeOf(u, { toString() { return "<" + [].join.call(this, "-") + ">"; } }); console.log(u[0]); const c = JSON.parse("{}"); try { c[u] = (c[u] || 0) + 1; console.log(c[u]); } catch (e) { console.log(e.name, e.message); } }
f(new Uint8Array([7, 8]));`, stdout: "7\n", stderr: "Array.prototype.join read off an array as a value, then called through '.call', is not supported yet" },
  { id: "GH914-85 a method read off a dynamic array, by apply", src: `const o = JSON.parse('{"0":1,"1":2,"length":2}'), list = JSON.parse("[3]");
console.log(list.length); try { console.log(list["forEach"].apply(o, [(x) => x])); } catch (e) { console.log(e.name); }`, stdout: "1\n", stderr: "Array.prototype.forEach read off an array as a value, then called through '.apply', is not supported yet" },
  { id: "GH914-86 a binding of an array's method", src: `function f() { const slice = [].slice; try { return slice.call(arguments, 1).length; } catch (e) { return e.name; } }
console.log("in"); console.log(f(1, 2, 3));`, stdout: "in\n", stderr: "Array.prototype.slice read off an array as a value, then called through '.call', is not supported yet" },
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
  test.for(ROWS.filter((r) => backend === "wasm-native" || !r.nativeOnly).map((r) => [r.id, r] as const))("%s", async ([, row]) => {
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
