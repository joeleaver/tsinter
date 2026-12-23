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

/** An object with a list's length and elements, whose text is a join. */
const STACK = `function S() { this.length = 0; }
S.prototype.add = function (v) { this[this.length] = v; this.length += 1; return this; };
S.prototype.toString = function () { return "S(" + [].join.call(this, "-") + ")"; };
`;

/** [name, source] */
const ROWS: readonly (readonly [string, string])[] = [
  ["B01 join over a list, a plain object and a byte array", `function f(x, s) { return [[].join.call(x, s), Array.prototype.join.call(x)]; }
console.log(f([1, undefined, null, "x", [2, [3]]], "-"), f({ 0: "a", 1: "b", length: 2 }, "-"), f(new Uint8Array([1, 2]), "+"), f(Buffer.from([7, 8]), ""), f(new Int32Array([-1, 5])), f(new Float64Array([1.5, 2]), " "));
console.log(f("abc", "-"), f(5), f(true), f(Symbol("s")), f(function (a, b) {})); console.log(f({}));`],

  ["B02 slice over a list, a plain object, a byte array, a string, a number, a function", `function f(x) { return [[].slice.call(x, 1), Array.prototype.slice.call(x)]; }
for (const x of [[1, , 3], { 0: 1, 2: 3, length: 3 }, new Uint8Array([4, 5]), Buffer.from([7, 8]), new Float64Array([0.5, 1.5]), "abc", "", 5, false, function (a, b) {}, {}, Object.create({ 0: "p", 1: "q", length: 2 })]) console.log(f(x));`],

  ["B28 slice keeps a list's holes", `function f(x) { return [].slice.call(x); }
console.log(f([1, , 3]));`],

  ["B37 a gap stays a gap: callbacks, in, keys, printing", `function f(x) { return [].slice.call(x); }
function show(a) {
  a.forEach((v, i) => { console.log(i, v); });
  console.log(a, a.map(() => 7), a.filter(() => true), a.reduce((p, v) => p + v, ""), a.every((v) => v), a.some((v) => v === undefined), 1 in a, Object.keys(a));
  for (const k in a) console.log(k);
}
show(f([1, , 3])); show(f({ 0: 1, 2: 3, length: 3 })); show([].slice.call([1, , 3])); show(f([1, undefined, 3]));
[].slice.call([1, , 3]).forEach((v, i) => { console.log(i, v); });
const l = [].slice.call([1, , 3]);
l.push("q"); l.unshift(0); l.splice(0, 1, "n");
console.log(l, l.slice(1), l.concat([1]), l.reverse());`],

  ["B38 join over a typed list with a gap", `const t = [1, , 3];
console.log([].join.call(t, "-"), [].join.call([1, , 3]));`],

  ["B13 a byte array whose prototype was replaced", `${SAY}const set = (u, p) => Object.setPrototypeOf(u, p);
for (const p of [{ q: 1 }, null, { length: 1 }]) {
  const u = set(new Uint8Array([1, 2]), p);
  say(() => [].join.call(u));
  say(() => [].slice.call(u));
}`],

  ["B03 slice's positions", `function f(x) { return [[].slice.call(x, -2), [].slice.call(x, 1, 2), [].slice.call(x, "1", "2"), [].slice.call(x, "x"), [].slice.call(x, null, null), [].slice.call(x, true), [].slice.call(x, [1]), [].slice.call(x, {}), [].slice.call(x, undefined, undefined), [].slice.call(x, -Infinity, Infinity), [].slice.call(x, 3, 1), [].slice.call(x, 0, 2, 9), [].slice.call(x, 1.9, -0.5)]; }
for (const x of [[1, 2, 3], "abc", new Uint8Array([4, 5, 6]), { length: 3, 1: 7 }]) console.log(JSON.stringify(f(x)));`],

  ["B04 lengths", `${SAY}function of(x) { say(() => JSON.stringify([].slice.call(x))); say(() => [].join.call(x)); }
of({ 0: "a", 1: "b", 2: "c", length: "2" }); of({ 0: "a", 1: "b", 2: "c", length: 2.9 }); of({ 0: "a", length: -1 }); of({ 0: "a", length: NaN }); of({ 0: "a" });
of({ 0: "a", 1: "b", length: { valueOf() { return 2; } } }); of({ 0: "a", length: function () {} });`],

  ["B29 lengths that cannot be one", `${SAY}function f(x) { return [].slice.call(x); }
function g(x) { return [].join.call(x); }
say(() => f({ 0: 1, length: Symbol("n") })); say(() => g({ 0: 1, length: Symbol("n") }));
say(() => f({ 0: 1, length: 1n })); say(() => g({ 0: 1, length: 1n }));`],

  ["B30 lengths past every list", `console.log([].slice.call({ length: 2 ** 40, [2 ** 40 - 1]: "z" }, -1), [].slice.call({ length: 2 ** 53, [2 ** 53 - 2]: "z" }, -1));
console.log([].slice.call({ length: Infinity, 0: "a" }, 0, 2));`],

  ["B05 arguments", `function rest() { return Array.prototype.slice.call(arguments, 1); }
function all() { return [].slice.apply(arguments); }
function text() { return [].join.call(arguments, "/"); }
console.log(rest(1, 2, 3), rest(), rest(1), all(1, undefined), text(1, "b", null));`],

  ["B06 apply", `${SAY}function f(x) { return [[].slice.apply(x, [1]), [].slice.apply(x), [].slice.apply(x, []), [].slice.apply(x, [0, 1, 9]), [].join.apply(x, ["-"]), [].join.apply(x)]; }
console.log(f([1, 2, 3]), f("abc"));
const log = (s, v) => { console.log(s); return v; };
say(() => [].slice.apply(null, [log("argument", 0)]));`],

  ["B07 null and undefined throw after the arguments ran", `${SAY}const log = (s, v) => { console.log(s); return v; };
for (const x of [null, undefined]) {
  say(() => [].join.call(log("this", x), log("separator", "-")));
  say(() => Array.prototype.slice.call(log("this", x), log("start", 1)));
}
say(() => [].slice.call());
say(() => [].join.apply());`],

  ["B08 user code runs in Node's order, once each: slice", `const log = [];
function f(x, a, b) { return [].slice.call(x, a, b); }
console.log(f({ 0: 1, 1: 2, 2: 3, length: { valueOf() { log.push("length"); return 3; } } }, { valueOf() { log.push("start"); return 1; } }, { valueOf() { log.push("end"); return 3; } }));
console.log(log.join());`],

  ["B31 user code runs in Node's order, once each: join", `const log = [];
function f(x, s) { return [].join.call(x, s); }
console.log(f({ 0: { toString() { log.push("text 0"); return "A"; } }, 1: { toString() { log.push("text 1"); return "B"; } }, length: { valueOf() { log.push("length"); return 2; } } }, { toString() { log.push("separator"); return "-"; } }));
console.log(log.join());`],

  ["B09 what user code throws is catchable, and the next join is whole", `${SAY}${STACK}let bad = true;
function T() { this.n = 1; }
T.prototype.toString = function () { if (bad) throw new Error("x"); return "ok"; };
const s = new S().add("a").add(new T());
say(() => String(s));
bad = false;
say(() => String(s));
say(() => String(s));`],

  ["B32 what a separator, a position, a length or an element throws", `${SAY}function f(x, s) { return [].join.call(x, s); }
function g(x, s) { return [].slice.call(x, s); }
say(() => f([1, 2], { toString() { throw new RangeError("text"); } }));
say(() => g([1, 2], { valueOf() { throw new RangeError("number"); } }));
say(() => g({ 0: 1, length: { valueOf() { throw new RangeError("length"); } } }));
say(() => f({ 0: { toString() { throw new RangeError("element"); } }, length: 1 }));
say(() => f([1, Symbol("s")]));`],

  ["B10 a join that meets its own this: objects", `${STACK}const a = new S().add("x"), b = new S().add("y").add(a);
a.add(b).add(a);
console.log(String(a), String(b), [].join.call(a, "+"));`],

  ["B33 a join that meets its own this: a list", `const a = [1];
a.push(a);
console.log([].join.call(a, "-"));`],

  ["B11 a list that shrinks in the conversions of its own call", `function f(x, a, b) { return [].slice.call(x, a, b); }
const a = [1, 2, 3, 4];
console.log(f(a, 0, { valueOf() { a.length = 2; return 4; } }));`],

  ["B36 a list that grows in the conversions of its own call", `function f(x, a) { return [].slice.call(x, a); }
const a = [1, 2];
console.log(f(a, { valueOf() { a.push(3); return 0; } }), a.length);`],

  ["B12 the result is a list of its own; a typed list stays as it was", `const typed = [1, 2, 3].map((x) => x * 2);
const words = "a b c".split(" ");
const r = [].slice.call(typed, 1), w = [].slice.call(words);
r.push("z"); w[0] = 5; typed[1] = 0;
console.log(typed, r, words, w, Array.isArray(r), Array.isArray([].slice.call("ab")), [].join.call(typed, "/"), [].join.call(words));`],

  ["B14 through a binding", `${SAY}const slice = [].slice;
var join = Array.prototype.join, take = [].slice;
function f() { return join.call(slice.call(arguments, 1), "-") + take.apply("abc", [1]); }
function outer(x) { var s = [].slice; return inner(); function inner() { return s.call(x, 1); } }
console.log(f(1, 2, 3), outer("abc"), (() => { let s = [].slice; return s.call("xyz", 2); })());`],

  ["B15 through a binding of a module that exports a function above it", `module.exports = f;
var slice = [].slice;
function f(x) { return slice.call(x, 1); }
console.log(f("abc"), f([1, 2]));`],

  ["B17 a parameter named Array is not the library's", `function f(Array, x) { return Array.prototype.join.call(x); }
console.log(f({ prototype: { join() { return "mine"; } } }, [1]));`],

  ["B19 the result of a function, whatever else the function returns", `${SAY}const none = [0];
function direct(x) { return [].slice.call(x); }
const twice = (x) => direct(x);
function caught(x) { try { return [].slice.call(x); } catch (e) { return []; } }
function looped(x) { try { return [].slice.call(x); } catch (e) { var r = []; for (var i = 0; i < x.length; i++) r.push(x[i]); return r; } }
function chosen(x) { return x ? [].slice.call(x) : []; }
function shared(x) { return x ? Array.prototype.slice.call(x) : none; }
for (const x of ["ab", ["x", 1], { length: 2, 0: "p", 1: { q: 1 } }]) for (const f of [direct, twice, caught, looped, chosen, shared]) say(() => f(x));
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

  ["B27 one of several lists", `function f(x) { return x ? [].slice.call(x) : [7]; }
function g(x) { if (!x) return [7]; return [].slice.call(x); }
for (const x of ["ab", null, [1, { a: 1 }]]) console.log(f(x), g(x), f(x)[0]);`],

  ["B25 through callbacks, promises and classes", `function each(l, f) { for (let i = 0; i < l.length; i++) f(l[i], i); }
each([].slice.call("ba"), function (v, i) { console.log(v > "a", i + 1, v + i); });
class A { all(x) { return []; } }
class B extends A { all(x) { return [].slice.call(x); } }
class C extends B { all(x) { return []; } }
for (const o of [new A(), new B(), new C()]) console.log(o.all("ab"));
const t = { a: 1, b: 2 };
console.log([].slice.call("abc").map((k) => t[k]));
for (const v of [].slice.call(["7", 8.5])) console.log(parseInt(v, 10));
(async (x) => [].slice.call(x))("pq").then((l) => { console.log(l, l[0] < l[1]); });`],

  ["B26 minified", `function f(){return[].slice.call(arguments,1)}function g(n){return n?[].slice.call(n)[0]:void 0}var s=[].slice,h=function(){return s.call(arguments)};console.log(f(1,"a",{b:2}),g("ab"),g(),h(1,"x"),[].slice.call("ab").reverse())`],

  ["B22 a helper's parameter spelled like the function that joins", `function run(f) { return f(); }
console.log(run(() => 1));
var join = [].join;
function f(x) { return join.call(x, "-"); }
console.log(f("abc"), f([1, [2, 3], null]));`],
];

/** What `[].join.call(x)` does with `x`, and what a program that catches it
 * answers: "own". `before` is what the call needs declared. */
const kept = (call: string, before = ""): string =>
  `${SAY}${before}const run = (f) => { try { f(); return "ran"; } catch { return "own"; } };\nsay(() => ${call});\nconsole.log(run(() => ${call}));`;
const TODAY = "caught TypeError Cannot read properties of undefined (reading 'call')\nown\n";

const SET = "const set = (u, p) => Object.setPrototypeOf(u, p);\n";

/** [name, the call, what it needs declared] */
const KEPT: readonly (readonly [string, string, string?])[] = [
  ["K01 an Int32Array element", `[].join.call(["a", new Int32Array([1, 2])])`],
  ["K02 a Float64Array element", `[].join.call({ 0: new Float64Array(1), length: 1 })`],
  ["K03 a DataView element", `[].join.call([new DataView(new ArrayBuffer(1))])`],
  ["K04 Error.prototype as an element", `[].join.call([1, proto(Error)])`, "const proto = (C) => C.prototype;\n"],
  ["K05 a byte array element whose prototype was replaced", `[].join.call([set(new Uint8Array([1]), { toString() { return "P"; } })])`, SET],
  ["K06 an Int32Array separator", `[].join.call([1, 2], new Int32Array([1]))`],
  ["K07 an Int32Array position", `[].slice.call([1, 2], new Int32Array([1]))`],
  ["K08 an Int32Array length", `[].slice.call({ 0: 1, length: new Int32Array([1]) })`],
  ["K09 an error as this", `[].slice.call(new Error("boom"))`],
  ["K10 a join longer than 2^24", `[].join.call({ length: 2 ** 24 + 1, 5: "a" }, "")`],
  ["K12 an Int32Array deep in a list", `[].join.call(["a", [1, [new Int32Array(1)]]])`],
  ["K14 Object.prototype as an element", `[].join.call(["a", Object.prototype])`],
  ["K15 Object.prototype as a position", `[].slice.call([1, 2], Object.prototype)`],
  ["K13 a slice of a typed list with a gap", `[].slice.call(t)`, "const t = [1, , 3];\n"],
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
  ["N06 a sum", `function sum() { let t = 0; for (const v of [].slice.call(arguments)) t += v; return t; }\ntry { console.log(sum("a", 2)); } ${OR}`, FELL],
  ["N07 an update", `try { const a = [].slice.call(["x"]); a[0]++; console.log(a); } ${OR}`, FELL],
  ["N08 a loose comparison", `try { console.log([].slice.call(["3"])[0] == 3); } ${OR}`, FELL],
  ["N09 a class of the library", `try { const a = [].slice.call([{ k: 1 }, [2]]); console.log("k" in a[0], a[1] instanceof Array); } ${OR}`, FELL],
  ["N10 a switch over several kinds", `try { for (const v of [].slice.call([1, "a"])) switch (v) { case 1: console.log("one"); break; case "a": console.log("a"); break; default: console.log("else", v); } } ${OR}`, FELL],
  ["N12 a refused statement that never runs", `if (process.argv.length > 9) { const l = [].slice.call(process.argv).map((v) => parseInt(v, 10)); l[0] = 1; console.log(l); }\nconsole.log("ran");`, "ran\n"],
  ["N11 awaited", `const f = async (x) => [].slice.call(x);\n(async () => { let a = [1]; try { a = await f("ab"); } ${OR} console.log(a); })();`, `${FELL}[ 1 ]\n`],
];

/** Spellings that behave as before, a feature test's answer included. */
const SAME: readonly (readonly [string, string, string])[] = [
  ["S01 the method is no visible value", `console.log(typeof [].slice);\nconst slice = [].slice;\nconsole.log(typeof slice, slice.call("ab", 1));`, "undefined\nundefined [ 'b' ]\n"],
  ["S02 other spellings", `${SAY}say(() => []["slice"].call([1, 2]));`,
    "caught TypeError Cannot read properties of undefined (reading 'call')\n"],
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

  test.for(KEPT)("%s keeps the TypeError", async ([name, call, before]) => {
    const { out } = await run(name, kept(call, before), backend);
    expect(out).toEqual({ stdout: TODAY, stderr: "", exitCode: 0 });
  }, 600_000);

  test.for([...TYPED, ...SAME])("%s", async ([name, src, stdout]) => {
    const { out } = await run(name, src, backend);
    expect(out).toEqual({ stdout, stderr: "", exitCode: 0 });
  }, 600_000);
});
