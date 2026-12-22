/* GH #884: a typed deep comparison runs getters as often, and in the
 * order, Node does. Identical references are never read; a failed assertion
 * runs them again for the message (inspect with getters: true). Rows print
 * the getter log and the message's first line (the diff body is S054). */
import { describeRows, type Row } from "./stdlib-batch-harness.js";

const PRELUDE = `import assert from "node:assert";
const log: string[] = [];
function run(label: string, f: () => void): void {
  log.length = 0;
  try { f(); console.log(label, "pass", log.join(",")); }
  catch (e) { console.log(label, "throw", log.join(","), (e as Error).message.split("\\n")[0]); }
}
`;
const ONE = `interface T { a: number; u: number }
const make = (tag: string, a: number): T => ({ a, get u(): number { log.push(tag); return 2; } });
const g = make("g", 1), h = make("h", 9), j = make("j", 1);
`;
/** Values that hold themselves, and a getter that can throw. */
const CYCLES = `import { isDeepStrictEqual } from "node:util";
interface N { n: N | null; x: number }
const ring = (): N => { const o: N = { n: null, x: 1 }; o.n = o; return o; };
interface M { k: M | null; g: number }
const loop = (get: () => number): M => { const o: M = { k: null, get g(): number { return get(); } }; o.k = o; return o; };
interface B { t: number; w: number }
const bad: B = { get t(): number { log.push("t"); throw new Error("boom"); }, w: 1 };
const fine: B = { t: 1, w: 1 };
`;
const row = (id: string, src: string): Row => ({ id, nodeTypes: true, src: PRELUDE + src });

