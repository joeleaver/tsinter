/* SEMANTICS.md S156, typed-freeze PR 2: integrity levels of typed arrays.
 * The corpus (3040, 3041) pins what compiles against Node; these rows pin
 * the rest: each stop by name, that an array level costs nothing where
 * nothing can see it, that it lives on the frozen element representation's
 * vector alone, and that every array write path is guarded. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";
import { readTypes } from "./wasm-type-section.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-typed-integrity-arrays-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Compiles `src` (as main.ts) for the wasm lane. */
async function build(id: string, src: string, emitIr = false): Promise<{ ok: true; bytes: Buffer; dir: string } | { ok: false; diags: string[] }> {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", ...(emitIr ? { emitIr } : {}) });
  if (!res.ok) return { ok: false, diags: res.diagnostics.map((d) => `${d.code} ${d.message}`) };
  return { ok: true, bytes: readFileSync(res.binaryPath!), dir };
}

const REFUSALS: { id: string; src: string; message: RegExp }[] = [
  { id: "a02-crossing", src: "export {};\nconst xs = [1, 2];\nObject.freeze(xs);\nconst u: any = xs;\nu.push(3);\nconsole.log(xs.length);", message: /^SC1090 a frozen 'number\[\]' value crossing into dynamic code .*S156\) is not supported yet$/ },
  { id: "a03-crossing-element", src: "export {};\nconst xs = [1, 2];\nObject.seal(xs);\nconst ys: number[][] = [xs];\nconst u: any = ys;\nu[0].push(3);\nconsole.log(xs.length);", message: /^SC1090 a frozen 'number\[\](\[\])?' value crossing into dynamic code/ },
];

describe("S156 array stops by name", () => {
  test.for(REFUSALS)("$id", async ({ id, src, message }) => {
    const r = await build(id, src);
    expect(r.ok, id).toBe(false);
    if (!r.ok) expect(r.diags[0]).toMatch(message);
  }, 600_000);
});

const HOLES = /on a non-extensible, sealed or frozen array that may hold holes is not supported yet \(.*SEMANTICS\.md S119, S156\)/;

