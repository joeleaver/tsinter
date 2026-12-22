/* GH #895, #886: a function-typed slot holding undefined still holds it after
 * the value is converted to another function type (fn-adapter-factory.ts, the
 * emitter's arityWiden) or boxed into a dynamic value (dynFnBox). A copy of a
 * record whose members an accessor may satisfy converts its unused accessor
 * slots this way, so an adapter over an empty one read as an accessor. */
import { describe, test } from "vitest";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("func-slot-undef");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const ROWS: Row[] = [
  row(
    "FU-01 a sealed Partial copy with a getter and a data field is not frozen",
    `interface K { a: number; b: number }
const other: K = { a: 1, get b(): number { return 9; } };
const g: K = { get a(): number { return 1; }, b: 5 };
const q: Partial<K> = g;
Object.seal(q);
console.log(Object.isFrozen(q), Object.isSealed(q), other.b);
`,
  ),
  row(
    "FU-02 nor is one whose members are all data",
    `interface K { a: number; b: number }
const other: K = { a: 1, get b(): number { return 9; } };
const d: K = { a: 1, b: 2 };
const qd: Partial<K> = d;
Object.seal(qd);
console.log(Object.isFrozen(qd), Object.isSealed(qd), qd.a, qd.b, "a" in qd);
console.log(other.b);
`,
  ),
  row(
    "FU-03 a data field reads and writes through the copy (GH #895)",
    `interface T { u: number | undefined; n: number }
const other: T = { u: 1, get n(): number { return 9; } };
const h: T = { get u(): number | undefined { return 4; }, n: 2 };
const q: Partial<T> = h;
console.log(q.n, other.n);
q.n = 7;
console.log(q.n);
`,
  ),
  row(
    "FU-04 member types without undefined: number, string, boolean, array, record, function",
    `interface M { n: number; s: string; b: boolean; a: number[]; r: { x: number; y: number }; f: (x: number) => number }
let runs = 0;
const acc: M = { get n(): number { runs++; return 1; }, get s(): string { runs++; return "s"; }, get b(): boolean { runs++; return true; }, get a(): number[] { runs++; return [1]; }, get r(): { x: number; y: number } { runs++; return { x: 1, y: 2 }; }, get f(): (x: number) => number { runs++; return (x) => x * 2; } };
const data: M = { n: 5, s: "t", b: false, a: [2, 3], r: { x: 3, y: 4 }, f: (x) => x + 1 };
const q: Partial<M> = data;
console.log(q.n, q.s, q.b, q.a, q.r, q.f?.(1), runs);
Object.seal(q);
console.log(Object.isFrozen(q), Object.isSealed(q), runs);
const p: Partial<M> = acc;
console.log(p.n, runs, p.s, runs, p.b, p.a, p.r, p.f?.(4), runs);
Object.seal(p);
console.log(Object.isFrozen(p), Object.isSealed(p), runs);
`,
  ),
  row(
    "FU-05 supplied getters and setters, seen through the copy, run as often as in Node and read live state",
    `interface K { a: number; b: number }
let runs = "";
const store = { n: 1 };
const live: K = { get a(): number { runs += "a"; return store.n; }, set a(v: number) { runs += "A"; store.n = v; }, b: 2 };
const other: K = { a: 3, get b(): number { runs += "b"; return 9; } };
const only: K = { set a(v: number) { runs += "S"; }, b: 4 };
const q: Partial<K> = live;
const o: Partial<K> = other;
const s: Partial<K> = only;
console.log(q.a, q.b, "[" + runs + "]");
store.n = 5;
console.log(q.a, "[" + runs + "]");
console.log(o.a, o.b, s.a, s.b, "[" + runs + "]");
console.log("a" in s, "b" in s, Object.isFrozen(s), "[" + runs + "]");
`,
  ),
  row(
    "FU-06 copies by argument, return, generic, array, nested record and tuple",
    `interface K { a: number; b: number }
interface W { a: number | string; b?: number }
const o: K = { get a(): number { return 1; }, get b(): number { return 2; } };
const d: K = { a: 5, b: 6 };
function arg(p: Partial<K>): string { return p.a + ":" + p.b + ":" + ("a" in p); }
function ret(k: K): Partial<K> { return k; }
function gen<T extends Partial<K>>(t: T): number | undefined { return t.b; }
console.log(arg(d), arg(o), ret(d).a, ret(o).a, gen(d), gen(o));
const arr: Partial<K>[] = [d, o];
console.log(arr[0]!.a, arr[1]!.a);
const ks: K[] = [d, o];
const ps: Partial<K>[] = ks;
console.log(ps.map((p) => p.a));
const n: { k: Partial<K> } = { k: d };
console.log(n.k.b);
const nn: { k: K } = { k: d };
const np: { k: Partial<K> } = nn;
console.log(np.k.b);
const t: [Partial<K>, number] = [d, 1];
console.log(t[0].a);
`,
  ),
  row(
    "FU-07 a copy back to the full type, and function-typed members on either side",
    `interface K { a: number; b: number }
let runs = "";
const live: K = { get a(): number { runs += "a"; return 1; }, b: 2 };
const other: K = { a: 3, get b(): number { runs += "b"; return 9; } };
const back = (p: Partial<K>): K => p as K;
const x = back(live), y = back(other), z = back({ a: 1, b: 2 });
console.log(x.a, x.b, y.a, y.b, z.a, z.b, "[" + runs + "]");
interface F { cb: (n: number) => number; k: number }
const f1: F = { get cb(): (n: number) => number { runs += "c"; return (n) => n + 1; }, k: 1 };
const f2: F = { cb: (n) => n * 2, get k(): number { runs += "k"; return 5; } };
const g1: Partial<F> = f1, g2: Partial<F> = f2;
console.log(g1.cb?.(1), g1.k, g2.cb?.(4), g2.k, "[" + runs + "]");
`,
  ),
  row(
    "FU-08 an optional function field; a function read past an array's end into another signature: result, void, fewer parameters, rest, record-array result",
    `const fs: ((x: number) => number)[] = [(x) => x];
const h: (x: number) => number | undefined = fs[3]!;
console.log(h === undefined, typeof h);
const v: (x: number, y: number) => number = fs[3]!;
console.log(v === undefined, typeof v);
const v2: (x: number, y: number) => number = fs[0]!;
console.log(v2 === undefined, typeof v2, v2(3, 4), v2 === (fs[0] as unknown));
const m: (x: number) => void = fs[4]!;
console.log(m === undefined, typeof m);
const gs: ((x: number) => number | undefined)[] = fs;
console.log(gs[2] === undefined, gs.length, gs[0]!(4));
interface S { f?: (x: number) => void; k: number }
interface D { f?: (x: number) => void; k?: number }
const s: S = { k: 1 };
const q: D = s;
console.log(q.f === undefined, "f" in q, typeof q.f, q.k);
q.f?.(1);
const q2: D = { k: 1, f: (x) => { console.log("ran", x); } } as S;
console.log(q2.f === undefined, "f" in q2, typeof q2.f);
q2.f?.(1);
const rest: (...xs: number[]) => number = (...xs) => xs.length;
const rs = [rest];
const r1: (a: number, b: number) => number = rs[0]!;
const r2: (a: number, b: number) => number = rs[2]!;
console.log(r1(1, 2), r2 === undefined);
const ws: (() => { a: number; b: number }[])[] = [() => [{ a: 1, b: 2 }]];
const w1: () => { a: number }[] = ws[0]!;
const w2: () => { a: number }[] = ws[1]!;
console.log(w1()[0]!.a, w2 === undefined);
function call(cb: (x: number) => number | undefined): string { return cb ? "has " + cb(1) : "none"; }
console.log(call(fs[0]!), call(fs[9]!));
class C { cb: (x: number) => number; constructor(cb: (x: number) => number) { this.cb = cb; } }
const rec: { cb: (x: number) => number | undefined } = new C(fs[7]!);
console.log(rec.cb === undefined);
`,
  ),
  row(
    "FU-09 the same through a ternary, a Map, a return, a constructor and an array of adapted functions with a hole",
    `const fs: ((x: number) => number)[] = [(x) => x + 1];
const cond = fs.length > 0;
const t: (x: number) => number | undefined = cond ? fs[2]! : fs[0]!;
console.log(t === undefined);
const m = new Map<string, (x: number) => number | undefined>();
m.set("a", fs[1]!);
m.set("b", fs[0]!);
console.log(m.get("a") === undefined, m.has("a"), m.get("b")!(1));
function ret(i: number): (x: number, y: string) => number { return fs[i]!; }
console.log(ret(0)(1, "z"), ret(1) === undefined);
class D { cb: (x: number) => number | undefined; constructor(cb: (x: number) => number | undefined) { this.cb = cb; } }
console.log(new D(fs[1]!).cb === undefined, new D(fs[0]!).cb(2));
const ws: ((x: number, y: number) => number)[] = fs;
console.log(ws[0]!(1, 2), ws[1] === undefined);
const hole: ((x: number) => number)[] = [];
hole[2] = (x) => x;
const wh: ((x: number, y: number) => number)[] = hole;
console.log(wh[0] === undefined, wh[2]!(5, 6));
try { t(1); } catch (e) { console.log("threw"); }
`,
  ),
  row(
    "FU-10 into unknown and back",
    `const fs: ((x: number) => number)[] = [(x) => x];
const u: unknown = fs[3];
console.log(u === undefined, typeof u);
const h = u as (x: number) => number | undefined;
console.log(h === undefined, typeof h);
`,
  ),
  row(
    "FU-11 into any",
    `const fs: ((x: number) => number)[] = [(x) => x];
const a: any = fs[3];
console.log(a === undefined, typeof a);
const o: { f: any } = { f: fs[5] };
console.log(o.f === undefined, typeof o.f);
`,
  ),
  row(
    "FU-12 a record's function field and array elements into dynamic code",
    `const fs: ((x: number) => number)[] = [(x) => x];
const r: { f: (x: number) => number; k: number } = { f: fs[4]!, k: 1 };
const u: unknown = r;
const v = u as { f: unknown };
console.log(v.f === undefined, typeof v.f);
const a: any = fs[2];
try { a(1); } catch (e) { console.log((e as Error).message); }
const list: any[] = [fs[0], fs[1]];
console.log(typeof list[0], typeof list[1]);
`,
  ),
  row(
    "FU-13 converted to a wider result or more parameters: === undefined, typeof, ?.(), ??, ||, a call; a real function beside each",
    `const fs: ((x: number) => string)[] = [(x) => "v" + x];
const h: (x: number) => string | number = fs[3]!;
const w: (x: number, y: number) => string = fs[3]!;
const ok: (x: number) => string | number = fs[0]!;
const ok2: (x: number, y: number) => string = fs[0]!;
const other = (x: number): string | number => "other" + x;
const other2 = (x: number, y: number): string => "other" + (x + y);
console.log(h === undefined, w === undefined, ok === undefined, ok2 === undefined);
console.log(typeof h, typeof w, typeof ok, h == null, !h, Boolean(w), Boolean(ok2));
console.log(h?.(1), w?.(1, 2), ok?.(1), ok2?.(1, 2));
console.log((h ?? other)(1), (w ?? other2)(1, 2), (ok ?? other)(1), (ok2 ?? other2)(1, 2));
console.log((h || other)(1), (w || other2)(1, 2), (ok || other)(1));
try { h(1); } catch (e) { console.log((e as Error).name, (e as Error).message); }
try { w(1, 2); } catch (e) { console.log((e as Error).name, (e as Error).message); }
`,
  ),
  row(
    "FU-14 handed to array callbacks, one of them over an empty array",
    `const fs: ((x: number) => string)[] = [(x) => "v" + x];
const h: (x: number) => void = fs[3]!;
const w: (x: number, y: number) => string = fs[4]!;
const ok: (x: number) => void = fs[0]!;
const ok2: (x: number, y: number) => string = fs[0]!;
const other = (x: number): void => { console.log("other", x); };
const other2 = (x: number, y: number): string => "other2 " + (x + y);

const t = (n: string, f: () => void): void => { try { f(); console.log(n, "ok"); } catch (e) { console.log(n, (e as Error).message); } };
t("map", () => { [1].map(w!); });
t("mapempty", () => { ([] as number[]).map(w!); });
t("forEach", () => { [1].forEach(h!); });
t("forEachempty", () => { ([] as number[]).forEach(h!); });
t("okmap", () => { console.log([1, 2].map(ok2)); });
`,
  ),
  row(
    "FU-15 handed to timers, nextTick, queueMicrotask and an emitter",
    `import { EventEmitter } from "node:events";
const zs: (() => string)[] = [() => "z"];
const h: () => void = zs[3]!;
const ok: () => void = zs[0]!;
const t = (n: string, f: () => void): void => { try { f(); console.log(n, "ok"); } catch (e) { console.log(n, (e as Error).message); } };
t("timeout", () => { clearTimeout(setTimeout(h, 0)); });
t("immediate", () => { clearImmediate(setImmediate(h)); });
t("tick", () => { process.nextTick(h); });
t("micro", () => { queueMicrotask(h); });
const e = new EventEmitter();
t("on", () => { e.on("x", h); });
t("once", () => { e.once("x", h); });
t("off", () => { e.off("x", h); });
t("okon", () => { e.on("x", ok); e.emit("x"); e.off("x", ok); console.log(e.listenerCount("x")); });
setTimeout(ok, 0);
`,
  ),
  row(
    "FU-17 optional callback field, missing and undefined, beside a checked value lacking a key: record copy, array element, argument",
    `interface R { id: number; note: string }
function first(u: unknown): R { const l = u as [R, number]; const [r] = l; return r; }
const r = first(JSON.parse("[{\\"id\\":1},2]"));
const c: R = { ...r };
console.log("note" in c, Object.keys(c));
interface A { cb?: (x: number) => string; n: number; m: number }
interface B { cb?: (x: number) => string; n: number }
function show(b: B): void { console.log("cb" in b, b.cb === undefined, b.cb?.(1), b.n); }
const a: A = { n: 1, m: 1 }; const u: A = { cb: undefined, n: 2, m: 1 }; const f: A = { cb: (x) => "v" + x, n: 3, m: 1 };
const as: A[] = [{ n: 4, m: 1 }, { cb: undefined, n: 5, m: 1 }];
show(a); show(u); show(f); show(as[0]!); show(as[1]!);
const b: B = a; console.log(b.cb === undefined, b.cb?.(1), b.n);
`,
  ),
  row(
    "FU-18 optional callback field of a class instance, a missing one and an undefined one",
    `interface R { id: number; note: string }
function first(u: unknown): R { const l = u as [R, number]; const [r] = l; return r; }
const r = first(JSON.parse("[{\\"id\\":1},2]"));
const c: R = { ...r };
console.log("note" in c, Object.keys(c));
interface A { cb?: (x: number) => string; n: number; m: number }
interface B { cb?: (x: number) => string; n: number }
function show(b: B): void { console.log(b.cb === undefined, b.cb?.(1), b.n); }
class C { cb?: (x: number) => string; n = 1; m = 2; }
show(new C());
const a: A = { n: 1, m: 1 }; const u: A = { cb: undefined, n: 2, m: 1 };
show(a); show(u);
`,
  ),
  row(
    "FU-19 optional callback field, missing: in, keys, spread, ?.()",
    `interface R { id: number; note: string }
function first(u: unknown): R { const l = u as [R, number]; const [r] = l; return r; }
const r = first(JSON.parse("[{\\"id\\":1},2]"));
const c: R = { ...r };
console.log("note" in c, Object.keys(c));

interface A { cb?: (x: number) => string; n: number }
interface B { cb?: (x: number) => string; n: number }
function show(b: B): void {
  console.log("cb" in b, Object.keys(b), b.cb === undefined);
  b.cb?.(1);
  const s = { ...b };
  console.log("cb" in s, Object.keys(s), s.cb === undefined, s.n);
}

const a: A = { n: 1 };
const b: B = a;
show(b);
`,
  ),
  row(
    "FU-20 optional callback field, undefined: in, keys, spread, ?.()",
    `interface R { id: number; note: string }
function first(u: unknown): R { const l = u as [R, number]; const [r] = l; return r; }
const r = first(JSON.parse("[{\\"id\\":1},2]"));
const c: R = { ...r };
console.log("note" in c, Object.keys(c));

interface A { cb?: (x: number) => string; n: number }
interface B { cb?: (x: number) => string; n: number }
function show(b: B): void {
  console.log("cb" in b, Object.keys(b), b.cb === undefined);
  b.cb?.(1);
  const s = { ...b };
  console.log("cb" in s, Object.keys(s), s.cb === undefined, s.n);
}

const a: A = { cb: undefined, n: 1 };
const b: B = a;
show(b);
`,
  ),
];

