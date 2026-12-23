/* GH #961: in JavaScript sources, `[].slice.call(x)` and `[].join.call(x)`
 * (Array.prototype's own, through `call` or `apply` with a written-out list,
 * or through a binding that holds the method) threw "Cannot read properties
 * of undefined (reading 'call')". They work over any value.
 *
 * ROWS equal Node (spawned at test time) on the wasm and wasm-native lanes.
 * KEPT rows are the calls that still throw that TypeError (SEMANTICS.md
 * S015), each beside the fallback a program may have for it: a stop there
 * would end the program instead. A slice of `[]` hands out primitive values
 * alone; one of `Array.prototype` anything the program can have no copy of.
 * TYPED rows are the slices whose values go where the program expects
 * something narrower: they keep it too. SAME rows are spellings this leaves
 * alone. LOST_BEFORE rows are wrong for a reason of their own (GH #744). */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh961-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Prints what `f` answers, or the error it throws. */
const SAY = `const say = (f) => { try { console.log(f()); } catch (e) { console.log("caught", e.name, e.message); } };\n`;

/** The TypeError these calls threw, and what a program that catches it
 * answers instead. */
const OWN = `const own = (f) => { try { return f(); } catch (e) { return e.name + "/" + e.message; } };\n`;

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
show(f([1, , 3])); show([].slice.call([1, , 3]));
[].slice.call([1, , 3]).forEach((v, i) => { console.log(i, v); });
const l = [].slice.call([1, , 3]);
l.push("q"); l.unshift(0); l.splice(0, 1, "n");
console.log(l, l.slice(1), l.concat([1]), l.reverse());`],

  ["B43 a plain object's gap", `const l = [].slice.call({ 0: 1, 2: 3, length: 3 });
l.forEach((v, i) => { console.log(i, v); });
console.log(l, l.length, 1 in l, l.filter(() => true));`],

  ["B42 undefined is no gap, in a program that makes none in a typed array", `function f(x) { return [].slice.call(x); }
const l = f([1, undefined, 3]);
l.forEach((v, i) => { console.log(i, v); });
console.log(l, 1 in l, Object.keys(l), l.indexOf(undefined), l.map(() => 7));`],

  ["B38 join over a typed list with a gap", `const t = [1, , 3];
console.log([].join.call(t, "-"), [].join.call([1, , 3]));`],

  ["B13 a byte array whose prototype was replaced", `${SAY}const set = (u, p) => Object.setPrototypeOf(u, p);
for (const p of [{ q: 1 }, null, { length: 1 }]) {
  const u = set(new Uint8Array([1, 2]), p);
  say(() => [].join.call(u));
  say(() => [].slice.call(u));
}`],

  ["B03 slice's positions", `function f(x) { return [[].slice.call(x, -2), [].slice.call(x, 1, 2), [].slice.call(x, "1", "2"), [].slice.call(x, "x"), [].slice.call(x, null, null), [].slice.call(x, true), [].slice.call(x, [1]), [].slice.call(x, undefined, undefined), [].slice.call(x, -Infinity, Infinity), [].slice.call(x, 3, 1), [].slice.call(x, 0, 2, 9), [].slice.call(x, 1.9, -0.5)]; }
for (const x of [[1, 2, 3], "abc", new Uint8Array([4, 5, 6]), { length: 3, 1: 7 }]) console.log(JSON.stringify(f(x)));`],

  ["B04 lengths", `${SAY}function of(x) { say(() => JSON.stringify([].slice.call(x))); say(() => [].join.call(x)); }
of({ 0: "a", 1: "b", 2: "c", length: "2" }); of({ 0: "a", 1: "b", 2: "c", length: 2.9 }); of({ 0: "a", length: -1 }); of({ 0: "a", length: NaN }); of({ 0: "a" });
of({ 0: "a", 1: "b", length: ["1"] });`],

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

  ["B32 what a conversion without user code throws, and the next join is whole", `${SAY}function f(x, s) { return [].join.call(x, s); }
const any = (x) => x, a = [1, any(Symbol("s"))];
say(() => f(a)); a[1] = 2; say(() => f(a)); say(() => f([a, a], "-"));
say(() => f([1, 2], Symbol("s"))); say(() => [].slice.call([1], Symbol("s"))); say(() => [].slice.call([1], 1n));`],

  ["B10 a join inside the join of the same list", `class J { toString() { return "<" + [].join.call(a) + ">"; } }
