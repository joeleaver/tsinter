/* The last rounds of a program void mode refuses (SEMANTICS.md S083,
 * thenables/void-retry.ts), on both lanes, each against Node's own run:
 *
 *   round S  a returned object may be known only as a copy: comparing it with
 *            another object stops by name, every other answer is Node's
 *   round L  void mode off, with a stop where a used call gave something
 *
 * `lowerVoidMode` is wrapped, never replaced: `steer.how` makes the rounds
 * before L refuse (nearly every such program builds earlier), makes one read
 * a checked one, or lowers once more after the round that was returned.
 * `steer.plain` says whether the program builds with void mode off. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { unsupportedDiag } from "../src/diagnostics/registry/unsupported.js";
import type * as Retry from "../src/frontend/lowering/thenables/void-retry.js";
import type { VoidRetry } from "../src/frontend/lowering/lower-api.js";
import { analyze, compile } from "../src/index.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const steer = vi.hoisted(() => ({
  how: "real" as "real" | "refuse" | "check" | "again",
  retry: undefined as VoidRetry | undefined,
  plain: false,
  steered: 0,
}));
vi.mock("../src/frontend/lowering/thenables/void-retry.js", async (original) => {
  const retry = await original<typeof Retry>();
  const { voidModeOn } = await import("../src/frontend/lowering/thenables/void-kept.js");
  const lowerVoidMode: typeof retry.lowerVoidMode = (lower) => {
    const { how } = steer;
    const refused = (mode: Retry.VoidRetryMode): ReturnType<typeof lower> => {
      const outcome = lower(mode);
      if (!voidModeOn(outcome.emit) || (how === "check" && mode.checkedReads.size > 0)) return outcome;
      steer.steered++;
      let loc = { file: "nowhere.ts", start: 0, end: 0 };
      if (how === "check") {
        const [, file, start, end] = /^(.*):(\d+):(\d+)$/.exec([...outcome.emit.voidReads.nodes.keys()][0]!)!;
        loc = { file: file!, start: Number(start), end: Number(end) };
      }
      const diag = unsupportedDiag("SC1090", loc, "a refusal of this test's");
      if (how === "check") outcome.emit.voidReads.refused.push(diag);
      return { ...outcome, result: { ...outcome.result, module: null, diagnostics: [diag] } };
    };
    const lowered = retry.lowerVoidMode(how === "refuse" || how === "check" ? refused : lower);
    steer.retry = lowered.voidRetry;
    const last = lower({ checkedReads: new Set(), keptOpaque: false, sharesIdentity: false, voidOff: true, voidMarks: false });
    steer.plain = last.result.module !== null;
    if (how === "again") {
      // What the last lowering reached is no part of the one returned.
      steer.steered++;
      (last.emit.reachable as Set<unknown> | null)?.clear();
    }
    return lowered;
  };
  return { ...retry, lowerVoidMode };
});
beforeEach(() => {
  Object.assign(steer, { how: "real", retry: undefined, plain: false, steered: 0 });
});

const scratch = scratchDir("void-rounds");
const LANES = ["wasm", "wasm-native"] as const;
const program = (id: string, src: string): Row => ({ id, files: { "main.ts": `${src}\nexport {};\n` } });

/** The programs void mode refused though they built before it: `vis` returns
 * the copy it is handed, and the program compares dynamic values. */
