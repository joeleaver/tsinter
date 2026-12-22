/* GH #961: in JavaScript sources, `[].slice.call(x)` and `[].join.call(x)`
 * (Array.prototype's own, through `call` or `apply` with a written-out list,
 * or through a binding that holds the method) threw "Cannot read properties
 * of undefined (reading 'call')". They work over any value.
 *
 * ROWS equal Node (spawned at test time) on the wasm and wasm-native lanes.
 * KEPT rows are the calls that still throw that TypeError (SEMANTICS.md
 * S015), each beside the fallback a program may have for it: a stop there
 * would end the program instead. TYPED rows are the slices whose values go
 * where the program expects something narrower: they keep it too. SAME rows
 * are spellings this leaves alone. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh961-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Prints what `f` answers, or the error it throws. */
const SAY = `const say = (f) => { try { console.log(f()); } catch (e) { console.log("caught", e.name, e.message); } };\n`;

/** [name, source] */
const ROWS: readonly (readonly [string, string])[] = [
  ["B01 join over a list, a plain object and a byte array", `function f(x, s) { return [[].join.call(x, s), Array.prototype.join.call(x)]; }
console.log(f([1, undefined, null, "x", [2, [3]]], "-"), f({ 0: "a", 1: "b", length: 2 }, "-"), f(new Uint8Array([1, 2]), "+"), f(Buffer.from([7, 8]), ""), f(new Int32Array([-1, 5])), f(new Float64Array([1.5, 2]), " "));
console.log(f("abc", "-"), f(5), f(true), f(Symbol("s")), f(function (a, b) {}), f({}), f(new Map([[1, 2]])));`],

  ["B02 slice over a list, a plain object, a byte array, a string, a number, a function", `function f(x) { return [[].slice.call(x, 1), Array.prototype.slice.call(x)]; }
for (const x of [[1, , 3], { 0: 1, 2: 3, length: 3 }, new Uint8Array([4, 5]), Buffer.from([7, 8]), new Float64Array([0.5, 1.5]), "abc", "", 5, false, function (a, b) {}, {}, Object.create({ 0: "p", 1: "q", length: 2 })]) console.log(f(x));
const g = function (a, b) {}; g[1] = "q";
console.log(f(g), [].join.call(g));`],

  ["B03 slice's positions", `function f(x) { return [[].slice.call(x, -2), [].slice.call(x, 1, 2), [].slice.call(x, "1", "2"), [].slice.call(x, "x"), [].slice.call(x, null, null), [].slice.call(x, true), [].slice.call(x, [1]), [].slice.call(x, {}), [].slice.call(x, undefined, undefined), [].slice.call(x, -Infinity, Infinity), [].slice.call(x, 3, 1), [].slice.call(x, 0, 2, 9), [].slice.call(x, 1.9, -0.5)]; }
for (const x of [[1, 2, 3], "abc", new Uint8Array([4, 5, 6]), { length: 3, 1: 7 }]) console.log(JSON.stringify(f(x)));`],

  ["B04 lengths", `${SAY}for (const length of ["2", "x", 2.9, -1, NaN, null, true, undefined, [2], {}, { valueOf() { return 2; } }, { toString() { return "2"; } }, Symbol("n"), 1n]) {
  say(() => JSON.stringify([].slice.call({ 0: "a", 1: "b", 2: "c", length })));
  say(() => [].join.call({ 0: "a", 1: "b", 2: "c", length }));
}
console.log([].slice.call({ length: 2 ** 40, [2 ** 40 - 1]: "z" }, -1), [].slice.call({ length: Infinity, 0: "a" }, 0, 2));`],

  ["B05 arguments", `function rest() { return Array.prototype.slice.call(arguments, 1); }
function all() { return [].slice.apply(arguments); }
function text() { return [].join.call(arguments, "/"); }
console.log(rest(1, 2, 3), rest(), rest(1), all(1, undefined), text(1, "b", null));`],

  ["B06 apply", `${SAY}function f(x) { return [[].slice.apply(x, [1]), [].slice.apply(x), [].slice.apply(x, []), [].slice.apply(x, [0, 1, 9]), [].join.apply(x, ["-"]), [].join.apply(x)]; }
console.log(f([1, 2, 3]), f("abc"));
say(() => [].slice.apply(null, [console.log("argument")]));`],

  ["B07 null and undefined throw after the arguments ran", `${SAY}const log = (s, v) => { console.log(s); return v; };
for (const x of [null, undefined]) {
  say(() => [].join.call(log("this", x), log("separator", "-")));
  say(() => Array.prototype.slice.call(log("this", x), log("start", 1)));
}
say(() => [].slice.call());
say(() => [].join.apply());`],

  ["B08 user code runs in Node's order, once each", `const log = [];
const o = {
  get length() { log.push("length"); return { valueOf() { log.push("valueOf"); return 3; } }; },
  get 0() { log.push("0"); return { toString() { log.push("text 0"); return "A"; } }; },
  get 1() { log.push("1"); return { toString() { log.push("text 1"); return "B"; } }; },
  get 2() { log.push("2"); return 2; },
};
const n = (name, v) => ({ valueOf() { log.push(name); return v; }, toString() { log.push(name); return String(v); } });
console.log([].slice.call(o, n("start", 1), n("end", 3)).length, log.splice(0).join());
console.log([].join.call(o, n("separator", "-")), log.join());`],

  ["B09 what user code throws is catchable, and the next join is whole", `${SAY}const thrower = { toString() { throw new RangeError("text"); }, valueOf() { throw new RangeError("number"); } };
say(() => [].slice.call({ get length() { throw new RangeError("length"); } }));
say(() => [].slice.call({ length: 2, get 0() { throw new RangeError("element"); }, get 1() { console.log("not read"); return 1; } }));
say(() => [].slice.call([1], thrower));
say(() => [].join.call([1, 2], thrower));
say(() => [].join.call([1, Symbol("s")]));
const o = { 0: thrower, 1: "b", length: 2 };
say(() => [].join.call(o));
o[0] = "a";
say(() => [].join.call(o));`],

  ["B10 a join that meets its own this", `const o = { 0: "a", length: 2, toString() { return "<" + [].join.call(this, "-") + ">"; } };
o[1] = o;
const p = { 0: "x", length: 2, toString() { return "P(" + [].join.call(this) + ")"; } };
const q = { 0: "y", 1: p, length: 2, toString() { return "Q(" + [].join.call(this) + ")"; } };
p[1] = q;
const list = [1]; list.push(list);
const deep = [1, ["a", [2]]]; deep[1].push(deep, deep[1]);
console.log([].join.call(deep, "-"), [].join.call([deep, deep], "|"));
const f = function () {}; f[0] = f; Object.defineProperty(f, "length", { value: 1 }); f.toString = function () { return "F" + [].join.call(this); };
class C { constructor() { this[0] = "x"; this[1] = this; this.length = 2; } toString() { return "C" + [].join.call(this); } }
console.log(String(o), [].join.call(o, "+"), String(p), String(q), [].join.call(list, "-"), String(f), String(new C()));`],

  ["B11 a list changed by the conversions of its own call", `const a = [1, 2, 3, 4];
console.log([].slice.call(a, 0, { valueOf() { a.length = 2; return 4; } }));
const b = [{ toString() { b.length = 1; return "x"; } }, 2, 3];
console.log([].join.call(b));
const c = [1, 2];
console.log([].slice.call(c, { valueOf() { c.push(3); return 0; } }));`],

  ["B12 the result is a list of its own; a typed list stays as it was", `const typed = [1, 2, 3].map((x) => x * 2);
const words = "a b c".split(" ");
const r = [].slice.call(typed, 1), w = [].slice.call(words);
r.push("z"); w[0] = 5; typed[1] = 0;
console.log(typed, r, words, w, Array.isArray(r), Array.isArray([].slice.call("ab")), [].join.call(typed, "/"), [].join.call(words));`],

  ["B13 a byte array whose prototype was replaced", `${SAY}const make = (p) => Object.setPrototypeOf(new Uint8Array([1, 2]), p);
for (const p of [{ q: 1 }, null, { length: 1 }, Object.create({ length: 2 }), Uint8Array.prototype]) {
  say(() => [].join.call(make(p)));
  say(() => [].slice.call(make(p)));
}
say(() => String(make({ toString() { return "[" + [].join.call(this) + "]"; } })));`],

  ["B14 through a binding", `${SAY}const slice = [].slice;
var join = Array.prototype.join, take = [].slice;
function f() { return join.call(slice.call(arguments, 1), "-") + take.apply("abc", [1]); }
function outer(x) { var s = [].slice; return inner(); function inner() { return s.call(x, 1); } }
console.log(f(1, 2, 3), outer("abc"), (() => { let s = [].slice; return s.call("xyz", 2); })());`],

  ["B15 through a binding of a module that exports a function above it", `exports = module.exports = f;
exports.f = f;
var path = require("path");
var slice = [].slice;
function f(x) { return slice.call(x, 1); }
console.log(module.exports("abc"), exports.f([1, 2]), typeof path.join);`],

  ["B16 a binding used before it holds the method", `${SAY}function early(x) { return late.call(x, 1); }
function through(x) { return early(x); }
say(() => { try { return through("abc"); } catch { return "own loop"; } });
var o = {}; o.f = function () { return early("abc"); };
say(() => { try { return o.f(); } catch { return "own loop"; } });
var late = [].slice;
function g(c, x) { if (c) { var s = [].slice; } return s.call(x, 1); }
say(() => { try { return g(false, "abc"); } catch { return "own loop"; } });`],

  ["B17 a parameter named Array is not the library's", `function f(Array, x) { return Array.prototype.join.call(x); }
console.log(f({ prototype: { join() { return "mine"; } } }, [1]));`],

  ["B19 the result of a function, whatever else the function returns", `${SAY}const none = [0];
function direct(x) { return [].slice.call(x); }
const twice = (x) => direct(x);
function caught(x) { try { return [].slice.call(x); } catch (e) { return []; } }
function looped(x) { try { return [].slice.call(x); } catch (e) { var r = []; for (var i = 0; i < x.length; i++) r.push(x[i]); return r; } }
function chosen(x) { return x ? [].slice.call(x) : []; }
function shared(x) { return x ? Array.prototype.slice.call(x) : none; }
for (const x of ["ab", ["x", 1], [1, , 3], { length: 2, 0: "p", 1: { q: 1 } }]) for (const f of [direct, twice, caught, looped, chosen, shared]) say(() => f(x));
console.log(chosen(null), shared(null));`],

  ["B20 what is computed from the result", `const a = [].slice.call("bca");
const b = a[0];
console.log(b, b + "x", typeof b, a.length + 1, a.indexOf("c"), [].slice.call("ab")[1]);
a.forEach(function (v, i) { console.log(i, v, typeof v); });
console.log(a.map((v) => v + "!"), a.map((v) => ({ v })), a.map((v) => [v, 1]), a.filter((v) => v !== "a"), a.reduce((t, v) => t + v, ""));
for (const c of [].slice.call("xy")) console.log(c);
const [p, ...q] = [].slice.call(["m", 2, { n: 1 }]);
console.log(p, q, [0, ...[].slice.call("z")], a.concat([1]), a.reverse());`],

  ["B21 a binding that held an empty list, or nothing", `let a = [], b = null;
a = [].slice.call("ab");
console.log(a, a[0], a.length);
function f(x) { return (b = [].slice.call(x), b); }
console.log(f(["q", , 1]), b.length, [].concat(a), a.reduce((l, v) => { l.push(v); return l; }, []));`],

  ["B23 the element of a function's list", `const f = (x) => [].slice.call(x)[1];
const g = (x) => { const [, v] = [].slice.call(x); return v; };
console.log(f("ab"), typeof f("ab"), f([1, { a: 1 }]), g("xy"), f("a"));`],

  ["B24 the operators convert", `const a = [].slice.call(["3", 4, true, "b", undefined]);
console.log(a[0] * a[1], a[0] - 1, a[1] / 2, a[0] % 2, a[1] ** 2, a[0] + a[1], a[1] + a[2], -a[0], -a[3], +a[0], ~a[0], a[0] | 0, a[1] << 1, a[0] & 1, a[0] >>> 0, a[1] ^ "1");
console.log(a[0] < a[1], a[0] <= 3, a[4] > 1, a[0] >= "2", a[0] == null, a[4] == null, a[0] === "3", a[1] !== 4);
console.log([].slice.call("bca").sort((p, q) => (p < q ? -1 : p > q ? 1 : 0)), [].slice.call("312").sort((p, q) => p - q), [].slice.call([1, "x", 2]).reduce((p, q) => p + q));`],

  ["B25 through callbacks, promises and classes", `function each(l, f) { for (let i = 0; i < l.length; i++) f(l[i], i); }
each([].slice.call("ba"), function (v, i) { console.log(v > "a", i + 1, v + i); });
class A { all(x) { return []; } }
class B extends A { all(x) { return [].slice.call(x); } }
class C extends B { all(x) { return []; } }
for (const o of [new A(), new B(), new C()]) console.log(o.all("ab"));
const t = { a: 1, b: 2 };
console.log([].slice.call("abc").map((k) => t[k]), [].slice.call(["7", 8.5]).map((v) => parseInt(v, 10)));
(async (x) => [].slice.call(x))("pq").then((l) => { console.log(l, l[0] < l[1]); });`],

  ["B26 minified", `function f(){return[].slice.call(arguments,1)}function g(n){return n?[].slice.call(n)[0]:void 0}var s=[].slice,h=function(){return s.call(arguments)};console.log(f(1,"a",{b:2}),g("ab"),g(),h(1,"x"),[].slice.call("ab").reverse())`],

  ["B22 a helper's parameter spelled like the function that slices", `var slice = Array.prototype.slice;
function run(f) { return f(); }
console.log(run(() => 1));
var join = [].join;
function f(x) { return join.call(slice.call(x, 1), "-"); }
console.log(f("abc"), f([1, [2, 3], null]));`],
];

