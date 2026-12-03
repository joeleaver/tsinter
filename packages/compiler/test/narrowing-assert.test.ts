/* Narrowing assert mode (CompileOptions.narrowingAssert; unit N1 of
 * docs/design/narrowing-after-calls.md): the build reports what it checks,
 * a read that is not what the checker narrowed it to stops on the WasmGC
 * lane (SC9003 where the analysis proved it fresh, SC9004 where it called
 * it stale), the legacy lanes refuse the mode by name, and the mode off
 * leaves the module byte for byte as it was. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { osTableHostNum } from "./wasm-os-tables-host.js";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-narrowing-assert-"));
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function build(name: string, source: string, narrowingAssert: boolean, backend: "wasm" | "c" = "wasm") {
  const entry = join(scratch, `${name}.ts`);
  await writeFile(entry, source);
  return compile(entry, { outPath: join(scratch, `${name}-${narrowingAssert}.${backend === "wasm" ? "wasm" : "bin"}`), outDir: join(scratch, `${name}-${narrowingAssert}`), backend, narrowingAssert });
}

/** Runs a module: what it printed, and whether it ended by a trap. */
async function run(modulePath: string): Promise<{ stdout: string; stderr: string; trapped: boolean }> {
  const chunks: { 1: Buffer[]; 2: Buffer[] } = { 1: [], 2: [] };
  let memory: WebAssembly.Memory | null = null;
  const { instance } = await WebAssembly.instantiate(readFileSync(modulePath), {
    tsinter: {
      write(fd: number, ptr: number, len: number): void {
        if (memory === null) throw new Error("write before instantiation completed");
        chunks[fd === 2 ? 2 : 1].push(Buffer.from(new Uint8Array(memory.buffer, ptr, len)));
      },
      hostNum(kind: number, arg: number): number {
        const v = osTableHostNum(kind, arg);
        if (v === undefined) throw new Error(`hostNum: unscripted kind ${kind}`);
        return v;
      },
    },
  });
  memory = instance.exports["memory"] as WebAssembly.Memory;
  let trapped = false;
  try {
    (instance.exports["_start"] as () => void)();
  } catch (e) {
    if (!(e instanceof WebAssembly.RuntimeError)) throw e;
    trapped = true;
  }
  return { stdout: Buffer.concat(chunks[1]).toString("utf8"), stderr: Buffer.concat(chunks[2]).toString("utf8"), trapped };
}

const ORDINARY = `
class A { a = 1; }
class B { b = 2; }
type U = { k: "a"; v: number } | { k: "b"; s: string };
let g: A | B = new A();
function w(): void { g = new B(); }
function f(x: A | B): number { if (x instanceof A) return x.a; return 0; }
function h(u: U): string { if (u.k === "a") return String(u.v); return u.s; }
console.log(f(g), f(new B()), h({ k: "a", v: 3 }), h({ k: "b", s: "q" }));
if (g instanceof A) { w(); console.log(g instanceof B); }
`;

test("an ordinary program runs as without the mode, and the build counts its reads", async () => {
  const off = await build("ordinary", ORDINARY, false);
  const on = await build("ordinary", ORDINARY, true);
  if (!off.ok || !on.ok) throw new Error("refused");
  expect(off.narrowingAssert).toBeUndefined();
  expect(on.narrowingAssert).toMatchObject({ gaveUp: null, unitsGivenUp: [], stale: 1 });
  expect(on.narrowingAssert!.checked).toBeGreaterThan(0);
  // The stale read after w() stops where it stops without the mode (by
  // S122's class-union check, SC1100), named as the stale read it is.
  const plain = await run(off.binaryPath);
  const checked = await run(on.binaryPath);
  expect(plain.stdout).toBe("1 0 3 q\n");
  expect(checked.stdout).toBe(plain.stdout);
  expect(plain.stderr).toMatch(/\[SC1100 at .*ordinary\.ts:10\]\n$/);
  // A stale read is N2's checked residual (narrowing-checked.ts): its stop
  // names the reference and the type the code assumed.
  expect(checked.stderr).toMatch(/^tsinter: unsupported: 'g' was narrowed to 'A', and a write the checker did not track \(such as one inside a called function\) replaced it with a value this use cannot read as 'A' \(SEMANTICS\.md S122\) \[SC9004 at .*ordinary\.ts:10\]\n$/);
});

// The option given as false builds what leaving it out builds. (That the
// mode off emits main's bytes is shown against main's compiler, over the
// corpus: tests/narrowing/digests.mts.)
test("the option false builds what no option builds", async () => {
  const a = await build("bytes", ORDINARY, false);
  const b = await compile(join(scratch, "bytes.ts"), { outPath: join(scratch, "bytes-plain.wasm"), outDir: join(scratch, "bytes-plain"), backend: "wasm" });
  if (!a.ok || !b.ok) throw new Error("refused");
  expect(Buffer.compare(readFileSync(a.binaryPath), readFileSync(b.binaryPath))).toBe(0);
});