const BUILT_BEFORE: readonly (readonly [string, string])[] = [
  ["B1-assert", `const check = (name: string, got: unknown, want: unknown): void => { console.log(got === want ? "ok" : "FAIL", name); };
interface Shape { id: number }
let last: Shape | null = null;
const remember: (s: Shape) => void = (s) => (last = s);
const reset = (): void => { last = null; };
const square = { id: 1, side: 3 };
remember(square);
check("remembers", last !== null, true);
check("reset returns nothing", reset(), undefined);
console.log(square.side);`],
  ["B1-min", `const q = { x: 2, z: 4 };
const vis: (p: { x: number }) => void = (p) => p;
vis(q);
const h = (): void => {};
const v: unknown = h();
console.log(v === 1);
console.log(q.z);`],
  ["B1-block", `const q = { x: 2, z: 4 };
const vis: (p: { x: number }) => void = (p) => { return p; };
vis(q);
const h = (): void => {};
const v: unknown = h();
console.log(v === 1);
console.log(q.z);`],
  ["B1-chain", `interface Item { n: number }
const bump: (i: Item) => void = (i) => Object.assign(i, {});
const touch: (i: Item) => void = (i) => i;
const it = { n: 1, tag: "t" };
touch(it);
const results = new Set<unknown>();
const run = (f: () => void): void => { results.add(f()); };
run(() => {});
console.log(results.has(undefined), results.size, it.tag);`],
  ["B1-foreach", `const vis: (p: { x: number }) => void = (p) => p;
const q = { x: 2, z: 4 };
[q].forEach((e) => vis(e));
const five = (): number => 5; five();
const h = (): void => {}; const v: unknown = h();
const eq = (a: unknown, b: unknown): boolean => a === b; console.log(eq(1, 2), typeof v === "string");
console.log(q.z);`],
  ["B1-used", `const vis: (p: { x: number }) => void = (p) => p;
const q = { x: 2, z: 4 };
const s = vis(q);
const five = (): number => 5; five();
const h = (): void => {}; const v: unknown = h();
console.log(v === 1);
console.log(q.z);`],
];
const ASSIGN = `let last: { x: number } | null = null; const vis: (p: { x: number }) => void = (p) => (last = p);
const q = { x: 2, z: 4 };
const s = vis(q); if (last) console.log("set");
const five = (): number => 5; five();
const h: () => void = () => 5; const v: unknown = h();
const xs: unknown[] = [1, "a"]; console.log(xs.includes(v));
console.log(q.z);`;

const COPY = "comparing an object a '() => void' function returned with another object, where it may be a copy of that object, is not supported yet (SEMANTICS.md S083)";
const GAVE = "a '() => void' function's result read as 'undefined' where the function returned another value";

describe.each(LANES)("round S (%s)", (lane) => {
  // (Each was refused by S125 before round S.)
  const rows: readonly (readonly [string, string])[] = [...BUILT_BEFORE, ["B1-assign", ASSIGN]];
  test.each(rows)("%s builds and answers as Node", async (id, src) => {
    await checkRow(scratch, program(id, src), lane);
    expect(steer.plain, "it builds with void mode off").toBe(true);
  });

  const VIS = "const vis: (p: { x: number }) => void = (p) => p; const q = { x: 2, z: 4 };\nconst r: unknown = vis(q); console.log(\"b\");\n";
  // Each stops where the stop is asked for a value that is no object.
  test.each([
    ["a value that is no object", 'console.log(r === undefined, r === null, r === 1, r === "x", r === true, r !== undefined, typeof r, q.z);'],
    ["itself", "const t = r; console.log(r === t, Object.is(r, t), [r].includes(t), q.z);"],
    ["a Set of values that are no objects", 'const s = new Set<unknown>([1, "a", undefined]); console.log(s.has(r), s.has(1)); s.add(r); s.add(r); console.log(s.size, s.has(r), s.has("a"), q.z);'],
  ])("the copy against %s", async (what, src) => {
    await checkRow(scratch, program(`S-${what.replace(/\W+/g, "-")}`, VIS + src), lane);
    expect(steer.retry).toMatchObject({ round: "S", checkedReads: 0, opaque: true });
  });
  // In Node each compares one object with itself. Without the stop each
  // says it is another one (a Set and a Map: without the common hash).
  test.each([
    ["===", "console.log(r === (q as unknown));"],
    ["Object.is", "console.log(Object.is(r, q));"],
    ["a second copy", "const t: unknown = vis(q); console.log(r === t);"],
    ["includes", "const xs: unknown[] = [q]; console.log(xs.includes(r));"],
    ["indexOf", "const xs: unknown[] = [q]; console.log(xs.indexOf(r));"],
    ["switch", 'const k: unknown = q; switch (r) { case k: console.log("same"); break; default: console.log("other"); }'],
    ["a Set", "const s = new Set<unknown>([q]); console.log(s.has(r));"],
    ["a Map", "const m = new Map<unknown, number>(); m.set(r, 1); console.log(m.get(q));"],
  ])("the copy against the object, by %s, stops", async (what, src) => {
    await checkFenced(scratch, program(`S-stop-${what.replace(/\W+/g, "-")}`, `${VIS}${src}\nconsole.log(q.z);`), lane, "b\n", COPY);
  });
});

