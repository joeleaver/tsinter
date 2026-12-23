/* GH #945: JSON.stringify over an any value listed an object's values with
 * its keys, so what a toJSON or a getter changed in a parent was missed (a
 * getter that deleted a later member trapped), and it ran the built-in
 * toJSON of a URL or Buffer that a toJSON had returned.
 *
 * Every row of ROWS equals Node (spawned at test time) on the wasm and
 * wasm-native lanes. The last test pins an answer that differs from Node
 * (GH #71, still open). */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh945-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
}

const ROWS: Row[] = [
  {
    id: "GH945-01 what a toJSON changes in its parents: values, deletions, kinds, arrays, cycles, throws, nested calls",
    src: `function f(label: string, v: any, sp?: number): void {
  try { const s: any = sp === 2 ? JSON.stringify(v, null, 2) : JSON.stringify(v); console.log(label, s); }
  catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); }
}
const T = (fn: any): any => ({ toJSON: fn });
{ const p: any = {}; p.a = T((): any => { p.b = 2; p.c = "new"; return 1; }); p.b = 1; p.c = "old"; p.d = 0; f("set", p); f("set again", p); }
{ const q: any = {}; q.a = T((): any => { delete q.b; q.z = 1; return 1; }); q.b = 1; q.c = 3; f("del add", q); f("del add 2", q); }
{ const q: any = {}; q.a = T((): any => { delete q.b; q.b = 5; return 1; }); q.b = 1; q.c = 3; f("del readd", q); f("order after", q); }
{ const q: any = { a: 0, b: 1, c: 2 }; q.a = T((): any => { q.b = undefined; return 1; }); f("to undef", q); }
{ const q: any = { a: 0, b: undefined, c: 2 }; q.a = T((): any => { q.b = "x"; return 1; }); f("from undef", q); }
{ const q: any = { a: 0, b: 1, c: 2 }; q.a = T((): any => { q.b = (): number => 1; q.c = Symbol("s"); return 1; }); f("to fn sym", q); }
{ const q: any = { a: 0, b: (): number => 1, c: Symbol("t") }; q.a = T((): any => { q.b = 1; q.c = 2; return undefined; }); f("from fn sym", q); }
{ const q: any = { a: 0, b: { x: 1 } }; q.a = T((): any => { q.b = [1, 2, 3]; return 1; }); f("obj to arr", q); }
{ const q: any = { a: 0, b: [1, 2, 3] }; q.a = T((): any => { q.b.length = 1; return 1; }); f("arr shorter", q); }
{ const q: any = { a: 0, b: [1] }; q.a = T((): any => { q.b.push(2, 3); return 1; }); f("arr longer", q); }
{ const r: any[] = [0, 1, 2]; r[0] = T((): any => { r.push(9); r[1] = 7; return 1; }); f("self arr push", r); }
{ const r: any[] = [0, 1, 2]; r[0] = T((): any => { r.length = 1; return 1; }); f("self arr short", r); }
{ const r: any[] = [0, 1, 2]; r[0] = T((): any => { r.shift(); return 1; }); f("self arr shift", r); }
{ const g: any = { x: { y: { t: 0, u: 1 }, v: 2 }, w: 3 }; g.x.y.t = T((): any => { g.x.v = 22; g.w = 33; delete g.x.y.u; return 0; }); f("nested parents", g); f("nested ind", g, 2); }
{ const g: any = { x: { t: 0 }, w: [1, 2], z: { k: 1 } }; g.x.t = T((): any => { g.w = { n: 1 }; g.z = null; return 0; }); f("nested replace", g, 2); }
{ const g: any = { a: 0, b: 0, c: 0 }; g.a = T((): any => { g.b = T((k: string): any => { g.c = "from " + k; return "b!"; }); return "a!"; }); f("chain", g); }
{ const g: any = { a: 0, b: 1 }; g.a = T((): any => { g.b = { toJSON: (k: any): any => typeof k + ":" + k }; return 1; }); f("key arg live", g); }
{ const g: any = {}; g[2] = 0; g[1] = 0; g.s = 0; g[1] = T((): any => { g[2] = "two"; g.s = "ess"; g[0] = "zero"; return 1; }); f("index keys", g); }
{ const g: any = {}; const k: any = "ke" + "y"; g.a = T((): any => { g[k] = 2; return 1; }); g[k] = 1; f("var key", g); }
{ const g: any = { a: 0, b: 1 }; g.a = T((): any => { g.b = g; return 1; }); f("circular made", g); }
{ const g: any = { a: 0, b: { c: 1 } }; g.a = T((): any => { g.b.c = g.b; return 1; }); f("circular made 2", g); }
{ const g: any = { a: 0, b: { c: 1 } }; g.b.c = g; g.a = T((): any => { g.b.c = 5; return 1; }); f("circular broken", g); f("after circ", { a: 1 }); }
{ const g: any = { a: 0, b: 1 }; g.a = T((): any => { g.b = 2; throw new Error("boom"); }); f("throw", g); f("after throw", { a: 1, b: g.b }); }
{ const g: any = { a: 0, b: 1 }; g.a = T((): any => { g.b = T((): any => { throw new TypeError("two"); }); return 1; }); f("throw live", g); }
{ const g: any = { a: 0, b: 1, c: 2 }; g.a = T((): any => { g.b = JSON.stringify(g.c); g.c = JSON.stringify({ q: T((): any => 4) } as any); return 1; }); f("reentrant", g); }
{ const g: any = { a: 0 }; for (let i = 0; i < 40; i++) g["k" + i] = i; g.a = T((): any => { for (let i = 0; i < 40; i += 3) delete g["k" + i]; g.k7 = "seven"; return 1; }); f("many", g); }
{ const g: any = JSON.parse('{"a":1,"b":{"c":2},"d":[1,2]}'); g.a = T((): any => { g.b.c = 3; g.d[0] = 9; g.d = "gone"; return 1; }); f("parsed", g); }
{ const g: any = { a: T((): any => T((): any => 5)), b: T((): any => ({ x: T((k: any): any => k) })), c: [T((k: any): any => T((): any => k))] }; f("own toJSON of result", g); }
{ const g: any = { b: 1 }; const h: any = { v: "v" }; h.toJSON = (k: any): any => h.v + k; g.a = h; g.c = [h, h]; f("this", g); f("root", h); }
{ const g: any = { a: 0, b: 1 }; g.a = { z: 1 }; g.a.toJSON = (): any => { g.b = 8; return g.a; }; f("returns this", g); }
{ const e: any = {}; f("empty", e); f("empty nest", { a: {}, b: [], c: { d: {} } }, 2); f("empty key", { "": T((k: any): any => "[" + k + "]") }); }
{ const g: any = { a: 0, b: 1 }; g.a = T((): any => { Object.assign(g, { b: 3, c: 4 }); return 1; }); f("assign", g); }
{ const inner: any = { t: 0, u: 1 }; const g: any = { a: inner, b: inner, c: 1 }; let n = 0; inner.t = T((): any => { inner.u = ++n; g.c = n * 10; return n; }); f("shared", g); }
{ const u: unknown = { a: T((): any => 1), b: 2 }; f("unknown", u); }`,
  },
  {
    id: "GH945-02 a URL a toJSON returned lists its own keys; one held as a member answers its href",
    src: `function f(label: string, v: any, sp?: number): void {
  try { const s: any = sp === 2 ? JSON.stringify(v, null, 2) : JSON.stringify(v); console.log(label, s); }
  catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); }
}
const T = (fn: any): any => ({ toJSON: fn });
f("url ret", { a: T((): any => new URL("http://x.y/z")), b: 1 });
f("url ret arr", [T((): any => new URL("http://x.y/z")), 1]);
f("url ret root", T((): any => new URL("http://x.y/z")));
f("url plain", { a: new URL("http://x.y/z"), b: [new URL("http://q.y/") as any] });
f("url root", new URL("http://x.y/r"));
f("url nested in ret", T((): any => ({ u: new URL("http://x.y/n"), l: [new URL("http://x.y/m") as any] })));
f("url ind", { a: T((): any => new URL("http://x.y/z")), b: new URL("http://x.y/z") }, 2);
{ const u: any = new URL("http://x.y/z"); f("url same", [u, T((): any => u), u, { a: T((): any => u), b: u }]); }
{ const g: any = { a: 0, b: 1 }; g.a = T((): any => { g.b = new URL("http://live.y/"); return 1; }); f("url live", g); }`,
  },
  {
    id: "GH945-03 a Buffer a toJSON returned lists its indices; one held as a member answers its own toJSON",
    src: `function f(label: string, v: any, sp?: number): void {
  try { const s: any = sp === 2 ? JSON.stringify(v, null, 2) : JSON.stringify(v); console.log(label, s); }
  catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); }
}
const T = (fn: any): any => ({ toJSON: fn });
f("buf ret", { a: T((): any => Buffer.from("hi")), b: 1 });
f("buf ret arr", [T((): any => Buffer.from("hi")), 1]);
f("buf ret root", T((): any => Buffer.from("hi")));
f("buf plain", { a: Buffer.from("hi"), b: [Buffer.from("yo")] });
f("buf root", Buffer.from("hi"));
f("buf empty", { a: T((): any => Buffer.from("")), b: Buffer.from("") });
f("buf in ret", T((): any => ({ u: Buffer.from("a"), l: [Buffer.from("b")] })));
f("buf ind", { a: T((): any => Buffer.from("hi")), b: Buffer.from("hi") }, 2);
f("u8 ret", { a: T((): any => new Uint8Array([1, 2])), b: new Uint8Array([3]) });
{ const u: any = Buffer.from("z"); f("buf same", [u, T((): any => u), u, { a: T((): any => u), b: u }]); }
{ const g: any = { a: 0, b: 1 }; g.a = T((): any => { g.b = Buffer.from("L"); return 1; }); f("buf live", g); }`,
  },
  {
    id: "GH945-04 getters run at their member's turn, and what they change is seen",
    src: `function f(label: string, v: any, sp?: number): void {
  try { const s: any = sp === 2 ? JSON.stringify(v, null, 2) : JSON.stringify(v); console.log(label, s); }
  catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); }
}
const T = (fn: any): any => ({ toJSON: fn });
const G = (o: any, k: any, fn: any): void => { Object.defineProperty(o, k, { get: fn, enumerable: true, configurable: true }); };
const log: string[] = [];
{ const g: any = { a: 1 }; G(g, "b", (): any => { log.push("b"); g.c = "by getter"; g.a = "late"; return 2; }); g.c = 3; f("getter sets", g); f("getter sets 2", g); }
{ const g: any = { a: 0 }; G(g, "b", (): any => { log.push("b2"); return 2; }); g.c = 3; g.a = T((): any => { log.push("a2"); return 1; }); f("order", g); console.log(log.join()); }
{ const g: any = { a: 0 }; G(g, "b", (): any => g.c + 1); g.c = 3; g.a = T((): any => { g.c = 30; return 1; }); f("getter live", g); }
{ const g: any = { a: 0 }; G(g, "b", (): any => { throw new Error("gb"); }); g.c = 3; g.a = T((): any => { log.push("ran"); return 1; }); f("getter throws", g); console.log(log[log.length - 1]); f("after", { z: 1 }); }
{ const g: any = { a: { q: 1 } }; G(g, "b", (): any => { const i: any = { in: 1 }; G(i, "x", (): any => 2); return JSON.stringify(i); }); g.c = 3; f("getter reenters", g, 2); }
{ const g: any = { a: 0, b: 1, c: 2 }; g.a = T((): any => { G(g, "b", (): any => "acc"); return 1; }); f("becomes getter", g); }
{ const g: any = { a: 0, b: 1, c: 2 }; g.a = T((): any => { Object.defineProperty(g, "b", { value: "hid", enumerable: false, configurable: true }); return 1; }); f("becomes hidden", g); f("hidden after", g); }
{ const g: any = {}; G(g, "a", (): any => { delete g.b; return 1; }); g.b = 1; g.c = 2; f("getter deletes", g); }
{ const g: any = {}; G(g, "a", (): any => undefined); g.b = 1; G(g, "c", (): any => (): number => 1); f("getter undef", g); }
{ const g: any = {}; G(g, "a", (): any => T((k: any): any => { g.b = "tj " + k; return "a"; })); g.b = 1; f("getter gives toJSON", g); }
{ const pr: any = { b: "proto b" }; const g: any = Object.create(pr); g.a = T((): any => { delete g.b; return 1; }); g.b = "own"; g.c = 1; f("falls to proto", g); }
{ const pr: any = {}; G(pr, "b", (): any => "pg"); const g: any = Object.create(pr); g.a = T((): any => { delete g.b; return 1; }); Object.defineProperty(g, "b", { value: 1, enumerable: true, configurable: true }); g.c = 1; f("falls to proto getter", g); }
{ const pr: any = {}; pr.toJSON = (k: any): any => "P" + k; const g: any = Object.create(pr); g.v = 7; f("proto toJSON", { a: g, l: [g] }); f("proto root", g); }
{ const g: any = Object.create(null); g.a = T((): any => { g.b = 2; return 1; }); g.b = 1; f("null proto", g); }
{ const g: any = { a: 0, b: 1 }; Object.defineProperty(g, "h", { value: 1, enumerable: false, configurable: true, writable: true }); g.a = T((): any => { g.b = 4; return 1; }); f("hidden key", g); }
{ const g: any = Object.freeze({ a: T((): any => 1), b: 2 }); f("frozen", g); }
{ const g: any = { me: 1 }; G(g, "self", (): any => g); f("getter circular", g); }
{ let n = 0; const mk = (): any => { n++; const o: any = {}; G(o, "next", (): any => n < 5 ? mk() : n); return o; }; f("getter depth", mk()); }
{ const arr: any = [1, 2, 3]; const g: any = {}; G(g, "l", (): any => { arr.length = 1; return arr; }); g.m = arr; f("getter arr", g); }
{ const g: any = { a: 0, b: 1 }; g.a = T((): any => { G(g, "b", (): any => { throw new Error("late getter"); }); return 1; }); f("late getter throws", g); f("after late", { z: 1 }); }
{ const g: any = { a: 1 }; const r: any[] = []; G(g, "b", (): any => { r.push(JSON.stringify({ n: r.length } as any)); return r; }); f("getter counts", [g, g]); }
{ const pr: any = {}; G(pr, "toJSON", (): any => { const s = JSON.stringify({ inner: 1 } as any); return (k: any): any => k + s; }); const g: any = Object.create(pr); g.v = 7; f("proto getter toJSON", { a: g, z: 1 }); f("proto getter toJSON arr", [g, 1]); }`,
  },
  {
    id: "GH945-05 a getter named toJSON, own, throwing, reentrant, and on a toJSON's result",
    src: `function f(label: string, v: any, sp?: number): void {
  try { const s: any = sp === 2 ? JSON.stringify(v, null, 2) : JSON.stringify(v); console.log(label, s); }
  catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); }
}
const T = (fn: any): any => ({ toJSON: fn });
const G = (o: any, k: any, fn: any): void => { Object.defineProperty(o, k, { get: fn, enumerable: true, configurable: true }); };
{ const g: any = { v: 1 }; G(g, "toJSON", (): any => (k: any): any => "own" + k); f("own getter", g); f("own getter in", { a: g, l: [g, g] }); f("ret getter", { a: T((): any => 1), b: g }); }
{ const g: any = { v: 1 }; G(g, "toJSON", (): any => 5); f("getter not fn", g); f("getter not fn in", { a: g, l: [g] }, 2); }
{ const g: any = { v: 1 }; G(g, "toJSON", (): any => { throw new Error("tj get"); }); f("getter toJSON throws", { q: 1, a: g }); f("root throws", g); f("arr throws", [1, g]); f("after", [1]); }
{ const g: any = { v: 1 }; let n = 0; G(g, "toJSON", (): any => { n++; JSON.stringify({ k: [1] } as any); return undefined; }); f("getter counts", { a: g, b: [g] }); console.log(n); }
{ const g: any = { v: 1 }; let n = 0; G(g, "toJSON", (): any => { n++; return (): any => 1; }); f("result with getter toJSON", { a: T((): any => g), l: [T((): any => g)] }); console.log(n); }
{ const p: any = {}; G(p, "a", (): any => { p.b = 2; return 1; }); p.b = 1; p.c = [1, { get d(): any { return "gd"; } }]; f("getter literal", p, 2); }
{ const p: any = {}; for (let i = 0; i < 6; i++) G(p, "g" + i, (): any => { if (i < 5) G(p, "g" + (i + 1), (): any => "re" + i); return i; }); f("getters replace", p); }
{ const p: any = {}; G(p, "a", (): any => { throw new Error("x"); }); const q: any = { in: p, z: 1 }; for (let i = 0; i < 3; i++) f("repeat throw " + i, q); f("ok", { z: [1, { y: 2 }] }); }`,
  },
  {
    id: "GH945-06 class instances as parents and results",
    src: `function f(label: string, v: any, sp?: number): void {
  try { const s: any = sp === 2 ? JSON.stringify(v, null, 2) : JSON.stringify(v); console.log(label, s); }
  catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); }
}
const T = (fn: any): any => ({ toJSON: fn });
class C { x = 1; y: any = 2; toJSON(): any { return { cls: this.x }; } }
class D extends C { w = 3; }
class P { a: any = 0; b = 1; c = "c"; }
f("class ret", { a: T((): any => new C()), b: new C(), c: new D(), d: T((): any => new D()) });
f("class arr", [new C(), T((): any => new C()), new P()]);
f("class root", new C());
{ const p = new P(); p.a = T((): any => { p.b = 9; p.c = "cc"; return 1; }); const g: any = { p, z: 1 }; f("class parent", g); }
{ const p: any = new P(); p.a = T((): any => { p.b = 9; p.c = "cc"; return 1; }); f("class any parent", p); }
{ const p = new P(); const g: any = { t: 0, p }; g.t = T((): any => { p.b = 77; return 1; }); f("class sibling", g); }
f("regex", { r: /x/g, t: T((): any => /y/) });
f("promise", { r: Promise.resolve(1), t: T((): any => Promise.resolve(1)) });
f("nested fn", { r: T((): any => [undefined, (): number => 1, Symbol("x"), null, NaN, -0, Infinity]) });`,
  },
  {
    id: "GH945-07 a typed record's any members",
    src: `const T = (fn: any): any => ({ toJSON: fn });
interface R { n: number; [k: string]: unknown }
const mk = (): R => ({ n: 1 });
{ const r = mk(); r.a = T((): any => { r.b = 2; r.n = 7; r.z = 1; return 1; }); r.b = 1; r.c = 3; console.log("rec set", JSON.stringify(r)); }
{ const r = mk(); r.a = T((): any => { r.b = undefined; return 1; }); r.b = 1; r.c = 3; console.log("rec undef", JSON.stringify(r)); }
{ const r = mk(); r.a = T((): any => new URL("http://x.y/")); const ub: any = new URL("http://x.y/"); r.b = ub; console.log("rec url", JSON.stringify(r)); }
{ const r = mk(); r.a = T((): any => Buffer.from("hi")); const bb: any = Buffer.from("hi"); r.b = bb; console.log("rec buf", JSON.stringify(r)); }`,
  },
  {
    id: "GH945-08 an any record's members",
    src: `const T = (fn: any): any => ({ toJSON: fn });
{ const r: Record<string, any> = {}; r.a = T((): any => { r.b = 2; r.z = 1; return 1; }); r.b = 1; r.c = 3; console.log("rec set", JSON.stringify(r)); }
{ const r: { n: number; [k: string]: any } = { n: 1 }; r.a = T((): any => { r.n = 5; r.b = 6; return 1; }); r.b = 1; console.log("rec decl", JSON.stringify(r)); console.log("rec decl2", JSON.stringify(r, null, 2)); }
{ const r: Record<string, any> = { x: 1 }; const o: any = { r, t: 0 }; o.t = T((): any => { r.x = 2; return 0; }); console.log("rec in any", JSON.stringify(o)); }
{ const r: Record<string, any> = { }; r.a = T((): any => { r.b = [1]; return 1; }); r.b = { q: 1 }; const l: any[] = [r, r]; console.log("rec in arr", JSON.stringify(l)); }
{ const r: Record<string, any> = {}; r.a = T((): any => { r.b = undefined; return 1; }); r.b = 1; r.c = 3; console.log("rec undef", JSON.stringify(r)); }`,
  },
  {
    id: "GH945-09 an error's own members",
    src: `function f(label: string, v: any): void { try { const s: any = JSON.stringify(v); console.log(label, s); } catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); } }
const T = (fn: any): any => ({ toJSON: fn });
class E1 extends Error { extra: any = 1; constructor(m: string) { super(m); this.name = "E1"; } }
{ const e = new E1("m"); const o: any = { t: 0 }; o.e = e; o.t = T((): any => { e.extra = 5; return 1; }); f("err sibling", o); }
{ const e = new E1("m"); e.extra = T((): any => { e.message = "zz"; return 1; }); f("err own", e); const w: any = {}; w.e = e; f("err in", w); }
{ const e: any = new Error("plain"); e.code = "X"; e.t = T((): any => { e.after = "changed"; e.code2 = 1; return 1; }); e.after = "orig"; f("plain err", e); }
{ const e: any = new TypeError("plain"); e.name = "Nm"; e.t = T((): any => { e.name = "Nm2"; e.z = 9; return 1; }); e.z = 1; f("err name", { e, k: 1 }); }
f("err ret", { a: T((): any => new Error("q")) });`,
  },
  {
    id: "GH945-11 a typed record's later key deleted, set, added again: a toJSON, a getter",
    src: `function f(label: string, fn: () => any): void { try { const s: any = fn(); console.log(label, s); } catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); } }
const T = (fn: any): any => ({ toJSON: fn });
const G = (o: any, k: string, fn: any): void => { Object.defineProperty(o, k, { enumerable: true, configurable: true, get: fn }); };
{ const r: Record<string, unknown> = {}; r.a = T((): any => { delete r.b; return 1; }); r.b = 1; r.c = 2; f("del", () => JSON.stringify(r)); f("del2", () => JSON.stringify(r, null, 2)); }
{ const r: Record<string, unknown> = {}; r.a = T((): any => { r.b = 5; r.z = 1; return 1; }); r.b = 1; r.c = 2; f("set", () => JSON.stringify(r)); }
{ const r: Record<string, unknown> = {}; r.a = T((): any => { delete r.b; r.b = 9; return 1; }); r.b = 1; r.c = 2; f("readd", () => JSON.stringify(r)); f("keys", () => Object.keys(r).join()); }
{ const r: Record<string, unknown> = {}; r.a = T((): any => { for (const k of Object.keys(r)) delete r[k]; return 1; }); r.b = 1; r.c = 2; f("del all", () => JSON.stringify(r)); f("again", () => JSON.stringify(r)); }
{ const r: Record<string, unknown> = {}; const h: any = {}; G(h, "g", (): any => { delete r.b; r.c = 8; return 1; }); r.a = h; r.b = 1; r.c = 2; r.d = 3; f("getter", () => JSON.stringify(r)); }
{ const r: Record<string, unknown[]> = {}; r.a = [T((): any => { delete r.b; return 1; })]; r.b = [1]; r.c = [2]; f("arrays", () => JSON.stringify(r)); }
{ const r: Record<string, Record<string, unknown>> = {}; const i: Record<string, unknown> = {}; r.a = i; r.b = { q: 1 }; r.c = { w: 2 }; i.x = T((): any => { delete r.b; delete i.y; return 1; }); i.y = 2; i.z = 3; f("nested", () => JSON.stringify(r)); }`,
  },
  {
    id: "GH945-12 the same beside named and optional fields, in creation order",
    src: `function f(label: string, fn: () => any): void { try { const s: any = fn(); console.log(label, s); } catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); } }
const T = (fn: any): any => ({ toJSON: fn });
const G = (o: any, k: string, fn: any): void => { Object.defineProperty(o, k, { enumerable: true, configurable: true, get: fn }); };
interface N { n: number; s?: string; [k: string]: unknown }
interface H { b?: number; c?: string; [k: string]: unknown }
function S(v: any): any { return JSON.stringify(v); }
{ const r: N = { n: 1 }; r.a = T((): any => { r.b = 4; r.n = 7; r.z = 1; return 1; }); r.b = 1; r.c = 2; f("named", () => JSON.stringify(r)); f("named again", () => JSON.stringify(r)); }
{ const r: N = { n: 1 }; r.a = T((): any => { r.b = undefined; r.c = [1]; return 1; }); r.b = 1; r.c = 2; f("named set", () => JSON.stringify(r)); }
{ const r: H = {}; r.a = T((): any => { delete r.b; return 1; }); r.b = 1; r.c = "z"; r.d = 4; f("H del", () => JSON.stringify(r)); f("H del view", () => S(r)); f("H keys", () => Object.keys(r).join()); }
{ const r: H = {}; r.c = "z"; r.a = T((): any => { delete r.c; delete r.b; return 1; }); r.b = 1; r.d = 4; f("H del back", () => JSON.stringify(r)); f("H keys", () => Object.keys(r).join()); }
{ const r: H = {}; r.c = "z"; r.a = T((): any => { delete r.b; r.b = 6; return 1; }); r.b = 1; r.d = 4; f("H readd", () => JSON.stringify(r)); f("H keys", () => Object.keys(r).join()); f("H readd2", () => JSON.stringify(r, null, 2)); }
{ const r: H = {}; r.c = "z"; r.a = T((): any => { r.b = 6; r.d = 5; r.e = 1; return 1; }); r.b = 1; r.d = 4; f("H set", () => JSON.stringify(r)); }
{ const r: H = {}; r.c = "z"; const h: any = {}; G(h, "g", (): any => { delete r.c; delete r.b; r.c = "w"; return 1; }); r.a = h; r.b = 1; r.d = 4; f("H getter", () => JSON.stringify(r)); }
{ const r: H = {}; r["5"] = T((): any => { delete r.b; delete r.c; return 1; }); r.c = "z"; r.a = 0; r.b = 1; r["7"] = 4; f("H ints", () => JSON.stringify(r)); }
{ const r: H = { b: 1, c: "z" }; r.a = T((): any => { delete r.b; return 1; }); r.d = 4; f("H literal", () => JSON.stringify(r)); f("H literal again", () => JSON.stringify(r)); }`,
  },
  {
    id: "GH945-13 a record of class instances, read through any",
    src: `function f(label: string, fn: () => any): void { try { const s: any = fn(); console.log(label, s); } catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); } }
const T = (fn: any): any => ({ toJSON: fn });
class K { id: number; hook: any = null; constructor(id: number) { this.id = id; } toJSON(): any { if (this.hook !== null) this.hook(); return this.id; } }
class P { id: number; m: any = 1; constructor(id: number) { this.id = id; } }
function S(v: any): any { return JSON.stringify(v); }
function S2(v: any): any { return JSON.stringify(v, null, 2); }
{ const r: Record<string, K> = {}; const k = new K(1); r.a = k; r.b = new K(2); r.c = new K(3); k.hook = (): void => { delete r.b; }; f("cls del", () => S(r)); }
{ const r: Record<string, K> = {}; const k = new K(1); r.a = k; r.b = new K(2); r.c = new K(3); k.hook = (): void => { r.b = new K(9); r.d = new K(5); }; f("cls set", () => S(r)); }
{ const r: Record<string, K> = {}; const k = new K(1); r.a = k; r.b = new K(2); r.c = new K(3); k.hook = (): void => { delete r.b; r.b = new K(8); }; f("cls readd", () => S(r)); const w: any = { r, z: 1 }; f("cls in any", () => S(w)); }
{ const r: Record<string, K[]> = {}; const k = new K(1); r.a = [k]; r.b = [new K(2)]; r.c = [new K(3)]; k.hook = (): void => { delete r.b; }; f("cls arr del", () => S(r)); }
{ const r: Record<string, { k: K }> = {}; const k = new K(1); r.a = { k }; r.b = { k: new K(2) }; r.c = { k: new K(3) }; k.hook = (): void => { delete r.b; }; f("rec cls del", () => S(r)); }
{ const r: Record<string, P> = {}; const p = new P(1); r.a = p; r.b = new P(2); r.c = new P(3); p.m = T((): any => { delete r.b; return 0; }); f("plain cls del", () => S(r)); }`,
  },
  {
    id: "GH945-14 a key added while the fields run is listed after them",
    src: `const T = (fn: any): any => ({ toJSON: fn });
interface P { i: Record<string, unknown>; [k: string]: unknown }
const i: Record<string, unknown> = {};
const p: P = { i };
p.k = 1;
i.x = T((): any => { p.late = 2; p.k = "live"; return 1; });
console.log(JSON.stringify(p));
console.log(JSON.stringify(p));`,
  },
  {
    id: "GH945-15 a plain object with descending integer keys, no getters or prototypes",
    src: `const o: any = {}; o.t = 5; o["9"] = 9; o["7"] = 7; o["3"] = { toJSON: (): any => 33 }; o["5"] = 5; o["1"] = 1; o.z = 0;
const s: any = JSON.stringify(o);
console.log(s);
const p: any = {}; p["4"] = 4; p["2"] = 2; p["1"] = { toJSON: (): any => { p["4"] = "four"; return 1; } }; p.q = 1;
const s2: any = JSON.stringify(p);
console.log(s2);`,
  },
  {
    id: "GH945-16 an error's name written through any, then changed by a toJSON",
    src: `const T = (fn: any): any => ({ toJSON: fn });
class E extends Error { t: any = 0; z = 1; }
const e = new E("m");
const v: any = e;
v.k = 1; v.name = "First"; v.after = 2;
e.t = T((): any => { v.name = "Second"; v.after = 3; return 1; });
const s: any = JSON.stringify(v);
console.log(s);`,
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

async function build(row: Row, backend: "wasm" | "wasm-native"): Promise<{ entry: string; run: () => Promise<Out> }> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return {
    entry,
    run: async () => {
      if (backend === "wasm-native") return spawned(res.binaryPath!, []);
      const r = await runWasm(res.binaryPath!);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
    },
  };
}

/** GH #71: a root whose toJSON has no JSON form still answers the text
 * "undefined", where Node answers undefined. The fix changes this pin. */
const DROPPED_ROOT: Row = {
  id: "GH945-10 a root whose toJSON answered undefined",
  src: `const t: any = { toJSON: (): any => undefined };
const helper: any = (v: any) => JSON.stringify(v);
console.log(typeof helper(t), helper(t), typeof JSON.stringify(t), JSON.stringify(t) === "undefined");`,
};

describe.for(["wasm", "wasm-native"] as const)("GH #945: JSON.stringify reads each member at its turn (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const { entry, run } = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await run()).toEqual(node);
  }, 600_000);

  test(`${DROPPED_ROOT.id}: the text, where Node has undefined`, async () => {
    const { entry, run } = await build(DROPPED_ROOT, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.stdout).toBe("undefined undefined undefined false\n");
    expect(await run()).toEqual({ stdout: "string undefined string true\n", stderr: "", exitCode: 0 });
  }, 600_000);
});
