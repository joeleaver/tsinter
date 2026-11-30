/* U8e, method calls on dynamic objects (docs/design/u8-dynamic-speed.md §4
 * "Method calls (sub-unit e)", §8).
 *
 * The A rows are the hit paths, counted with SCRIPTC_WASM_IC_STATS: a
 * method call on an `any` object literal (TypeScript, a `dynInvoke`), a
 * prototype method on an ES5 constructor's instances (JavaScript, a
 * `dynCall` of the member read), and a site seeing two shapes find the
 * member through the read cache and call its direct entry, building no
 * argument vector (arg-vecs 0 per round) and missing once per site per
 * shape (ic-call.ts, ic-read.ts emitProbe). Rows whose methods read `this`
 * or `arguments` are ES5 JavaScript: TypeScript refuses `this` in an
 * object literal's method and `arguments` in a dynamically called one.
 *
 * The B rows are the other cases, each Node-exact. Some build a vector
 * (callFn, or dyn.invoke's own arms), some only miss the cache: a getter's
 * answer and a fifth shape's method are found uncached and still called
 * directly (B05, B10). They are an argument count other than the
 * arity, a rest list and `arguments`, a member that is not a function, a
 * getter, a bound function, a class instance's method (a view), builtin
 * methods (strings, arrays, a Map, Object.prototype's), null and undefined
 * receivers and `?.`, more than four shapes at one site; and the changes
 * a warm site must see: a method replaced mid-loop (the same arity, then
 * another), a method moved from the object to its prototype and back, a
 * prototype method replaced, `this` bound to each receiver (nested calls,
 * an arrow inside a method, a method read off and called bare), throwing
 * callees (the `this` stack stays balanced), recursion, a receiver that
 * goes to dictionary mode, a frozen receiver, arguments that
 * throw before the call; and the order of the member read (before any
 * argument): arguments that replace, add, delete or repair the method,
 * getters, nullish receivers (B19-B23), a function's getter (B29).
 * Every row also runs shape-checked (u8-rows.ts): each cache hit re-proves
 * its member against the uncached read (ic-check.ts). */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { compile } from "../src/index.js";
import { defineU8Rows } from "./u8-rows.js";
import { runWasmToTrap } from "./wasm-host.js";

defineU8Rows("U8e hit paths", [
  { id: "U8e-A01 a method call on an any-held object literal calls its direct entry, with no argument vector",
    stats: { "arg-vecs": 0, "ic-hits": 8, "ic-misses": 0 }, totals: { "ic-misses": 1 },
    src: `const lib: any = { k: 1, add(x: number, y: number): number { return x + y; } };
let s = 0;
for (let r = 0; r < __R__; r++) for (let i = 0; i < 8; i++) { const v: number = lib.add(s, i); s = v % 1000003; }
console.log(s);` },
  { id: "U8e-A02 prototype method calls on an ES5 constructor's instances hit once proved, with no vector", js: true,
    stats: { "arg-vecs": 0, "ic-hits": 16, "ic-misses": 0 },
    src: `function P(i) { this.a = i; this.b = i * 2; }
P.prototype.f = function () { return 1; };
P.prototype.g = function (x) { return x === this ? 2 : 0; };
const xs = [];
for (let i = 0; i < 8; i++) xs.push(new P(i));
let s = 0;
for (let r = 0; r < __R__; r++) for (let i = 0; i < 8; i++) { const p = xs[i]; s += p.f(); s += p.g(p); }
console.log(s);` },
  { id: "U8e-A03 a call site seeing two shapes misses once per shape",
    stats: { "arg-vecs": 0, "ic-hits": 8, "ic-misses": 0 }, totals: { "ic-misses": 2 },
    src: `const xs: any[] = [];
for (let i = 0; i < 8; i++) {
  let x: any;
  if (i % 2) x = { k: i, m(a: number, b: number): number { return a + b; } };
  else x = { m(a: number, b: number): number { return a - b; }, k: i };
  xs.push(x);
}
let s = 0;
for (let r = 0; r < __R__; r++) for (let i = 0; i < 8; i++) { const v: number = xs[i].m(r, i); s += v; }
console.log(s);` },
  { id: "U8e-A04 none to four arguments each call the direct entry",
    stats: { "arg-vecs": 0, "ic-hits": 5, "ic-misses": 0 },
    src: `const o: any = { a(): number { return 1; }, b(x: number): number { return x; }, c(x: number, y: number): number { return x + y; }, d(x: number, y: number, z: number): number { return x + y + z; }, e(x: number, y: number, z: number, w: number): number { return x + y + z + w; } };
let s = 0;
for (let r = 0; r < __R__; r++) { const a: number = o.a(); const b: number = o.b(r); const c: number = o.c(r, 1); const d: number = o.d(r, 1, 2); const e: number = o.e(r, 1, 2, 3); s += a + b + c + d + e; }
console.log(s);` },
  { id: "U8e-A05 a prototype's method under a builtin's name (a dynInvoke) hits its chain way once proved", js: true,
    stats: { "ic-hits": 32, "ic-misses": 0 },
    src: `function P(i) { this.a = i; }
P.prototype.get = function (x) { return x === this ? 2 : this.a; };
P.prototype.slice = function (x, y) { return x * y; };
const xs = [];
for (let i = 0; i < 8; i++) xs.push(new P(i));
let s = 0;
for (let r = 0; r < __R__; r++) for (let i = 0; i < 8; i++) { const p = xs[i]; s += p.get(p); s += p.get(r); s += p.slice(r, i); }
console.log(s);` },
  { id: "U8e-A06 a method that is not the receiver's first entry hits at its own index",
    stats: { "arg-vecs": 0, "ic-hits": 8, "ic-misses": 0 },
    src: `const o: any = { f(a: number): number { return a; }, k: 1, g(a: number): number { return a * 100; } };
let s = 0;
for (let r = 0; r < __R__; r++) for (let i = 0; i < 4; i++) { const v: number = o.f(i); const w: number = o.g(i); s += v + w; }
console.log(s);` },
], { shapeCheck: true });

