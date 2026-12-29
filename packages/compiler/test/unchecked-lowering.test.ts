/* A program built without the shared checks (SEMANTICS.md S175) is lowered
 * with the tests for a missing Map, Set, bigint or symbol first, and then
 * again without them (lower-entry.ts, GH #1199). Only the second lowering may
 * count: these programs build to the bytes they have where nothing was lowered
 * before it, and no pass left out (types/pass-memory.ts) stands for it. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { PassCheck, setPassCheck } from "../src/frontend/lowering/pass-check.js";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-unchecked-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  setPassCheck(null);
  vi.restoreAllMocks();
});

/** A stream whose hook throws a value that is no Error, and the readers of a
 * Map and a bigint that may be missing: they get no test. */
const STRAY = `import { Readable } from "node:stream";
const hook = (): void => { const s = new Readable({ read() { throw "plain"; } }); s.on("error", (e) => { console.log("error", typeof e); }); };
if (process.argv.length > 9) hook();
let table: Map<string, number>; let big: bigint;
const fill = (): void => { table = new Map([["k", 1]]); big = 5n; }; fill();
const reads = (): void => { console.log(table.get("k"), big + 1n, BigInt(big)); for (const [k, v] of table) console.log(k, v); }; reads();
`;
const TAGGED = `interface Tagged extends Array<number> { tag?: string }
function tagged(): Tagged { const t: Tagged = [1, 2]; t.tag = "x"; return t; }
const plain: number[] = [3, 4];
`;
const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: STRAY + src, ...more });