/** What `[].join.call(x)` does with `x`, and what a program that catches it
 * answers: "own". */
const kept = (call: string): string =>
  `${SAY}const run = (f) => { try { f(); return "ran"; } catch { return "own"; } };\nsay(() => ${call});\nconsole.log(run(() => ${call}));`;
const TODAY = "caught TypeError Cannot read properties of undefined (reading 'call')\nown\n";

/** [name, the call] */
const KEPT: readonly (readonly [string, string])[] = [
  ["K01 an Int32Array element", `[].join.call(["a", new Int32Array([1, 2])])`],
  ["K02 a Float64Array element", `[].join.call({ 0: new Float64Array(1), length: 1 })`],
  ["K03 a DataView element", `[].join.call([new DataView(new ArrayBuffer(1))])`],
  ["K04 Error.prototype as an element", `[].join.call([1, Error.prototype])`],
  ["K05 a byte array element whose prototype was replaced", `[].join.call([Object.setPrototypeOf(new Uint8Array([1]), { toString() { return "P"; } })])`],
  ["K06 an Int32Array separator", `[].join.call([1, 2], new Int32Array([1]))`],
  ["K07 an Int32Array position", `[].slice.call([1, 2], new Int32Array([1]))`],
  ["K08 an Int32Array length", `[].slice.call({ 0: 1, length: new Int32Array([1]) })`],
  ["K09 an error as this", `[].slice.call(new Error("boom"))`],
  ["K10 a join longer than 2^24", `[].join.call({ length: 2 ** 24 + 1, 5: "a" }, "")`],
  ["K12 an Int32Array deep in a list", `[].join.call(["a", [1, [new Int32Array(1)]]])`],
  ["K11 a slice longer than 2^24", `[].slice.call({ length: 2 ** 24 + 2 }, 1)`],
];

