/* A generic interface member whose one function keeps the interface's own
 * type parameters (SEMANTICS.md S173; types/kept-member.ts,
 * calls/kept-member.ts). Nothing but the level "kept" compiles a program
 * that calls one. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { ClosedSlotChoice } from "../src/frontend/lowering/closed-slot-choice.js";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** `save` keeps texts, as a game's save file does. */
const SAVE = `interface Save {
  get<T>(name: string, fallback: T): T;
  set(name: string, value: unknown): void;
  readonly size: number;
}
const texts = new Map<string, string>();
const save: Save = {
  get(name, fallback) {
    const text = texts.get(name);
    return text === undefined ? fallback : (JSON.parse(text) as typeof fallback);
  },
  set(name, value) { texts.set(name, JSON.stringify(value)); },
  size: 3,
};
`;
/** `echo.of` gives its argument back, and counts. */
const ECHO = `interface Echo { of<T>(value: T): T }
let calls = 0;
const echo: Echo = { of(value) { calls++; return value; } };
`;

const MATCH: Row[] = [
  { id: "scalars", src: `${SAVE}console.log(save.get("a", 1) + 1, save.get("a", "s") + "t", save.get("a", true), save.size);
texts.set("n", "41"); texts.set("s", '"x"'); texts.set("b", "false");
console.log(save.get("n", 1) + 1, save.get("s", "s") + "t", save.get("b", true), save.get<number>("n", 0));
export {};` },
  { id: "record", src: `${SAVE}interface Pos { x: number; y: number; tag?: string }
const home: Pos = { x: 1, y: 2 };
const got = save.get("p", home);
got.x = 9;
console.log(got === home, home.x, save.get("p", home) === got, home.tag);
texts.set("p", '{"x":5,"y":6,"tag":"t"}');
const read = save.get("p", home);
read.x++;
console.log(read, read === home, save.get("p", home).x, save.get<Pos>("none", { x: 0, y: 0 }), save.get("none", { x: 7, z: "z" }).z);
export {};` },
  { id: "array", src: `${SAVE}const list = [1, 2];
save.get("l", list).push(3);
console.log(list, save.get("l", list) === list, save.get<string[]>("m", []).length, save.get("m", ["a", "b"]).join());
texts.set("l", "[4,5]");
console.log(save.get("l", list), save.get<number[]>("l", []).map((n) => n * 2), save.get<{ a: number }[]>("m", [{ a: 1 }])[0]);
export {};` },
  { id: "union", src: `${SAVE}type Shape = { kind: "a"; n: number } | { kind: "b"; s: string };
const a: Shape = { kind: "a", n: 1 };
const shape = save.get<Shape>("u", a);
console.log(shape.kind === "a" ? shape.n : shape.s, shape === a);
const maybe = save.get<string | null>("u", null);
const some = save.get<number | undefined>("u", undefined);
console.log(maybe, some, save.get<number | string>("u", "x"), maybe === null);
texts.set("u", '"set"');
console.log(save.get<string | null>("u", null));
export {};` },
  { id: "function", src: `${ECHO}const twice = (n: number): number => n * 2;
const same = echo.of(twice);
console.log(same(4), same === twice, echo.of((s: string) => s + "!")("a"), calls);
export {};` },
  { id: "class-map-tuple", src: `${ECHO}class Box { constructor(public n: number) {} up(): number { return ++this.n; } }
const box = new Box(1);
echo.of(box).up();
const map = new Map([["a", 1]]);
echo.of(map).set("b", 2);
const pair: [string, number] = ["p", 1];
echo.of(pair)[1] = 5;
console.log(box.n, echo.of(box) === box, map.size, pair, echo.of(pair) === pair, calls);
export {};` },
  { id: "any", src: `${ECHO}const v: any = { a: 1 };
const got = echo.of(v);
got.a = 2;
console.log(v.a, got === v, echo.of<unknown>(3));
export {};` },
  { id: "shared-state", src: `interface Counter { next<T>(value: T): { n: number; value: T } }
const make = (start: number): Counter => {
  let n = start;
  return { next(value) { n++; return { n, value }; } };
};
const a = make(0), b = make(10);
const all: Counter[] = [];
for (let i = 0; i < 3; i++) all.push(make(i * 100));
console.log(a.next("x"), a.next(1), b.next(true), a.next("y").n, all.map((c) => c.next(1).n + c.next("s").n));
export {};` },
  { id: "alias-hold-freeze", src: `${SAVE}interface Holder { readonly s: Save }
const other = save;
const h: Holder = { s: save };
class Keeper { constructor(private readonly s: Save) {} read(): number { return this.s.get("k", 4); } }
const through = (s: Save, n: number): number => s.get("k", n);
const list = [save, h.s];
console.log(other.get("k", 1), h.s.get("k", "b"), new Keeper(save).read(), through(save, 5), list.map((s) => s.get("k", 6)), list[0] === list[1]);
const some = (n: number): Save | undefined => (n > 0 ? save : undefined);
console.log(some(1)?.get("k", 7), some(0)?.get("k", 7), save.get("k", "ch").length);
console.log(Object.keys(save).join(), "get" in save, Object.isFrozen(save));
export {};` },
  { id: "frozen", src: `interface Save { get<T>(name: string, fallback: T): T; readonly v: number }
const make = (at: string): Save => Object.freeze<Save>({
  get(name, fallback) {
    if (arguments.length < 2) throw new TypeError("no fallback");
    return name === at ? (JSON.parse("[1,2]") as typeof fallback) : fallback;
  },
  v: 1,
});
const s = make("a");
console.log(s.get<number[]>("a", []), s.get("b", 3), Object.isFrozen(s), Object.keys(s));
export {};` },
  { id: "arguments", src: `interface Count { of<T>(a: T, b?: T): number }
const c: Count = { of(a, b) { return arguments.length + (b === undefined ? 0 : 10); } };
console.log(c.of(1, 2), c.of("a", undefined));
export {};` },
  { id: "left-out", src: `interface Pick { of<T>(a: T, b?: T): T }
const p: Pick = { of(a, b) { return b ?? a; } };
console.log(p.of(1), p.of(1, 2), p.of("a"), p.of("a", "b"));
export {};` },
  { id: "two-parameters", src: `interface Pairs { of<A, B>(a: A, b: B): [A, B]; swap<A, B>(p: [A, B]): [B, A] }
const pairs: Pairs = { of(a, b) { return [a, b]; }, swap(p) { return [p[1], p[0]]; } };
const p = pairs.of("a", 1);
console.log(p, pairs.swap(p), pairs.of(1, "a"), pairs.swap<number, string>([1, "b"])[0].length);
export {};` },
  { id: "callback", src: `interface Run { with<T>(value: T, f: (v: T) => T): T }
const run: Run = { with(value, f) { return f(f(value)); } };
console.log(run.with(2, (n) => n * n), run.with("a", (s) => s + s), run.with([1], (l) => [...l, l.length]));
export {};` },
  { id: "control-flow", src: `${SAVE}function* gen(): Generator<number> { yield save.get("g", 1); yield save.get("g", 2); }
const wait = async (): Promise<string> => {
  await Promise.resolve();
  try { return save.get("w", "in"); } finally { console.log("finally", save.get("w", 0)); }
};
interface Fail { with<T>(v: T): T }
const fail: Fail = { with(v) { if (v === undefined || v === null) throw new Error("none"); if (typeof v === "string") throw new RangeError("s " + v); return v; } };
try { fail.with("a"); } catch (e) { console.log((e as Error).name, (e as Error).message); }
console.log([...gen()], fail.with(1));
wait().then((v) => console.log(v));
export {};` },
  // The function calls the member itself, and a generic function calls it
  // with types that another call has too.
  { id: "recursion", src: `interface Down { by<T>(n: number, value: T): T[] }
const down: Down = { by(n, value) { return n === 0 ? [] : [value, ...down.by(n - 1, value)]; } };
const twice = <U>(v: U): U[] => down.by(2, v);
console.log(down.by(3, "a"), down.by(1, 5), twice("b"), twice(6));
export {};` },
  { id: "not-called", src: `${ECHO}interface Lone { of<T>(value: T): T; readonly n: number }
const lone: Lone = { of(value) { return value; }, n: 1 };
console.log(lone.n, echo.of(2));
export {};` },
  { id: "beside-other-forms", src: `interface Api { keep<T>(v: T): T; pick(name: string): string; row(name: string): { a: string }; row(name: string, n: number): { b: number } }
function row(name: string): { a: string };
function row(name: string, n: number): { b: number };
function row(name: string, n?: number): { a: string } | { b: number } { return n === undefined ? { a: name } : { b: n }; }
const api: Api = { keep: (v) => v, pick: (name) => name, row };
console.log(api.keep(1), api.keep("a"), api.row("a").a, api.row("a", 2).b, api.pick("p"));
export {};` },
  { id: "in-async", src: `interface Echo { of<T>(value: T): [T, number] }
async function later(n: number): Promise<Echo> {
  await null;
  let c = n;
  const e: Echo = { of(value) { c++; return [value, c]; } };
  await null;
  console.log(e.of(1), c);
  return e;
}
later(7).then((e) => console.log(e.of(true), e.of(3)));
export {};` },
  { id: "in-a-generator", src: `interface Echo { of<T>(value: T): [T, number] }
function* two(n: number): Generator<Echo> { yield { of(value) { return [value, n]; } }; }
for (const e of two(3)) console.log(e.of(1), e.of("s"));
export {};` },
  { id: "reassigned", src: `interface Echo { of<T>(value: T): [T, string] }
const make = (s: string): Echo => ({ of(value) { return [value, s]; } });
let e = make("a");
console.log(e.of(1));
e = make("b");
const h = { e };
h.e = make("c");
console.log(e.of(1), e.of("x"), h.e.of(1));
export {};` },
  { id: "gives-functions-and-promises", src: `interface Make { make<T>(v: T): () => T; later<T>(v: T): Promise<T> }
const m: Make = { make(v) { return () => v; }, later(v) { return Promise.resolve(v); } };
console.log(m.make(1)(), m.make("a")());
m.later([1]).then((l) => console.log(l));
m.later("z").then((l) => console.log(l));
export {};` },
  { id: "constraints-and-defaults", src: `interface Ids { bump<T extends { id: number }>(v: T): T; own<T = number>(v?: T): T | undefined; of<T>(o: { v: T }): T; both<T>(a: T, b?: T): T[] }
const ids: Ids = { bump(v) { v.id++; return v; }, own(v) { return v; }, of({ v }) { return v; }, both(a, b = a) { return [a, b]; } };
const a = { id: 1, s: "s" }, b = { id: 5 };
console.log(ids.bump(a).s, a.id, ids.bump(b) === b, b.id, ids.own(), ids.own("a"), ids.of({ v: 1 }), ids.both(1), ids.both("a", "b"));
export {};` },
  { id: "optional-fields", src: `${SAVE}interface O { a?: number; b?: string }
const e: O = {};
const g = save.get<O>("o", {});
g.a = 1;
console.log(g, save.get("o", e) === e, Object.keys(save.get<O>("o", { b: "b" })), "a" in e);
texts.set("o", '{"a":4}');
const r = save.get("o", e);
console.log(r, Object.keys(r), r.b, "b" in r);
const d: Record<string, number> = { q: 1 };
save.get("none", d).w = 2;
console.log(d);
export {};` },
  // Two calls with one compiled form, and two classes with one shape.
  { id: "literal-types", src: `${ECHO}enum E { A, B } enum S { A = "a" }
class A { constructor(public a: number) {} } class B { constructor(public a: number) {} } class C extends A { b = 2; }
const k = echo.of("x" as const), t: "m" | "n" = echo.of<"m" | "n">("m");
const c = new C(1), up = echo.of<A>(c);
up.a = 9;
console.log(k, t, echo.of<E>(E.B), echo.of(S.A), echo.of(5n), echo.of(new A(1)) instanceof A, echo.of(new B(1)) instanceof A, c.a, up === c);
export {};` },
  { id: "kept-in-the-function", src: `interface Bus { on<T>(name: string, f: (v: T) => void): void; seen<T>(v: T): boolean }
const fs: ((v: any) => void)[] = [], seen: unknown[] = [];
const bus: Bus = { on(name, f) { fs.push(f); }, seen(v) { const h = seen.includes(v); seen.push(v); return h; } };
bus.on<number>("a", (n) => console.log(n + 1));
for (const f of fs) f(1);
const o = { a: 1 };
console.log(bus.seen(o), bus.seen(o), bus.seen({ a: 1 }), bus.seen(1), bus.seen(1), bus.seen("a"));
export {};` },
  { id: "through-any", src: `${ECHO}const a: any = echo;
console.log(typeof a.of, a.of.name, a.of.length, a.of === a.of, Object.keys(a), a);
console.log(Object.keys({ ...echo, z: 1 }), echo.of(1));
export {};` },
  { id: "non-nullable", src: `interface Or { of<T>(v: T, d: NonNullable<T>): NonNullable<T> }
const or: Or = { of(v, d) { return v ?? d; } };
console.log(or.of<string | null>(null, "d").length);
export {};` },
  { id: "keys", src: `interface Pick { of<T, K extends keyof T>(v: T, k: K): T[K]; set<T, K extends keyof T>(v: T, k: K, x: T[K]): void }
const pick: Pick = { of(v, k) { return v[k]; }, set(v, k, x) { v[k] = x; } };
const o = { a: 1, b: 2 };
pick.set(o, "b", 5);
console.log(pick.of(o, "a"), pick.of(o, "b"), o);
export {};` },
  { id: "module", files: { "save.ts": `export interface Save { get<T>(name: string, fallback: T): T }
let reads = 0;
export const save: Save = { get(name, fallback) { reads++; return fallback; } };
export const count = (): number => reads;` }, src: `import { save, count } from "./save.ts";
console.log(save.get("a", 1), save.get("b", [1]), count());` },
  { id: "never-array", src: `${SAVE}const none = save.get("e", []);\nconsole.log(none.length, none);\nexport {};` },
  { id: "null", src: `${ECHO}console.log(echo.of(null), echo.of<null>(null) === null);\nexport {};` },
];

