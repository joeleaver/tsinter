/* GH #917, #921: a promise-typed value that really holds `undefined` (a
 * missing array element, a skipped optional call, a field never set) is
 * Node's `undefined` wherever a promise is taken. Every case runs beside a
 * chain that logs its turns (`t0 t1 ...`), so a value that settles a turn
 * early or late changes the output. */
import { describe, test } from "vitest";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("empty-promise-values");

const PRELUDE = `export {};
const out: string[] = []; const log = (s: string): void => { out.push(s); };
async function ticks(n: number): Promise<void> { for (let i = 0; i < n; i++) { log("t" + i); await null; } }
const wait = (): Promise<void> => new Promise((r) => { setTimeout(r, 1); });
async function run(name: string, f: () => Promise<void>): Promise<void> {
  out.length = 0; const t = ticks(9);
  try { await f(); } catch (e) { log("threw " + (e instanceof Error ? e.name + ":" + e.message : String(e))); }
  await t; await wait(); console.log(name + " " + out.join(" "));
}
class Animal { n: string; constructor(n: string) { this.n = n; } speak(): string { return this.n; } }
class Dog extends Animal { speak(): string { return "woof " + this.n; } }
const none: Promise<number>[] = [];
const dogs: Animal[] = [new Dog("a")];
async function mk(): Promise<Animal> { return new Dog("b"); }
const pets: Promise<Animal>[] = [mk()];
const bools: Promise<boolean>[] = [Promise.resolve(true)];
const strs: Promise<string>[] = [Promise.resolve("s")];
async function num(n: number): Promise<number> { await null; return n; }
`;

const MAIN = `
for (const [name, f] of cases) await run(name, f);
`;

/** One program out of `cases`: declarations, then named async bodies. */
const row = (id: string, decls: string, cases: string): Row => ({
  id,
  files: { "main.ts": `${PRELUDE}${decls}const cases: [string, () => Promise<void>][] = [\n${cases}];${MAIN}` },
});

const SOURCES = `const arrow = async (n: number): Promise<number> => n * 2;
function maybe(b: boolean): Promise<number> { return b ? num(1) : none[4]!; }
function sure(b: boolean): Promise<number> { if (b) return num(1); return arrow(4); }
function rec(n: number): Promise<number> { return n === 0 ? none[0]! : rec(n - 1); }
function rec2(n: number): Promise<number> { return n === 0 ? num(7) : rec2(n - 1); }
async function take(p: Promise<number>): Promise<number> { const v = await p; return v; }
async function takeSure(p: Promise<number>): Promise<number> { return (await p) + 1; }
async function dflt(p: Promise<number> = none[1]!): Promise<string> { return String(await p); }
abstract class Src { abstract get(): Promise<number>; }
class A extends Src { get(): Promise<number> { return num(3); } }
class B extends Src { get(): Promise<number> { return none[2]!; } }
class C { p!: Promise<number>; q?: Promise<number>; async m(): Promise<number> { return this.p; } n(): Promise<number> { return this.q!; } static s(): Promise<number> { return none[1]!; } }
interface Svc { get(i: number): Promise<number>; }
const svc: Svc = { get: (i) => none[i]! };
const svc2: Svc = { async get(i) { return i; } };
function id<T>(x: T): T { return x; }
let slot: Promise<number> | undefined;
function late(): Promise<number> { return lateP; }
var lateP: Promise<number> = num(9);
function chooser(k: number): () => Promise<number> { return k === 0 ? () => none[0]! : () => num(k); }
`;

