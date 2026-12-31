/* `(list[0] as T | undefined) ?? d` with a tuple type T, whose left is
 * undefined though its type does not say so: the default is kept where the
 * value enters an array the tuple can be, or a union with that tuple in it
 * (GH #1026, frontend/lowering/keep-default.ts). The program is lowered a
 * second time for it, and stays as it was where the second is not as whole.
 * Where the build has a further module to go on to, beside a generic function
 * in an `any` slot or an ambient union that crosses, the first lowering is
 * built before the second (GH #1387).
 *
 * The last test has a finished module that does not validate (GH #1399). */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { analyze, compile } from "../src/index.js";
import type { IrFunction } from "../src/ir/nodes.js";
import { check, type Row } from "./two-lane-rows.js";

/** What the builds of a test did, and what it asks of them. */
const build = vi.hoisted(() => ({
  lowerings: 0,
  emitted: 0,
  /** Keep no default, as if there were no such lowering. */
  never: false,
  /** What the module emitted as number `failAt` ends in. */
  fails: null as null | "refused" | "dies" | "no module" | "over a limit",
  failAt: 1,
  /** Do this to the functions of the second lowering. */
  alter: null as null | ((functions: IrFunction[]) => void),
}));

/** A function with an array.new_fixed of 10001 operands: V8 takes 10000, and
 * wasmtime 47 loads it. */
const OVER_A_LIMIT = new Uint8Array([
  ...[0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 7, 2, 0x60, 0, 0, 0x5e, 0x7f, 1, 3, 2, 1, 0],
  ...[10, 0xae, 0x9c, 1, 1, 0xaa, 0x9c, 1, 0], // 20014 bytes: one body of 20010, no locals
  ...Array.from({ length: 20002 }, (_, i) => (i % 2 === 0 ? 0x41 : 0)), // i32.const 0
  ...[0xfb, 8, 1, 0x91, 0x4e, 0x1a, 0x0b],
]);

vi.mock("../src/frontend/lowering/keep-default.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/keep-default.js")>();
  const chooseKeepingDefaults: typeof real.chooseKeepingDefaults = (options, choose, lower) =>
    real.chooseKeepingDefaults(build.never ? { ...options, keptDefaults: false } : options, choose, (settings) => {
      const second = ++build.lowerings === 2;
      const lowered = lower(settings);
      if (second && lowered.module !== null) build.alter?.(lowered.module.functions);
      return lowered;
    });
  return { ...real, chooseKeepingDefaults };
});

vi.mock("../src/backend/wasm/emitter.js", async (original) => {
  const real = await original<typeof import("../src/backend/wasm/emitter.js")>();
  const emitWasmModule: typeof real.emitWasmModule = (...args) => {
    if (++build.emitted === build.failAt && build.fails !== null) {
      if (build.fails === "refused") throw new real.WasmUnsupportedError("a test's");
      if (build.fails === "dies") throw new Error("in the emitter");
      if (build.fails === "over a limit") return OVER_A_LIMIT;
      return new Uint8Array([1, 2, 3]);
    }
    return real.emitWasmModule(...args);
  };
  return { ...real, emitWasmModule };
});