const a = [1, 2, new J()];
console.log(a.join("-"));`],

  ["B33 a join that meets its own this: a list", `const a = [1];
a.push(a);
console.log([].join.call(a, "-"));`],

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
for (const x of ["ab", ["x", 1], { length: 2, 0: "p", 1: null }]) for (const f of [direct, twice, caught, looped, chosen, shared]) say(() => f(x));
console.log(chosen(null), shared(null));`],

  ["B20 what is computed from the result", `const a = [].slice.call("bca");
const b = a[0];
console.log(b, b + "x", typeof b, a.length + 1, a.indexOf("c"), [].slice.call("ab")[1]);
a.forEach(function (v, i) { console.log(i, v, typeof v); });
console.log(a.map((v) => v + "!"), a.map((v) => ({ v })), a.map((v) => [v, 1]), a.filter((v) => v !== "a"), a.reduce((t, v) => t + v, ""));
for (const c of [].slice.call("xy")) console.log(c);
const [p, ...q] = [].slice.call(["m", 2, true]);
console.log(p, q, [0, ...[].slice.call("z")], a.concat([1]), a.reverse());`],

  ["B21 a binding that held an empty list, or nothing", `let a = [], b = null;
a = [].slice.call("ab");
console.log(a, a[0], a.length);
function f(x) { return (b = [].slice.call(x), b); }
console.log(f(["q", , 1]), b.length, [].concat(a), a.reduce((l, v) => { l.push(v); return l; }, []));`],

  ["B23 the element of a function's list", `const f = (x) => [].slice.call(x)[1];
const g = (x) => { const [, v] = [].slice.call(x); return v; };
console.log(f("ab"), typeof f("ab"), f([1, null]), g("xy"), f("a"));`],

  ["B24 the operators convert", `const a = [].slice.call(["3", 4, true, "b", undefined]);
console.log(a[0] * a[1], a[0] - 1, a[1] / 2, a[0] % 2, a[1] ** 2, a[0] + a[1], a[1] + a[2], -a[0], -a[3], +a[0], ~a[0], a[0] | 0, a[1] << 1, a[0] & 1, a[0] >>> 0, a[1] ^ "1");
console.log(a[0] < a[1], a[0] <= 3, a[4] > 1, a[0] >= "2", a[0] == null, a[4] == null, a[0] === "3", a[1] !== 4);
console.log([].slice.call("bca").sort((p, q) => (p < q ? -1 : p > q ? 1 : 0)), [].slice.call("312").sort((p, q) => p - q), [].slice.call([1, "x", 2]).reduce((p, q) => p + q));`],

  ["B27 one of several lists", `function f(x) { return x ? [].slice.call(x) : [7]; }
function g(x) { if (!x) return [7]; return [].slice.call(x); }
for (const x of ["ab", null, [1, true]]) console.log(f(x), g(x), f(x)[0]);`],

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

  ["B26 minified", `function f(){return[].slice.call(arguments,1)}function g(n){return n?[].slice.call(n)[0]:void 0}var s=[].slice,h=function(){return s.call(arguments)};console.log(f(1,"a",null),g("ab"),g(),h(1,"x"),[].slice.call("ab").reverse())`],

  ["B39 a hole the program makes before a typed map: the program's own loop answers", `const say = (f) => { console.log(f()); };
function list(x) { try { return [].slice.call(x); } catch (e) { var r = []; for (var i = 0; i < x.length; i++) r.push(x[i]); return r; } }
const l = list([1, 2, 3]);
delete l[1];
say(() => l.map((v) => v + ""));`],

  ["B40 a comparison the build refuses beside the slice", `const own = Object.defineProperty({ a: 1 }, "toString", { value: () => "x" });
const l = ["a", own];
let r;
try { r = [].slice.call(l); } catch { r = ["own"]; }
console.log(r.length > 0);
if (own.a === 2) console.log(r[1] === own);`],

  ["B41 objects, functions and lists through Array.prototype, in a program that copies none", `function all() { return Array.prototype.slice.call(arguments); }
function named() { return 2; }
const p = { q: 1 }, l = all(p, () => 2, [3], named, new Uint8Array([4]), "x");
l[0].q = 5;
console.log(l[0] === p, p.q, l[1](), l[2], l[3].name, l[4], [].join.call(l.slice(5)));`],

  ["B44 a plain object as this, in a program that makes a typed copy", `/** @param {{ n: number }} o */
function typed(o) { return o.n; }
const s = { length: 0 };
function push(l, v) { l[l.length] = v; l.length += 1; return l; }
push(push(s, 1), "two");
console.log(typed(JSON.parse('{"n":3}')), [].join.call(s, "-"), [].slice.call(s), [].slice.call({ 0: "a", 2: "c", length: 3 }), Array.prototype.join.call({ 0: "a", length: 1 }), Array.prototype.slice.call({ 0: 1, 1: 2, length: 2 }, 1));`],

  ["B45 a byte array out of a field as this, in a program that makes a typed copy", `/** @param {{ n: number }} o */
function typed(o) { return o.n; }
const o = { toString() { return [].join.call(this.b, ":"); }, b: new Uint8Array([1, 2]) };
console.log(typed(JSON.parse('{"n":3}')), "" + o, String(o));`],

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

