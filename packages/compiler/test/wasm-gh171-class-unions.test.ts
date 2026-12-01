/* GH #171: unions of class instances, the ways narrowing one can go wrong.
 * (The constructs that work are corpus program 2965-class-unions.ts.) A
 * write the checker did not track leaves a value of
 * another class where a class was expected: Node reads on with `undefined`,
 * this tier ends the program by name (SEMANTICS.md S122), and never reads
 * the other class's field that happens to sit at the same offset.
 *
 * Every row equals Node (spawned at test time), stops at the named fence
 * after printing Node's prefix, or refuses the build, on both lanes. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh171-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface Row {
  id: string;
  /** The entry's source (written as main.ts unless `entry` names another). */
  src: string;
  entry?: string;
  /** Ends at a run-time fence whose message matches, after printing
   * exactly `stdout` (a prefix of Node's). */
  fence?: { text: RegExp; stdout: string };
  /** The build stops with a diagnostic matching this. */
  refuses?: RegExp;
}

const ROWS: Row[] = [
  {
    id: "GH171-01 a called function replaces the narrowed arm with a class of the same layout",
    src: `class A { constructor(public x: number) {} }
class B { constructor(public y: number) {} }
let u: A | B = new A(1);
function put(): void { u = new B(2); }
if (u instanceof A) { console.log(u.x); put(); console.log(u.x); }`,
    fence: { text: /narrowed to one member of a union holds another member/, stdout: "1\n" },
  },
  {
    id: "GH171-02 the same with two descendants of one base, the base arm narrowed",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
class D2 extends Base { e = 2; }
class Other { o = 1; }
let u: Base | Other = new D1();
function put(): void { u = new D2(); }
if (u instanceof D1) { console.log(u.d); put(); console.log(u.d); }`,
    fence: { text: /narrowed or asserted to class 'D1' is an instance of another class/, stdout: "1\n" },
  },
  {
    id: "GH171-03 a plain class slot narrowed by instanceof, replaced by a sibling of the same layout",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
class D2 extends Base { e = 2; }
let x: Base = new D1();
function put(): void { x = new D2(); }
if (x instanceof D1) { console.log(x.d); put(); console.log(x.d); }`,
    fence: { text: /narrowed or asserted to class 'D1' is an instance of another class/, stdout: "1\n" },
  },
  {
    id: "GH171-04 the same with a sibling of another layout",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
class D3 extends Base { e = "s"; }
let x: Base = new D1();
function put(): void { x = new D3(); }
if (x instanceof D1) { console.log(x.d); put(); console.log(x.d); }`,
    fence: { text: /narrowed or asserted to class 'D1' is an instance of another class/, stdout: "1\n" },
  },
  {
    id: "GH171-05 the same through a called function's parameter and a nested class",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
class Leaf extends D1 { l = 5; }
class D2 extends Base { e = 2; f = 3; }
const box: { v: Base } = { v: new Leaf() };
function swap(b: { v: Base }): void { b.v = new D2(); }
if (box.v instanceof D1 && box.v instanceof Leaf) { console.log(box.v.d, box.v.l); swap(box); console.log(box.v.l); }`,
    fence: { text: /narrowed or asserted to class 'Leaf' is an instance of another class/, stdout: "1 5\n" },
  },
  {
    id: "GH171-06 undefined rides through a lost narrowing (S119): Node's TypeError at the read",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
const bs: Base[] = [new D1()];
let x: Base = bs[0]!;
function put(): void { x = bs[5]!; }
try { if (x instanceof D1) { console.log(x.d); put(); console.log(x.d); } } catch (e) { console.log((e as Error).message); }`,
  },
  {
    id: "GH171-07 a closure sees the write, the narrowing outside it does not hold inside",
    src: `class A { constructor(public x: number) {} }
class B { constructor(public y: number) {} }
let u: A | B = new A(1);
const peek = (): string => (u instanceof A ? "A" + u.x : "B" + u.y);
if (u instanceof A) { console.log(peek()); u = new B(2); console.log(peek(), u.y); }`,
  },
  {
    id: "GH171-08 records of one layout: the same lost narrowing (a silent wrong read before)",
    src: `type R = { k: "a"; x: number } | { k: "b"; y: number };
let r: R = { k: "a", x: 1 } as R;
function put(): void { r = { k: "b", y: 2 }; }
if (r.k === "a") { console.log(r.x); put(); console.log(r.x); }`,
    fence: { text: /narrowed to one member of a union holds another member/, stdout: "1\n" },
  },
  {
    id: "GH171-09 a discriminant read past the end of an array of records",
    src: `type R = { k: "a"; x: number } | { k: "b"; y: number };
const rs: R[] = [{ k: "a", x: 1 }];
function at(i: number): R { return rs[i]!; }
try { console.log(at(0).k); console.log(at(3).k); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }`,
  },
  {
    id: "GH171-10 a discriminant read past the end of an array of classes, through a try/finally",
    src: `class A { readonly k = "a"; }
class B { readonly k = "b"; }
const xs: (A | B)[] = [new B()];
function kind(v: A | B): string { return v.k; }
function outer(i: number): string { try { return kind(xs[i]!); } finally { console.log("finally", i); } }
try { console.log(outer(0)); console.log(outer(1)); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    id: "GH171-12 a stale narrowing the slot widens again is no check: the value passes, as in Node",
    src: `class Base { n = 1; }
class D1 extends Base { d = 1; }
class D2 extends Base { d = 2; }
class O { o = 3; }
type U = Base | O;
type W = Base | O | string;
let u: U = new D1();
let b: Base = new D1();
const put = (): void => { u = new O(); b = new D2(); };
const same = (v: U): string => (v instanceof O ? "O" + v.o : "B" + v.n);
const wide = (v: W): string => (typeof v === "string" ? v : same(v));
const base = (v: Base): string => (v instanceof D2 ? "D2 " + v.d : "B" + v.n);
if (u instanceof D1 && b instanceof D1) {
  put();
  console.log(same(u), wide(u), base(b));
  const kept: U = u;
  const list: U[] = [u];
  console.log(same(kept), same(list[0]!));
}
type R = { k: "a"; x: number } | { k: "b"; y: number };
let r: R = { k: "a", x: 1 };
const putR = (): void => { r = { k: "b", y: 2 }; };
const show = (v: R): string => (v.k === "a" ? "a" + v.x : "b" + v.y);
if (r.k === "a") { putR(); console.log(show(r)); }`,
  },
  {
    id: "GH171-13 the discriminant read is the only thing in the callee that throws: its caller still unwinds",
    src: `class A { readonly k = "a"; }
class B { readonly k = "b"; }
const xs: (A | B)[] = [new B()];
function kind(v: A | B): string { return v.k; }
function show(v: A | B): string { const s = kind(v); console.log("after kind"); return s; }
for (const i of [0, 4]) { const v = xs[i]!; try { console.log(show(v)); } catch (e) { console.log((e as Error).message); } }`,
  },
  {
    id: "GH171-11 a class with [Symbol.hasInstance] keeps its refusal",
    src: `class A { x = 1; static [Symbol.hasInstance](v: unknown): boolean { return true; } }
class B { y = 1; }
const f = (v: A | B): boolean => v instanceof A;
console.log(f(new B()));`,
    refuses: /SC\d+/,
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
  if (row.refuses !== undefined) {
    expect(res.ok).toBe(false);
    expect(res.ok ? "" : res.diagnostics.map((d) => d.code).join(" ")).toMatch(row.refuses);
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
    ? await runWasm(res.binaryPath!).then(
        (r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }),
        // A trap is the tier's exit-1 channel: compare what it printed.
        () => runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 })),
      )
    : await nativeRun(res.binaryPath!);
  expect(got, row.id).toEqual(node);
}

describe("GH #171: class unions (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("GH #171: class unions (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