const ROWS: Row[] = [
  {
    // A hole (a write past the end) is stored as undefined, and Node's
    // pop on a non-extensible array with a hole answers by which it is.
    id: "holes-mutator",
    src: `export {};
const a: number[] = [1];
a[3] = 4;
Object.preventExtensions(a);
console.log("before");
console.log(a.pop());`,
    fence: { text: HOLES, stdout: "before\n" },
  },
  {
    // An element store into a hole of a non-extensible array is an add.
    id: "holes-store",
    src: `export {};
const a: number[] = [1];
a[2] = 3;
Object.seal(a);
console.log("before");
try { a[1] = 2; } catch (e) { console.log((e as Error).message); }`,
    fence: { text: HOLES, stdout: "before\n" },
  },
  {
    // A non-extensible array of holes only has no element: isFrozen
    // tells.
    id: "holes-query",
    src: `export {};
const a: string[] = [];
a.length = 2;
Object.preventExtensions(a);
console.log("before");
console.log(Object.isFrozen(a));`,
    fence: { text: /Object\.isFrozen\/isSealed of a non-extensible array that may hold holes is not supported yet/, stdout: "before\n" },
  },
  {
    // Holes made elsewhere stop nothing on an array holding none, and a
    // push (an add whatever the elements) never stops.
    id: "holes-elsewhere",
    src: `export {};
const h: number[] = [];
h[2] = 1;
const a: number[] = [1, 2];
Object.preventExtensions(a);
a[0] = 5;
console.log(a.pop(), Object.isSealed(a), h.length);
const b: number[] = [1];
b[2] = 3;
Object.freeze(b);
try { b.push(1); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    // Arguments evaluate before the check; a receiver the arguments
    // reassign is the one read first.
    id: "evaluation-order",
    src: `export {};
let a: number[] = [1, 2];
const b: number[] = [3];
Object.freeze(a);
const say = (s: string, v: number): number => { console.log(s); return v; };
try { a.push(say("arg", 1)); } catch (e) { console.log((e as Error).message); }
try { a.splice(say("start", 0), say("count", 1), say("item", 9)); } catch (e) { console.log((e as Error).message); }
try { a.push((a = b, 7)); } catch (e) { console.log((e as Error).message); }
console.log(JSON.stringify(a), JSON.stringify(b));
let i = 0;
const c: number[] = [0, 0, 0];
Object.seal(c);
c[i] = (i = 2, 5);
console.log(JSON.stringify(c));`,
  },
  {
    // A frozen array in a union arm, a query through the union, and a
    // tuple-typed array literal beside a frozen number[].
    id: "union-arm",
    src: `export {};
const pick = (n: number): number[] | string => (n > 0 ? [n, n] : "none");
const u = pick(2);
Object.freeze(u);
console.log(Object.isFrozen(u), Object.isFrozen(pick(0)), Object.isExtensible(pick(3)));
if (typeof u !== "string") { try { u[0] = 1; } catch (e) { console.log((e as Error).message); } }`,
  },
];

describe("S156 array rows against Node", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.for(ROWS)(`$id (${backend})`, async (row) => {
      await check(row, backend);
    }, 600_000);
  }
});

describe("S156 an array level costs nothing where nothing can see it", () => {
  test("a freeze of an array nothing writes or asks leaves the module as it was", async () => {
    const frozen = await build("bytes-frozen", "export {};\nconst xs = Object.freeze([1, 2, 3]);\nconst ys: number[] = [4];\nObject.freeze(ys);\nconsole.log(xs.length, ys[0]);");
    const plain = await build("bytes-plain", "export {};\nconst xs = [1, 2, 3];\nconst ys: number[] = [4];\nys;\nconsole.log(xs.length, ys[0]);");
    expect(frozen.ok && plain.ok).toBe(true);
    if (frozen.ok && plain.ok) expect(frozen.bytes.equals(plain.bytes)).toBe(true);
  }, 600_000);

  test("freezing a string[] leaves every number[] write unguarded", async () => {
    const base = "export {};\nconst s: string[] = [\"a\"];\nconst n: number[] = [1];\nn.push(2);\nn[0] = 3;\n";
    const none = await build("guard-none", `${base}s;\nconsole.log(s.length, n.length);`);
    const strs = await build("guard-strs", `${base}Object.freeze(s);\nconsole.log(s.length, n.length);`);
    const nums = await build("guard-nums", `${base}Object.freeze(n);\nconsole.log(s.length, n.length);`);
    expect(none.ok && strs.ok && nums.ok).toBe(true);
    if (!none.ok || !strs.ok || !nums.ok) return;
    // string[] is frozen but nothing writes it: not live, no change.
    expect(strs.bytes.equals(none.bytes)).toBe(true);
    // number[] is frozen and written: its guards and checks.
    expect(nums.bytes.length - none.bytes.length).toBeGreaterThan(200);
  }, 600_000);
});

describe("S156 where an array's level lives", () => {
  test("a live number[] adds one i32 field, to its vector alone", async () => {
    const uses = "const n: number[] = [1];\nconst s: string[] = [\"a\"];\nn.push(2);\ns.push(\"b\");\nconsole.log(n.length, s.length);\n";
    const live = await build("layout-live", `export {};\n${uses}Object.freeze(n);\n`);
    const none = await build("layout-none", `export {};\n${uses}`);
    expect(live.ok && none.ok).toBe(true);
    if (!live.ok || !none.ok) return;
    const i32Fields = (bytes: Buffer): number => readTypes(bytes).filter((t) => t === "i32-mut").length;
    expect(i32Fields(live.bytes) - i32Fields(none.bytes)).toBe(1);
  }, 600_000);
});

describe("S156 misses no array write path", () => {
  // Every array write form the lowering has, aimed at a frozen number[].
  // In the lowered IR each must sit under an `if` whose condition reads
  // the level, or follow a guard's own statement in its sequence: a write
  // path the integrity pass does not know would show up unguarded here.
  test("each write to a frozen array type is guarded", async () => {
    const src = `export {};
const a: number[] = [1, 2, 3];
const b: number[] = [4];
Object.freeze(a);
const t = (f: () => void): void => { try { f(); } catch { /* */ } };
t(() => { a[0] = 2; });
t(() => { [a[0], a[1]] = [3, 4]; });
t(() => { const r = (a[1] = 7); console.log(r); });
t(() => { a.length = 1; });
t(() => { a.push(5); });
t(() => { a.push(...b); });
t(() => { a.pop(); });
t(() => { a.shift(); });
t(() => { a.unshift(0); });
t(() => { a.splice(1); });
t(() => { a.splice(0, 1); });
t(() => { a.splice(0, 0, 9, 8); });
t(() => { a.sort(); });
t(() => { a.sort((x, y) => y - x); });
t(() => { a.reverse(); });
t(() => { a.fill(0); });
t(() => { a.copyWithin(0, 1); });
t(() => { for ([a[0]] of [[1]]) { /* */ } });
console.log(JSON.stringify(a), b.map((x) => x * 2).filter((x) => x > 0).length);`;
    const r = await build("guard-ir", src, true);
    expect(r.ok, r.ok ? "" : r.diags.join("\n")).toBe(true);
    if (!r.ok) return;
    const ir = JSON.parse(readFileSync(join(r.dir, "main.ir.json"), "utf8")) as { functions: { name: string; body: unknown }[] };
    const MUTATORS = new Set(["push", "pushSpread", "pop", "shift", "splice", "sort"]);
    const HELPER = /^%arr\.(unshift|splice|reverse|fill|copyWithin|setLength)\.\d+$/;
    const isFrozenT = (t: { kind: string; elem?: { kind: string } } | undefined): boolean => t?.kind === "array" && t.elem?.kind === "f64";
    const reads = (n: unknown): boolean => {
      if (n === null || typeof n !== "object") return false;
      if ((n as { kind?: unknown }).kind === "typedLevel") return true;
      return Object.values(n as Record<string, unknown>).some(reads);
    };
    const writeOf = (r: Record<string, unknown>): string | null => {
      if (r["kind"] === "arraySet" && isFrozenT((r["arr"] as { type: { kind: string } }).type)) return "arraySet";
      if (r["kind"] === "arrIntrinsic" && MUTATORS.has(r["method"] as string) && isFrozenT((r["receiver"] as { type: { kind: string } }).type)) return String(r["method"]);
      if (r["kind"] === "call" && HELPER.test(r["callee"] as string) && isFrozenT((r["args"] as { type: { kind: string } }[])[0]?.type)) return String(r["callee"]);
      return null;
    };
    const unguarded: string[] = [];
    const seen = new Set<string>();
    const walk = (n: unknown, guardedBy: boolean, fn: string): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (const x of n) walk(x, guardedBy, fn);
        return;
      }
      const r = n as Record<string, unknown>;
      // A guarded mutator: the guard is the sequence's last statement.
      const seqGuard = r["kind"] === "seqExpr" && reads((r["stmts"] as unknown[]).at(-1));
      const w = writeOf(r);
      if (w !== null) {
        seen.add(w.replace(/\.\d+$/, ""));
        if (!guardedBy) unguarded.push(`${fn}: ${w}`);
      }
      const guardHere = (r["kind"] === "if" || r["kind"] === "ternary") && reads(r["cond"]);
      for (const [key, x] of Object.entries(r)) {
        if (key === "type" || key === "loc") continue;
        walk(x, guardedBy || (guardHere && (key === "then" || key === "body")) || (seqGuard && key === "result"), fn);
      }
    };
    for (const f of ir.functions) if (!f.name.startsWith("%ti.") && !HELPER.test(f.name)) walk(f.body, false, f.name);
    expect(unguarded).toEqual([]);
    expect([...seen].sort()).toEqual([
      "%arr.copyWithin", "%arr.fill", "%arr.reverse", "%arr.setLength", "%arr.splice", "%arr.unshift",
      "arraySet", "pop", "push", "pushSpread", "shift", "sort", "splice",
    ]);
  }, 600_000);
});