/** For a call that may not run any of the program. */
const RAN = `const ran = () => { console.log("RAN"); };\n`;

/** A class whose conversions run code of the program, and the same for one
 * object or function, given to it where the compiler sees no type. */
const TEXT = `${RAN}class S { toString() { ran(); return "-"; } }\n`;
const VALUE = `${RAN}class V { valueOf() { ran(); return 1; } }\n`;
const PUT = `${RAN}const put = (o, v) => { o.toString = v; return o; };\n`;
const DEFINED = `${RAN}const text = () => { ran(); return "x"; };\nconst o = Object.defineProperty({ a: 1 }, "toString", { value: text });\n`;

/** `v` is `j` copied into a type that names its length alone: it has lost its
 * elements. */
const COPIED = `const j = JSON.parse('{"length":2,"0":"a","1":"b"}');\n/** @param {{ length: number }} q */\nfunction id(q) { return q; }\nconst v = id(j);\n`;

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
  ["K16 an element with its own toString", `[].join.call(["a", o])`, PUT + `const o = put({ a: 1 }, () => { ran(); return "x"; });\n`],
  ["K17 an element whose class has a toString", `[].join.call(["a", new T()])`, RAN + "class P { toString() { ran(); return 'x'; } }\nclass T extends P {}\n"],
  ["K18 an element whose prototype has a toString", `[].join.call([1, new T()])`, RAN + "function T() { this.n = 1; }\nT.prototype.toString = function () { ran(); return 'x'; };\n"],
  ["K19 a separator with a toString", `[].join.call([1, 2], new S())`, TEXT],
  ["K20 a position with a valueOf", `[].slice.call([1, 2], new V())`, VALUE],
  ["K21 a second position with a valueOf", `[].slice.call([1, 2], 0, new V())`, VALUE],
  ["K22 a length with a valueOf", `[].slice.call({ 0: 1, length: { valueOf() { ran(); return 1; } } })`, RAN],
  ["K23 an element with a valueOf", `[].join.call(["a", new V()])`, VALUE],
  ["K24 an own toString deep in a list, after elements that convert", `[].join.call([1, [2, [o]]])`, PUT + `const o = put({ a: 1 }, () => { ran(); return "x"; });\n`],
  ["K32 a toString the element's type does not name", `[].join.call(["a", o])`, DEFINED],
  ["K33 the same deep in a list", `[].join.call([1, [2, [o]]])`, DEFINED],
  ["K34 the same in the arm of a condition", `[].join.call(o.a === 1 ? ["a", [o]] : [])`, DEFINED],
  ["K35 the same in a list with a type", `[].join.call(l)`, DEFINED + `const l = ["a", o];\n`],
  ["K36 a plain object as an element", `[].join.call(["a", { a: 1 }])`],
  ["K37 an object as length", `[].slice.call({ 0: 1, length: { a: 1 } })`],
  ["K38 a slice of a list that lost a toString", `[].slice.call(l)`, DEFINED + `const l = ["a", o];\n`],
  ["K39 a slice of arguments, once a value lost a member", `(function () { return [].slice.call(arguments); })(o)`, DEFINED + `const l = ["a", o];\n`],
  ["K40 a typed copy of an object as this", `[].join.call(v)`, COPIED],
  ["K49 a typed list as this, once a value lost a member", `[].join.call(n)`, DEFINED + `const l = ["a", o], n = [1, 2];\n`],
  ["K50 a function as this, once a value lost a member", `[].join.call(g)`, DEFINED + `const l = ["a", o];\nfunction g(a) {}\n`],
  ["K42 a list in a list, once a value lost a member", `[].join.call(["a", n])`, DEFINED + `const l = ["a", o], n = [1];\n`],
  ["K25 a getter as length", `[].slice.call(o)`, RAN + "const o = Object.defineProperty({ 0: 1 }, 'length', { get() { ran(); return 1; } });\n"],
  ["K26 a getter as an element, and one inherited", `[].join.call(o)`, RAN + "const o = Object.create(Object.defineProperty({}, '1', { get() { ran(); return 1; } }));\no[0] = 'a'; o.length = 2;\n"],
  ["K27 a getter of the class", `[].slice.call(new G())`, RAN + "class G { get length() { ran(); return 1; } }\n"],
  ["K28 a function with its own toString", `[].join.call([f])`, PUT + `function g() {}\nconst f = put(g, () => { ran(); return "x"; });\n`],
  ["K29 lists nested past the limit", `[].join.call(deep)`, "let deep = [];\nfor (let i = 0; i < 100000; i++) deep = [deep];\n"],
  ["K30 members on Object.prototype", `[].slice.call({ length: 1 })`, "Object.prototype[0] = 'p';\n"],
  ["K31 a hole in a list mapped to text", `[].slice.call({ 0: 1, 2: 3, length: 3 }).map((v) => "" + v)`],
  ["K43 a slice with an object", `[].slice.call([1, { a: 1 }])`],
  ["K44 a slice with a list", `[].slice.call([1, [2]])`],
  ["K45 a slice with a function", `(function () { return [].slice.call(arguments); })(1, (n) => n)`],
  ["K46 a slice with a byte array", `[].slice.call([1, new Uint8Array(1)])`],
  ["K47 undefined, where a typed list is written with a gap", `[].slice.call([1, undefined])`, "const t = [1, , 3];\n"],
  ["K48 undefined, where a write can leave a gap in a typed list", `(function () { return [].slice.call(arguments); })(1, undefined)`, "const t = [1];\nt[3] = 2;\n"],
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
  ["N09 a class of the library", `try { const a = [].slice.call([1, "a"]); console.log(a[1] instanceof Array); } ${OR}`, FELL],
  ["N10 a switch over several kinds", `try { for (const v of [].slice.call([1, "a"])) switch (v) { case 1: console.log("one"); break; case "a": console.log("a"); break; default: console.log("else", v); } } ${OR}`, FELL],
  ["N12 a refused statement that never runs", `if (process.argv.length > 9) { const l = [].slice.call(process.argv).map((v) => parseInt(v, 10)); l[0] = 1; console.log(l); }\nconsole.log("ran");`, "ran\n"],
  ["N11 awaited", `const f = async (x) => [].slice.call(x);\n(async () => { let a = [1]; try { a = await f("ab"); } ${OR} console.log(a); })();`, `${FELL}[ 1 ]\n`],
];