beforeEach(() => {
  Object.assign(build, { lowerings: 0, emitted: 0, never: false, fails: null, failAt: 1, alter: null });
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-keep-default-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const T = "type T = [number, number]; const l: T[] = []; const d = [0]; ";
/** A tuple variable a call clears, or does not. */
const CLEARED = "type T = [number, number]; let t: T | undefined; const d = [0]; const clear = (): void => { t = undefined; }; t = [1, 2]; ";
const FIELD = (clears: string): string => `type T = [number, number]; const o: { t: T | undefined } = { t: [1, 2] }; const d = [0]; const clear = (): void => { ${clears} };
function f(): number[] { if (o.t === undefined) return []; clear(); const r: number[] = (o.t as T | undefined) ?? d; return r; } `;
const GET = (entries: string): string => `type T = [number, number]; const m: Record<string, T> = {${entries}}; const d = [0]; `;

/** GH #1026's seven, the left undefined. */
const ABSENT: Record<string, string> = {
  "a-cleared-variable": `${CLEARED}clear(); const z: number[] = (t as T | undefined) ?? d; console.log(z === d);`,
  "a-cleared-field": `${FIELD("o.t = undefined;")}console.log(f() === d);`,
  "an-element": `${T}const z: number[] = (l[0] as T | undefined) ?? d; console.log(z === d); z.push(4); console.log(d);`,
  "a-returned-value": `${GET("")}const f = (k: string): readonly number[] => (m[k] as T | undefined) ?? d; console.log(f("x") === d);`,
  "an-argument": `${GET("")}const f = (k: readonly number[]): boolean => k === d; console.log(f((m["x"] as T | undefined) ?? d));`,
  "null-beside-a-shared-tuple": `${CLEARED}const a: number[] = t; a[0] = 9; clear(); const z = (t as T | undefined) ?? null; console.log(z, a[0]);`,
  "a-union-beside-a-shared-tuple": `${CLEARED}const a: number[] = t; a[0] = 9; clear(); const z: T | number[] = (t as T | undefined) ?? d; console.log(z === d, a[0]);`,
};

/** The two of PRESENT that are compared by two more lowerings, without tests
 * for a missing value (as TESTED below; GH #1199). One reads `t.length`, and
 * `t` is a variable `clear` really empties: Node then throws. The other reads
 * a constant in a function, which could run before the constant is there.
 * The rest read theirs behind its line, untested. */
const READ_TESTED = new Set(["a-cleared-variable", "a-returned-value"]);

/** The same with a value on the left: that tuple, the same object. */
const PRESENT: Record<string, string> = {
  "a-cleared-variable": `${CLEARED}if (d.length > 5) clear(); const z: number[] = (t as T | undefined) ?? d; z.push(3); console.log(z === d, z.length, t.length); clear(); try { console.log(t.length); } catch (e) { console.log((e as Error).name, (e as Error).message); }`,
  "a-cleared-field": `${FIELD("if (d.length > 5) o.t = undefined;")}const r = f(); r[0] = 7; console.log(r === d, o.t![0]);`,
  "an-element": `${T}l.push([1, 2]); const z: number[] = (l[0] as T | undefined) ?? d; z[0] = 8; console.log(z === d, l[0]![0]);`,
  "a-returned-value": `${GET("x: [1, 2]")}const f = (k: string): readonly number[] => (m[k] as T | undefined) ?? d; console.log(f("x") === d, f("x")[1]);`,
  "an-argument": `${GET("x: [1, 2]")}const f = (k: readonly number[]): boolean => k === d; console.log(f((m["x"] as T | undefined) ?? d));`,
  "null-beside-a-shared-tuple": `${CLEARED}const a: number[] = t; a[0] = 9; if (a.length > 5) clear(); const z = (t as T | undefined) ?? null; console.log(z, a[0]);`,
  "a-union-beside-a-shared-tuple": `${CLEARED}const a: number[] = t; a[0] = 9; if (a.length > 5) clear(); const z: T | number[] = (t as T | undefined) ?? d; z[1] = 6; console.log(z === d, a, d);`,
};

/** Other defaults, slots and places. */
const KEPT: Record<string, string> = {
  "a-call-runs-once": `${GET("x: [1, 2]")}let n = 0; const get = (k: string): T => { n++; return m[k]!; };
const a: number[] = (get("x") as T | undefined) ?? d; const b: number[] = (get("y") as T | undefined) ?? d; console.log(n, a === d, b === d, a.length);`,
  "the-left-writes-the-default": `type T = [number, number]; const l: T[] = []; let d = [0]; const g = (): T => { d = [4, 5, 6]; return l[0]!; }; const z: number[] = (g() as T | undefined) ?? d; console.log(z === d, z.length);`,
  "a-parameter": `${T}const f = (e: number[]): boolean => { const z: number[] = (l[0] as T | undefined) ?? e; return z === e; }; console.log(f([1]), f(d));`,
  "a-let-written-later": `type T = [number, number]; const l: T[] = []; let d = [0]; const f = (): number[] => { const z: number[] = (l[0] as T | undefined) ?? d; return z; }; console.log(f() === d); d = [1, 2, 3]; console.log(f() === d, f().length);`,
  "a-closure's-variable": `type T = [number, number]; const l: T[] = []; const mk = (): (() => number) => { let d = [0]; return () => { const z: number[] = (l[0] as T | undefined) ?? d; z.push(1); return d.length; }; }; const f = mk(); f(); console.log(f());`,
  "a-loop's-variable": `${GET("a: [1, 2]")}const out: number[] = []; for (const e of [[7], [8, 9]]) for (const k of ["a", "b"]) { const z: number[] = (m[k] as T | undefined) ?? e; out.push(z.length, z[0]!); } console.log(out, d);`,
  "literals": `type T = [string, number]; const l: T[] = []; const z: T | null = (l[0] as T | undefined) ?? null; const y: T | string = (l[0] as T | undefined) ?? "none"; const x: T | boolean = (l[0] as T | undefined) ?? false; const w = (l[0] as T | undefined) ?? 5; console.log(z, y, x, w);`,
  "fields-and-elements": `${T}const o: { a: number[] } = { a: (l[0] as T | undefined) ?? d }; const p: number[][] = [(l[0] as T | undefined) ?? d]; console.log(o.a === d, p[0] === d); o.a = [1]; o.a = (l[1] as T | undefined) ?? d; p.push((l[1] as T | undefined) ?? d); console.log(o.a === d, p[1] === d);`,
  "a-method's-result": `${T}class C { l: T[] = []; get(e: number[]): number[] { return (this.l[0] as T | undefined) ?? e; } } const c = new C(); console.log(c.get(d) === d); c.l.push([1, 2]); console.log(c.get(d) === d, c.get(d), l.length);`,
  "an-async-result": `${T}const f = async (): Promise<number[]> => (l[0] as T | undefined) ?? d; f().then((z) => console.log(z === d));`,
  "a-generator's-value": `${T}function* g(): Generator<number[]> { yield (l[0] as T | undefined) ?? d; } for (const x of g()) console.log(x === d);`,
  // Without the default the emitter refuses it.
  "an-awaited-left": `${T}const get = async (i: number): Promise<T> => l[i]!; const f = async (): Promise<number[]> => { const z: number[] = ((await get(0)) as T | undefined) ?? d; await null; return z; }; f().then((z) => console.log(z === d));`,
  // The helper that prints a number holds a NaN and a -0.
  "beside-an-any": `${T}const v: any = l; const z: number[] = (l[0] as T | undefined) ?? d; console.log(z === d, v, v.length);`,
  // `h` may throw without the default too.
  "a-later-variable": `type T = [number, number]; const l: T[] = []; const h = (n: number): number[] => { if (n > 5) throw new Error("n"); const g = (): number[] => (l[0] as T | undefined) ?? d; const d = [n]; return g(); }; console.log(h(1));`,
  "a-branch": `${T}const z: number[] = d.length > 0 ? (l[0] as T | undefined) ?? d : [9]; console.log(z === d);`,
  "a-default-not-initialized-yet": `type T = [number, number]; const l: T[] = []; const f = (): number[] => { const r = (): number[] => (l[0] as T | undefined) ?? d; try { r(); } catch (e) { console.log((e as Error).name); } const d = [0]; return r(); }; console.log(f());`,
};

/** A dynamic value no WeakSet takes: the error is raised, but `add`'s caller
 * goes on, and the next test for a pending one takes it (GH #1051). */
const BAD_ADD = `type T = [number, number]; const l: T[] = [[1, 2]]; const ws = new WeakSet<object>(); const bad: any = JSON.parse("1"); function add(): void { ws.add(bad); } let keep = (): number[] => []; let last: number[] = []; `;
const inner = (call: string): string => `try { add(); try { ${call} } catch { console.log("inner"); } JSON.parse("1"); } catch { console.log("outer"); } console.log("end");`;
/** The same of an error thrown by a stream's listener. */
const BAD_READ = `import { Readable } from "node:stream"; type T = [number, number]; const l: T[] = [[1, 2]]; let keep = (): number[] => []; let last: number[] = [];
const r = new Readable({ read() {} }); r.push("a"); r.on("data", () => { throw new Error("d"); }); `;
const KEEPS_D = "keep = () => (l[0] as T | undefined) ?? d; const d = [0]; last = d;";
const OUTER = `try { pull(); console.log("no throw"); } catch (x) { console.log("outer", (x as Error).message); } console.log("end");`;
/** With the default kept, `h` checks `d` for initialization, so it may throw.
 * A test behind its call then took an error that is taken a step later without
 * it. Right as they were, the left having a value: they stay as they were. */
const MAY_THROW: Record<string, string> = {
  "a-weak-set": `${BAD_ADD}function h(): void { ${KEEPS_D} } ${inner("h();")}`,
  // (Another function value throws, so that a call of one is tested anyway.)
  "a-weak-set-and-a-parameter": `${BAD_ADD}const fs = [(n: number): number => { if (n > 5) throw new Error("x"); return n; }]; fs[0]!(1);
function h(t: T): void { const g = (): number[] => (t as T | undefined) ?? d; const d = [0]; last = d; keep = g; } ${inner("h([1, 2]);")}`,
  "a-stream": `${BAD_READ}function h(): void { ${KEEPS_D} } function pull(): void { try { r.read(); } finally { h(); console.log("released"); } } ${OUTER}`,
  "a-stream-and-no-closure-made": `${BAD_READ}function h(on: boolean): void { if (!on) return; ${KEEPS_D} } function pull(): void { try { r.read(); } finally { h(false); console.log("released"); } } ${OUTER}`,
};

/** Where the default is a bigint or a symbol, the closure that now captures it
 * takes away the proof that it is set: the function that declares it tests it
 * (GH #1199, SEMANTICS.md S119), and only with the default kept. Whether it is
 * kept is asked of two lowerings without such tests (ambient-union-rounds.ts
 * judgeAsWithoutTests). */
const tested = (type: string, init: string, use: string): string => `type T = [number, number]; const l: T[] = []; function h(): () => T | ${type} { const d = ${init}; console.log(${use}); return (): T | ${type} => (l[0] as T | undefined) ?? d; } const g = h(); console.log(typeof g()); l.push([1, 2]); console.log(typeof g());`;
const KEEPS_BIG = "const d = 5n; keep = () => (l[0] as T | undefined) ?? d; last = d + 1n;";
const BIG_ADD = BAD_ADD.replace("number[] => []", "T | bigint => 0n").replace("last: number[] = []", "last = 0n");
const BIG_READ = BAD_READ.replace("number[] => []", "T | bigint => 0n").replace("last: number[] = []", "last = 0n");
const TESTED: Record<string, string> = {
  "a-bigint-added": tested("bigint", "5n", "d + 1n"),
  "a-bigint-negated": tested("bigint", "5n", "-d"),
  "a-bigint-as-text": tested("bigint", "BigInt(5)", "d.toString()"),
  "a-symbol's-description": tested("symbol", 'Symbol("s")', "d.description"),
  "a-symbol-as-text": tested("symbol", 'Symbol("s")', "d.toString()"),
  // That test makes `h` one that may throw. A pending exception (GH #1051) is
  // raised where Node raises it all the same.
  "a-weak-set": `${BIG_ADD}function h(): void { ${KEEPS_BIG} } ${inner("h();")} console.log(last, typeof keep());`,
  "a-stream": `${BIG_READ}function h(): void { ${KEEPS_BIG} } function pull(): void { try { r.read(); } finally { h(); console.log("released"); } } ${OUTER} console.log(last, typeof keep());`,
  "a-stream-read-by-the-closure": `${BIG_READ}l.pop(); const get = (): T => { r.read(); return l[0]!; };
function h(): void { const d = 5n; keep = () => (get() as T | undefined) ?? d; last = d + 1n; } h();
const pull = (): void => { try { console.log(typeof keep()); } finally { console.log("released", last); } }; ${OUTER} console.log(typeof keep());`,
  "a-left-that-throws": `type T = [number, number]; const l: T[] = []; let n = 0; const get = (): T => { if (n++ === 0) throw new RangeError("left"); return l[0]!; };
function h(): () => T | bigint { const d = 5n; console.log(d + 1n); return () => (get() as T | undefined) ?? d; } const g = h();
try { try { g(); console.log("no throw"); } finally { h(); console.log("released"); } } catch (e) { console.log((e as Error).message); } console.log(typeof g());`,
};
/** A default that is no plain name is lost, as it was: with a value on the left
 * nothing runs it. */
const THROWING_DEFAULT = `type T = [number, number]; const l: T[] = [[1, 2]]; const boom = (): bigint => { throw new Error("right"); };
function h(): () => T | bigint { const d = 5n; console.log(d + 1n); return () => (l[0] as T | undefined) ?? boom(); } const g = h(); try { console.log(typeof g()); } catch (e) { console.log((e as Error).message); } console.log("end");`;

/** An `any` slot takes a generic function (GH #870), whose awaited left the
 * emitter refuses without the default. */
const GENERIC = `const d0 = [0]; const get = async (i: number): Promise<T> => l[i]!; const o: { a: any; b: number } = { a: <X>(x: X): number => { const f = async (): Promise<number[]> => { const z: number[] = ((await get(0)) as T | undefined) ?? d0; await null; return z; }; f(); return 1; }, b: 1 }; console.log(o.b);`;
/** The build of these goes on to the program without the generic function,
 * which is right. With the default kept the emitter would refuse nothing, so
 * the module without it is built first, and its refusal counts. */
const GENERIC_REFUSED: Record<string, string> = {
  "a-generic-function-and-a-weak-set": `${MAY_THROW["a-weak-set"]!} ${GENERIC}`,
  "a-generic-function-and-a-stream": `${MAY_THROW["a-stream-and-no-closure-made"]!} ${GENERIC}`,
};
/** The first module builds, so the second is the program. */
const GENERIC_BUILDS: Record<string, string> = {
  "a-generic-function-that-builds": `type T = [number, number]; const l: T[] = [[1, 2]]; const d = [0]; const o: { a: any; b: number } = { a: <X>(x: X): X => x, b: 1 }; const z: number[] = (l[0] as T | undefined) ?? d; console.log(z === d, z.length, o.b, o.a(4));`,
};

/** The default beside what gives the build a further module to go on to
 * (GH #1387). */
const GENERIC_VALUE = "const o: { a: any } = { a: <X>(x: X): X => x }; console.log(o.a(4));";
const CROSSING = "declare function amb(x: number): { n: number } | number; (globalThis as unknown as Record<string, unknown>).amb = (x: number): number => x; const a = amb(3); console.log(typeof a === \"number\" ? a : a.n);";
const BESIDE: Record<string, string> = {
  "a-generic-function": `${ABSENT["an-element"]!} ${GENERIC_VALUE}`,
  "a-crossing": `${ABSENT["an-element"]!} ${CROSSING}`,
  "a-generic-function-and-a-crossing": `${ABSENT["an-element"]!} ${GENERIC_VALUE} ${CROSSING}`,
};

/** What stays as it was. */
const SAME: Record<string, string> = {
  // Read once more, `d` could not be copied into `w` (S125).
  "a-default-copied-elsewhere": `${T}l.push([1, 2]); const z: number[] = (l[0] as T | undefined) ?? d; const w: (number | null)[] = d; w.push(5); console.log(w.length, z.length);`,
  "a-narrowed-default": `type T = [number, number]; const l: T[] = [[1, 2]]; const e: number[] | string = Math.random() < 2 ? [0] : "a"; if (typeof e !== "string") { const z: number[] = (l[0] as T | undefined) ?? e; console.log(z === e, z.length); }`,
};
/** What asks for no second lowering at all. */
const ONCE: Record<string, string> = {
  "no-such-default": `${T}l.push([1, 2]); const a: number[] = l[0]!; a.push(1); console.log(l[0]!.length, d);`,
  "a-result-nothing-takes": `${T}(l[0] as T | undefined) ?? d; void ((l[0] as T | undefined) ?? d); console.log(d.length);`,
  "a-default-of-the-same-type": `type T = [number, number]; const l: T[] = []; const d: T = [5, 6]; const z: T = (l[0] as T | undefined) ?? d; let t = l[0] as T; t ??= d; console.log(z === d, t === d);`,
};

const LEFT = "(l[0] as T | undefined) ?? ";
/** Programs right without the default, through code that met undefined and now
 * meets the default. That code does what it does for the default written alone:
 * each row runs a second time without the `??`, and must end the same
 * (SEMANTICS.md S164). */
const REACHED: Row[] = [
  // The code behind the test stops.
  { id: "a-stop-behind-a-test", src: `${T}const bad = (): void => { const a: any = "x"; const n: number = a; }; const z: number[] = ${LEFT}d; if (z) bad(); console.log("done");`,
    fence: { text: /expected number, got string/, stdout: "" } },
  // The result is cast back to the tuple.
  { id: "b-cast-of-a-number", src: `${T}const mk = (): T | number => ${LEFT}5; const z = mk(); const s = z as T; console.log("done");`,
    fence: { text: /a 'number' value is not representable in the target union/, stdout: "" } },
  { id: "b-cast-of-an-array", src: `${T}const mk = (): T | number[] => ${LEFT}d; const z = mk(); const s = z as T; console.log("done");`,
    fence: { text: /a 'number\[\]' value is not representable in the target union/, stdout: "" } },
  // The default is read as a whole.
  { id: "c-holes-mapped", src: `type T = [number, number]; const l: T[] = []; const d: number[] = [1]; d[2] = 3; const z: number[] = ${LEFT}d; if (z) z.map((x) => x); console.log("done");`,
    fence: { text: /Array\.prototype\.map over an array that may hold holes/, stdout: "" } },
  { id: "c-holes-printed", src: `type T = [number, number]; const l: T[] = []; const d: number[] = [1]; d[2] = 3; const z: number[] = ${LEFT}d; if (z) console.log(z); console.log("done");`,
    fence: { text: /printing \(util\.inspect\) over an array that may hold holes/, stdout: "" } },
  { id: "c-another-length", src: `type T = [number, number]; const l: T[] = []; const p: T = [1, 2]; const a: number[] = p; a.push(3); const f = (q: T | string): void => { const z: T | string = ${LEFT}q; if (z && typeof z !== "string") { const [x, y] = z; } }; f(p); console.log("done");`,
    fence: { text: /reading a whole tuple of 2 elements whose length an array alias changed/, stdout: "" } },
  // Later code stops, for what the code behind the test did.
  { id: "later-an-undefined-printed", src: `${T}const z: number[] = ${LEFT}d; if (z) z[3] = 1; const u: (number | undefined)[] = [undefined]; console.log(u);`,
    fence: { text: /printing \(util\.inspect\) over an array that may hold holes/, stdout: "" } },
  { id: "later-a-tuple-read-whole", src: `${T}const t: T = [1, 2]; const a: number[] = t; const z: number[] = ${LEFT}d; if (z) a.push(9); const [p, q] = t; console.log(p, q);`,
    fence: { text: /reading a whole tuple of 2 elements whose length an array alias changed/, stdout: "" } },
  // A silent wrong answer.
  { id: "silent-a-regex-match", nodeTypes: true, src: `import * as assert from "node:assert"; type T = [string]; const l: T[] = []; const m: string[] = /a/.exec("a")!; let s = "differ"; const z: string[] = ${LEFT}m; if (z) { try { assert.deepStrictEqual(z, ["a"]); s = "same"; } catch {} } console.log(s);`,
    gap: { issue: "GH #1038", stdout: "same\n" } },
  { id: "silent-two-members-of-a-union", nodeTypes: true, src: `import * as assert from "node:assert"; type T = [number, number]; const l: T[] = []; const d = [0, 0]; const p: T = [0, 0];
const same = (x: T | number[], y: T | number[]): boolean => { try { assert.deepStrictEqual(x, y); return true; } catch { return false; } };
const mk = (): T | number[] => ${LEFT}d; const z = mk(); if (z && !same(z, p)) console.log("differ"); console.log("done");`,
    gap: { issue: "GH #1064", stdout: "differ\ndone\n" } },
  { id: "silent-another-lost-default", src: `${T}const names: string[] = []; const z: number[] = ${LEFT}d; if (z) { const y = (names[0] as string | undefined) ?? 5; if (y === undefined) console.log("lost"); } console.log("done");`,
    gap: { issue: "GH #1026, the lefts that are no tuple", stdout: "lost\ndone\n" } },
];

/** Defaults still lost. */
const LOST: Row[] = [
  { id: "lost-a-bigint-not-initialized-yet", src: `type T = [number, number]; const l: T[] = []; const h = (): void => { const g = (): T | bigint => (l[0] as T | undefined) ?? d; try { g(); console.log("no throw"); } catch (e) { console.log((e as Error).name); } const d = 5n; console.log(d + 1n, typeof g()); }; h();`,
    gap: { issue: "GH #1026", stdout: "no throw\n6n undefined\n" } },
  { id: "lost-an-expression", src: `${T}const z: number[] = ${LEFT}[7]; console.log(z, d);`, gap: { issue: "GH #1026", stdout: "undefined [ 0 ]\n" } },
  { id: "lost-behind-another-cast", src: `${T}const z: number[] = (${LEFT}d) as number[]; console.log(z === d);`, gap: { issue: "GH #1026", stdout: "false\n" } },
  { id: "lost-in-a-comma", src: `${T}let n = 0; const z: number[] = (n++, ${LEFT}d); console.log(z === d, n);`, gap: { issue: "GH #1026", stdout: "false 1\n" } },
  { id: "lost-into-any", src: `${T}const z: any = ${LEFT}d; console.log(z === d);`, gap: { issue: "GH #1026", stdout: "false\n" } },
  { id: "lost-in-another-default", src: `${T}const k: T[] = []; const z: number[] = ${LEFT}((k[0] as T | undefined) ?? d); console.log(z === d);`, gap: { issue: "GH #1026", stdout: "false\n" } },
];

const rows = (kind: string, programs: Record<string, string>): Row[] => Object.entries(programs).map(([name, src]) => ({ id: `${kind}-${name}`, src }));

describe.each(["wasm", "wasm-native"] as const)("a default behind a tuple's cast (%s)", (backend) => {
  for (const row of [...rows("absent", ABSENT), ...rows("present", PRESENT), ...rows("kept", KEPT), ...rows("same", SAME), ...rows("may-throw", MAY_THROW), ...rows("tested", { ...TESTED, "a-default-that-throws": THROWING_DEFAULT }), ...rows("generic", { ...GENERIC_REFUSED, ...GENERIC_BUILDS }), ...rows("beside", BESIDE), ...rows("once", ONCE)]) {
    test(row.id, { timeout: 120_000 }, () => check(row, backend));
  }
  for (const row of LOST) test(row.id, { timeout: 120_000 }, () => check(row, backend));
  for (const row of REACHED) {
    test(`reached-${row.id}`, { timeout: 120_000 }, async () => {
      expect(row.src.split(LEFT)).toHaveLength(2);
      await check(row, backend);
      expect(build.lowerings).toBe(2);
      await check({ ...row, id: `${row.id}-alone`, src: row.src.replace(LEFT, "") }, backend);
    });
  }
});

/** The program `src` built for `wasm`, under one name, as its bytes can hold it. */
async function built(src: string): Promise<{ bytes: string }> {
  const dir = join(scratch, "program");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.ts"), src + "\n");
  const res = await compile(join(dir, "main.ts"), { backend: "wasm", outPath: join(dir, "p.wasm"), outDir: dir });
  if (!res.ok) throw new Error(res.diagnostics.map((x) => `${x.code} ${x.message}`).join("\n"));
  return { bytes: readFileSync(res.binaryPath!).toString("base64") };
}
async function without(src: string, fails: typeof build.fails = null): Promise<string> {
  Object.assign(build, { never: true, fails, emitted: 0 });
  const { bytes } = await built(src);
  Object.assign(build, { never: false, fails: null, lowerings: 0, emitted: 0 });
  return bytes;
}

describe("the second lowering", () => {
  test.each(Object.entries({ ...ABSENT, ...PRESENT }))("is the program: %s", { timeout: 120_000 }, async (name, src) => {
    const before = await without(src);
    expect((await built(src)).bytes).not.toBe(before);
    expect([build.lowerings, build.emitted]).toEqual([READ_TESTED.has(name) ? 4 : 2, 1]);
  });
  // Two more lowerings, for the comparison alone; none of them is emitted.
  test.each(Object.entries(TESTED))("is the program where only it has a test: %s", { timeout: 120_000 }, async (_name, src) => {
    const before = await without(src);
    expect((await built(src)).bytes).not.toBe(before);
    expect([build.lowerings, build.emitted]).toEqual([4, 1]);
  });
  // (The emitter tests the global WeakSet in two of MAY_THROW, so these are
  // compared by two more lowerings too.)
  test.each([
    ...Object.entries(SAME).map(([name, src]) => [name, src, 2] as const),
    ...Object.entries(MAY_THROW).map(([name, src]) => [name, src, name.startsWith("a-weak-set") ? 4 : 2] as const),
  ])("is left out byte for byte: %s", { timeout: 120_000 }, async (_name, src, lowerings) => {
    const before = await without(src);
    expect((await built(src)).bytes).toBe(before);
    expect([build.lowerings, build.emitted]).toEqual([lowerings, 1]);
  });
  test("is left out where it changes code beside the default", { timeout: 120_000 }, async () => {
    const src = `${ABSENT["an-element"]!} const other = (): number => 41; console.log(other());`;
    const before = await without(src);
    const seen: string[] = [];
    build.alter = (functions) => {
      for (const f of functions) {
        const text = JSON.stringify(f.body);
        if (!text.includes('"value":41')) continue;
        seen.push(f.name);
        f.body = JSON.parse(text.replace('"value":41', '"value":42')) as IrFunction["body"];
      }
    };
    expect((await built(src)).bytes).toBe(before);
    expect([build.lowerings, build.emitted, seen.length]).toEqual([2, 1, 1]);
  });
  test.each(Object.entries(ONCE))("is not made: %s", { timeout: 120_000 }, async (_name, src) => {
    const before = await without(src);
    expect((await built(src)).bytes).toBe(before);
    expect(build.lowerings).toBe(1);
  });
  // The first two lowerings and what compares them; then the same again of the
  // program without the generic function.
  test.each(Object.entries(GENERIC_REFUSED))("is left out where the first is refused beside a generic function: %s", { timeout: 120_000 }, async (name, src) => {
    const before = await without(src);
    expect((await built(src)).bytes).toBe(before);
    expect([build.lowerings, build.emitted], name).toEqual([name.endsWith("a-weak-set") ? 8 : 4, 2]);
  });
  test.each(Object.entries({ ...GENERIC_BUILDS, ...BESIDE }))("is the program where the first builds: %s", { timeout: 120_000 }, async (name, src) => {
    const before = await without(src);
    expect((await built(src)).bytes).not.toBe(before);
    expect([build.lowerings, build.emitted], name).toEqual([name.includes("crossing") ? 3 : 2, 2]);
  });
  // The crossing of an ambient union (GH #1001) is built first. Where that
  // fails, the program without it is the one a second lowering is held to.
  test("is held to the program without the crossing where that one fails", { timeout: 120_000 }, async () => {
    for (const [name, src, kept] of [["a-weak-set", MAY_THROW["a-weak-set"]!, false], ["an-element", ABSENT["an-element"]!, true]] as const) {
      const program = `${src} ${CROSSING}`;
      const crossed = await without(program);
      expect((await built(program)).bytes === crossed, name).toBe(!kept);
      const before = await without(program, "refused");
      expect(before, name).not.toBe(crossed);
      Object.assign(build, { fails: "refused", emitted: 0 });
      expect((await built(program)).bytes === before, name).toBe(!kept);
      expect(build.emitted, name).toBe(2);
    }
  });
  // The first fails: the default is kept in the program without the generic
  // function, which is built without the default first too.
  test("is held to the program without the generic function where the first fails", { timeout: 120_000 }, async () => {
    const src = `${ABSENT["an-element"]!} const o: { a: any } = { a: <X>(x: X): X => x };`;
    const before = await without(src, "refused");
    build.fails = "refused";
    expect((await built(src)).bytes).not.toBe(before);
    expect(build.emitted).toBe(3);
    Object.assign(build, { emitted: 0 });
    await check({ id: "beside-a-generic-function-that-fails", src }, "wasm");
  });
  // The second fails: back to the first, with the generic function and the
  // crossing it has.
  test.each(["a-generic-function", "a-generic-function-and-a-crossing"])("goes back to the first beside %s", { timeout: 120_000 }, async (name) => {
    const src = BESIDE[name]!;
    const before = await without(src);
    expect(before).not.toBe(await without(src, "refused"));
    Object.assign(build, { fails: "refused", failAt: 2 });
    expect((await built(src)).bytes).toBe(before);
    expect(build.emitted).toBe(3);
  });
  test("is not made for a coverage report", () => {
    const entry = join(scratch, "covered.ts");
    writeFileSync(entry, ABSENT["an-element"]! + "\n");
    expect(analyze(entry, { backend: "wasm" }).coverage.diagnostics).toEqual([]);
    expect(build.lowerings).toBe(1);
  });
  test.each(["refused", "dies", "no module"] as const)("goes back to the first where its build fails later: %s", { timeout: 120_000 }, async (fails) => {
    const src = ABSENT["an-element"]!;
    const before = await without(src);
    build.fails = fails;
    expect((await built(src)).bytes).toBe(before);
    expect([build.lowerings, build.emitted]).toEqual([3, 2]);
  });
  test("does not hide a failure of the program's own", async () => {
    build.fails = "refused";
    await expect(built(ONCE["no-such-default"]!)).rejects.toThrow("a test's");
    expect([build.lowerings, build.emitted]).toEqual([1, 1]);
  });
});

/** The library row of the same name in tests/library-wasm, which that suite
 * holds to Node: its first module is refused for the generic function, and it
 * is lowered again without. The bytes are the ones without a kept default. */
test("a library with a profile and a generic function stays as it was", { timeout: 120_000 }, async () => {
  const row = join(import.meta.dirname, "../../../tests/library-wasm/keep-default-generic");
  const bytes = async (name: string): Promise<Buffer> => {
    const res = await compile(join(row, "main.ts"), { backend: "wasm", outPath: join(scratch, `${name}.wasm`), outDir: scratch, library: { profilePath: join(row, "profile.json") } });
    if (!res.ok) throw new Error(res.diagnostics.map((x) => `${x.code} ${x.message}`).join("\n"));
    return readFileSync(res.binaryPath!);
  };
  build.never = true;
  const before = await bytes("profile-without");
  Object.assign(build, { never: false, lowerings: 0, emitted: 0 });
  expect((await bytes("profile")).equals(before)).toBe(true);
  // With the generic function, that with the default kept, and those two again
  // without a test for the WeakSet, to compare them; then the same four
  // without the generic function.
  expect([build.lowerings, build.emitted]).toEqual([8, 2]);
});

const PLACES = `type H = { t: string }; const xs: H[] = [{ t: "a" }]; const f = (i: number): H | null => xs[i] ?? null;
class C { v: number | null = 1; set(ns: number[], i: number) { this.v = ns[i] ?? null; return this.v === null; } }
const g = (i: number) => { let h: H | null = xs[i] ?? null; const o: { h: H | null } = { h: xs[i] ?? null }; const q: H | null = i < 9 ? xs[i] ?? null : null;
  let k: H | null = null; k = h; console.log(h === null, k === null, h == null, !h, typeof h, h?.t, (h ?? { t: "d" }).t, o, q, f(i), new C().set([5], i));
  if (h === null) return "none"; h = null; return "some"; };
`;

describe("`xs[i] ?? null` in a place that takes null (GH #1132)", () => {
  const rows: Row[] = [
    { id: "holds null past the end, and later reads see it", src: `${PLACES}console.log(g(0), g(1));\n` },
    { id: "a later read that needs the narrowed type stops", src: `${PLACES}console.log(g(1)); const h: H | null = xs[4] ?? null; const k = h; console.log(k === null);\n`,
      fence: { text: /narrowed to one member of a union holds another/, stdout: "true true true true object undefined d { h: null } null null true\nnone\n" } },
    { id: "a store in a destructuring default is seen, and a read of a stale member runs no check", src: `const xs = ["a"]; let h: string | null = null;
const pick = (o: { h?: string }, i: number) => { ({ h = xs[i] ?? null } = o); return h === null ? "none" : h; }; console.log(pick({ h: "z" }, 5), pick({}, 0), pick({}, 5));
type I = { k: "i"; n: number }; type B = { k: "b"; w: string }; class M { c: I | B | null = null; go() { this.c = { k: "i", n: 1 }; this.sw(); return this.c.n === null; } sw() { this.c = { k: "b", w: "w" }; } } console.log(new M().go());
` },
    { id: "a read the lowering drops runs no stop before such a null is stored", src: `const xs = ["a"]; let k: string | null = xs[0] ?? null; let cur: string | null = null; const reset = () => { cur = null; };
const f = () => { cur = "b"; reset(); return Object.is(cur, 5); }; console.log(f(), k === null); k = xs[4] ?? null; console.log(k === null ? "none" : "some");
` },
    { id: "a literal whose value the lowering reads carries no answer", src: `const xs = [1]; const f = (i: number) => { const h: number | null = xs[i] ?? null; return -(h === null ? 5 : 0); }; console.log(f(0)); console.log(f(5));
`,
      fence: { text: /narrowed to one member of a union holds another/, stdout: "-0\n" } },
    { id: "a template of nothing but such a literal is a format where it stands", src: `const xs = ["a"]; const f = (i: number) => { const h: string | null = xs[i] ?? null; console.log(\`\${h === null ? "no %d" : "x"}\`); console.log(\`\${h === null ? "no %d" : "x"}\`, 5); }; f(0); f(3);
`,
      fence: { text: /narrowed to one member of a union holds another/, stdout: "x\nx 5\nno %d\n" } },
    { id: "a format whose % is an escape stops", src: `const xs = ["a"]; const f = (i: number) => { const h: string | null = xs[i] ?? null; console.log(h === null ? "\\x25d" : "x", 5); }; f(0); f(3);
`,
      fence: { text: /narrowed to one member of a union holds another/, stdout: "x 5\n" } },
    { id: "an object held as another member that has the field stops", src: `const xs = ["a"]; type H = { v: string | null }; type T = [H, H]; const h0: H = { v: "p" }; const t: T = [h0, h0]; const a: H[] = t;
const isT = (x: H[] | T): x is T => x === t; const v: H[] | T = a; console.log("go"); if (isT(v)) { v[0].v = xs[3] ?? null; console.log(v[0].v === null); }
`,
      fence: { text: /narrowed to one member of a union holds another/, stdout: "go\n" } },
    { id: "a place without null still stops", src: `const xs = ["a"]; const s = xs[0] ?? null; console.log(s); const u = xs[1] ?? null; console.log(u);\n`,
      fence: { text: /null is not representable in a 'string' slot/, stdout: "a\n" } },
  ];
  for (const backend of ["wasm", "wasm-native"] as const)
    test.each(rows)(`${backend}: $id`, { timeout: 120_000 }, (row) => check(row, backend));
});

describe("a library", () => {
  const SRC = `type T = [number, number]; const m: Record<string, T> = { x: [1, 2] }; const d = [0, 7, 7];
export function size(c: boolean): number { const z: number[] = (m[c ? "x" : "y"] as T | undefined) ?? d; return z === d ? 30 + z.length : z.length; }
`;
  const library = async (name: string): Promise<Record<string, (...a: number[]) => number>> => {
    const entry = join(scratch, `${name}.ts`);
    writeFileSync(entry, SRC);
    const res = await compile(entry, { backend: "wasm", outPath: join(scratch, `${name}.wasm`), outDir: scratch, library: {} });
    if (!res.ok) throw new Error(res.diagnostics.map((x) => `${x.code} ${x.message}`).join("\n"));
    const { instance } = (await WebAssembly.instantiate(readFileSync(res.binaryPath!), {})) as unknown as { instance: WebAssembly.Instance };
    const exports = instance.exports as Record<string, (...a: number[]) => number>;
    exports["_initialize"]!();
    return exports;
  };
  test("keeps the default too", async () => {
    const { size } = await library("kept");
    const node = (await import(join(scratch, "kept.ts"))) as { size(c: boolean): number };
    expect([size!(1), size!(0)]).toEqual([node.size(true), node.size(false)]);
    expect([size!(1), size!(0)]).toEqual([2, 33]);
    // (Two more without tests, to compare: `size` reads the constant `m`.)
    expect(build.lowerings).toBe(4);
  });
  test.each(["refused", "dies", "no module"] as const)("goes back to the first where its build fails later: %s", async (fails) => {
    build.fails = fails;
    const { size } = await library("later");
    expect(size!(1)).toBe(2);
    expect([build.lowerings, build.emitted]).toEqual([5, 2]);
  });
});

describe("a finished module that does not validate", () => {
  const entry = join(scratch, "finished.ts");
  const out = join(scratch, "finished.wasm");
  const compiled = async (fails: typeof build.fails, library: boolean): Promise<string> => {
    writeFileSync(entry, "export function one(): number { return 1; }\n");
    rmSync(out, { force: true }); // a refusal would leave an earlier build's
    Object.assign(build, { fails, emitted: 0 });
    const res = await compile(entry, { backend: "wasm", outPath: out, outDir: scratch, ...(library ? { library: {} } : {}) });
    expect([res.ok, build.emitted]).toEqual([existsSync(out), 1]);
    return res.ok ? "built" : res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n");
  };
  test.each([["an executable", false], ["a library", true]] as const)("is refused, unless the no may be only this engine's: %s", async (_name, library) => {
    expect(await compiled("no module", library)).toBe("SC3001 the wasm lane cannot run this module yet: the module does not validate (wasm:the module does not validate)");
    expect(WebAssembly.validate(OVER_A_LIMIT)).toBe(false);
    expect(await compiled("over a limit", library)).toBe("built");
    // An engine without WasmGC takes none of the emitter's modules.
    const validate = vi.spyOn(WebAssembly, "validate").mockReturnValue(false);
    try {
      expect(await compiled(null, library)).toBe("built");
    } finally {
      validate.mockRestore();
    }
  });
});
