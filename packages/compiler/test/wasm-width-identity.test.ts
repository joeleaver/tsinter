/* GH #109 (SEMANTICS.md S125): a value whose representation differs from
 * its typed slot's — a class instance where a record type is expected, a
 * wider record into a narrower one, `P[]` into `{ n: number }[]`, a tuple
 * into an array, a record into an index-signature record — used to enter
 * the slot as a silent COPY, losing writes, identity and keys. Now a
 * direct call of a plain function binds such a parameter to the
 * argument's own type (the object itself is passed), a copy nothing can
 * observe stays, and every other copy refuses by name at compile time.
 *
 * An exact row equals Node (spawned at test time) on the wasm and
 * wasm-native lanes; a `refused` row compiles to SC1090 naming S125 on
 * both. A tuple held as an array is that array (S164), so those rows are
 * exact; wasm-s125-tuple-copies.test.ts has the same programs over a slot
 * that still copies. Harness: width-identity-rows.ts; the rows about when a
 * write runs are in wasm-width-identity-callbacks.test.ts. */
import { defineWidthRows, type Row } from "./width-identity-rows.js";

const ROWS: Row[] = [
  // ── a global Map read in a function: the test for a missing one hands
  // on the Map itself (GH #1199) ────────────────────────────────────────
  {
    id: "global-map-loops",
    src: `interface A { x: number } const ab = { x: 1, y: 2 };
const m = new Map<string, A>();
function g(): void { m.set("k", ab); for (const k of m.keys()) console.log(k); for (const v of m.values()) console.log(v.x); for (const [k, v] of m) console.log(k, v.x); }
g();`,
  },
  {
    id: "global-map-chain",
    src: `interface A { x: number } const ab = { x: 1, y: 2 };
const m = new Map<string, A>();
function g(): void { console.log(m.set("k", ab).set("j", ab).size); }
g();`,
  },
  // ── a direct call passes the object itself ──────────────────────────
  {
    id: "issue-109",
    src: `class P { n = 0 }
function bump(o: { n: number }) { o.n++; }
const p = new P(); bump(p); console.log(p.n);`,
  },
  {
    id: "interface-param-write",
    src: `interface HasN { n: number }
class P implements HasN { n = 0; inc() { this.n++; } }
function bump(o: HasN) { o.n += 10; }
const p = new P(); bump(p); p.inc(); bump(p); console.log(p.n, p);`,
  },
  {
    id: "subclass-into-interface",
    src: `interface HasN { n: number }
class B { n = 0 } class D extends B { k = 1 }
function bump(o: HasN) { o.n++; }
const d = new D(); const b: B = new B(); bump(d); bump(b); bump(d); console.log(d.n, b.n, d);`,
  },
  {
    id: "wider-record-param-write",
    src: `const a = { n: 0, m: 1 };
function bump(o: { n: number }) { o.n++; }
bump(a); bump(a); console.log(a, a.n);`,
  },
  {
    id: "param-sees-later-writes",
    src: `class P { n = 0; m = 2 }
function sum(o: { n: number; m: number }) { return o.n + o.m; }
const p = new P(); console.log(sum(p)); p.n = 4; console.log(sum(p));`,
  },
  {
    id: "param-keys-and-print",
    src: `class P { n = 0; m = 1 }
function show(o: { n: number }) { console.log(o); }
function keys(o: { n: number }) { return JSON.stringify(o) + Object.keys(o).join("") + Object.entries(o).length + ("m" in o); }
const w = { n: 3, m: 4, z: 5 };
show(new P()); show(w); console.log(keys(w));`,
  },
  {
    id: "param-identity",
    src: `class P { n = 0 }
function same(o: { n: number }, q: P) { return o === q; }
const p = new P(); console.log(same(p, p), same(p, new P()));`,
  },
  {
    id: "transitive-and-recursive",
    src: `class P { n = 0 }
function inner(o: { n: number }) { o.n += 2; }
function outer(o: { n: number }, k: number): number { inner(o); return k > 0 ? outer(o, k - 1) : o.n; }
const p = new P(); console.log(outer(p, 3), p.n);`,
  },
  {
    id: "closure-captures-param",
    src: `class P { n = 0 }
function counter(o: { n: number }) { return () => { o.n += 1; return o.n; }; }
const p = new P(); const c = counter(p); c(); c(); console.log(p.n);`,
  },
  {
    id: "async-param",
    src: `class P { n = 0 }
async function later(o: { n: number }) { await null; o.n += 5; }
const p = new P(); later(p).then(() => console.log("after", p.n)); console.log("before", p.n);`,
  },
  {
    id: "two-classes-one-function",
    src: `class A { n = 1; a = "x" } class B { n = 10; b = true }
function twice(o: { n: number }) { o.n *= 2; return o.n; }
const a = new A(); const b = new B(); twice(a); twice(b); twice(a); console.log(a, b, twice({ n: 7 }));`,
  },
  // ── copies nothing can observe stay ─────────────────────────────────
  {
    id: "class-json-same-keys",
    src: `class Pt { x = 1; y = 2 }
function j(p: { x: number; y: number }) { return JSON.stringify(p); }
const p = new Pt(); console.log(j(p), j(new Pt()));`,
  },
  {
    id: "readonly-interface-loop",
    src: `interface V { x: number }
class P implements V { x = 1 }
const f = (v: V) => v.x * 2;
const ps = [new P(), new P()]; let t = 0; for (const p of ps) t += f(p); console.log(t);`,
  },
  {
    id: "pick-table-read",
    src: `type Full = { id: number; name: string; secret: string };
const rows: Full[] = [{ id: 1, name: "a", secret: "x" }, { id: 2, name: "b", secret: "y" }];
function names(xs: { name: string }[]) { return xs.map((r) => r.name).join(","); }
console.log(names(rows));`,
  },
  {
    id: "fresh-instance",
    src: `class P { n = 0; m = 1 }
const bump = (o: { n: number }) => { o.n++; return o.n; };
console.log(bump(new P()), bump(new P()));`,
  },
  {
    id: "generic-keeps-object",
    src: `class P { n = 0 }
function bump<T extends { n: number }>(o: T) { o.n++; }
const p = new P(); bump(p); bump(p); console.log(p.n, p);`,
  },
  {
    id: "tuple-read-as-array",
    src: `const t: [number, number] = [1, 2];
function sum(xs: readonly number[]) { let s = 0; for (const x of xs) s += x; return s; }
console.log(sum(t));`,
  },
  {
    id: "sole-original-copy-written",
    src: `const pair: [number, number] = [3, 4];
const nums: number[] = pair;
nums.push(5); nums[0] = 9;
console.log(nums.length, nums[0], nums);
const src = { b: 2, a: 1 };
const rec: Record<string, number> = src;
rec["c"] = 3;
console.log(Object.keys(rec), JSON.stringify(rec));`,
  },
  // ── copies the program could tell apart refuse by name ──────────────
  {
    id: "returned-array-adapter-then-write",
    src: `type Wide = { host: string; port: number; pid: number };
type Narrow = { host: string; port: number };
const routes: Wide[] = [{ host: "a", port: 1, pid: 9 }];
function make(get: () => Narrow[]) { return () => get().map((r) => r.host + ":" + r.port).join(","); }
const show = make(() => routes);
console.log(show());
routes.push({ host: "b", port: 2, pid: 8 });
console.log(show());`,
    refused: 1,
  },
  {
    id: "element-escapes-filter",
    src: `const rs = [{ n: 0, m: 1 }];
function f(xs: { n: number }[]) { const ys = xs.filter((x) => x.n === 0); ys[0].n = 5; }
f(rs); console.log(rs[0].n);`,
    refused: 1,
  },
  {
    id: "element-escapes-map-identity",
    src: `const rs = [{ n: 0, m: 1 }];
function f(xs: { n: number }[]) { return xs.map((x) => x); }
const ys = f(rs); ys[0].n = 5; console.log(rs[0].n);`,
    refused: 1,
  },
  {
    id: "element-written-in-callback",
    src: `const rs = [{ n: 0, m: 1 }];
function f(xs: { n: number }[]) { xs.forEach((x) => { x.n++; }); }
f(rs); console.log(rs[0].n);`,
    // S125 (a), paperclip slice: the array parameter binds to the caller's
    // elements and the forEach callback's element to each of them — the
    // write reaches the original, as in Node.
  },
  {
    id: "checked-record-narrow-printed",
    src: `type R = { a: number; note: string };
const w = JSON.parse('{"a":1,"note":"x"}') as R;
const n: { a: number } = w;
console.log(n, Object.keys(n));`,
    // Unit U2: `n` takes the dynamic arm, which holds `w` (its typed arm: the
    // view) — Node's keys, no copy (SEMANTICS.md S128).
  },
  {
    id: "record-literal-into-class-instanceof",
    src: `class Pt { constructor(public x: number, public y: number) {} }
const isPt = (p: Pt) => p instanceof Pt;
console.log(isPt({ x: 0, y: 0 }), isPt(new Pt(1, 2)));`,
    refused: 1,
  },
  {
    id: "folded-in-on-copy",
    src: `const a = { n: 0, m: 1 };
const v: { n: number } = a;
console.log(a.n, "m" in v);`,
    refused: 1,
  },
  {
    id: "captured-copy-written",
    src: `const a = { n: 0, m: 1 };
const v: { n: number } = a;
const f = () => { v.n = 5; };
f(); console.log(a.n);`,
    refused: 1,
  },
  {
    id: "copies-compared",
    src: `class P { n = 0 }
const p = new P();
const v: { n: number } = p;
const w: { n: number } = p;
console.log(v === w, p.n);`,
    refused: 2,
  },
  {
    id: "local-alias-write",
    src: `class P { n = 0 }
const p = new P(); const v: { n: number } = p; p.n = 5; console.log(v.n); v.n = 7; console.log(p.n);`,
    refused: 1,
  },
  {
    id: "as-cast-write",
    src: `class P { n = 0 }
const p = new P(); const v = p as { n: number }; v.n = 6; console.log(p.n);`,
    refused: 1,
  },
  {
    id: "array-of-class",
    src: `class P { n = 0 }
function bumpAll(xs: { n: number }[]) { for (const x of xs) x.n++; xs.push({ n: 9 }); }
const ps = [new P(), new P()]; bumpAll(ps); console.log(ps.length, ps[0].n);`,
    refused: 1,
  },
  {
    id: "array-of-wider-records",
    src: `const rs = [{ n: 0, m: 1 }];
function bumpAll(xs: { n: number }[]) { for (const x of xs) x.n++; }
bumpAll(rs); console.log(rs[0].n);`,
    refused: 1,
  },
  {
    id: "union-param",
    src: `class P { n = 0 }
function bump(o: { n: number } | null) { if (o) o.n++; }
const p = new P(); bump(p); console.log(p.n);`,
    refused: 1,
  },
  {
    id: "return-alias",
    src: `class P { n = 0 }
const p = new P();
function get(): { n: number } { return p; }
get().n = 4; console.log(p.n);`,
    refused: 1,
  },
  {
    id: "field-alias",
    src: `class P { n = 0 }
const p = new P();
const h: { o: { n: number } } = { o: p };
h.o.n = 4; console.log(p.n);`,
    refused: 1,
  },
  {
    id: "map-value",
    src: `class P { n = 0 }
const p = new P();
const m = new Map<string, { n: number }>(); m.set("a", p); m.get("a")!.n = 3; console.log(p.n);`,
    refused: 1,
  },
  {
    id: "arrow-param-write",
    src: `class P { n = 0 }
const bump = (o: { n: number }) => { o.n++; };
const p = new P(); bump(p); console.log(p.n);`,
    refused: 1,
  },
  {
    id: "wider-optional-local",
    src: `type A = { n: number }; type B = { n: number; m?: number };
const a: A = { n: 0 }; const b: B = a; b.n = 2; console.log(a.n);`,
    refused: 1,
  },
  {
    id: "tuple-into-array-write",
    src: `const t: [number, number] = [1, 2]; const a: number[] = t; a[0] = 9; console.log(t[0]);`,
  },
  {
    id: "index-signature-param",
    src: `const r = { a: 1, b: 2 }; function bump(o: Record<string, number>) { o.a++; o.c = 3; }
bump(r); console.log(r, Object.keys(r));`,
    refused: 1,
  },
  {
    id: "narrow-copy-printed",
    src: `const a = { n: 0, m: 1 };
const show = (o: { n: number }) => console.log(o, JSON.stringify(o));
show(a);`,
    refused: 1,
  },
  {
    id: "class-copy-printed",
    src: `class P { n = 0 }
const show = (o: { n: number }) => console.log(o);
show(new P());`,
    refused: 1,
  },
  // ── the #109 review's repros: soundness holes (a constructor or field
  // closure keeping `this`, a constructor writing another object, writes to
  // an array, tuple or index-signature source) and read-only programs the
  // first build refused ──────────────────────────────────────────────
  {
    id: "review-arrow-field",
    src: `class P { n = 0; inc = () => { this.n++; }; }
const c: { n: number; inc: () => void } = new P();
c.inc();
console.log(c.n);`,
    refused: "some",
  },
  {
    id: "review-ctor-cb",
    src: `class P {
  n = 0;
  bump: () => void;
  constructor() { this.bump = () => { this.n += 1; }; }
}
const p = new P();
const c: { n: number; bump: () => void } = p;
c.bump(); c.bump();
console.log(c.n, p.n);`,
    refused: "some",
  },
  {
    id: "review-ctor-timer",
    src: `class P {
  n = 0;
  constructor() { setTimeout(() => { this.n = 9; }, 0); }
}
const c: { n: number } = new P();
setTimeout(() => console.log(c.n), 10);`,
    refused: "some",
  },
  {
    id: "review-arr-tuple-elem",
    src: `const t: [number, string] = [1, "a"];
const a: (number | string)[] = t;
t[1] = "z";
console.log(a[1]);`,
    refused: "some",
  },
  {
    id: "review-idx-write-from",
    src: `const r = { a: 1, b: 2 };
const d: Record<string, number> = r;
r.a = 5;
console.log(d.a, d["b"]);`,
    refused: "some",
  },
  {
    id: "review-tup-write-from",
    src: `const t: [number, number] = [1, 2];
const a: number[] = t;
t[0] = 5;
console.log(a[0], a);`,
  },
  {
    id: "review-ctor-cb-nonfresh-sole",
    src: `class P {
  n = 0;
  bump = (): void => { this.n++; };
}
const p = new P();
console.log(p.n);
const c: { n: number; bump: () => void } = p;
c.bump();
console.log(c.n, p.n);`,
    refused: "some",
  },
  {
    id: "review-rec-idx-target-decl",
    src: `const r = { a: 1, b: 2 };
const d: { a: number; [k: string]: number } = r;
r.b = 9;
console.log(d.b);`,
    refused: "some",
  },
  {
    id: "review-tup-nested",
    src: `const ts: [number, number][] = [[1, 2], [3, 4]];
const as: number[][] = ts;
ts[0][0] = 9;
console.log(as[0][0], as);`,
    refused: "some",
  },
  {
    id: "review-other-ctor-write",
    src: `class P { n = 0 }
class X { constructor(p: P) { p.n = 5; } }
const p = new P();
const c: { n: number } = p;
new X(p);
console.log(c.n, p.n);`,
    refused: "some",
  },
  {
    id: "review-other-ctor-write2",
    src: `class Account { balance = 0 }
class Deposit {
  constructor(acct: Account, amount: number) { acct.balance += amount; }
}
interface HasBalance { balance: number }
const acct = new Account();
const view: HasBalance[] = [acct];
new Deposit(acct, 50);
console.log(view[0].balance);`,
    refused: "some",
  },
  {
    id: "review-idx-cb",
    src: `const cfg = { retries: 1, timeout: 5 };
function show(m: Record<string, number>, f: () => void) { f(); console.log(m["retries"]); }
show(cfg, () => { cfg.retries = 3; });`,
    refused: "some",
  },
  {
    id: "review-tup-cb",
    src: `const t: [number, number] = [1, 2];
function each(xs: number[], f: () => void) { f(); console.log(xs[0]); }
each(t, () => { t[0] = 9; });`,
  },
  {
    id: "review-r01-push-then-sum",
    src: `interface Row { name: string; qty: number; price: number }
function total(items: { qty: number; price: number }[]): number {
  let s = 0;
  for (const it of items) s += it.qty * it.price;
  return s;
}
const rows: Row[] = [];
rows.push({ name: "a", qty: 2, price: 3 });
rows.push({ name: "b", qty: 1, price: 10 });
console.log(total(rows));`,
  },
  {
    id: "review-r04-points",
    src: `type Pt = { x: number; y: number };
class Vec { constructor(public x: number, public y: number) {} add(o: Pt) { this.x += o.x; this.y += o.y; return this; } }
function len(p: Pt) { return Math.hypot(p.x, p.y); }
const v = new Vec(3, 4);
console.log(len(v));
v.add({ x: 1, y: 1 });
console.log(len(v), v.x);
const pts: Pt[] = [v, { x: 0, y: 1 }];
console.log(pts.map(len).join(" "));`,
    refused: "some",
  },
  {
    id: "review-r05-dto",
    src: `interface Item { id: number; title: string }
interface Detailed extends Item { body: string; tags: string[] }
const all: Detailed[] = [
  { id: 1, title: "x", body: "bb", tags: ["a"] },
  { id: 2, title: "y", body: "cc", tags: [] },
];
function titles(items: Item[]): string[] { return items.map((i) => i.title); }
function byId(items: Item[], id: number): Item | undefined { return items.find((i) => i.id === id); }
console.log(titles(all).join(","), byId(all, 2)?.title);
all.push({ id: 3, title: "z", body: "", tags: [] });
console.log(titles(all).length);`,
  },
  {
    id: "review-r07-sort-view",
    src: `type Score = { name: string; pts: number; team: string };
const scores: Score[] = [{ name: "a", pts: 3, team: "x" }, { name: "b", pts: 9, team: "y" }];
function best(xs: { pts: number; name: string }[]) { return xs.reduce((m, s) => (s.pts > m.pts ? s : m)).name; }
scores.sort((a, b) => a.pts - b.pts);
console.log(best(scores));`,
  },
  {
    id: "review-s01-inventory",
    src: `interface Product { sku: string; price: number }
class StockItem implements Product { constructor(public sku: string, public price: number, public qty: number) {} restock(n: number) { this.qty += n; } }
const items = [new StockItem("a", 2, 1), new StockItem("b", 5, 0)];
items[1].restock(3);
function cheapest(ps: Product[]): string { return ps.slice().sort((x, y) => x.price - y.price)[0].sku; }
console.log(cheapest(items), items.map((i) => i.qty).join(","));`,
  },
  {
    id: "review-s02-logger",
    src: `interface LogEntry { level: string; msg: string }
const entries: { level: string; msg: string; ts: number }[] = [];
let clock = 0;
function add(level: string, msg: string) { entries.push({ level, msg, ts: clock++ }); }
function format(e: LogEntry) { return \`[\${e.level}] \${e.msg}\`; }
add("info", "start"); add("warn", "slow");
for (const e of entries) console.log(format(e));
const errs: LogEntry[] = entries.filter((e) => e.level === "warn");
console.log(errs.length);`,
  },
  {
    id: "review-s03-geom",
    src: `type P2 = { x: number; y: number };
type P3 = { x: number; y: number; z: number };
const path: P3[] = [{ x: 0, y: 0, z: 1 }, { x: 3, y: 4, z: 2 }];
function dist(a: P2, b: P2) { return Math.hypot(a.x - b.x, a.y - b.y); }
function perim(ps: P2[]) { let s = 0; for (let i = 1; i < ps.length; i++) s += dist(ps[i - 1], ps[i]); return s; }
path.push({ x: 6, y: 8, z: 3 });
console.log(perim(path), dist(path[0], path[2]));`,
  },
  {
    id: "review-s06-user-store",
    src: `interface Identified { id: number }
class User { constructor(public id: number, public name: string) {} rename(n: string) { this.name = n; } }
class Store<T extends Identified> { items: T[] = []; add(x: T) { this.items.push(x); } find(id: number) { return this.items.find((i) => i.id === id); } }
const s = new Store<User>();
s.add(new User(1, "a")); s.add(new User(2, "b"));
s.find(2)?.rename("bb");
function ids(xs: Identified[]) { return xs.map((x) => x.id).join(","); }
console.log(ids(s.items), s.find(2)?.name);`,
  },
  // ── the sweep: order, loops, calls ─────────────────────────────────
  {
    id: "write-before-copy-in-init",
    src: `type R = { n: number; m: number };
const rs: R[] = [];
rs.push({ n: 1, m: 2 });
rs[0].n = 5;
rs.sort((a, b) => a.n - b.n);
const ns = (xs: { n: number }[]) => xs.map((x) => x.n).join(",");
console.log(ns(rs));`,
  },
  {
    id: "write-in-same-loop-as-copy",
    src: `const p = { n: 0, m: 1 };
for (let i = 0; i < 2; i++) {
  const v: { n: number } = p;
  console.log(v.n);
  p.n++;
}`,
    refused: "some",
  },
  {
    id: "callee-writes-original-during-transient-copy",
    src: `const rs = [{ n: 0, m: 1 }];
function f(xs: { n: number }[]) { rs[0].n = 9; return xs[0].n; }
console.log(f(rs), rs[0].n);`,
    refused: "some",
  },
  {
    id: "write-after-copy-held",
    src: `const rs = [{ n: 0, m: 1 }];
const view: { n: number }[] = rs;
rs[0].n = 4;
console.log(view[0].n);`,
    refused: "some",
  },
  {
    id: "ctor-hands-this-to-a-method",
    src: `const reg: { n: number }[] = [];
class P { n = 0; constructor() { this.keep(); } keep() { reg.push(this); } }
const p = new P();
const v: { n: number } = p;
p.n = 3;
console.log(v.n, reg[0].n);`,
    refused: "some",
  },
  {
    id: "recheck-emit-runs-listener-during-transient-copy",
    src: `import { EventEmitter } from "node:events";
const em = new EventEmitter();
const p = { n: 0, m: 1 };
em.on("x", () => { p.n = 5; });
class Svc { show(o: { n: number }) { em.emit("x"); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  {
    id: "recheck-stream-write-runs-callback-during-transient-copy",
    src: `import { Writable } from "node:stream";
const p = { n: 0, m: 1 };
const ws = new Writable({ write(_c, _e, cb) { p.n = 5; cb(); } });
class Svc { show(o: { n: number }) { ws.write("x"); console.log(o.n); } }
new Svc().show(p);`,
    refused: "some",
  },
  // GH #1460: a copied argument is copied once the later arguments have run.
  {
    id: "late-copy-later-argument-writes",
    src: `type I = { n: number; name: string };
const o: I = { n: 1, name: "a" };
const l: I[] = [{ n: 1, name: "a" }];
const other: I = { n: 2, name: "b" };
class R {
  f(p: { n: number }, k: number): void { console.log(p.n, k); }
  two(p: { n: number }, q: { n: number }, k: number): void { console.log(p.n, q.n, k); }
  list(ps: { n: number }[], k: number): void { for (const p of ps) console.log(p.n, k); }
}
const r = new R();
r.f(o, (o.n = 9));
r.two(o, o, (o.n = 8));
r.list(l, l.push({ n: 5, name: "c" }));
let held: I = { n: 3, name: "d" };
const swap = (): number => { held.n = 4; held = other; return 1; };
r.f(held, swap());
const boom = (): number => { o.n = 7; throw new Error("x"); };
try { r.f(o, boom()); } catch (e) { console.log((e as Error).message, o.n); }
const later = async (): Promise<number> => { await null; o.n = 6; return 2; };
const wait = async (): Promise<void> => { r.f(o, await later()); };
void wait();`,
  },
  // Whether the source lacks a key is asked when the late copy is made
  // (GH #1421): once with the key gone by then, once with it added.
  {
    id: "late-copy-of-a-record-that-can-lack-a-key",
    src: `type S = { n: number; s: string };
type T = { n: number; s: string | number };
const lack = JSON.parse('{"s":"x"}') as S;
const o: S = { n: 1, s: "a" };
class R {
  has(p: T, k: number): void { console.log("n" in p, p.n, k); }
  part(p: { b: T }, k: number): void { console.log("n" in p.b, p.b.n, k); }
}
const r = new R();
const run = (g: () => void): number => { g(); return 1; };
r.has(o, (o.n = 9));
const b = { b: o };
r.part(b, run(() => { b.b = lack; }));
r.has(lack, 0);
r.has(lack, (lack.n = 4));`,
  },
  // Each copy could stop on what the later argument writes, and
  // the callee never looks: such a copy stays where it is.
  {
    id: "late-copy-only-if-total",
    src: `const run = (g: () => void): number => { g(); return 1; };
class P { constructor(public n: number, public name: string) {} }
class R {
  value(p: { v: number }, k: number): void { console.log(k); }
  part(p: { b: { n: number } }, k: number): void { console.log(k); }
}
const v: { v: number | undefined; name: string } = { v: 1, name: "a" };
if (v.v !== undefined) new R().value(v as { v: number; name: string }, run(() => { v.v = undefined; }));
const b = { b: new P(1, "a"), z: 1 };
new R().part(b, run(() => { b.b = undefined as unknown as P; }));`,
  },
];

defineWidthRows("GH #109: width copies keep identity or refuse", ROWS);