/** h gives 5, none nothing; what a call gave is looked at by `=== 1`. */
const PRE = "const h: () => void = () => 5; const none: () => void = () => {};\n";
type LRow = readonly [id: string, body: string, stop?: string];
/** (With a third member: stdout up to the stop.) */
const L_ROWS: readonly LRow[] = [
  ["given and read", 'const v: unknown = h(); console.log(v === 1);', ""],
  ["nothing given", "const v: unknown = none(); console.log(v === 1, v === undefined);"],
  ["undefined given", "const u: () => void = () => undefined; const v: unknown = u(); console.log(v === undefined);"],
  ["null given", "const n: () => void = () => null; const v: unknown = n(); console.log(v === null);", ""],
  ["given and never read", 'const v: unknown = h(); const l = (x: unknown): void => {}; l(h()); console.log("k");'],
  ["given to a variable that is awaited", 'const v = h(); await v; console.log("k");'],
  ["a promise adopted", 'const g: () => void = async () => { await null; console.log("in"); }; const v = g(); await v; console.log("after");'],
  // A register left from another call: each stops where one is not cleared.
  ["an operand's call", "const take: (n: number) => void = () => {}; const v: unknown = take((h(), 1)); console.log(v === 1);"],
  ["a call before a return of nothing", "const f: (k: number) => void = (k) => { if (k === 0) return 5; h(); return; }; const v: unknown = f(1); console.log(v === 1);"],
  ["a call before the end", "const f: (k: number) => void = (k) => { if (k === 0) return 5; h(); }; const v: unknown = f(1); console.log(v === 1);"],
  ["a call in a finally", "const f: () => void = () => { try { return; } finally { h(); } }; const v: unknown = f(); console.log(v === 1);"],
  ["a promise's resolve", 'await new Promise<void>((resolve) => { h(); const v: unknown = resolve(); console.log(v === 1); }); console.log("k");'],
  ["an optional call that does not run", "const o: { f?: () => void } = {}; h(); const v: unknown = o.f?.(); console.log(v === 1);"],
  // A value lost on the way: each goes on where a write is missing.
  ["a return through a finally", "const f: () => void = () => { try { return 5; } finally { none(); } }; const v: unknown = f(); console.log(v === 1);", ""],
  ["an optional call", "const o: { f?: () => void } = { f: h }; const v: unknown = o.f?.(); console.log(v === 1);", ""],
  ["a branch that gives", "const c = Math.random() < 2; const v: unknown = c ? h() : none(); console.log(v === 1);", ""],
  ["a branch that gives nothing", "const c = Math.random() > 2; const v: unknown = c ? h() : none(); console.log(v === 1);"],
  ["a void function's own result", "const f = (): void => h(); const v: unknown = f(); console.log(v === 1);", ""],
  ["recursion that gives", "const f: (k: number) => void = (k) => { if (k === 0) return 5; return f(k - 1); }; const v: unknown = f(2); console.log(v === 1);", ""],
  ["recursion that gives nothing", "const f: (k: number) => void = (k) => { if (k > 0) f(k - 1); }; const v: unknown = f(2); console.log(v === 1);"],
  ["an exception", 'const f: (b: boolean) => void = (b) => { if (b) throw new Error("x"); return 5; }; let v: unknown = 0; try { v = f(true); } catch { console.log("caught"); } console.log(v === 1);'],
  ["after an exception", 'const f: (b: boolean) => void = (b) => { if (b) throw new Error("x"); return 5; }; let v: unknown = 0; try { v = f(true); } catch { console.log("caught"); } v = f(false); console.log(v === 1);', "caught\n"],
  ["a callback", 'const seen = new Set<unknown>(); const run = (f: () => void): void => { seen.add(f()); }; run(none); console.log(seen.has(undefined), seen.size); run(h); console.log(seen.size);', "true 1\n"],
  ["an async function's body", 'const f = async (): Promise<void> => { const u: unknown = none(); console.log(u === 1); await null; const v: unknown = h(); console.log(v === 1); }; await f();', "false\n"],
  ["a generator's body", 'function* it(): Generator<number> { const u: unknown = none(); console.log(u === 1); yield 1; const v: unknown = h(); console.log(v === 1); yield 2; } for (const n of it()) console.log(n);', "false\n1\n"],
];