const HANDED_ON = `async function reass(p: Promise<number>, b: boolean): Promise<number> { if (b) p = none[3]!; return await p; }
async function capt(p: Promise<number>): Promise<number> { const f = async (): Promise<number> => await p; return f(); }
async function capset(p: Promise<number>): Promise<number> { const f = (): void => { p = none[0]!; }; f(); return p; }
function both(p: Promise<number>): Promise<number> { return p; }
function even(n: number, p: Promise<number>): Promise<number> { return n === 0 ? p : odd(n - 1, p); }
function odd(n: number, p: Promise<number>): Promise<number> { return n === 0 ? none[0]! : even(n - 1, p); }
async function opt(p?: Promise<number>): Promise<string> { return String(await p); }
async function ap(f: (p: Promise<number>) => Promise<number>, p: Promise<number>): Promise<number> { return await f(p); }
const g1 = (): Promise<number> => num(1); let g2 = (): Promise<number> => num(1); g2 = () => none[0]!;
class Q { tail!: Promise<void>; push(f: () => Promise<void>): Promise<void> { const prev = this.tail; const next = (async () => { await prev; await f(); })(); this.tail = next; return next; } }
class P1 { go(p: Promise<number>): Promise<number> { return p; } } class P2 extends P1 { override go(p: Promise<number>): Promise<number> { return super.go(p); } }
type Node1 = { v: number; next: Promise<{ v: number }>[] };
const uni: (Promise<number> | undefined)[] = [num(2)]; const nul: (Promise<number> | null)[] = [null];
async function vr(i: number): Promise<void> { return vnone[i]!; }
async function vaw(i: number): Promise<void> { await vnone[i]!; }
async function vcond(b: boolean): Promise<void> { if (b) return vnone[0]!; log("else"); }
async function sw(k: number): Promise<number> { switch (k) { case 0: return none[0]!; case 1: { const p = num(4); return p; } default: return -1; } }
const vnone: Promise<void>[] = [];
`;