const ROWS: Row[] = [
  row("AG-1 the same object on both sides runs no getter; notDeepStrictEqual's failure runs it once", ONE + `run("same", () => assert.deepStrictEqual(g, g));
run("not", () => assert.notDeepStrictEqual(g, g));
run("not-msg", () => assert.notDeepStrictEqual(g, g, "custom"));
run("nested", () => assert.deepStrictEqual([g], [g]));`),
  row("AG-2 failures run the getters of both operands again, with or without a message", ONE + `const data: T = { a: 1, u: 5 };
run("a", () => assert.deepStrictEqual(g, h));
run("a-msg", () => assert.deepStrictEqual(g, h, "boom"));
run("u", () => assert.deepStrictEqual(g, data));
run("u-rev", () => assert.deepStrictEqual(data, g));
run("eq", () => assert.deepStrictEqual(g, j));
run("not-eq", () => assert.notDeepStrictEqual(g, j));
run("not-eq-msg", () => assert.notDeepStrictEqual(g, j, "custom"));
run("msg-read-first", () => assert.deepStrictEqual(g, h, "n=" + log.length));
run("arr", () => assert.deepStrictEqual([g, g], [g, h]));
run("map", () => assert.deepStrictEqual(new Map([["k", g]]), new Map([["k", h]])));`),
  row("AG-3 a getter declared before the member that differs is read by the comparison too", `interface U { u: number; z: number }
const make = (tag: string, z: number): U => ({ get u(): number { log.push(tag); return 2; }, z });
run("before", () => assert.deepStrictEqual(make("g", 1), make("h", 9)));`),
  row("AG-4 getters answering objects, arrays, NaN and -0; a fresh value each read", `interface P { p: number[]; q: { z: number }; k: number; s: number }
const make = (tag: string, k: number): P => ({
  get p(): number[] { log.push(tag + "p"); return [1, NaN]; },
  get q(): { z: number } { log.push(tag + "q"); return { z: -0 }; },
  k,
  get s(): number { log.push(tag + "s"); return NaN; },
});
const p = make("g", 1);
run("eq", () => assert.deepStrictEqual(p, make("h", 1)));
run("ne", () => assert.deepStrictEqual(p, make("h", 3)));
run("same", () => assert.deepStrictEqual(p, p));
let n = 0;
interface V { v: number; w: number }
const vary: V = { get v(): number { n++; log.push("v" + n); return n; }, w: 1 };
run("vary-same", () => assert.deepStrictEqual(vary, vary));
run("vary-data", () => assert.deepStrictEqual(vary, { v: 0, w: 1 } as V));`),
  row("AG-5 a getter that throws: the first comparison to throw is run twice, and inspecting swallows", `interface T { t: number; w: number }
const bad: T = { get t(): number { log.push("t"); throw new Error("boom"); }, w: 1 };
run("same", () => assert.deepStrictEqual(bad, bad));
run("first", () => assert.deepStrictEqual(bad, { t: 1, w: 1 } as T));
run("second", () => assert.deepStrictEqual(bad, { t: 1, w: 2 } as T));
let q = 0;
const late: T = { get t(): number { log.push("late"); if (q++ > 0) throw new Error("again"); return 1; }, w: 1 };
run("in-message", () => assert.deepStrictEqual(late, { t: 1, w: 2 } as T));`),
  row("AG-6 objects that hold themselves, and a getter chain", `interface N { n: N | null; x: number }
const make = (tag: string, x: number): N => {
  const o: N = { n: null, get x(): number { log.push(tag); return x; } };
  o.n = o;
  return o;
};
const a = make("g", 1);
run("same", () => assert.deepStrictEqual(a, a));
run("eq", () => assert.deepStrictEqual(a, make("h", 1)));
run("ne", () => assert.deepStrictEqual(a, make("h", 2)));
run("not", () => assert.notDeepStrictEqual(a, make("h", 1)));
interface O { o: O | null; d: number }
const chain = (i: number): O => ({ get o(): O | null { log.push("o" + i); return i < 3 ? chain(i + 1) : null; }, d: i });
run("chain", () => assert.deepStrictEqual(chain(0), chain(1)));`),
  row("AG-7 util.isDeepStrictEqual never reads identical references and never inspects", `import { isDeepStrictEqual } from "node:util";
` + ONE + `run("iso", () => console.log(isDeepStrictEqual(g, g), isDeepStrictEqual(g, j), isDeepStrictEqual(g, h), isDeepStrictEqual([g], [g])));`),
  row("AG-8 NaN and -0 inside one object stay equal to themselves", `const o = { n: NaN, z: -0, get g(): number { log.push("g"); return NaN; } };
run("same", () => assert.deepStrictEqual(o, o));
run("not", () => assert.notDeepStrictEqual(o, o));`),
  row("AG-9 a comparison that throws inside a getter leaves the one around it its cycle memo", CYCLES + `const noisy = loop(() => { try { isDeepStrictEqual(bad, fine); } catch (e) { log.push("c"); } return 1; });
const a = loop(() => 1), b = loop(() => 1), c = loop(() => 1);
run("outer", () => console.log(isDeepStrictEqual(noisy, a)));
run("later", () => console.log(isDeepStrictEqual(noisy, b), isDeepStrictEqual(c, a)));
run("assert", () => { assert.deepStrictEqual(noisy, c); assert.deepStrictEqual(b, c); });`),
  row("AG-10 members are read in the order the literals spell, not the type's or the sorted one", `interface T { u: number; a: number }
const mk = (tag: string, a: number): T => ({ a, get u(): number { log.push(tag); return 2; } });
run("differs first", () => assert.notDeepStrictEqual(mk("g", 1), mk("h", 9)));
interface U { u: number; n: number }
const both = (): U => ({ get u(): number { log.push("u"); return 1; }, get n(): number { log.push("n"); return 2; } });
run("uunn", () => assert.deepStrictEqual(both(), both()));
run("uunnunun", () => assert.notDeepStrictEqual(both(), both()));
interface P { q: T; d: U }
const outer = (tag: string): P => ({ q: mk(tag, 1), d: both() });
run("nested", () => assert.deepStrictEqual(outer("g"), outer("h")));`),
  row("AG-11 literals that spell different orders keep the stored order", `interface T { u: number; a: number }
const mk = (tag: string, a: number): T => ({ a, get u(): number { log.push(tag); return 2; } });
const other: T = { get u(): number { log.push("o"); return 2; }, a: 1 };
run("differs first", () => assert.notDeepStrictEqual(mk("g", 1), mk("h", 9)));
run("against the other", () => assert.deepStrictEqual(other, mk("h", 1)));`),
  row("AG-12 a getter chain without an end stops at the member that differs", `import { isDeepStrictEqual } from "node:util";
interface O { o: O | null; d: number }
const chain = (d: number): O => ({ d, get o(): O | null { return chain(d + 1); } });
console.log(isDeepStrictEqual(chain(0), chain(1)));
run("fails", () => assert.deepStrictEqual(chain(0), chain(1)));`),
  row("AG-13 equal cycles use up the one retry", CYCLES + `run("cycle", () => console.log(isDeepStrictEqual(ring(), ring())));
run("thrown", () => console.log(isDeepStrictEqual(bad, fine)));
run("again", () => assert.deepStrictEqual(bad, fine));`),
  row("AG-14 so do dynamic ones, and unequal finite ones don't", CYCLES + `run("finite", () => console.log(isDeepStrictEqual(ring(), { n: { n: null, x: 1 }, x: 1 } as N)));
const u: any = { a: 1 }; u.self = u;
const v: any = { a: 1 }; v.self = v;
run("dynamic", () => assert.deepStrictEqual(u, v));
run("thrown", () => assert.deepStrictEqual(bad, fine));`),
  row("AG-15 without a cycle before it, the first comparison to throw is retried", CYCLES + `run("finite", () => console.log(isDeepStrictEqual(ring(), { n: { n: null, x: 1 }, x: 1 } as N)));
run("thrown", () => assert.deepStrictEqual(bad, fine));
run("again", () => assert.deepStrictEqual(bad, fine));`),
  row("AG-16 a comparison whose retry throws too leaves nothing to the next ones", CYCLES + `let boom = true;
const p = loop(() => { if (boom) throw new Error("b"); return 1; }), q = loop(() => 1), r = loop(() => 1);
for (let i = 0; i < 3; i++) run("throws", () => assert.deepStrictEqual(p, q));
boom = false;
run("clean", () => { assert.deepStrictEqual(p, r); assert.deepStrictEqual(p, q); assert.deepStrictEqual(r, q); });`),
  row("AG-17 an assertion failing inside a getter inspects an open value again", `interface N { n: N | null; d: number; x: number }
let inner = false;
const other: N = { n: null, d: 5, x: 1 };
const o: N = { n: null, d: 1, get x(): number {
  log.push(inner ? "xi" : "xo");
  if (!inner) { inner = true; try { assert.deepStrictEqual(o, other); } catch (e) { log.push("caught"); } inner = false; }
  return 1;
} };
run("nested", () => assert.deepStrictEqual(o, { n: null, d: 2, x: 1 } as N));`),
  row("AG-18 comparing small cycles far down the stack needs little of it", CYCLES + `const down = (n: number, f: () => boolean): boolean => n === 0 ? f() : !down(n - 1, f);
console.log(down(4000, () => isDeepStrictEqual(loop(() => 1), loop(() => 1))));`),
  row("AG-19 a Map's entries are compared in the order of the expected one", `interface T { a: number; u: number }
const mk = (tag: string): T => ({ a: 1, get u(): number { log.push(tag); return 1; } });
const m = (...keys: string[]): Map<string, T> => new Map(keys.map((k): [string, T] => [k, mk(k)]));
run("order", () => assert.deepStrictEqual(m("a", "b", "c"), m("c", "a", "b")));
run("missing", () => assert.notDeepStrictEqual(m("a", "b"), m("b", "x")));`),
  row("AG-20 comparing getters is no identity test: a program that hands on converted records still builds", `interface Opts { host: string; port?: number }
interface Conf { host: string; port: number }
const conf = (tag: string): Conf => ({ host: "h", get port(): number { log.push(tag); return 80; } });
const o: Opts = { host: "h", port: 80 };
const c = o as Conf;
run("cast", () => assert.deepStrictEqual(c, conf("e")));
function ready(x: Opts): x is Conf { return x.port !== undefined; }
if (ready(o)) { const k: Conf = o; run("guard", () => assert.deepStrictEqual(k, conf("f"))); }
interface A { t: Conf; n: string | null }
interface B { t: Conf; n: string }
const a: A = { t: conf("a"), n: "x" };
const b = a as B;
run("null", () => assert.deepStrictEqual(b, { t: conf("b"), n: "x" } as B));
console.log(c.port, o.port, a.n, b.n);`),
  row("AG-21 so does one that hands on converted arrays and tuples", `interface T { a: number; u: number }
const mk = (tag: string): T => ({ a: 1, get u(): number { log.push(tag); return 2; } });
const pair: readonly [T, T] = [mk("p"), mk("q")];
const list: readonly T[] = pair;
run("tuple", () => assert.deepStrictEqual(list, [mk("g"), mk("h")]));
const maybe: (T | undefined)[] = [mk("m")];
const all = maybe as T[];
run("array", () => assert.deepStrictEqual(all, [mk("n")]));
console.log(list.length, all.length, maybe.length);`),
  row("AG-22 so does one that converts a record it compares nowhere", `interface T { a: number; u: number }
interface P { items: T[]; n?: number }
interface Q { items: T[]; n: number }
const mk = (tag: string): T => ({ a: 1, get u(): number { log.push(tag); return 2; } });
const total = (q: Q): number => q.items.length + q.n;
const p: P = { items: [mk("a")], n: 3 };
console.log(total(p as Q), p.n);
const x: Q = { items: [mk("g")], n: 1 }, y: Q = { items: [mk("h")], n: 1 };
run("eq", () => assert.deepStrictEqual(x, y));`),
  row("AG-23 a value compared with one it holds (a history's state with the one before) is read to the end", `import { isDeepStrictEqual } from "node:util";
interface State { total: number; prev: State | null }
const after = (prev: State | null): State => ({ get total(): number { log.push("t"); return 1; }, prev });
let s = after(null);
for (let i = 0; i < 5; i++) s = after(s);
run("prev", () => assert.notDeepStrictEqual(s, s.prev!));
run("older", () => console.log(isDeepStrictEqual(s, s.prev!.prev!)));`),
  row("AG-24 an object met twice without a cycle is read each time, in members, arrays and Maps", `interface L { v: number }
interface P { l: L; r: L[]; m: Map<string, L> }
const leaf = (tag: string): L => ({ get v(): number { log.push(tag); return 1; } });
const a = leaf("a"), b = leaf("b");
const p = (x: L, y: L): P => ({ l: x, r: [x, y], m: new Map([["k", x], ["n", y]]) });
run("twice", () => assert.deepStrictEqual(p(a, a), p(b, b)));
run("crossed", () => assert.deepStrictEqual(p(a, b), p(b, a)));
run("one", () => assert.deepStrictEqual(p(a, a), p(a, b)));`),
  row("AG-25 a getter that throws once: the retry answers", `interface T { t: number; w: number }
const once = (): T => { let n = 0; return { get t(): number { log.push("t"); if (n++ === 0) throw new Error("once"); return 1; }, w: 1 }; };
run("retried", () => assert.deepStrictEqual(once(), { t: 1, w: 1 } as T));
run("spent", () => assert.deepStrictEqual(once(), { t: 1, w: 1 } as T));`),
  row("AG-26 rings of different lengths, and a long list against its own tail, need little stack", `import { isDeepStrictEqual } from "node:util";
interface S { prev: S | null; sum: number }
const at = (prev: S | null): S => ({ prev, get sum(): number { return 1; } });
const list = (n: number): S => { let t = at(null); for (let i = 1; i < n; i++) t = at(t); return t; };
const ring = (n: number): S => { const first = at(null); let t = first; for (let i = 1; i < n; i++) t = at(t); first.prev = t; return first; };
const long = list(20000);
console.log(isDeepStrictEqual(ring(60), ring(61)), isDeepStrictEqual(long, long.prev!), isDeepStrictEqual(ring(1), long));`),
  row("AG-27 comparisons between awaits and in a generator", `import { isDeepStrictEqual } from "node:util";
interface T { a: number; u: number }
const mk = (tag: string, u = 1): T => ({ a: 1, get u(): number { log.push(tag); return u; } });
const text = async (s: string): Promise<string> => { log.push("m"); return s; };
function* each(): Generator<boolean> { yield isDeepStrictEqual(mk("g"), mk("h")); assert.notDeepStrictEqual(mk("i"), mk("j")); }
async function main(): Promise<void> {
  assert.deepStrictEqual(mk("a"), mk("b"), await text("x"));
  try { assert.deepStrictEqual(await Promise.resolve(mk("c")), mk("d", 3), await text("bad")); }
  catch (e) { log.push((e as Error).message.split("\\n")[0]!); } finally { log.push("f"); }
  try { for (const v of each()) log.push(String(v)); } catch (e) { log.push((e as Error).name); }
  console.log(log.join(","));
}
void main();`),
];

describeRows("assert deep equality: getter runs (GH #884)", ROWS);