const FELL = "fallback TypeError\n";
const OR = `catch (e) { console.log("fallback", e.name); }`;

/** [name, source, output]: a value of another kind would stop in these
 * places, so the call throws, and the program goes on as it always did. */
const TYPED: readonly (readonly [string, string, string])[] = [
  ["N01 a list of numbers", `let a = [1, 2]; try { a = [].slice.call("ab"); } ${OR}\nconsole.log(a);`, `${FELL}[ 1, 2 ]\n`],
  ["N02 a list of numbers, through functions", `const g = (x) => [].slice.call(x), f = (x) => g(x);\nlet a = [1, 2]; try { a = f("ab"); } ${OR}\nconsole.log(a);`, `${FELL}[ 1, 2 ]\n`],
  ["N03 a field", `class A { constructor() { this.v = [1]; } set(x) { this.v = [].slice.call(x); } }\nconst o = new A(); try { o.set("ab"); } ${OR}\nconsole.log(o.v);`, `${FELL}[ 1 ]\n`],
  ["N04 a parameter with a default", `function g(n = [1]) { return n; }\ntry { console.log(g([].slice.call("ab"))); } ${OR}\nconsole.log(g());`, `${FELL}[ 1 ]\n`],
  ["N05 a choice", `function f(x) { return x ? [].slice.call(x) : [7]; }\ntry { console.log(f("ab")); } ${OR}\nconsole.log(f(null));`, `${FELL}[ 7 ]\n`],
  ["N06 a sum", `function sum() { let t = 0; for (const v of [].slice.call(arguments)) t += v; return t; }\ntry { console.log(sum("a", 2)); } ${OR}`, FELL],
  ["N07 an update", `try { const a = [].slice.call(["x"]); a[0]++; console.log(a); } ${OR}`, FELL],
  ["N08 a loose comparison", `try { console.log([].slice.call(["3"])[0] == 3); } ${OR}`, FELL],
  ["N09 a class of the library", `try { console.log([].slice.call([[2]])[0] instanceof Array); } ${OR}`, FELL],
  ["N10 a switch over several kinds", `try { for (const v of [].slice.call([1, "a"])) switch (v) { case 1: console.log("one"); break; case "a": console.log("a"); } } ${OR}`, FELL],
  ["N11 awaited", `const f = async (x) => [].slice.call(x);\n(async () => { let a = [1]; try { a = await f("ab"); } ${OR} console.log(a); })();`, `${FELL}[ 1 ]\n`],
];