const STOPS: Row[] = [
  // Node reads on with the wrong value; no `catch` may see the stop.
  { id: "wrong-stored", src: `${SAVE}texts.set("n", '"text"');
console.log("before");
try { console.log(save.get("n", 1) + 1); } catch { console.log("caught"); } finally { console.log("finally"); }
export {};`, fence: { text: /expected number at \$, got string/, stdout: "before\n" } },
  { id: "wrong-stored-record", src: `${SAVE}texts.set("o", '{"a":"no"}');
console.log("before");
try { console.log(save.get("o", { a: 1 }).a); } catch { console.log("caught"); }
export {};`, fence: { text: /expected number at \$\.a, got string/, stdout: "before\n" } },
  { id: "from-dynamic", src: `${ECHO}const d: any = echo;
console.log(echo.of(1));
try { d.of(1); } catch { console.log("caught"); }
export {};`, fence: { text: /called from dynamic code/, stdout: "1\n" } },
];

const REFUSES: Row[] = [
  { id: "undefined", src: `${ECHO}console.log(echo.of(undefined));\nexport {};` },
  { id: "copied-argument", src: `${ECHO}interface A { a: number }\nconst ab = { a: 1, b: 2 };\nconst got = echo.of<A>(ab);\ngot.a = 5;\nconsole.log(ab.a);\nexport {};` },
  { id: "copied-inside", src: `${ECHO}interface A { a: number }\nconst ab = { a: 1, b: 2 };\necho.of<{ of: A }>({ of: ab }).of.a = 5;\nconsole.log(ab.a);\nexport {};` },
  { id: "generic-caller", src: `${ECHO}const wrap = <U>(v: U): U[] => echo.of([v]);\nconsole.log(echo.of(["a"]), wrap(1));\nexport {};` },
  { id: "left-out-arguments", src: `interface Count { of<T>(a: T, b?: T): number }\nconst c: Count = { of(a, b) { return arguments.length; } };\nconsole.log(c.of(1));\nexport {};` },
  { id: "own-type-parameters", src: `interface Echo { of<T>(value: T): T }\nconst echo: Echo = { of<U>(value: U): U { return value; } };\nconsole.log(echo.of(1));\nexport {};` },
  { id: "keyof", src: `interface Pick { of<T, K extends keyof T>(v: T, k: K): T[K] }\nconst pick: Pick = { of(v, k) { return v[k]; } };\nconst o = { a: 1, b: "x" };\nconsole.log(pick.of(o, "b").length, pick.of(o, "a") + 1);\nexport {};` },
  { id: "as-a-value", src: `${ECHO}const of = echo.of;\nconsole.log(of(1));\nexport {};` },
  { id: "destructured", src: `${ECHO}const { of } = echo;\nconsole.log(of(1));\nexport {};` },
  { id: "element", src: `${ECHO}console.log(echo["of"](1));\nexport {};` },
  { id: "spread", src: `${ECHO}const args: [number] = [1];\nconsole.log(echo.of(...args));\nexport {};` },
  { id: "optional-call", src: `${ECHO}console.log(echo.of?.(1));\nexport {};` },
  { id: "second-literal", src: `${ECHO}const two: Echo = { of(value) { return value; } };\nconsole.log(echo.of(1), two.of(2));\nexport {};` },
  { id: "class-too", src: `${ECHO}class Two implements Echo { of<T>(value: T): T { return value; } }\nconst all: Echo[] = [echo, new Two()];\nconsole.log(all[1]!.of(2));\nexport {};` },
  { id: "one-key's-type", src: `interface Pick { of<T, K extends keyof T>(v: T, k: K): T[K] }\nconst pick: Pick = { of(v, k) { const d: any = v; return d[k] as (typeof v)[typeof k]; } };\nconst o = { a: 1, b: "x" };\nconsole.log(pick.of(o, "b").length, pick.of(o, "a") + 1);\nexport {};` },
  { id: "written-any", src: `interface Echo { of<T>(value: T): T }\nconst echo: Echo = { of(value: any): any { return value; } };\nconsole.log(echo.of("a").length, echo.of(1) + 1);\nexport {};` },
  { id: "hidden-field", src: `interface Wrap { of<T>(v: T): { v: T; more?: number } }\nconst wrap: Wrap = { of(v) { const full = { v, more: 1 }; const base: { v: typeof v } = full; return base; } };\nconsole.log(wrap.of(1).more);\nexport {};` },
  { id: "dynamic-argument-copied", src: `interface Read { of<T>(v: T, d: any): { x: number } }\nconst read: Read = { of(v, d) { return d as { x: number }; } };\nconst o: any = { x: 1 };\nconst got = read.of(1, o);\no.x = 5;\nconsole.log(got.x);\nexport {};` },
  { id: "generic-inside", src: `interface Echo { of<T>(value: T): T }\nconst echo: Echo = { of(value) { const id = <U>(u: U): [U, typeof value] => [u, value]; return id(1)[1]; } };\nconsole.log(echo.of("a"), echo.of(1));\nexport {};` },
  { id: "class-inside", src: `interface Echo { of<T>(value: T): T }\nconst echo: Echo = { of(value) { class Box { v = value; } return new Box().v; } };\nconsole.log(echo.of("a"), echo.of(1));\nexport {};` },
  { id: "result-copied", src: `interface Wrap { of<T>(v: T): { v: T } }\nconst wrap: Wrap = { of(v) { const both = { v, more: 1 }; return both; } };\nconsole.log(wrap.of(1));\nexport {};` },
].map((r) => ({ ...r, refuses: /SC\d+/ }));

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`kept interface members (${backend})`, () => {
    for (const row of [...MATCH, ...STOPS, ...REFUSES]) test.concurrent(row.id, () => check(row, backend), 120_000);
  });
}