const ROWS: Row[] = [
  row("nothing-else", ""),
  row("class-union-checks", `class A { constructor(public x: number) {} } class B { constructor(public y: string) {} }
const pick = (n: number): A | B => (n > 0 ? new A(n) : new B("b"));
for (const n of [1, 0]) { const u = pick(n); if (u instanceof A) console.log(u.x); else console.log(u.y); }`),
  row("subclass-checks", `class Base { n = 1; } class D1 extends Base { d = 1; } class D2 extends Base { e = 2; } class Other { o = 1; }
const pick = (n: number): Base | Other => (n === 0 ? new D1() : n === 1 ? new D2() : new Other());
for (const n of [0, 1, 2]) { const u = pick(n); if (u instanceof D1) console.log(u.d); else if (u instanceof Base) console.log(u.n); else console.log(u.o); }`),
  row("collections-of-wider-records", `interface P { x: number } const ab = { x: 1, y: 2 }; const key = {};
const m = new Map<string, P>(); const w = new WeakMap<object, P>();
function g(): void { m.set("k", ab).set("j", ab); w.set(key, ab); for (const [k, v] of m) console.log(k, v.x); for (const v of m.values()) console.log(v.x); console.log([...m.values()].length, w.get(key)!.x); }
g();`),
  row("async-functions", `const wait = (n: number): Promise<number> => new Promise((done) => { setTimeout(() => { done(n); }, 1); });
async function sum(of: Map<string, number>): Promise<number> { let t = 0; for (const v of of.values()) t += await wait(v); return t; }
function* count(): Generator<bigint> { yield big; yield big * 2n; }
async function main(): Promise<void> { console.log(await sum(table)); for (const n of count()) { await wait(1); console.log(n); } try { await Promise.reject(new Error("no")); } catch (e) { console.log(String(e)); } finally { console.log("finally"); } }
void main();`),
  row("modules", `import { Store, shared, type Item } from "./store.ts"; import { show } from "./show.ts";
const s = new Store(); const item: Item = { n: 1 }; s.put("a", item); item.n++; shared.set("z", 3n); show(s); console.log(shared.get("z"));`, { files: {
    "store.ts": `export interface Item { n: number }
export const shared = new Map<string, bigint>();
export class Store { readonly items = new Map<string, Item>(); put(k: string, v: Item): void { this.items.set(k, v); } }`,
    "show.ts": `import { shared, type Store } from "./store.ts";
export function show(s: Store): void { for (const [k, v] of s.items) console.log(k, v.n, shared.size); }`,
  } }),
  row("a-pass-left-out", `${TAGGED}console.log(plain.length, tagged().length);`),
  row("a-pass-for-array-members", `${TAGGED}function f(a: number[]): string { return Object.keys(a).join(); }
console.log(f(plain), f(tagged()));`),
  row("a-record-with-attributes", `function def(o: Record<string, number>): void { Object.defineProperty(o, "a", { value: 1, enumerable: true }); }
const r: Record<string, number> = {}; def(r); console.log(Object.isFrozen(r), r["a"]);`),
  // Each fills one of the tables that outlive a pass.
  row("an-iterator-function", `interface Bag { count: number; [Symbol.iterator](): Iterator<number> }
function mk(n: number): Bag { return { count: n, [Symbol.iterator]() { let i = 0; return { next: () => (i < n ? { value: i++, done: false } : { value: undefined, done: true }) }; } }; }
const bag = mk(3); for (const n of bag) console.log(n, bag.count);`),
  row("a-then-method", `const lazy = (): PromiseLike<void> => ({
  then<A = void, B = never>(done?: ((value: void) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return new Promise<void>((resolve) => { setTimeout(resolve, 1); }).then(done, failed);
  },
});
void (async () => { await lazy(); console.log("done"); })();`),
  row("a-walk-over-matches", `const it = "a1b2".matchAll(/\\d/g); const held: any = [..."c3".matchAll(/\\d/g)]; for (const m of it) console.log(m[0]); console.log(held.length, held[0].index);`),
  // (A generic recursive record is refused, SC2002 or SC2009.)
  row("a-recursive-record", `interface Tree { label: string; kids: Tree[] } const t: Tree = { label: "r", kids: [{ label: "k", kids: [] }] };
function all<T>(n: Tree, f: (label: string) => T): T[] { const out: T[] = [f(n.label)]; for (const k of n.kids) for (const v of all(k, f)) out.push(v); return out; }
console.log(t.kids[0]!.label, all(t, (l) => l.length).length, all(t, (l) => l + "!").join());`),
  row("a-recursive-generic-class", `class Chain<T> { constructor(readonly value: T, readonly next: Chain<T> | null) {} }
const c = new Chain(3, new Chain(1, null)); console.log(c.value, c.next?.value, new Chain("a", null).value);`),
  row("a-spread-and-a-rest", `const o = { b: 1, a: 2, c: 3 }; const { b, ...rest } = o; const s = { ...rest, b: 9 }; console.log(b, Object.keys(s).join(), JSON.stringify(rest));`),
  row("a-dynamic-arm", `const kept: any[] = [JSON.parse('{"n":1,"a":[1,2]}')]; const take = (o: { n: number; a: number[] }): number => { o.n++; return o.n; }; console.log(take(kept[0]), kept[0].n, take({ n: 5, a: [] }));`),
];

type Backend = "wasm" | "wasm-native";
let nth = 0;
/** The bytes of a build, in the folder of the row's other builds: messages can
 * name it. */