defineU8Rows("U8e fallbacks", [
  { id: "U8e-B01 an argument count other than the arity takes the vector, at one site and at others",
    stats: { "arg-vecs": 3, "ic-hits": 4 },
    src: `const o: any = { f(a?: any, b?: any): string { return String(a) + "," + String(b); } };
let out = "";
for (let r = 0; r < __R__; r++) { const a: string = o.f(r); const b: string = o.f(r, 1, 2); const c: string = o.f(); const d: string = o.f(r, r); out += a + " " + b + " " + c + " " + d + " "; }
console.log(out);` },
  { id: "U8e-B02 a method whose arity changes at one warm site", js: true,
    src: `function O() {}
O.prototype.f = function (a) { return "one:" + a; };
const o = new O();
const out = [];
for (let r = 0; r < __R__ * 6; r++) {
  if (r === 3) o.f = function (a, b) { return "two:" + a + "," + b; };
  if (r === 5) o.f = function () { return "none:" + arguments.length; };
  out.push(o.f(r));
}
console.log(out.join(" "));` },
  { id: "U8e-B03 rest lists and arguments keep the vector", js: true,
    stats: { "arg-vecs": 3 },
    src: `function O() {}
O.prototype.r = function (...xs) { return xs.length; };
O.prototype.a = function () { return arguments.length + (arguments[1] ?? 0); };
O.prototype.m = function (x, ...ys) { return x + ys.length; };
const o = new O();
let s = 0;
for (let r = 0; r < __R__; r++) s += o.r(1, 2) + o.a(1, 2) + o.m(1, 2, 3);
console.log(s);` },
  { id: "U8e-B04 a member that stops being a function throws Node's TypeError at the warm site",
    src: `const o: any = { k: 3, f(x: number): number { return x + 1; } };
const out: any[] = [];
for (let r = 0; r < __R__ * 4; r++) {
  if (r === 2) o.f = 7;
  if (r === 3) o.f = undefined;
  try { out.push(o.f(r)); } catch (e: any) { out.push(e instanceof TypeError, e.message); }
}
try { o.k(); } catch (e: any) { out.push(e.message); }
try { o.nope(1); } catch (e: any) { out.push(e.message); }
console.log(out.join(" | "));` },
  { id: "U8e-B05 a getter-held method is read once per call, through its getter",
    stats: { "arg-vecs": 0 },
    src: `let reads = 0;
const impl = function (x: number): number { return x * 2; };
const o: any = { k: 0 };
Object.defineProperty(o, "m", { get(): any { reads++; return impl; } });
let s = 0;
for (let r = 0; r < __R__ * 3; r++) { const v: number = o.m(r); s += v; }
const p: any = { k: 1, m(x: number): number { return x; } };
for (let r = 0; r < __R__ * 3; r++) { if (r === 2) Object.defineProperty(p, "m", { get(): any { reads++; return impl; } }); const v: number = p.m(r); s += v; }
console.log(s, reads);` },
  { id: "U8e-B06 a bound function as a method keeps its bound this and arguments", js: true,
    src: `function f(a, b) { return this.k + a + b; }
const o = { k: 1, m: f.bind({ k: 100 }, 5) };
const p = { k: 2, m: f };
let s = 0;
for (let r = 0; r < __R__ * 3; r++) { s += o.m(r); s += p.m(r, 1); if (r === 2) p.m = f.bind({ k: 1000 }); }
console.log(s);` },
  { id: "U8e-B07 a class instance's method through any (a view)",
    stats: { "arg-vecs": 3, "ic-hits": 0 },
    src: `class C { k = 3; add(x: number, y: number): number { return this.k + x + y; } }
const v: any = new C();
let s = 0;
for (let r = 0; r < __R__ * 3; r++) { const x: number = v.add(r, 1); s += x; }
console.log(s);` },
  { id: "U8e-B08 builtin methods on strings, arrays and Object.prototype at warm sites",
    src: `const vals: any[] = ["abc", [1, 2, 3], { a: 1 }];
const out: any[] = [];
for (let r = 0; r < __R__ * 2; r++) for (const v of vals) {
  if (typeof v === "string") out.push(v.charAt(r % 3), v.indexOf("c"));
  else if (Array.isArray(v)) out.push(v.indexOf(2), v.join("-"));
  else out.push(v.hasOwnProperty("a"), v.toString(), v.propertyIsEnumerable("a"));
}
console.log(out.join(" "));` },
  { id: "U8e-B09 null and undefined receivers and ?. at a warm site",
    src: `const xs: any[] = [{ f(x: number): number { return x; } }, null, { f(x: number): number { return -x; } }, undefined];
const out: any[] = [];
for (let r = 0; r < __R__ * 2; r++) for (const o of xs) {
  try { out.push(o.f(r)); } catch (e: any) { out.push(e.constructor.name + ": " + e.message); }
  out.push(String(o?.f(r)));
}
console.log(out.join(" | "));` },
  { id: "U8e-B10 more than four shapes at one call site",
    stats: { "arg-vecs": 0, "ic-hits": 8 },
    src: `const xs: any[] = [
  { k: 1, m(a: number): number { return a + 1; } },
  { m(a: number): number { return a + 2; }, k: 2 },
  { a: 0, k: 3, m(a: number): number { return a + 3; } },
  { b: 0, k: 4, m(a: number): number { return a + 4; } },
  { c: 0, k: 5, m(a: number): number { return a + 5; } },
  { d: 0, k: 6, m(a: number): number { return a + 6; } },
];
let s = 0;
for (let r = 0; r < __R__ * 2; r++) for (const o of xs) { const v: number = o.m(r); s += v; }
console.log(s);` },
  { id: "U8e-B11 a method replaced mid-loop, then a prototype method replaced", js: true,
    src: `function P() { this.k = 1; }
P.prototype.g = function () { return "proto-g"; };
function Q() { this.f = function () { return "f1"; }; }
const o = new Q();
const p = new P();
const out = [];
for (let r = 0; r < __R__ * 4; r++) {
  if (r === 3) o.f = function () { return "f2"; };
  if (r === 5) P.prototype.g = function () { return "proto-g2"; };
  out.push(o.f(), p.g());
}
console.log(out.join(" "));` },
  { id: "U8e-B12 a method moved from the object to its prototype and back", js: true,
    src: `function P() { this.f = function () { return "own"; }; }
P.prototype.f = function () { return "proto"; };
const xs = [new P(), new P()];
const out = [];
for (let r = 0; r < __R__ * 4; r++) {
  if (r === 2) delete xs[0].f;
  if (r === 4) xs[0].f = function () { return "own2"; };
  if (r === 6) delete P.prototype.f;
  for (const x of xs) { try { out.push(x.f()); } catch (e) { out.push(e.message); } }
  if (r === 6) { delete xs[0].f; try { xs[0].f(); } catch (e) { out.push(e.message); } }
}
console.log(out.join(" "));` },
  { id: "U8e-B13 this is each receiver: nested calls, an arrow inside a method, a method called bare", js: true,
    src: `"use strict";
function A(k) { this.k = k; }
A.prototype.who = function () { return this.k; };
A.prototype.outer = function (o) { const inner = o.who(); return "" + this.k + inner + this.who(); };
A.prototype.later = function () { return () => this.k; };
const a = new A("a");
const b = new A("b");
b.who = function () { return "own-" + this.k; };
const out = [];
for (let r = 0; r < __R__ * 2; r++) {
  out.push(a.who(), b.who(), a.outer(b), b.outer(a), a.later()());
  const bare = a.who;
  try { out.push(bare()); } catch (e) { out.push(e.message); }
}
console.log(out.join(" "));` },
  { id: "U8e-B14 a throwing callee leaves this balanced for the calls after it", js: true,
    src: `function O(k) { this.k = k; }
O.prototype.boom = function (x) { if (x % 2) throw new Error("boom " + x + " " + this.k); return this.k; };
O.prototype.who = function () { return this.k; };
O.prototype.call = function (o, x) { try { return o.boom(x); } catch (e) { return e.message + "/" + this.k; } };
const o = new O("o");
const p = new O("p");
const out = [];
for (let r = 0; r < __R__ * 3; r++) { out.push(p.call(o, r), o.who(), p.call(o, r + 1), p.who()); }
console.log(out.join(" "));` },
  { id: "U8e-B15 recursion through a method", js: true,
    stats: { "arg-vecs": 0 },
    src: `function O() {}
O.prototype.fib = function (n) { return n < 2 ? n : this.fib(n - 1) + this.fib(n - 2); };
O.prototype.depth = function (n) { return n === 0 ? this : this.depth(n - 1); };
const o = new O();
let s = 0;
for (let r = 0; r < __R__; r++) s += o.fib(15 + r);
console.log(s, o.depth(200) === o);` },
  { id: "U8e-B16 a receiver gone to dictionary mode, and a frozen one", js: true,
    stats: { "arg-vecs": 4 },
    src: `function O() { this.a = 1; this.k = 2; }
O.prototype.f = function (x) { return this.k + x; };
const o = new O();
const out = [];
for (let r = 0; r < __R__ * 4; r++) {
  if (r === 2) delete o.a;
  if (r === 4) Object.freeze(o);
  out.push(o.f(r));
}
console.log(out.join(" "));` },
  { id: "U8e-B17 arguments that throw before the call, and an argument that replaces the method", js: true,
    src: `function O() { this.calls = 0; }
O.prototype.f = function (a, b) { this.calls++; return a + b; };
const o = new O();
function bad(r) { if (r % 2) throw new Error("arg " + r); return r; }
function swap(x, r) { if (r === 4) x.f = function (a, b) { return a * b; }; return r; }
const out = [];
for (let r = 0; r < __R__ * 3; r++) { try { out.push(o.f(1, bad(r))); } catch (e) { out.push(e.message); } out.push(o.f(10, swap(o, r))); }
console.log(out.join(" "), o.calls);` },
  { id: "U8e-B18 a typed method's arguments through any, of every kind",
    src: `const lib: any = { join(a: string, b: number): string { return a + ":" + b; }, pick(x: any, y: any): any { return x ?? y; } };
const out: string[] = [];
for (let r = 0; r < __R__ * 2; r++) { const j: string = lib.join("r" + r, r * 1.5); out.push(j); out.push(String(lib.pick(null, r))); out.push(String(lib.pick(undefined, "u"))); }
console.log(out.join(" "));` },
  { id: "U8e-B19 an argument that replaces the method is too late for that call",
    src: `const o: any = { f(a: number, b: number): number { return a + b; } };
function swap(x: any, r: number): number { if (r === 4) x.f = (a: number, b: number): number => a * b; return r; }
const out: number[] = [];
for (let r = 0; r < __R__ * 4; r++) { const v: number = o.f(10, swap(o, r)); out.push(v); }
console.log(out.join(" "));` },
  { id: "U8e-B20 a getter runs once, before the arguments, and one that throws runs none of them",
    src: `const log: string[] = [];
let n = 0;
const g: any = { get f(): any { n++; log.push("get" + n); return (a: number, b: number): number => a + b; } };
const t: any = { get f(): any { throw new Error("getter"); } };
function arg(name: string, v: number): number { log.push(name); return v; }
for (let r = 0; r < __R__ * 2; r++) {
  const v: number = g.f(arg("a", 1), arg("b", r));
  log.push(String(v));
  try { t.f(arg("never", 1)); } catch (e) { log.push((e as Error).message); }
}
console.log(log.join(" "), n);` },
  { id: "U8e-B21 five arguments and a then look the member up before their arguments",
    src: `const out: string[] = [];
for (let r = 0; r < __R__ * 2; r++) {
  const w: any = { f(a: any, b: any, c: any, d: any, e: any): string { return "old" + a + b + c + d + e; } };
  const z: any = { then(a: any): string { return "old" + a; } };
  const one = (a: any): string => "new" + a;
  function sw(): number { w.f = one; return r; }
  function sz(): number { z.then = one; return r; }
  const a: string = w.f(1, 2, 3, 4, sw());
  const b: string = z.then(sz());
  const d: string = w.f(r);
  out.push(a, b, d);
}
console.log(out.join(" "));` },
  { id: "U8e-B22 a method an argument adds, deletes or repairs is the one before it",
    src: `const out: string[] = [];
function attempt(f: () => string): void { try { out.push(f()); } catch (e) { out.push((e as Error).message); } }
for (let r = 0; r < __R__ * 2; r++) {
  const ab: any = { k: r };
  const ds: any = { f(a: any): string { return "old" + a; } };
  const nl: any = { f: 3 };
  attempt(() => { const v: string = ab.m((() => { ab.m = (a: any): string => "added" + a; return r; })()); return v; });
  attempt(() => { const v: string = ab.m(r); return v; });
  attempt(() => { const v: string = ds.f((() => { delete ds.f; return r; })()); return v; });
  attempt(() => { const v: string = nl.f((() => { out.push("arg"); nl.f = (a: any): string => "fixed" + a; return r; })()); return v; });
  attempt(() => { const v: string = nl.f(r); return v; });
}
console.log(out.join(" | "));` },
  { id: "U8e-B23 a nullish receiver throws before its arguments, at a warm site too",
    src: `const o: any = { f(a: any): string { return "f" + a; } };
const out: string[] = [];
function arg(v: number): number { out.push("arg" + v); return v; }
function at(x: any, v: number): void { try { const s: string = x.f(arg(v)); out.push(s); } catch (e) { out.push((e as Error).message); } }
for (let r = 0; r < __R__ * 2; r++) { at(o, r); at(undefined, r); at(o, r); at(null, r); at(3, r); }
console.log(out.join(" | "));` },
  { id: "U8e-B24 number parameters take every number through a direct entry",
    src: `const lib: any = { neg(a: number, b: number): number { return -a + b; } };
const out: string[] = [];
for (let r = 0; r < __R__ * 2; r++) { const v: number = lib.neg(r + 0.5, -0); out.push(String(v)); const w: number = lib.neg(NaN, 1); out.push(String(w)); const z: number = lib.neg(0, -0); out.push(String(Object.is(z, -0))); }
console.log(out.join(" "));` },
  { id: "U8e-B25 on an island receiver, spread and plain calls read the method before their arguments", js: true, dynamic: true,
    src: `"use strict";
/** @returns {*} */
function mk() { return JSON.parse('{"v":7}'); }
/** @returns {*} */
function nul() { return JSON.parse("null"); }
/** @param {*} x */
function swap(x) { x.m = function (...a) { return "new:" + a.join(","); }; return [1, 2]; }
/** @param {*} x */
function swap1(x) { x.p = (a, b) => a * b; return 7; }
function arg() { console.log("argument ran"); return [1]; }
for (let r = 0; r < __R__ * 2; r++) {
  const o = mk();
  o.m = function (...a) { return "old:" + a.join(","); };
  o.p = (a, b) => a + b;
  console.log(String(o.m(0, ...swap(o))), String(o.m(0, ...swap(o))));
  console.log(String(o.p(5, swap1(o))), String(o.p(5, swap1(o))));
  const n = nul();
  try { n.m(...arg()); } catch (e) { console.log(e.name + ": " + e.message); }
  try { n.m(arg()); } catch (e) { console.log(e.name + ": " + e.message); }
}` },
  { id: "U8e-B26 a function's own method that an argument replaces, and one that is missing",
    src: `const f: any = (a: any): string => "f" + a;
f.m = (a: any): string => "old" + a;
const out: string[] = [];
for (let r = 0; r < __R__ * 2; r++) {
  const v: string = f.m((() => { f.m = (a: any): string => "new" + r + a; return r; })());
  out.push(v);
  try { const w: string = f.none(r); out.push(w); } catch (e) { out.push((e as Error).message); }
}
console.log(out.join(" | "));` },
  { id: "U8e-B27 a dynamically held Map's methods, and its own, replaced by an argument", js: true,
    src: `const out = [];
function P(i) { this.m = i; }
for (let r = 0; r < __R__ * 2; r++) {
  const q = new P(new Map());
  q.m.set("a", r); q.m.set("b", r * 2);
  q.m.own = function (x) { return x + 1; };
  out.push(q.m.own(5), q.m.own(((x) => { x.own = function () { return 9; }; return r; })(q.m)), q.m.own(r));
  out.push(q.m.get("a"), q.m.has("z"), q.m.get("b"), q.m.delete("a"), q.m.has("a"));
  q.m.get = function () { return "old"; };
  out.push(q.m.get(((x) => { x.get = function () { return "new"; }; return r; })(q.m)), q.m.get(r));
}
console.log(out.join(" "));` },
  { id: "U8e-B28 a dynamically held RegExp's and URL's methods",
    src: `const re: any = /a(b)?/;
const u: any = new URL("http://x.y/z?q=1");
const out: string[] = [];
for (let r = 0; r < __R__ * 2; r++) {
  const t: any = re.test("ab"); const s: any = re.toString(); const us: any = u.toString(); const j: any = u.toJSON();
  out.push(String(t), String(s), String(us), String(j));
  try { const x: any = re.nope(1); out.push(String(x)); } catch (e) { out.push((e as Error).message); }
}
console.log(out.join(" "));` },
  { id: "U8e-B29 a getter on a function runs before the arguments, through a JavaScript method call", js: true,
    src: `function arg(n) { console.log("arg"); return n; }
function go(o) { return o.m(arg(1)); }
function many(o) { return o.m(1, 2, 3, 4, arg(5)); }
const f = function () { return 0; };
Object.defineProperty(f, "m", { configurable: true, get() { console.log("get"); return function (a) { return a + 1; }; } });
const p = { m: function (a) { return a + 10; } };
for (let r = 0; r < __R__ * 2; r++) { console.log(go(f), go(p), go(f), many(f)); }` },
], { shapeCheck: true });

// A typed parameter refuses another kind of argument by its path (Node has
// no such check, so this row states the expected text): the direct entry
// must unbox only numbers in place, and report what the vector thunk does.
test("U8e-C01 a direct call reports a wrong argument kind by its position", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-u8e-"));
  try {
    const entry = join(dir, "main.ts");
    writeFileSync(entry, `const lib: any = { neg(a: number, b: number): number { return -a + b; } };
for (let r = 0; r < 2; r++) { const v: number = lib.neg(1, 2); console.log(v); }
const bad: any = "x";
const w: number = lib.neg(1, bad);
console.log(w);
`);
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    if (!res.ok) throw new Error(res.diagnostics.map((d) => d.message).join(" | "));
    const run = await runWasmToTrap(res.binaryPath!);
    expect(String(run.stdout)).toBe("1\n1\n");
    expect(String(run.stderr)).toBe("tsinter: unsupported: expected number at $[1], got string [SC1100]\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 600_000);