/** Spellings that behave as before, a feature test's answer included. */
const SAME: readonly (readonly [string, string, string])[] = [
  ["S01 the method is no visible value", `${OWN}function f(x) { const slice = [].slice; console.log(typeof [].slice, typeof slice); return own(() => slice.call(x, 1)); }\nconsole.log(f("ab"));`,
    "undefined undefined\nTypeError/Cannot read properties of undefined (reading 'call')\n"],
  ["S03 a program that asks for the method first", `function list(x) { const slice = [].slice; if (slice) return slice.call(x); const r = []; for (let i = 0; i < x.length; i++) r.push(x[i]); return r; }\nconsole.log(list("ab"));`, "[ 'a', 'b' ]\n"],
  ["S02 other spellings", `${SAY}say(() => []["slice"].call([1, 2]));`,
    "caught TypeError Cannot read properties of undefined (reading 'call')\n"],
];

/** The elements `COPIED` lost are gone from what the program makes of `v`
 * too, and the call then runs on that. Node answers "a,b" in both. The line
 * without the call shows the same without it: GH #744, not the call. When
 * that is fixed, these become ROWS. */
const LOOP = `${COPIED}function loop(x) { let t = ""; for (let i = 0; i < x.length; i++) t += (i > 0 ? "," : "") + (x[i] === undefined ? "" : x[i]); return t; }\n`;
const LOST_BEFORE: readonly (readonly [string, string, string])[] = [
  ["G01 a plain object made from a typed copy as this (GH #744)", `${LOOP}console.log([].join.call({ ...v }));\nconsole.log("without", loop({ ...v }));`, ",\nwithout ,\n"],
  ["G02 values read out of a typed copy (GH #744)", `${LOOP}console.log([].join.call([v[0], v[1]]));\nconsole.log("without", loop([v[0], v[1]]));`, ",\nwithout ,\n"],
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

/** (`stops`: the program ends in a stop by name.) */
async function run(name: string, src: string, backend: "wasm" | "wasm-native", stops = false): Promise<{ entry: string; out: Out }> {
  const dir = join(scratch, `${name.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.cjs");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${name} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  if (backend !== "wasm") return { entry, out: spawned(res.binaryPath!, []) };
  const r = await (stops ? runWasmToTrap : runWasm)(res.binaryPath!);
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

  // On `Array.prototype` such a call stopped the program by name before.
  test("P01 a call of Array.prototype's that is out of reach stops by name", async () => {
    const src = `console.log("before");\ntry { console.log(Array.prototype.slice.call(new Error("m"))); } catch (e) { console.log("caught"); }\nconsole.log("after");`;
    const { out } = await run("P01", src, backend, true);
    expect(out.stdout).toBe("before\n");
    expect(out.stderr).toContain("calling Array.prototype.slice on a value it cannot read or convert here");
    // (`runWasmToTrap` has no exit code to give.)
    if (backend === "wasm-native") expect(out.exitCode).not.toBe(0);
  }, 600_000);

  test("P02 a slice of Array.prototype's whose list loses a gap in a typed map stops by name", async () => {
    const src = `function f(x) { const l = Array.prototype.slice.call(x); delete l[1]; return l.map((v) => v + ""); }\nconsole.log("before");\nconsole.log(f([1, 2, 3]));`;
    const { out } = await run("P02", src, backend, true);
    expect(out.stdout).toBe("before\n");
    expect(out.stderr).toContain("Function.prototype.call on a compiled function value");
  }, 600_000);

  // [name, what is declared, an argument]
  test.for([
    ["P03 an object, where the program copies one into a typed list", DEFINED + `const l = ["a", o];\n`, "o"],
    ["P04 a function whose name is not known here", "function named(n) { return n; }\nconst h = named;\n", "h"],
    ["P05 undefined, where a typed list is written with a gap", "const t = [1, , 3];\n", "undefined"],
  ] as const)("%s: Array.prototype's slice stops by name", async ([name, before, arg]) => {
    const src = `${before}function all() { return Array.prototype.slice.call(arguments); }\nconsole.log("before");\nconsole.log(all(1, "a").length);\ntry { console.log(all(${arg}).length); } catch { console.log("caught"); }`;
    const { out } = await run(name, src, backend, true);
    expect(out.stdout).toBe("before\n2\n");
    expect(out.stderr).toContain("calling Array.prototype.slice on a value it cannot read or convert here");
  }, 600_000);

  test("P06 a function out of a typed list, whose name is not known, stops by name", async () => {
    const src = `const fs = [(n) => n + 1, (n) => n * 2];\nconsole.log("before");\ntry { console.log(Array.prototype.slice.call(fs).length); } catch { console.log("caught"); }`;
    const { out } = await run("P06", src, backend, true);
    expect(out.stdout).toBe("before\n");
    expect(out.stderr).toContain("calling Array.prototype.slice on a value it cannot read or convert here");
  }, 600_000);

  test.for([...TYPED, ...SAME, ...LOST_BEFORE])("%s", async ([name, src, stdout]) => {
    const { out } = await run(name, src, backend);
    expect(out).toEqual({ stdout, stderr: "", exitCode: 0 });
  }, 600_000);
});
