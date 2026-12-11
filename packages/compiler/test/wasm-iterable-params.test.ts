/* `Iterable<T>` parameters (calls/iterable-params.ts) and TypeScript's
 * evolving `const xs = []` (stmts/evolving-array.ts): Playweft's
 * `despawnAll(indices: Iterable<number>)` and the push-built array its
 * `despawn()` hands it (stdlib handles.ts:237, matched.ts:39/:178,
 * object.ts:246).
 *
 * Each direct call of a function with an `Iterable<T>` parameter compiles
 * the body for the argument's own type, so the body iterates the caller's
 * object as Node does. What has no call site to bind keeps a named
 * refusal: the function as a value, a callback slot or local typed
 * `Iterable`, an argument with no static type, a library-mode export.
 * Each run row compares with Node on the wasm and wasm-native lanes. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { defineRows } from "./u3u4-rows.js";

const TOTAL = `const total = (xs: Iterable<number>): number => {
  let t = 0;
  for (const x of xs) t += x;
  return t;
};`;

defineRows("Iterable<T> parameters", [
  { id: "ITER-01 Playweft's despawnAll: a .map result, a push-built array and a literal into one exported const arrow, called from a class method in another module", entry: "main.ts",
    files: {
      "handles.ts": `export const despawnAll = (indices: Iterable<number>): void => {
  const asked = new Set<string>();
  for (const idx of indices) {
    const ref = "r" + (idx % 3);
    if (asked.has(ref)) continue;
    asked.add(ref);
    console.log("despawn", idx, ref);
  }
};`,
    },
    src: `import { despawnAll } from "./handles.ts";
const pairs: [number, number][] = [[1, 2], [3, 4], [4, 5]];
class Obj {
  #idx = 7;
  despawn(): void { despawnAll([this.#idx]); }
}
const side = { despawn() { despawnAll(pairs.map((pair) => pair[0])); } };
function despawnSet(count: number): void {
  const indices = [];
  for (let i = 0; i < count; i++) indices.push(i);
  despawnAll(indices);
}
side.despawn();
despawnSet(4);
new Obj().despawn();` },
  { id: "ITER-02 the iteration protocol: [Symbol.iterator] per for-of, return() on break, a throwing iterator, an array growing mid-loop, identity, a generator consumed twice", entry: "main.ts",
    src: `const consume = (xs: Iterable<number>, stopAt: number): void => {
  console.log("enter");
  for (const x of xs) {
    console.log("got", x);
    if (x === stopAt) break;
  }
  console.log("leave");
};
class Traced {
  [Symbol.iterator](): Iterator<number> {
    console.log("GetIterator");
    let i = 0;
    return {
      next(): IteratorResult<number> {
        console.log("next", i);
        return i < 3 ? { value: i++, done: false } : { value: undefined, done: true };
      },
      return(): IteratorResult<number> {
        console.log("return()");
        return { value: undefined, done: true };
      },
    };
  }
}
consume(new Traced(), 1);
consume(new Traced(), 99);
class Broken {
  [Symbol.iterator](): Iterator<number> { throw new Error("no iter"); }
}
try { consume(new Broken(), 0); } catch (e) { console.log("caught", (e as Error).message); }
const grow = [1, 2];
const g2 = (xs: Iterable<number>): void => {
  for (const x of xs) { console.log("g", x); if (grow.length < 4) grow.push(x * 10); }
};
g2(grow);
const arr = [10, 11];
const same = (xs: Iterable<number>, other: number[]): boolean => xs === other;
console.log(same(arr, arr), same([10, 11], arr));
function* gen(): Generator<number> {
  try { yield 1; yield 2; } finally { console.log("gen finally"); }
}
const g = gen();
consume(g, 1);
consume(g, 99);
const twice = (xs: Iterable<number>): void => {
  let n = 0;
  for (const x of xs) n += x;
  for (const x of xs) n += x;
  console.log("twice", n);
};
twice(new Traced());
twice([1, 2, 3]);` },
  { id: "ITER-03 Sets, Maps, strings, typed arrays, generators and iterable classes; spread, Array.from, new Set and forwarding of the parameter", entry: "main.ts",
    src: `function total(xs: Iterable<number>): number {
  let t = 0;
  for (const x of xs) t += x;
  return t;
}
const spread = (xs: Iterable<number>): number[] => [...xs];
const listed = (xs: Iterable<string>): string[] => Array.from(xs);
const uniq = (xs: Iterable<string>): number => new Set(xs).size;
const forward = (xs: Iterable<number>): number => total(xs) * 2;
const pairs = (es: Iterable<[string, number]>): string => {
  const out: string[] = [];
  for (const [k, v] of es) out.push(k + "=" + v);
  return out.join("&");
};
function* count(n: number): Generator<number> { for (let i = 0; i < n; i++) yield i; }
class Range implements Iterable<number> {
  lo: number;
  hi: number;
  constructor(lo: number, hi: number) { this.lo = lo; this.hi = hi; }
  *[Symbol.iterator](): Generator<number> { for (let i = this.lo; i < this.hi; i++) yield i; }
}
console.log(total([1, 2, 3]), total(new Set([4, 5])), total(count(4)), total(new Range(2, 5)), total(new Float64Array([0.5, 0.25])));
console.log(spread([7, 8]), spread(new Set([9])), spread(count(3)));
console.log(listed("héllo"), listed(["a", "b"]), uniq("banana"), uniq(["x", "x", "y"]));
console.log(forward([1, 2]), forward(new Range(0, 3)));
console.log(pairs(new Map([["a", 1], ["b", 2]])), pairs([["c", 3]]));
const ws = ["p", "q"].map((s) => s.toUpperCase());
console.log(listed(ws), listed(ws) === ws);
function nested(): void {
  const local = (xs: Iterable<number>): string => {
    const seen: number[] = [];
    for (const x of xs) seen.push(x * 3);
    return seen.join("/");
  };
  console.log(local([1, 2]), local(count(2)));
}
nested();` },
  { id: "ITER-04 the function taken as a value refuses by name", entry: "main.ts",
    src: `${TOTAL}\nconst f = total;\nconsole.log(f([1]));`,
    refused: /SC1090 taking 'total' as a value \(its 'Iterable' parameter compiles per call site/ },
  { id: "ITER-05 an argument with no static type refuses by name", entry: "main.ts",
    src: `${TOTAL}\nconst parsed: any = JSON.parse("[1,2]");\nconsole.log(total(parsed));`,
    refused: /SC1090 an argument of type 'any' into the 'Iterable' parameter 'xs'/ },
  { id: "ITER-06 a map iterator (no value representation) refuses by name", entry: "main.ts",
    src: `${TOTAL}\nconsole.log(total(new Map([[1, "a"]]).keys()));`,
    refused: /SC1090 an argument of type 'MapIterator<number>' into the 'Iterable' parameter 'xs'/ },
  { id: "ITER-07 a callback slot typed with an Iterable parameter keeps its refusal", entry: "main.ts",
    src: `const apply = (g: (xs: Iterable<number>) => number): number => g([1, 2]);\nconsole.log(apply((xs) => { let t = 0; for (const x of xs) t += x; return t; }));`,
    refused: /SC2009 values of type '\(xs: Iterable<number>\) => number' cannot be compiled/ },
  { id: "ITER-08 a local typed Iterable keeps its refusal", entry: "main.ts",
    src: `const xs: Iterable<number> = [1, 2];\nfor (const x of xs) console.log(x);`,
    refused: /SC2020 'Iterable<number>' is part of the standard library types but has no scriptc lowering yet/ },
  { id: "ITER-09 a spread argument refuses by name", entry: "main.ts",
    src: `${TOTAL}\nconst args: [number[]] = [[1, 2]];\nconsole.log(total(...args));`,
    refused: /SC1090 a spread argument into the 'Iterable' parameter 'xs'/ },
  { id: "ITER-11 a body asserting the parameter to a type gets no per-call instance and keeps its refusal", entry: "main.ts",
    src: `function len(xs: Iterable<number>): number { return (xs as number[]).length; }\nconsole.log(len([1, 2]), len(new Set([1])));`,
    refused: /SC2020 'Iterable<number>' is part of the standard library types but has no scriptc lowering yet/ },
]);

defineRows("TypeScript's evolving array", [
  { id: "EVOLVE-01 push-built locals pass to typed parameters and return as typed arrays, shared by reference", entry: "main.ts",
    src: `interface P { x: number; y: number }
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const names = (ps: P[]): string => ps.map((p) => p.x + ":" + p.y).join(" ");
function build(n: number): number[] {
  const out = [];
  for (let i = 0; i < n; i++) out.push(i * i);
  return out;
}
function shared(): void {
  const xs = [];
  xs.push(1, 2);
  const keep = xs;
  keep.push(3);
  console.log(sum(xs), xs === keep, xs.length);
}
function points(): void {
  const ps = [];
  ps.push({ x: 1, y: 2 });
  ps.unshift({ x: 0, y: 0 });
  console.log(names(ps), ps[1]!.y);
}
function mixed(): void {
  const vs = [];
  vs.push(1);
  vs.push("two");
  console.log(vs.join("|"), vs.length);
}
function strs(): void {
  const parts = [];
  for (const w of ["a", "b"]) parts.push(w.toUpperCase());
  parts[2] = "C";
  console.log(parts.join(""), parts.indexOf("B"));
}
console.log(build(4));
shared();
points();
mixed();
strs();` },
  { id: "EVOLVE-02 a read in mid-evolution keeps the checked-dynamic array, and still runs as Node", entry: "main.ts",
    src: `function early(): void {
  const ys = [];
  ys.push(1);
  console.log(ys[0]);
  ys.push("s");
  console.log(ys.join());
}
early();` },
  { id: "EVOLVE-03 a push after the last read, widening past the type that read saw, keeps the checked-dynamic array", entry: "main.ts",
    src: `function late(): void {
  const ys = [];
  ys.push(1);
  console.log(ys.join());
  ys.push("s");
  console.log(ys.length, ys[1]);
}
late();` },
  { id: "EVOLVE-04 an index write or a length assignment (holes) keeps the checked-dynamic array, and runs as Node", entry: "main.ts",
    src: `function holes(): void {
  const xs = [];
  xs.push(1);
  xs[4] = 5;
  console.log(xs.length, xs[2], xs.join("-"), 2 in xs);
  const zs = [];
  zs.push(1);
  zs.length = 3;
  console.log(zs.length, 1 in zs, zs.join());
}
holes();` },
  { id: "EVOLVE-05 a read flowing into a wider slot (directly, through an alias, or stored by a standard-library any parameter) keeps the checked-dynamic array, and runs as Node", entry: "main.ts",
    src: `const addAny = (a: any[]): void => { a.push("s"); };
function viaAny(): void {
  const xs = [];
  xs.push(1);
  addAny(xs);
  console.log(xs.join(), xs.length);
}
viaAny();
function viaWider(): void {
  const ys = [];
  ys.push("a");
  const zs: (string | number)[] = ys;
  zs.push(3);
  console.log(ys.join(), zs === ys);
}
viaWider();
function wider(): readonly (number | string)[] {
  const xs = [];
  xs.push(1);
  return xs;
}
console.log(wider().join());
function viaArr(): void {
  const xs = [];
  xs.push(1);
  const holder: any[] = [];
  holder.push(xs);
  holder[0].push("s");
  console.log(xs.join(), xs.length);
}
viaArr();
function alias2(): void {
  const xs = [];
  xs.push(1);
  const keep = xs;
  const zs: (string | number)[] = keep;
  zs.push("s");
  console.log(xs.join(), xs.length);
}
alias2();` },
  { id: "EVOLVE-06 a method returning the array itself (reverse), its result kept in an any[] slot, keeps the checked-dynamic array", entry: "main.ts",
    src: `function take(a: readonly number[]): number { return a.length; }
function f(): void {
  const xs = [];
  xs.push(1);
  xs.push(2);
  const ys: any[] = xs.reverse();
  ys.push("s");
  console.log(take(xs), xs, ys === xs);
}
f();` },
  { id: "EVOLVE-07 a callback's array parameter stored in an any[] keeps the checked-dynamic array", entry: "main.ts",
    src: `function f(): void {
  const xs = [];
  xs.push(1);
  const hold: any[] = [];
  xs.forEach((v, i, a) => { if (i === 0) hold.push(a); });
  hold[0].push("s");
  console.log(xs.length, xs);
}
f();` },
  { id: "EVOLVE-08 an overloaded callee whose implementation takes any keeps the checked-dynamic array", entry: "main.ts",
    src: `function g(a: number[]): void;
function g(a: string): void;
function g(a: any): void { if (typeof a !== "string") a.push("s"); }
function f(): void {
  const xs = [];
  xs.push(1);
  g(xs);
  console.log(xs.length, xs);
}
f();` },
  { id: "EVOLVE-09 a callback typing its array parameter any[] keeps the checked-dynamic array", entry: "main.ts",
    src: `function take(a: readonly number[]): number { return a.length; }
function f(): void {
  const xs = [];
  xs.push(1);
  xs.push(2);
  xs.forEach((v, i, a: any[]) => { if (i === 0) a.push("s"); });
  console.log(take(xs), xs.length, xs);
}
f();` },
  { id: "EVOLVE-10 a tagged template hands the array to its tag: keeps the checked-dynamic array", entry: "main.ts",
    src: `function take(a: readonly number[]): number { return a.length; }
function tag(s: TemplateStringsArray, ...v: any[]): string { v[0].push("s"); return "t"; }
function f(): void {
  const xs = [];
  xs.push(1);
  tag\`a\${xs}b\`;
  console.log(take(xs), xs);
}
f();` },
  { id: "EVOLVE-11 flat() (no static-array lowering) keeps the checked-dynamic array", entry: "main.ts",
    src: `function take(a: readonly number[]): number { return a.length; }
function f(): void {
  const xs = []; xs.push(3); xs.push(1); xs.push(2);
  console.log(xs.flat(), xs.flat(2));
  console.log(take(xs), xs);
}
f();` },
  { id: "EVOLVE-12 lastIndexOf() keeps the checked-dynamic array", entry: "main.ts",
    src: `function take(a: readonly number[]): number { return a.length; }
function f(): void {
  const xs = []; xs.push(3); xs.push(1); xs.push(2);
  console.log(xs.lastIndexOf(2));
  console.log(take(xs), xs);
}
f();` },
  { id: "EVOLVE-13 toString() keeps the checked-dynamic array", entry: "main.ts",
    src: `function take(a: readonly number[]): number { return a.length; }
function f(): void {
  const xs = []; xs.push(3); xs.push(1); xs.push(2);
  console.log(xs.join("-"), xs.indexOf(1), xs.includes(3), xs.toString());
  console.log(take(xs), xs);
}
f();` },
  { id: "EVOLVE-14 a string-keyed element read (xs[\"length\"]) keeps the checked-dynamic array", entry: "main.ts",
    src: `function take(a: readonly number[]): number { return a.length; }
function f(): void {
  const xs = []; xs.push(3); xs.push(1); xs.push(2);
  console.log(xs["length"]);
  console.log(take(xs), xs);
}
f();` },
  { id: "EVOLVE-15 a method reached by a string key (xs[\"reverse\"]()) keeps the checked-dynamic array", entry: "main.ts",
    src: `function take(a: readonly number[]): number { return a.length; }
function f(): void {
  const xs = [];
  xs.push(1); xs.push(2);
  const h: any[] = [];
  h.push(xs["reverse"]());
  h[0].push("s");
  console.log(take(xs), xs);
}
f();` },
  { id: "EVOLVE-16 S115 (PR A amendment): an evolved binding returned as number[], widened to any[] by typed code, stops at the fence on a write that does not fit", entry: "main.ts",
    src: `function g(): number[] { const xs = []; xs.push(1); return xs; }
console.log("before");
const h: any[] = g();
h.push("s");
console.log(h);`,
    fence: { text: /Cannot store a value that is not a number into a 'number\[\]' element shared from typed code \(it holds numbers only — SEMANTICS\.md S115\)/, stdout: "before\n" } },
]);

describe("Iterable<T> parameters in library mode", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-iterable-lib-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  test("ITER-10 a library export with an Iterable parameter has no compiled function and refuses by name", async () => {
    const entry = join(dir, "main.ts");
    writeFileSync(entry, `export function total(xs: Iterable<number>): number { let t = 0; for (const x of xs) t += x; return t; }\nexport function run(): number { return total([1, 2]); }\n`);
    const res = await compile(entry, { outPath: join(dir, "m.wasm"), outDir: dir, backend: "wasm", library: {} });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")).toMatch(/SC4002 library export 'total' cannot be resolved/);
  }, 120_000);
});
