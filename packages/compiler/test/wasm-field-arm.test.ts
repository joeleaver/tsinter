/* The field-level dynamic arm (SEMANTICS.md S115's field-arm amendment,
 * Joe's ruling B1 of 2026-12-11; island-views/field-arm.ts): a record shape
 * dynamic code views, whose function field takes a typed-composite
 * parameter, compiles every function literal stored into that field with
 * the parameter on U2's dynamic arm. Typed callers pass the object itself
 * (as its live view), dynamic callers pass theirs, and a non-literal typed
 * function stored into such a field refuses by name.
 *
 * An exact row equals Node (spawned at test time); a `refused` row fails
 * to compile with the named code. Rows run on the wasm lane; the
 * wasm-native describe repeats them. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-farm-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface Row {
  id: string;
  src: string;
  /** The entry's file name (main.ts unless set). */
  entry?: string;
  refused?: { code: string; text?: RegExp };
  fence?: { text: RegExp; stdout: string };
}


const ROWS: Row[] = [
  {
    id: "FA-01 matched.ts:260's shape: a record of closures over typed-object parameters, Object.assign'ed onto an array and read back by reference",
    src: `interface PwField { readonly comp: number; readonly field: number; readonly name: string }
interface PwContactSide { addOnce(f: PwField, amount: number): void; despawn(): void }
type Pair = readonly [number, number];
interface Contacts extends ReadonlyArray<Pair> { readonly first: PwContactSide; readonly second: PwContactSide }
const contactSide = (pairs: readonly Pair[], which: 0 | 1, who: string): PwContactSide => ({
  addOnce(f, amount) { for (const p of pairs) console.log(who, "add", f.name, p[which] + amount); },
  despawn() { console.log(who, "despawn", pairs.map((p) => p[which]).join(",")); },
});
const list = new Array<Pair>(2);
list[0] = [1, 2]; list[1] = [3, 4];
const sides: Contacts = Object.assign(list, { first: contactSide(list, 0, "first"), second: contactSide(list, 1, "second") });
const hp: PwField = { comp: 1, field: 0, name: "hp" };
sides.first.addOnce(hp, 5);
sides.second.despawn();
console.log(sides.first === sides.first, Object.keys(sides).join(","));`,
  },
  {
    id: "FA-02 typed callers pass the object itself (identity, writes reach it); dynamic callers pass theirs; printing and the function's name/length",
    src: `interface Field { name: string; count: number }
interface Side { who: string; addOnce(f: Field, n: number): void }
let seen: unknown;
const side = (who: string): Side => ({
  who,
  addOnce(f, n) { seen = f; f.count += n; console.log(who, f.name, f.count, typeof f); },
});
const s = Object.assign([1, 2], { first: side("a") });
const hp: Field = { name: "hp", count: 1 };
s.first.addOnce(hp, 2);
console.log(hp.count, seen === hp, s.first === s.first);
const d: any = s;
d.first.addOnce(hp, 3);
console.log(hp.count, seen === hp);
const own: any = { name: "mp", count: 10, extra: true };
d.first.addOnce(own, 1);
console.log(own.count, seen === own, own.extra);
console.log(s);
console.log(Object.keys(d.first).join(","), typeof d.first.addOnce, d.first.addOnce.name, d.first.addOnce.length);
try { d.first.addOnce(null, 1); } catch (e) { console.log((e as Error).name); }`,
  },
  {
    id: "FA-03 arrow and function-expression members; a property-signature field",
    src: `interface Field { readonly name: string }
interface Side { addOnce: (f: Field, n: number) => void; drop: (f: Field) => string }
const mk = (who: string): Side => ({
  addOnce: (f, n) => { console.log(who, f.name, n); },
  drop: function (f) { return who + ":" + f.name; },
});
const t = mk("x");
t.addOnce({ name: "hp" }, 1);
console.log(t.drop({ name: "q" }));
const v: any = { s: mk("y") };
v.s.addOnce({ name: "dyn" }, 2);
console.log(v.s.drop({ name: "z" }), v.s.drop.name);`,
  },
  {
    id: "FA-04 an optional record parameter and an array parameter (a push through it reaches the caller's array)",
    src: `interface Side { add(f?: { k: number }): number; sum(xs: number[]): number }
const side: Side = {
  add(f) { return f === undefined ? -1 : f.k; },
  sum(xs) { xs.push(100); let t = 0; for (const x of xs) t += x; return t; },
};
const arr = [1, 2];
const w: any = { side };
console.log(w.side.add(), w.side.add({ k: 4 }), side.add({ k: 5 }), side.add());
console.log(side.sum(arr), arr.length, w.side.sum(arr), arr.length);`,
  },
  {
    id: "FA-05 body.ts:152's shape: a record whose method takes a typed object, passed to an unknown parameter",
    src: `interface PwField { readonly comp: number; readonly name: string }
interface PwObj { readonly index: number; addOnce(f: PwField, n: number): void }
const liveness = (o: unknown): boolean | undefined => (typeof o === "object" && o !== null ? true : undefined);
const make = (i: number): PwObj => ({ index: i, addOnce(f, n) { console.log(f.name + n + i); } });
const o = make(3);
console.log(String(liveness(o)));
o.addOnce({ comp: 1, name: "hp" }, 2);
(o as any).addOnce({ comp: 2, name: "mp" }, 4);`,
  },
  {
    id: "FA-06 a named (non-literal) typed function stored into an armed field refuses by name at the store",
    src: `interface Field { readonly name: string }
interface Side { addOnce(f: Field, n: number): void }
function named(f: Field, n: number): void { console.log(f.name, n); }
const lit: Side = { addOnce(f, n) { console.log("lit", f.name, n); } };
const other: Side = { addOnce: named };
const all: any = [lit, other];
all[0].addOnce({ name: "a" }, 1);`,
    refused: { code: "SC1090", text: /typed '\{ name: string \}' slot.*SEMANTICS\.md S115/ },
  },
  {
    id: "FA-07 a class's method over a typed object, its instance viewed by dynamic code but the method called only by typed code, builds and matches Node (S115: class-view method parameters are fenced at the call)",
    src: `interface PwField { readonly comp: number; readonly name: string }
interface PwObj { readonly index: number; addOnce(f: PwField, n: number): void }
class GObj implements PwObj { readonly index: number; constructor(i: number) { this.index = i; } addOnce(f: PwField, n: number): void { console.log(f.name + n + this.index); } }
const liveness = (o: unknown): boolean | undefined => (typeof o === "object" && o !== null ? true : undefined);
const toObj = (i: number): PwObj => new GObj(i);
const o = toObj(3);
console.log(String(liveness(o)));
o.addOnce({ comp: 1, name: "hp" }, 2);`,
  },
  {
    id: "FA-08 a field typed through a function-type alias is not reached by the arm and keeps its refusal",
    src: `interface Field { readonly name: string }
type Cb = (f: Field, n: number) => void;
interface Side { addOnce: Cb }
const lit: Side = { addOnce: (f, n) => { console.log(f.name, n); } };
const d: any = { lit };
d.lit.addOnce({ name: "a" }, 1);`,
    refused: { code: "SC1090", text: /function crossing into dynamic code with a typed/ },
  },
  {
    id: "FA-09 a field inherited through extends is not reached by the arm and keeps its refusal",
    src: `interface Field { readonly name: string }
interface Base { addOnce(f: Field, n: number): void }
interface Side extends Base { who: string }
const lit: Side = { who: "x", addOnce(f, n) { console.log(f.name, n); } };
const d: any = { lit };
d.lit.addOnce({ name: "a" }, 1);`,
    refused: { code: "SC1090", text: /function crossing into dynamic code with a typed/ },
  },
  {
    id: "FA-10 a compound write through a key on the arm stops by name (S125 amendment (N)): the write's key refuses, as the plain write's does",
    src: `interface Field { readonly name: string; readonly comp: number }
interface Side { addOnce(f: Field, n: number): void }
const counts: number[] = [0, 0];
const lit: Side = { addOnce(f, n) { counts[f.comp] += n; } };
const d: any = { lit };
d.lit.addOnce({ name: "a", comp: 0 }, 1);
console.log(counts);`,
    refused: { code: "SC1090", text: /indexing with non-number keys/ },
  },
  {
    id: "FA-11 a tuple read by a key on the arm past its end reads undefined, as in Node",
    src: `interface Field { readonly name: string; readonly comp: number }
interface Side { show(f: Field): void }
const tup: [number, string] = [1, "one"];
const lit: Side = { show(f) { const v = tup[f.comp]; console.log(f.name, v, typeof v); } };
const d: any = { lit };
d.lit.show({ name: "a", comp: 1 });
d.lit.show({ name: "b", comp: 2 });
d.lit.show({ name: "c", comp: -1 });
lit.show({ name: "d", comp: 0 });`,
  },
  {
    id: "FA-12 mesh.ts's slice: an armed field whose signature returns its own record or null (the box path records the arm too)",
    src: `interface R { readonly n: number; slice(p: readonly [number, number, number]): R | null }
let seen: unknown;
const mk = (n: number): R => ({ n, slice: (p) => { seen = p; return p[0] > n ? null : mk(n - p[0]); } });
const ws = new WeakSet<object>();
const a = mk(5);
ws.add(a);
console.log(ws.has(a), ws.has(mk(1)));
const p: [number, number, number] = [2, 0, 0];
const b = a.slice(p);
console.log(b === null ? "null" : b.n, seen === p, a.slice([9, 0, 0]) === null);
const d: any = a;
const own = [1, 2, 3];
const c = d.slice(own);
console.log(c.n, typeof c.slice, seen === own, d.slice([7, 0, 0]), c.slice([4, 0, 0]).n);
console.log(Object.keys(d).join(","), ws.has(d), ws.has(c));`,
  },
  {
    id: "FA-13 an armed field whose signature returns its own record (no null arm): typed and dynamic chains",
    src: `interface R { readonly n: number; slice(p: readonly [number, number, number]): R }
const mk = (n: number): R => ({ n, slice: (p) => mk(n + p[0] + p[1] + p[2]) });
const ws = new WeakSet<object>();
const a = mk(1);
ws.add(a);
console.log(ws.has(a), a.slice([1, 2, 3]).slice([0, 0, 4]).n);
const d: any = a;
const e = d.slice([10, 0, 0]);
console.log(e.n, e.slice([1, 1, 1]).n, ws.has(e), ws.has(d));`,
  },
];