const ROWS: Row[] = [
  // What `await p` gives for a missing element, field, map entry, unset variable, parameter or method result.
  row(
    "awaited-from-every-source",
    SOURCES,
    `  ["sure", async () => { log(String(await sure(true))); log(String(await sure(false))); }],
  ["rec", async () => { log(String(await rec(3))); log(String(await rec2(3))); }],
  ["take", async () => { log(String(await take(num(2)))); log(String(await take(none[2]!))); log(String(await takeSure(num(2)))); }],
  ["dflt", async () => { log(await dflt()); log(await dflt(num(4))); }],
  ["virt", async () => { const xs: Src[] = [new A(), new B()]; for (const x of xs) log(String(await x.get())); }],
  ["cls", async () => { const c = new C(); log(String(await c.m())); log(String(await c.n())); log(String(await C.s())); c.p = num(5); log(String(await c.m())); }],
  ["iface", async () => { log(String(await svc.get(3))); log(String(await svc2.get(3))); }],
  ["generic", async () => { log(String(await id(none[1]!))); log(String(await id(num(6)))); }],
  ["let", async () => { let p = num(1); log(String(await p)); p = none[3]!; log(String(await p)); }],
  ["letun", async () => { let p!: Promise<number>; const set = (b: boolean): void => { if (b) p = num(3); }; set(false); log(String(await p)); set(true); log(String(await p)); }],
  ["slot", async () => { log(String(await slot)); log(String(await slot!)); slot = num(8); log(String(await slot)); }],
  ["chooser", async () => { log(String(await chooser(0)())); log(String(await chooser(2)())); }],
  ["constf", async () => { const f = (): Promise<number> => none[0]!; const g = async () => 3; log(String(await f())); log(String(await g())); const p = f(); const q = g(); log(String(await p) + String(await q)); }],
  ["late", async () => { log(String(await late())); }],
  ["iife", async () => { log(String(await (async (p: Promise<number>) => await p)(none[1]!))); }],
  ["mapget", async () => { const m = new Map<string, Promise<string>>([["a", strs[0]!]]); log(await m.get("a")!); log(String(await m.get("b")!)); }],
  ["destr", async () => { const [a, b] = strs; log(String(await a)); log(String(await b!)); const { p } = new C(); log(String(await p)); }],
  ["foreach", async () => { for (const p of [none[0]!, num(2), none[1]!]) log(String(await p)); }],
  ["arith", async () => { const n = await none[0]!; log(String(n + 1) + typeof n + (n === undefined)); }],
  ["tern", async () => { const b = none.length > 0; log(String(await (b ? num(1) : none[0]!))); log(String(await (b ? none[0]! : num(1)))); }],
  ["comma", async () => { log(String(await (log("c"), none[0]!))); }],
  ["nested", async () => { log(String((await none[0]!) ?? (await num(4)))); log(String(await take(maybe(none.length === 0)))); }],
`,
  ),
  // `return p` settles at once: undefined is nothing to adopt.
  row(
    "returned-from-async-functions",
    SOURCES,
    `  ["retdog", async () => { const f = async (): Promise<Animal> => dogs[3]!; const d = await f(); log(String(d === undefined)); const g = await (async () => dogs[0]!)(); log(g.speak()); }],
  ["maybe", async () => { log(String(await maybe(true))); log(String(await maybe(false))); }],
  ["try", async () => { const f = async (i: number): Promise<number> => { try { if (i === 0) return none[0]!; return 5; } finally { log("fin"); } }; log(String(await f(0))); log(String(await f(1))); }],
  ["loop", async () => { const f = async (): Promise<number> => { for (let i = 0; i < 3; i++) { if (i === 2) return none[i]!; await null; } return 0; }; log(String(await f())); }],
`,
  ),
  // `Promise.all`, `allSettled`, `race` and `resolve`, by result type.
  row(
    "promise-statics",
    SOURCES,
    `  ["awaitdog", async () => { const d = await pets[5]!; log(String(d === undefined)); log((await pets[0]!).speak()); }],
  ["newdog", async () => { const d = await new Promise<Animal>((r) => r(dogs[7]!)); log(String(d === undefined)); }],
  ["resdog", async () => { const d = await Promise.resolve<Animal>(dogs[7]!); log(String(d === undefined)); }],
  ["alldog", async () => { const d = await Promise.all(pets.concat([pets[9]!])); log(d.length + String(d[1] === undefined) + d[0]!.speak()); }],
  ["allbool", async () => { const d = await Promise.all([bools[0]!, bools[3]!]); log(d.map((x) => String(x)).join()); log(d[1] ? "y" : "n"); }],
  ["allstr", async () => { const d = await Promise.all([strs[0]!, strs[3]!]); log(d.map((x) => String(x)).join()); }],
  ["allnum", async () => { const d = await Promise.all([num(1), none[3]!, none[9]!]); log(JSON.stringify(d) + String(d[1])); }],
  ["allspread", async () => { const zs = [...strs, strs[8]!]; const d = await Promise.all(zs); log(d.map(String).join()); }],
  ["allmap", async () => { const d = await Promise.all([1, 2].map((i) => none[i]!)); log(d.map(String).join()); }],
  ["allmapa", async () => { const d = await Promise.all([1, 2].map(async (i) => i)); log(d.map(String).join()); }],
  ["settled", async () => { const d = await Promise.allSettled([bools[0]!, bools[3]!]); for (const r of d) log(r.status === "fulfilled" ? String(r.value) : "rej"); }],
  ["race", async () => { log(String(await Promise.race([num(1), none[3]!]))); }],
  ["racem", async () => { log(String(await Promise.race([none[3]!, strs[0]!]))); log(String(await Promise.race([strs[5]!, num(1)]))); }],
  ["same", async () => { const p = num(1); log(String(Promise.resolve(p) === p)); log(String(await Promise.resolve(none[2]!))); }],
  ["rej", async () => { const bad = async (m: string): Promise<number> => { throw new Error(m); }; const l = [bad("x")]; try { await l[0]!; } catch (e) { log((e as Error).message); } try { await Promise.all([none[0]!, bad("y")]); } catch (e) { log((e as Error).message); } }],
`,
  ),
  // A method call on the empty value throws a TypeError the program can catch; a callback may return one.
  row(
    "then-catch-finally",
    SOURCES,
    `  ["thenT", async () => { try { none[3]!.then((v) => log("v" + v)); } catch (e) { log((e as Error).message); } }],
  ["thenO", async () => { try { none[3]!.then((v) => log("v" + v), () => log("r")); } catch (e) { log((e as Error).message + (e instanceof TypeError)); } }],
  ["catchT", async () => { const e = maybe(false).catch(() => 3); log(String(await e)); }],
  ["finT", async () => { await none[3]!.finally(() => log("no")); }],
  ["thenarg", async () => { const f = (): ((v: number) => void) => { log("arg"); return () => {}; }; try { none[3]!.then(f()); } catch (e) { log((e as Error).message); } }],
  ["fin", async () => { const p = num(1).finally(() => none[3]!); log(String(await p)); }],
  ["fin2", async () => { const p = num(1).finally(() => num(2)); log(String(await p)); }],
  ["thenret", async () => { const p = num(1).then(() => none[3]!); log(String(await p)); const q = num(1).then((v) => num(v + 1)); log(String(await q)); }],
  ["thenchain", async () => { log(String(await num(1).then((v) => v + 1).then((v) => maybe(v > 5)))); }],
`,
  ),
  // Parameters, closures, recursion and class hierarchies that hand a promise on.
  row(
    "passed-on-and-reassigned",
    HANDED_ON,
    `  ["reass", async () => { log(String(await reass(num(1), true))); log(String(await reass(num(1), false))); }],
  ["capt", async () => { log(String(await capt(num(1)))); log(String(await capt(none[1]!))); log(String(await capset(num(1)))); }],
  ["both", async () => { log(String(await both(num(1)))); log(String(await ap(both, none[0]!))); }],
  ["mutual", async () => { log(String(await even(4, num(1)))); log(String(await even(3, num(1)))); log(String(await even(4, none[0]!))); }],
  ["opt", async () => { log(await opt()); log(await opt(num(3))); log(await opt(none[0])); }],
  ["g", async () => { log(String(await g1())); log(String(await g2())); }],
  ["virt", async () => { const xs = [new P1(), new P2()]; for (const x of xs) { log(String(await x.go(none[0]!))); log(String(await x.go(num(2)))); } }],
  ["linked", async () => { const n: Node1 = { v: 1, next: [] }; const m = await n.next[0]!; log(String(m === undefined)); n.next.push((async () => ({ v: 2 }))()); log(String((await n.next[0]!).v)); }],
  ["loopconst", async () => { for (let i = 0; i < 3; i++) { const p = i === 1 ? none[i]! : num(i); const q = p; log(String(await q)); } }],
  ["two", async () => { const a = num(1), b = none[0]!; log(String(await a) + String(await b)); const c = await a; log(String(c)); }],
  ["args", async () => { const f = (a: number, b: number): string => String(a) + b; log(f(await none[0]!, await num(2))); }],
  ["timer", async () => { const p = new Promise<number>((r) => { setTimeout(() => r(6), 0); }); const l = [p]; log(String(await l[0]!)); log(String(await l[1]!)); }],
  ["micro", async () => { queueMicrotask(() => log("m1")); const v = await none[0]!; queueMicrotask(() => log("m2")); log(String(v)); await vr(0); log("z"); }],
`,
  ),
  // An empty `Promise<void>` in every position, and a queue whose first tail was never set.
  row(
    "void-promises",
    HANDED_ON,
    `  ["queue", async () => { const q = new Q(); const a = q.push(async () => { log("a"); }); const b = q.push(async () => { log("b"); }); await b; await a; log("done"); }],
  ["void", async () => { await vr(0); log("a"); await vaw(0); log("b"); await vcond(true); log("c"); await vcond(false); await Promise.all(vnone.concat([vnone[3]!])); log("d"); await Promise.race([vnone[0]!, vaw(1)]); log("e"); await vaw(0).then(() => vnone[0]!); log("f"); }],
  ["fire", async () => { void none[0]; void vr(1); num(1).then((v) => log("v" + v)).catch(() => log("c")); }],
  ["sw", async () => { log(String(await sw(0))); log(String(await sw(1))); log(String(await sw(2))); }],
  ["cond", async () => { const h0 = none.length === 0 && await none[0]!; const h = h0 === undefined; log(String(h)); const v = none.length > 0 ? 1 : await none[2]!; log(String(v)); }],
  ["uni", async () => { log(String(await uni[0])); log(String(await uni[5])); log(String(await nul[0])); log(String(await nul[3])); }],
`,
  ),
  // What reading a container gives: `pop`, `shift`, `at`, `find`, a map's values.
  row(
    "read-out-of-containers",
    `const pair = (): Promise<number>[] => [num(1), num(2)];
class Box { vals: Promise<number>[] = []; pop(): Promise<number> { return this.vals.pop()!; } }
class Stack<T> { items: T[] = []; pop(): T { return this.items.pop()!; } peek(): T { return this.items[0]!; } }
`,
    `  ["pop", async () => { const a = pair(); log(String(await a.pop()!)); a.pop(); log(String(await a.pop()!)); }],
  ["shift", async () => { const a = pair(); log(String(await a.shift()!)); a.shift(); log(String(await a.shift()!)); }],
  ["at", async () => { const a = pair(); log(String(await a.at(-1)!)); log(String(await a.at(7)!)); }],
  ["find", async () => { const a = pair(); log(String(await a.find((_, i) => i === 1)!)); log(String(await a.find(() => false)!)); }],
  ["findLast", async () => { const a = pair(); log(String(await a.findLast(() => false)!)); }],
  ["splice", async () => { const a = pair(); log(String(await a.splice(0, 1)[0]!)); log(String(await a.splice(0, 0)[0]!)); }],
  ["reduce", async () => { const a = pair(); log(String(await a.reduce((x, y) => y, none[0]!))); log(String(await a.reduce((x, y) => none[0]!))); }],
  ["box", async () => { log(String(await new Box().pop())); const s = new Stack<Promise<number>>(); log(String(await s.pop())); log(String(await s.peek())); s.items.push(num(5)); log(String(await s.pop())); }],
  ["mapvals", async () => { const m = new Map([[1, none[0]!]]); for (const v of m.values()) log(String(await v)); for (const [, v] of m) log(String(await v)); m.forEach((v) => { void (async () => log("fe" + await v))(); }); }],
  ["slice", async () => { for (const p of pair().concat(none).slice(1)) log(String(await p)); const [, , z] = pair(); log(String(await z!)); }],
  ["foreach", async () => { [none[0]!, num(1)].forEach(async (p) => log("f" + await p)); }],
  ["callback", async () => { const r = [none[0]!].map((p) => p); log(String(await r[0]!)); const h = [num(1)].map(async (p) => (await p) + 1); log(String(await h[0]!)); }],
`,
  ),
  // Constants that read one another: sixty in a chain, each read twice by the
  // next (a build that asks again for every read never ends), and functions
  // that call each other, one of which gives an empty value at the end.
  row(
    "chained-constants",
    `const yes = none.length === 0;
function ping(k: number): Promise<number> { const a = k === 0 ? num(1) : pong(k - 1); const b = yes ? a : a; return b; }
function pong(k: number): Promise<number> { const a = k === 0 ? none[0]! : ping(k - 1); const b = yes ? a : a; return b; }
function chain(p0: Promise<number>): Promise<number> {
${Array.from({ length: 60 }, (_, i) => `  const p${i + 1} = yes ? p${i} : p${i};\n`).join("")}  return p60;
}
`,
    `  ["full", async () => { log(String(await chain(num(1)))); }],
  ["empty", async () => { log(String(await chain(none[0]!))); }],
  ["mutual", async () => { for (const k of [0, 1, 2, 3]) { log(String(await ping(k))); log(String(await pong(k))); } }],
`,
  ),
  row(
    "optional-call-results",
    `class K { p(): Promise<number> { return num(1); } }
const ks: K[] = [new K()]; const fs: (() => Promise<string>)[] = [async () => "f"];
async function ret(i: number): Promise<number | undefined> { return ks[i]?.p(); }
const arrow = async (i: number): Promise<string | undefined> => fs[i]?.();
`,
    `  ["await", async () => { log(String(await ks[0]?.p())); log(String(await ks[3]?.p())); log(String(await fs[3]?.())); }],
  ["return", async () => { log(String(await ret(0))); log(String(await ret(3))); }],
  ["arrow", async () => { log(String(await arrow(0))); log(String(await arrow(3))); }],
`,
  ),
];

describe("an empty promise-typed value is Node's undefined (GH #917, #921)", () => {
  for (const r of ROWS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});