/** An optional callback field whose function type would change is refused
 * at compile time, so no missing callback reaches an adapter. */
const REFUSED = row("FU-21", `interface A { cb?: (x: number) => string; n: number }
interface B { cb?: (x: number) => void; n: number }
const a: A = { n: 1 };
const b: B = a;
b.cb?.(1);
console.log(b.cb === undefined);
`);

/** SEMANTICS.md S119 (k): a then handler holding undefined stops by name,
 * converted or not, even on a promise that rejects (Node prints "no"). */
const STOP = row("FU-16", `console.log("start");
const fs: ((x: number) => string)[] = [(x) => "v" + x];
const zs: (() => string)[] = [() => "z"];
async function main(): Promise<void> {
  const h: (x: number) => void = fs[3]!;
  const p: Promise<number> = Promise.reject(new Error("no"));
  try { await p.then(h); console.log("fulfilled"); } catch (e) { console.log((e as Error).message); }
}
main();
`);

describe("an empty function slot stays empty through a conversion (GH #895, #886)", () => {
  for (const r of ROWS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});

test("FU-16 a converted then handler holding undefined stops by name (SEMANTICS.md S119 (k))", async () => {
  for (const lane of ["wasm", "wasm-native"] as const) await checkFenced(scratch, STOP, lane, "start\n", "a promise handler holding undefined");
});

test("FU-21 an optional callback field converted to another function type is refused (SC2002)", async () => {
  for (const lane of ["wasm", "wasm-native"] as const) await checkRefuses(scratch, REFUSED, "does not lift into", undefined, lane);
});