function write(row: Row, backend: string): string {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, row.entry ?? "main.ts");
  writeFileSync(entry, row.src + "\n");
  return entry;
}

function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function nativeRun(path: string): Promise<Out> {
  try {
    const p = run(path, [], { encoding: "utf8" });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, exitCode: err.code };
  }
}

async function check(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const entry = write(row, backend);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (row.refused !== undefined) {
    expect(res.ok).toBe(false);
    if (res.ok) return;
    const named = res.diagnostics.filter((d) => d.code === row.refused!.code);
    expect(named.length, JSON.stringify(res.diagnostics)).toBeGreaterThan(0);
    if (row.refused.text) expect(named.some((d) => row.refused!.text!.test(d.message)), JSON.stringify(res.diagnostics)).toBe(true);
    return;
  }
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = nodeRun(entry);
  expect(node.exitCode).toBe(0);
  if (row.fence !== undefined) {
    const got: Out = backend === "wasm"
      ? await runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 }))
      : await nativeRun(res.binaryPath!);
    expect(got.exitCode).toBe(1);
    expect(got.stdout).toBe(row.fence.stdout);
    expect(node.stdout.startsWith(got.stdout)).toBe(true);
    expect(got.stderr.split("\n")[0]).toMatch(/^tsinter: unsupported: /);
    expect(got.stderr.split("\n")[0]).toMatch(row.fence.text);
    return;
  }
  const got: Out = backend === "wasm"
    ? await runWasm(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }))
    : await nativeRun(res.binaryPath!);
  expect(got).toEqual(node);
}

describe("field arm (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("field arm (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