describe.each(LANES)("round L, the rounds before it refused (%s)", (lane) => {
  beforeEach(() => {
    steer.how = "refuse";
  });
  const byL = (): void => {
    expect(steer.steered, "void mode is on").toBeGreaterThan(0);
    expect(steer.plain, "it builds with void mode off").toBe(true);
    expect(steer.retry).toEqual({ round: "L", checkedReads: 0, opaque: false, formsTaken: 0 });
  };
  test.each(L_ROWS)("%s", async (id, body, stop) => {
    const row = program(`L-${id.replace(/\W+/g, "-")}`, PRE + body);
    if (stop === undefined) await checkRow(scratch, row, lane);
    else await checkFenced(scratch, row, lane, stop, GAVE);
    byL();
  });

  // What builds with void mode off builds, whatever the other rounds do.
  test.each(BUILT_BEFORE)("the guarantee: %s", async (id, src) => {
    await checkRow(scratch, program(`L-${id}`, src), lane);
    byL();
  });
  test("the guarantee: B1-assign, whose 5 is read", async () => {
    await checkFenced(scratch, program("L-B1-assign", ASSIGN), lane, "set\n", GAVE);
    byL();
  });
  test("what void mode off refuses too says what it said", async () => {
    await checkRefuses(scratch, program("L-refused", `${PRE}console.log(h());`), "SC1090 console.log of a void call result", "this test's", lane);
    expect(steer.plain).toBe(false);
    expect(steer.retry).toBeUndefined();
  });

  const MODULES = {
    "give.ts": "export const h: () => void = () => 5;\nexport const none: () => void = () => {};\n",
    "look.ts": "export function one(f: () => void): boolean { const v: unknown = f(); return v === 1; }\n",
  };
  test("the function and the read in modules of their own", async () => {
    const main = (body: string): string => `import { h, none } from "./give.ts";\nimport { one } from "./look.ts";\n${body}\n`;
    await checkRow(scratch, { id: "L-modules", files: { ...MODULES, "main.ts": main("h(); console.log(one(none));") } }, lane);
    byL();
    await checkFenced(scratch, { id: "L-modules-stop", files: { ...MODULES, "main.ts": main("console.log(one(none)); console.log(one(h));") } }, lane, "false\n", GAVE);
    byL();
  });
});

test("round L in library mode", async () => {
  steer.how = "refuse";
  const dir = join(scratch, "L-library");
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, `${PRE}export function one(give: number): number { const v: unknown = give === 1 ? h() : none(); return v === 1 ? 1 : 2; }\n`);
  const res = await compile(entry, { backend: "wasm", outPath: join(dir, "m.wasm"), outDir: dir, library: {} });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  expect(steer.retry?.round).toBe("L");
  const { imports } = res.library as { imports: { module: string; name: string; result: string | null }[] };
  const host: Record<string, Record<string, () => number | undefined>> = {};
  for (const i of imports) (host[i.module] ??= {})[i.name] = () => (i.result === null ? undefined : 0);
  const { instance } = await WebAssembly.instantiate(readFileSync(res.binaryPath), host);
  const one = instance.exports["one"] as (give: number) => number;
  expect(one(0)).toBe(2);
  expect(() => one(1)).toThrow(WebAssembly.RuntimeError);
});

describe("LowerResult.voidRetry", () => {
  const built = async (id: string, src: string): Promise<VoidRetry | undefined> => {
    await checkRow(scratch, program(`F-${id}`, src), "wasm");
    return steer.retry;
  };
  test("absent where the first lowering kept every value", async () => {
    expect(await built("whole", `${PRE}const v: unknown = h(); console.log(v === 5);`)).toBeUndefined();
  });
  test("a form taken from one value", async () => {
    const retry = await built("form", "const S = Object.freeze({ a: 1 }); const g: () => void = () => S; const v = g(); console.log(typeof v, v === g());");
    expect(retry).toMatchObject({ checkedReads: 0, opaque: false });
    expect(retry!.formsTaken).toBeGreaterThan(0);
    expect(retry!.round).toBeUndefined();
  });
  test("a checked read", async () => {
    steer.how = "check";
    const retry = await built("checked", `${PRE}const v: unknown = none(); console.log(v === undefined);`);
    expect(steer.steered).toBe(1);
    expect(retry).toMatchObject({ checkedReads: 1, opaque: false });
    expect(retry!.round).toBeUndefined();
  });
});

// The coverage pass describes the lowering that was returned.
test("coverage where the last lowering is not the one returned", () => {
  const file = join(scratch, "coverage.ts");
  writeFileSync(file, `${PRE}function used(): number { const n = 1; return n; }\nfunction unused(): number { const n = 2; return n; }\nconst v: unknown = none(); console.log(v === 1, used());\nexport {};\n`);
  const own = analyze(file, { backend: "wasm" }).coverage;
  steer.how = "again";
  const again = analyze(file, { backend: "wasm" }).coverage;
  expect(steer.steered).toBeGreaterThan(0);
  // `unused` alone is unreached; with the last lowering's state every body is.
  expect(own.unreached).toBeDefined();
  expect([again.stats, again.unreached]).toEqual([own.stats, own.unreached]);
});