async function build(r: Row, backend: Backend, dir: string): Promise<string> {
  for (const [name, text] of Object.entries({ ...r.files, "main.ts": r.src })) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const res = await compile(join(dir, "main.ts"), { outPath: join(dir, backend === "wasm" ? "p.wasm" : "p"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${r.id} refused: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return readFileSync(res.binaryPath!).toString("base64");
}

type Run = { unchecked: boolean; built: boolean; classes: string };
/** Notes each pass. With `nothingFirst`, one that would test for missing
 * values lowers nothing, and answers with a module that says to go on without:
 * what it leaves behind is then nothing. */
function watchPasses(nothingFirst: boolean): Run[] {
  const seen: Run[] = [];
  const run = Lowerer.prototype.run;
  vi.spyOn(Lowerer.prototype, "run").mockImplementation(function (this: Lowerer) {
    if (nothingFirst && !this.uncheckedMissing) {
      const body = [{ kind: "exprStmt", expr: { kind: "libCall", fn: "readable.new", args: [] } }, { kind: "throw", value: { type: { kind: "string" } } }];
      return { module: { functions: [{ name: "f", params: [], locals: [], body }], records: [], unions: [], classes: [] }, diagnostics: [], runtimeFences: [] } as unknown as ReturnType<typeof run>;
    }
    const r = run.call(this);
    seen.push({ unchecked: this.uncheckedMissing, built: r.module !== null, classes: `${this.classUnionChecks} ${this.subclassChecks}` });
    return r;
  });
  return seen;
}

describe.each(["wasm", "wasm-native"] as const)("a program without the shared checks (%s)", (lane) => {
  test.each(ROWS)("the first lowering leaves nothing behind: $id", async (r) => {
    const dir = join(scratch, `p${nth++}`);
    const seen = watchPasses(false);
    const twice = await build(r, lane, dir);
    // A module with the tests is never the last word: the next pass has none,
    // or is the one the class unions of the module asked for (S122).
    expect(seen.some((p) => p.built && !p.unchecked)).toBe(true);
    seen.forEach((p, i) => { if (p.built && !p.unchecked && seen[i + 1]?.classes === p.classes) expect(seen[i + 1]!.unchecked).toBe(true); });
    expect(seen.at(-1)).toMatchObject({ unchecked: true, built: true });
    vi.restoreAllMocks();
    const alone = watchPasses(true);
    expect((await build(r, lane, dir)) === twice).toBe(true);
    expect(alone.length).toBeGreaterThan(0);
    expect(alone.every((p) => p.unchecked)).toBe(true);
    vi.restoreAllMocks();
    await check(r, lane);
  }, 180_000);
});

describe("the lowering without the tests is always made", () => {
  test("with a pass that is left out, and one that is not", async () => {
    for (const [id, passes, leftOut] of [["a-pass-left-out", 2, 1], ["a-pass-for-array-members", 3, 0]] as const) {
      const r = ROWS.find((x) => x.id === id)!;
      const dir = join(scratch, `p${nth++}`);
      const built: string[] = [];
      for (const mode of ["count", "never", "compare"] as const) {
        const pass = new PassCheck(mode);
        const seen = watchPasses(false);
        setPassCheck(pass);
        built.push(await build(r, "wasm", dir));
        setPassCheck(null);
        vi.restoreAllMocks();
        expect([id, mode, pass.passes, pass.leftOut]).toEqual([id, mode, mode === "never" ? passes + leftOut : passes, leftOut]);
        // Right after the first module, before a pass for a type with members.
        const first = seen.findIndex((p) => p.built);
        expect(seen.map((p) => p.unchecked)).toEqual(seen.map((_, i) => i > first));
      }
      expect(built[1] === built[0] && built[2] === built[0]).toBe(true);
    }
  }, 240_000);

  // Refused in the first round, and built with a lift (lowering-rounds.ts) and
  // with the types of the program's own `declare module` block.
  const LATER: Row[] = [
    row("a-lift", `interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
console.log(read(b), read(3));`),
    { id: "own-types", files: { "pt.d.ts": `declare module "@x/pt" { export interface Pt { x: number; y: number } }\n` },
      src: `/// <reference path="./pt.d.ts" />\nimport type { Pt } from "@x/pt";\n${STRAY}export interface Api { press(): number; readonly at: { x: number; y: number } }
function mk(): number { ({ get press() { return () => 8; }, at: { x: 1, y: 2 } as Pt } satisfies Api); return 1; }
console.log(mk());` },
  ];
  test.each(LATER)("in the round that builds the program: $id", async (r) => {
    const dir = join(scratch, `p${nth++}`);
    const seen = watchPasses(false);
    const twice = await build(r, "wasm", dir);
    expect(seen[0]).toMatchObject({ unchecked: false, built: false });
    // Each round starts with the tests, and the one that builds ends without.
    expect(seen.slice(-2)).toMatchObject([{ unchecked: false, built: true }, { unchecked: true, built: true }]);
    vi.restoreAllMocks();
    expect(twice.length).toBeGreaterThan(0);
    for (const lane of ["wasm", "wasm-native"] as const) await check(r, lane);
  }, 240_000);
});
