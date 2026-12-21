// GH #633: an object literal with spreads lists its keys in the order Node
// creates them: each spread's keys where the spread stands, in its source's
// order, each property at its place, an overridden key where it first came.
// The checker lists a spread type's properties by where each was declared, and
// records of one shape shared one order, so typed records answered neither.
{ // an override that changes the type, added keys
  const rec = { s: "a", n: 1 };
  const o = { ...rec, s: 2 };
  console.log(Object.keys(o).join(), JSON.stringify(o), o);
  const extra = { z: 1, c: "x" };
  const w = { ...extra, b: 2 };
  console.log(Object.keys(w).join(), JSON.stringify(w), w);
  const two = { ...extra, ...rec, q: true };
  console.log(Object.keys(two).join(), JSON.stringify(two));
  const again = { ...w, a: 0 };
  console.log(Object.keys(again).join(), structuredClone(again));
}
{ // the added key is declared before the spread's
  function add(extra: { z: number; c: string }) { return { b: 2, n: 1 }; }
  const head = { b: 2 };
  type Late = { z: number; c: string };
  const late: Late = { z: 1, c: "x" };
  const j = { ...late, ...head };
  console.log(Object.keys(j).join());
}
{ // two orders of one shape, on every key surface
  // contested: two literals of one shape, opposite orders, every surface
  const ab = { a: 1, b: "x" };
  const ba = { b: "y", a: 2 };
  const p = { ...ab, c: true };
  const q = { ...ba, c: false };
  console.log(Object.keys(p).join(), Object.keys(q).join());
  console.log(Object.values(q), Object.entries(q), JSON.stringify(q), q);
  for (const k in q) console.log(k);
  console.log(Object.keys(structuredClone(q)).join(), Object.keys(structuredClone(p)).join());
  console.log([p, q], { in: q, out: p });
  const again = { ...q, d: 1 };
  console.log(Object.keys(again).join());
  const { a, ...rest } = again;
  console.log(a, Object.keys(rest).join(), rest);
  const list = [p, q].map((x) => ({ ...x, a: String(x.a) }));
  console.log(JSON.stringify(list));
  const anyq: any = q; console.log(Object.keys(anyq).join(), anyq);
  const m = new Map([["k", q]]); console.log(m);
  console.log(Object.keys(Object.assign({}, q)).join());
  q.a = 9; console.log(q, q.b);
}
{ // several spreads, nesting, integer keys, arguments
  // added keys between, after; several spreads; nesting; integer-like
  type Late = { z: number; c: string };
  const head = { b: 2, k: 0 };
  const late: Late = { z: 1, c: "x" };
  const side = { c: 5, m: 1 };
  console.log({ ...late, n: 1, ...head }, { ...late, ...side }, { ...side, ...late });
  console.log({ n: 1, ...late }, { z2: 1, ...head, ...late, a: 3 });
  const inner = { ...head, q: { ...late, c: 1 } };
  const n = { ...late, ...inner };
  console.log(n, JSON.stringify(n));
  console.log({ ...late, 7: "s", 3: "t" }, { 9: 1, ...late, 1: 2 });
  const f = (): { c: string; b: number; z: number } => ({ ...late, b: 7 });
  console.log(f(), Object.keys(f()).join());
  function arg(o: { b: number; c: string; z: number }): string { return JSON.stringify(o); }
  console.log(arg({ ...late, b: 1 }), arg({ b: 1, c: "q", z: 3 }));
}
{ // methods, computed names, evaluation order
  // methods, computed names
  const ix = { m: 1, d: 2 };
  const h = { ...ix, run() { return 1; }, m: "q" };
  console.log(Object.keys(h).join(), h.run(), h.m);
  const k = "dyn" as const;
  const c = { ...ix, [k]: 1, d: "w" };
  console.log(Object.keys(c).join(), c);
  // evaluation order
  const t = (s: string, v: number): number => { console.log("eval", s); return v; };
  const e = { ...ix, d: t("d", 5), a: t("a", 6), m: t("m", 7) };
  console.log(e);
}
{ // a declared type in another order, recursion
  type W = { n: number; s: number };
  const rec = { s: "a", n: 1 };
  const t = { ...rec, s: 2 };
  const w: W = t;
  console.log(w, Object.keys(w).join());
  type B = { b: number; a: number };
  const s0: { a: number; b: number } = { a: 1, b: 2 };
  const b0: B = s0; console.log(b0, { ...b0, c: 1 });
  type N = { v: number; next: N | null; tag: string };
  const n0: N = { tag: "t", next: null, v: 1 };
  const n1: N = { ...n0, next: n0 }; console.log(n1, JSON.stringify(n1), { ...n1, v: "s" });
}
{ // copies into wider types, JSON values
  // width copies the spread's order must survive
  type Opt = { n: number; s?: number; x?: string };
  function take(o: Opt): void { console.log(o, Object.keys(o).join(), JSON.stringify(o)); }
  const rec = { s: "a", n: 1 };
  const t = { ...rec, s: 2 };
  take({ ...rec, s: 2 });
  take({ ...t, x: "q" });
  const u: { n: number; s: number } | string = t; console.log(u);
  const parsed = JSON.parse('{"s":1,"n":2}') as { n: number; s: number };
  console.log(parsed, { ...parsed, z: 1 });
}
{ // unions, arrays, satisfies, await
  const q0 = { q: 1 };
  const h1 = { ...q0 };
  console.log(h1);
  // a grouped export of shapes used both ways, recursion and unions
  type T1 = { kind: "a"; v: number } | { kind: "b"; w: string };
  const x1: T1 = { kind: "a", v: 1 };
  function bump(t: T1): T1 { if (t.kind === "a") return { ...t, v: t.v + 1 }; return { ...t, w: t.w + "!" }; }
  console.log(bump(x1), bump({ w: "z", kind: "b" }));
  const arr: { b: number; a: number }[] = [];
  const one = { a: 1, b: 2 };
  arr.push({ ...one }, { ...one, b: 3 }, { b: 1, a: 2 });
  console.log(arr, JSON.stringify(arr));
  const ws = { ...one, a: 5 } satisfies { a: number; b: number };
  console.log(ws);
  async function as(): Promise<void> { const v = { ...one, b: await Promise.resolve("s") }; console.log(v); }
  as();
}
// generics and classes
const parts = { m: 1, d: 2 };
function pair<T>(v: T) { return { ...parts, v, d: [v] }; }
console.log(pair(1), pair("s"));
class Holder { o = { ...parts, d: "f" }; get() { return { ...this.o, z: 1 }; } }
console.log(new Holder().get(), new Holder());
// made by a method, a generic over a constraint, a generator, a callback
type Row = { n: number; s: string };
const mk = (): Row => ({ s: "a", n: 1 });
const row = mk();
class Box { r: Row = { s: "b", n: 2 }; up(): Row { return { ...this.r, n: 3 }; } }
console.log(new Box().up(), { ...row, z: 1 });
const inc = <T extends Row>(t: T): T => ({ ...t, n: t.n + 1 });
console.log(inc({ s: "g", n: 1 }));
function* each() { yield { ...row, s: "y" }; }
for (const v of each()) console.log(v);
console.log([{ ...row, k: 2 }, { ...row, k: 1 }].sort((a, b) => a.k - b.k));
console.log([1].map((i) => ({ i, ...row })).filter((v) => v.i > 0));
const two: [Row, { s: number; n: number }] = [{ ...row }, { ...row, s: 1 }];
console.log(two);