// A type predicate that lies narrows a read the analysis rightly calls
// fresh (nothing ran between the test and the read) to what the value is
// not: the check is exact and stops by name, where main misreads or traps.
// (So SC9003 means "the narrowing was false", not only "the analysis
// missed a write": the N1 report tells the two apart program by program.)
test("a checked downcast that is wrong stops with SC9003", async () => {
  const src = `
class P { p = 1; }
class C extends P { c = 2; }
function isC(x: P): x is C { return true; }
function show(v: P): void { if (isC(v)) console.log(v.c); }
console.log("before");
show(new P());
`;
  const r = await build("downcast", src, true);
  if (!r.ok) throw new Error(`refused: ${r.diagnostics[0]?.message}`);
  expect(r.narrowingAssert!.checked).toBe(1);
  const out = await run(r.binaryPath);
  expect(out.trapped).toBe(true);
  expect(out.stdout).toBe("before\n");
  expect(out.stderr).toMatch(/^tsinter: unsupported: narrowing assert: a read the narrowing analysis proved fresh is not class 'C' \(a write the analysis missed, or a narrowing that never held\) \[SC9003 at .*downcast\.ts:5\]\n$/);
});

test("a checked union narrowing that is wrong stops with SC9003", async () => {
  const src = `
type U = { k: "a"; v: number } | { k: "b"; s: string };
function isA(u: U): u is { k: "a"; v: number } { return true; }
function show(u: U): void { if (isA(u)) console.log(u.v); }
console.log("before");
show({ k: "b", s: "q" });
`;
  const r = await build("union", src, true);
  if (!r.ok) throw new Error(`refused: ${r.diagnostics[0]?.message}`);
  expect(r.narrowingAssert!.checked).toBe(1);
  const out = await run(r.binaryPath);
  expect(out.trapped).toBe(true);
  expect(out.stdout).toBe("before\n");
  expect(out.stderr).toMatch(/^tsinter: unsupported: narrowing assert: a read the narrowing analysis proved fresh is not member \d+ of its union \(a write the analysis missed, or a narrowing that never held\) \[SC9003 at .*union\.ts:4\]\n$/);
});

// A stale read is N2's checked residual: `u.k`, a member every arm has,
// reads the member of whichever arm `u` now holds, as Node does; `u.v`
// needs the narrowed arm, and stops by name at its line.
test("a stale read is checked as stale: SC9004", async () => {
  const src = `
type U = { k: "a"; v: number } | { k: "b"; s: string };
let u: U = { k: "a", v: 1 };
function w(): void { u = { k: "b", s: "q" }; }
if (u.k === "a") { w(); console.log(u.k); console.log(u.v); }
`;
  const r = await build("stale", src, true);
  if (!r.ok) throw new Error(`refused: ${r.diagnostics[0]?.message}`);
  // The read in the test (narrowed by the assignment) is proven; the first
  // after w() is stale, the next after a stale one, and `u` holds the other
  // member.
  expect(r.narrowingAssert).toMatchObject({ checked: 1, stale: 1, afterStale: 1 });
  const out = await run(r.binaryPath);
  expect(out.trapped).toBe(true);
  expect(out.stdout).toBe("b\n");
  expect(out.stderr).toMatch(/^tsinter: unsupported: 'u' was narrowed to '\{ k: "a"; v: number; \}', and a write the checker did not track \(such as one inside a called function\) replaced it with a value this use cannot read as .* \[SC9004 at .*stale\.ts:5\]\n$/);
});

test("the legacy lanes refuse the mode by name", async () => {
  const r = await build("lane", ORDINARY, true, "c");
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.diagnostics.map((d) => d.code)).toEqual(["SC3001"]);
  expect(r.diagnostics[0]!.message).toContain("(narrowing-assert:lane)");
});

// The mode lowers as main lowers: a spread whose source is a narrowed
// read (re-read field by field, as main re-reads it) compiles and runs
// as without the mode (corpus 1118).
test("a narrowed read the lowering re-reads compiles as without the mode", async () => {
  const src = `
interface Info { a: number; b: string; }
function get(): { data?: Info } { return { data: { a: 1, b: "x" } }; }
const json = get();
if (json.data) {
  const merged = { ...json.data, b: json.data.b + "!" };
  console.log(merged.a, merged.b);
}
`;
  const off = await build("spread", src, false);
  const on = await build("spread", src, true);
  if (!off.ok) throw new Error(`refused: ${off.diagnostics[0]?.message}`);
  if (!on.ok) throw new Error(`refused in assert mode: ${on.diagnostics[0]?.message}`);
  expect(on.narrowingAssert!.checked).toBeGreaterThan(0);
  const plain = await run(off.binaryPath);
  expect(plain.stdout).toBe("1 x!\n");
  expect(await run(on.binaryPath)).toEqual(plain);
});