/** Such a member has a slot only where the program would not build without
 * one, so a program that builds beside one keeps its code. */
describe("the level", () => {
  const OVER = `function f(n: string): { a: string };
function f(n: string, m: string): { b: string };
function f(n: string, m?: string): { a: string } | { b: string } { return m !== undefined ? { b: n + m } : { a: n }; }
interface Over { get(n: string): { a: string }; get(n: string, m: string): { b: string } }
const over: Over = { get get() { return f; } };
console.log(over.get("a").a);
interface Echo { n: number; of<T>(value: T): T }
const echo: Echo = { n: 1, of(value) { return value; } };
`;
  test.each<[string, string, string[]]>([
    ["not called, and nothing can tell", "console.log(echo.n);", ["generic", "member"]],
    ["called", "console.log(echo.of(1));", ["generic", "kept"]],
    ["listed", "console.log(Object.keys(echo));", ["generic", "kept"]],
    ["passed on", "const n = (e: Echo): number => e.n;\nconsole.log(n(echo));", ["generic", "kept"]],
  ])("%s", async (_, src, levels) => {
    const dir = await mkdtemp(join(tmpdir(), "tsinter-kept-"));
    const spy = vi.spyOn(ClosedSlotChoice, "levels");
    try {
      await writeFile(join(dir, "main.ts"), `${OVER}${src}\nexport {};\n`);
      const res = await compile(join(dir, "main.ts"), { backend: "wasm", outPath: join(dir, "main.wasm"), outDir: dir });
      expect(res.ok ? [] : res.diagnostics.map((d) => d.message)).toEqual([]);
      const first = spy.mock.results[0]!.value as ClosedSlotChoice[];
      expect(first.map((c) => c.level)).toEqual(levels);
    } finally {
      spy.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
