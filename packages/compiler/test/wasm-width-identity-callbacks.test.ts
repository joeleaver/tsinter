/* GH #109 (SEMANTICS.md S125), continued from wasm-width-identity.test.ts:
 * a copy judged against writes that run at another time (callbacks the
 * runtime runs during a call, promises, generators, module order), against
 * array mutators, and GH #118's calls that hand out a fresh array. */
import { defineWidthRows, type Row } from "./width-identity-rows.js";

const ROWS: Row[] = [
  // ── the #109 re-check's repros: callbacks the runtime runs during a
  // call (emitter listeners, stream writes, promise executors ...), order in
  // the module initializer, identity through unions and closures, array
  // mutators, transient copies ───────────────────────────────────────
  {
    id: "recheck-a1-fn-earlier",
    src: `class P { n = 0 }
const p = new P();
function poke() { p.n = 5; }
const c: { n: number }[] = [p];
poke();
console.log(c[0].n);`,
    refused: "some",
  },
  {
    id: "recheck-a2-timer-before",
    src: `const r = { a: 1, b: 2 };
setTimeout(() => { r.a = 7; }, 0);
const d: Record<string, number> = r;
setTimeout(() => console.log(d["a"]), 5);`,
    refused: "some",
  },
  {
    id: "recheck-a3-promise-before",
    src: `const t: [number, number] = [1, 2];
Promise.resolve().then(() => { t[0] = 9; });
const a: number[] = t;
Promise.resolve().then(() => {}).then(() => console.log(a[0]));`,
  },
  {
    id: "recheck-a4-loop",
    src: `const t: [number, number] = [1, 2];
let a: number[] = [];
for (let i = 0; i < 2; i++) {
  if (i === 1) t[0] = 9;
  if (i === 0) a = t;
}
console.log(a[0]);`,
  },
  {
    id: "recheck-a6-earlier-stmt-write-in-init",
    src: `const r = { a: 1, b: 2 };
r.a = 3;
const d: Record<string, number> = r;
console.log(d["a"], d["b"]);`,
  },
  {
    id: "recheck-a7-generator-before",
    src: `const t: [number, number] = [1, 2];
function* g() { yield 0; t[0] = 9; }
const it = g();
it.next();
const a: number[] = t;
it.next();
console.log(a[0]);`,
  },
  {
    id: "recheck-a8-inline-gen-earlier",
    src: `const t: [number, number] = [1, 2];
const it = (function* () { yield 0; t[0] = 9; })();
it.next();
const a: number[] = t;
it.next();
console.log(a[0]);`,
  },
  {
    id: "recheck-a9-try",
    src: `const t: [number, number] = [1, 2];
let a: number[] = [];
try { a = t; throw new Error("x"); } catch { }
t[0] = 9;
console.log(a[0]);`,
  },
  {
    id: "recheck-s2-static-block",
    src: `const t: [number, number] = [1, 2];
const a: number[] = t;
class K { static { t[0] = 9; } }
console.log(a[0]);`,
  },
  {
    id: "recheck-s3-tla",
    src: `export {};
const t: [number, number] = [1, 2];
const a: number[] = t;
await null;
t[1] = 8;
console.log(a[1]);`,
  },
  {
    id: "recheck-s4-tla-timer",
    src: `export {};
const t: [number, number] = [1, 2];
const a: number[] = t;
await new Promise<void>((res) => setTimeout(res, 1));
console.log(a[0]);`,
  },
  {
    id: "recheck-s5-tla-before",
    src: `export {};
const t: [number, number] = [1, 2];
let a: number[] = [];
const pr = new Promise<void>((res) => setTimeout(res, 1));
t[0] = 4;
a = t;
await pr;
console.log(a[0]);`,
  },
  {
    id: "recheck-s6-enum-ns",
    src: `const t: [number, number] = [1, 2];
const a: number[] = t;
namespace N { t[0] = 9; }
console.log(a[0]);`,
  },
  {
    id: "recheck-s7-decl-order",
    src: `const r = { a: 1, b: 2 };
let d: Record<string, number> = {};
if (r.a > 0) d = r; else r.a = 5;
r.b = 3;
console.log(d["b"]);`,
    refused: "some",
  },
  {
    id: "recheck-b0-baseline",
    src: `class P { n = 0 }
const p = new P();
function poke() { p.n = 5; }
class Svc { show(o: { n: number }) { poke(); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-b12-recursion",
    src: `class P { n = 0 }
const p = new P();
class Svc { show(o: { n: number }, d: number): void { if (d > 0) { p.n = d; this.show({ n: 0 }, d - 1); } console.log(o.n); } }
new Svc().show(p, 2);`,
    refused: "some",
  },
  {
    id: "recheck-b13-emitter",
    src: `import { EventEmitter } from "node:events";
class P { n = 0 }
const p = new P();
const em = new EventEmitter();
em.on("x", () => { p.n = 5; });
class Svc { show(o: { n: number }) { em.emit("x"); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-b1-fnref",
    src: `class P { n = 0 }
const p = new P();
function poke() { p.n = 5; }
class Svc { show(o: { n: number }, f: () => void) { f(); console.log(o.n); } }
new Svc().show(p, poke);`,
    refused: "some",
  },
  {
    id: "recheck-b2-getter",
    src: `class P { n = 0 }
const p = new P();
class Q { get v(): number { p.n = 5; return 1; } }
const q = new Q();
class Svc { show(o: { n: number }) { const x = q.v; console.log(o.n, x); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-b5-sortcmp",
    src: `class P { n = 0 }
const p = new P();
function cmp(a: number, b: number) { p.n = 5; return a - b; }
class Svc { show(o: { n: number }) { [3, 1].sort(cmp); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-b6-foreach-ref",
    src: `class P { n = 0 }
const p = new P();
function poke(x: number) { p.n = x; }
class Svc { show(o: { n: number }) { [5].forEach(poke); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-b7-setter",
    src: `class P { n = 0 }
const p = new P();
class Q { set v(x: number) { p.n = x; } }
const q = new Q();
class Svc { show(o: { n: number }) { q.v = 5; console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-b8-stored-closure",
    src: `class P { n = 0 }
const p = new P();
const hooks: (() => void)[] = [];
hooks.push(() => { p.n = 5; });
class Svc { show(o: { n: number }) { for (const h of hooks) h(); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-b9-field-fn",
    src: `class P { n = 0 }
const p = new P();
function poke() { p.n = 5; }
class Svc { cb: () => void = poke; show(o: { n: number }) { this.cb(); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c10-sort-closure",
    src: `class P { n = 0 }
const p = new P();

class Svc { show(o: { n: number }) { [2, 1].sort((a, b) => { p.n = 5; return a - b; }); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c11-userclass-emitter",
    src: `class P { n = 0 }
const p = new P();
type L = () => void;
class Bus { ls: L[] = []; on(l: L) { this.ls.push(l); } emit() { for (const l of this.ls) l(); } }
const bus = new Bus();
bus.on(() => { p.n = 5; });
class Svc { show(o: { n: number }) { bus.emit(); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c12-str-split-map",
    src: `class P { n = 0 }
const p = new P();

class Svc { show(o: { n: number }) { "a,b".split(",").map(() => { p.n = 5; return 1; }); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c1-replace",
    src: `class P { n = 0 }
const p = new P();

class Svc { show(o: { n: number }) { const s = "ab".replace(/a/g, () => { p.n = 5; return "x"; }); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c4-mapforeach",
    src: `class P { n = 0 }
const p = new P();

class Svc { show(o: { n: number }) { new Map<string, number>([["a", 1]]).forEach(() => { p.n = 5; }); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c5-setforeach",
    src: `class P { n = 0 }
const p = new P();

class Svc { show(o: { n: number }) { new Set<number>([1]).forEach(() => { p.n = 5; }); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c6-promise-exec",
    src: `class P { n = 0 }
const p = new P();

class Svc { show(o: { n: number }) { new Promise<void>((res) => { p.n = 5; res(); }); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c7-emitter-once",
    src: `class P { n = 0 }
const p = new P();
import { EventEmitter } from "node:events";
const em = new EventEmitter();
em.once("x", () => { p.n = 5; });
class Svc { show(o: { n: number }) { em.emit("x"); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-c8-emitter-method",
    src: `class P { n = 0 }
const p = new P();
import { EventEmitter } from "node:events";
class Bus extends EventEmitter {}
const bus = new Bus();
function onX(): void { p.n = 5; }
bus.on("x", onX);
class Svc { show(o: { n: number }) { bus.emit("x"); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-d1-writable",
    src: `class P { n = 0 }
const p = new P();
import { Writable } from "node:stream";
const ws = new Writable({ write(_c, _e, cb) { p.n = 5; cb(); } });
class Svc { show(o: { n: number }) { ws.write("x"); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-d2-emitter-err",
    src: `class P { n = 0 }
const p = new P();
import { EventEmitter } from "node:events";
const em = new EventEmitter();
em.on("error", () => { p.n = 5; });
class Svc { show(o: { n: number }) { em.emit("error", new Error("e")); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-d3-emitter-newlistener",
    src: `class P { n = 0 }
const p = new P();
import { EventEmitter } from "node:events";
const em = new EventEmitter();
em.on("newListener", () => { p.n = 5; });
class Svc { show(o: { n: number }) { em.on("y", () => {}); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-zc1-union-includes",
    src: `class P { n = 0 }
const p = new P();
const c: { n: number } = p;
const xs: ({ n: number } | string)[] = ["a", c];
console.log(xs.includes(p), xs.indexOf(p));`,
    refused: "some",
  },
  {
    id: "recheck-zc3-nullable-eq",
    src: `class P { n = 0 }
const p = new P();
const c: { n: number } = p;
let cur: { n: number } | null = null;
cur = c;
const q: { n: number } | null = p;
console.log(cur === q);`,
    refused: "some",
  },
  {
    id: "recheck-zc4-closure-capture-identity",
    src: `const t: [number, number] = [1, 2];
const a: number[] = t;
const same = (x: number[] | null) => x === a;
const b: number[] | null = t;
console.log(same(b));`,
    refused: "some",
  },
  {
    id: "recheck-zc5-obj-field-identity",
    src: `const r = { a: 1, b: 2 };
const d: Record<string, number> = r;
const box: { v: Record<string, number> | undefined } = { v: d };
const other: Record<string, number> | undefined = r;
console.log(box.v === other);`,
    refused: "some",
  },
  {
    id: "recheck-zd-alias",
    src: `class P { n = 0 }
const orig: P[] = [new P(), new P(), new P()];
const view: { n: number }[] = orig;
const al = orig; al[1] = new P(); al[1].n = 4;
console.log(view.length, orig.length, view.map((v) => v.n).join(","));`,
    refused: "some",
  },
  {
    id: "recheck-zd-fresh-filter-spine",
    src: `class P { n = 0 }
const ps = [new P(), new P()];
const keep = ps.filter(() => true);
const ys: { n: number }[] = keep;
keep.push(new P());
console.log(ys.length, keep.length);`,
    refused: "some",
  },
  {
    id: "recheck-zd-fresh-map",
    src: `class P { n = 0 }
const ps = [new P(), new P()];
const ys: { n: number }[] = ps.map((x) => x);
ps[0].n = 5;
console.log(ys[0].n);`,
    refused: "some",
  },
  {
    id: "recheck-zd-fresh-slice-elem",
    src: `const rows = [[1, 2], [3, 4]] as [number, number][];
const view: number[][] = rows.slice();
rows[0][0] = 9;
console.log(view[0][0]);`,
    refused: "some",
  },
  {
    id: "recheck-zd-pushspread",
    src: `class P { n = 0 }
const orig: P[] = [new P(), new P(), new P()];
const view: { n: number }[] = orig;
const more = [new P()]; orig.push(...more);
console.log(view.length, orig.length, view.map((v) => v.n).join(","));`,
    refused: "some",
  },
  {
    id: "recheck-zd-reverse",
    src: `class P { n = 0 }
const orig: P[] = [new P(), new P(), new P()];
const view: { n: number }[] = orig;
orig[0].n = 7; orig.reverse();
console.log(view.length, orig.length, view.map((v) => v.n).join(","));`,
    refused: "some",
  },
  {
    id: "recheck-zd-sort-then",
    src: `class P { n = 0 }
const orig: P[] = [new P(), new P(), new P()];
const view: { n: number }[] = orig;
orig[2].n = 9; orig.sort((a, b) => b.n - a.n);
console.log(view.length, orig.length, view.map((v) => v.n).join(","));`,
    refused: "some",
  },
  {
    id: "recheck-zd-splice",
    src: `class P { n = 0 }
const orig: P[] = [new P(), new P(), new P()];
const view: { n: number }[] = orig;
orig.splice(0, 1);
console.log(view.length, orig.length, view.map((v) => v.n).join(","));`,
    refused: "some",
  },
  {
    id: "recheck-zd-via-fn",
    src: `class P { n = 0 }
const orig: P[] = [new P(), new P(), new P()];
const view: { n: number }[] = orig;
function wipe(xs: P[]) { xs.splice(0); } wipe(orig);
console.log(view.length, orig.length, view.map((v) => v.n).join(","));`,
    refused: "some",
  },
  {
    id: "recheck-zd-view-splice",
    src: `class P { n = 0 }
const orig: P[] = [new P(), new P(), new P()];
const view: { n: number }[] = orig;
view.splice(0, 2);
console.log(view.length, orig.length, view.map((v) => v.n).join(","));`,
    refused: "some",
  },
  {
    id: "recheck-ze4-transient-cb-mutate",
    src: `const t: [number, number] = [1, 2];
class Svc { show(xs: number[], f: (v: number) => void) { [1].forEach(f); console.log(xs[0]); } }
new Svc().show(t, (v) => { t[0] = 9 + v; });`,
  },
  {
    id: "recheck-ze5-transient-async-inner",
    src: `const t: [number, number] = [1, 2];
async function later() { await null; t[0] = 9; }
function kick() { later(); }
class Svc { show(xs: number[]) { kick(); return xs; } }
const r = new Svc().show(t);
setTimeout(() => console.log(r[0]), 5);`,
  },
  // ── GH #118: a call that hands out an array nothing else holds ───────
  {
    // chess.js history(): one (Move | string)[] handed out as Move[] or
    // string[] by the overloads; the copy is the only reference left.
    id: "gh118-overload-history",
    src: `class Move {
  constructor(public san: string) {}
  isCapture(): boolean { return this.san.includes("x"); }
}
class Game {
  private moves = ["e4", "exd5"];
  history(): string[];
  history(o: { verbose: true }): Move[];
  history(o: { verbose: boolean } = { verbose: false }) {
    const out: (Move | string)[] = [];
    for (const m of this.moves) {
      if (o.verbose) out.push(new Move(m));
      else out.push(m);
    }
    return out;
  }
}
const g = new Game();
const verbose = g.history({ verbose: true });
console.log(verbose.filter((m) => m.isCapture()).length, g.history().length);
verbose.push(new Move("Nf3"));
console.log(verbose.map((m) => m.san), g.history(), verbose[0] instanceof Move);`,
  },
  {
    id: "gh118-overload-function",
    src: `function hist(): string[];
function hist(v: true): number[];
function hist(v?: boolean) {
  const out: (number | string)[] = [];
  for (let i = 0; i < 3; i++) out.push(v ? i : "s" + i);
  out.pop();
  return out;
}
const a = hist();
const b = hist(true);
a.push("x");
b[0] = 7;
console.log(a, b, a.length + b.length, JSON.stringify(a), b.includes(7));
function both(flag: boolean): string[] | number[] { return flag ? hist(true) : hist(); }
console.log(both(true), both(false));`,
  },
  {
    // The callee also stores the array: the caller's copy would miss a
    // later write through the stored reference (Node: 2).
    id: "gh118-callee-stores",
    src: `class Move { constructor(public san: string) {} }
class Game {
  cache: (Move | string)[] = [];
  history(): string[];
  history(o: { verbose: true }): Move[];
  history(o: { verbose: boolean } = { verbose: false }) {
    const out: (Move | string)[] = [];
    out.push(o.verbose ? new Move("e4") : "e4");
    this.cache = out;
    return out;
  }
}
const g = new Game();
const h = g.history();
g.cache.push("zz");
console.log(h.length);`,
    refused: "some",
  },
  {
    // The callee hands out an array it does not own (Node: 2).
    id: "gh118-callee-returns-field",
    src: `class Move { constructor(public san: string) {} }
class Game {
  moves: (Move | string)[] = ["a"];
  history(): string[];
  history(o: { verbose: true }): Move[];
  history(o: { verbose: boolean } = { verbose: false }) { return this.moves; }
}
const g = new Game();
const h = g.history();
g.moves.push("zz");
console.log(h.length);`,
    refused: "some",
  },
  {
    // A closure keeps the array past the return (Node: 2).
    id: "gh118-callee-captures",
    src: `let keep: () => number = () => 0;
function hist(): string[];
function hist(v: true): number[];
function hist(v?: boolean) {
  const out: (number | string)[] = [];
  keep = () => { out.push(1); return out.length; };
  out.push(v ? 1 : "a");
  return out;
}
const h = hist();
keep();
console.log(h.length);`,
    refused: "some",
  },
  {
    // A method that answers its receiver aliases it (Node: 2 true).
    id: "gh118-callee-aliases",
    src: `let last: (number | string)[] = [];
function hist(): string[];
function hist(v: true): number[];
function hist(v?: boolean) {
  const out: (number | string)[] = ["b", "a"];
  last = out.sort();
  return out;
}
const h = hist();
last.push("z");
console.log(h.length, last.length === 3);`,
    refused: "some",
  },
];

defineWidthRows("GH #109: width copies keep identity or refuse, writes at another time", ROWS);