/** Spellings that behave as before, a feature test's answer included. */
const SAME: readonly (readonly [string, string, string])[] = [
  ["S01 the method is no visible value", `console.log(typeof [].slice, typeof Array.prototype.join);\nconst slice = [].slice;\nconsole.log(typeof slice, slice.call("ab", 1));`, "undefined undefined\nundefined [ 'b' ]\n"],
  ["S02 other receivers, methods and names", `${SAY}const list = [1];\nsay(() => list.join.call([1, 2]));\nsay(() => []["slice"].call([1, 2]));\nsay(() => [].slice?.call([1]));`,
    "caught TypeError Cannot read properties of undefined (reading 'call')\ncaught TypeError Cannot read properties of undefined (reading 'call')\nundefined\n"],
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

async function run(name: string, src: string, backend: "wasm" | "wasm-native"): Promise<{ entry: string; out: Out }> {
  const dir = join(scratch, `${name.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.cjs");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${name} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  if (backend !== "wasm") return { entry, out: spawned(res.binaryPath!, []) };
  const r = await runWasm(res.binaryPath!);
  return { entry, out: { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode } };
}

describe.for(["wasm", "wasm-native"] as const)("GH #961: a borrowed join or slice (%s)", (backend) => {
  test.for(ROWS)("%s", async ([name, src]) => {
    const { entry, out } = await run(name, src, backend);
    const node = spawned(process.execPath, [entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(out).toEqual(node);
  }, 600_000);

  test("B18 2^24 elements are within the limit", async () => {
    const src = `console.log([].join.call({ length: 2 ** 24, 5: "a" }, ""), [].slice.call({ length: 2 ** 24 }).length);`;
    const { out } = await run("B18", src, backend);
    expect(out).toEqual({ stdout: "a 16777216\n", stderr: "", exitCode: 0 });
  }, 600_000);

  test.for(KEPT)("%s keeps the TypeError", async ([name, call]) => {
    const { out } = await run(name, kept(call), backend);
    expect(out).toEqual({ stdout: TODAY, stderr: "", exitCode: 0 });
  }, 600_000);

  test.for([...TYPED, ...SAME])("%s", async ([name, src, stdout]) => {
    const { out } = await run(name, src, backend);
    expect(out).toEqual({ stdout, stderr: "", exitCode: 0 });
  }, 600_000);
});
