/* The last rounds of a program void mode refuses (SEMANTICS.md S083,
 * thenables/void-retry.ts), on both lanes, each against Node's own run:
 *
 *   round S  a returned object may be known only as a copy, which compares as
 *            its original
 *   round L  void mode off: the program it was before void mode, which reads
 *            undefined whatever a call gave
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
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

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
    const last = lower({ checkedReads: new Set(), keptOpaque: false, sharesIdentity: false, voidOff: true, readsAsBefore: false });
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


describe.each(LANES)("round S (%s)", (lane) => {
  // (Each was refused by S125 before round S.)
  const rows: readonly (readonly [string, string])[] = [...BUILT_BEFORE, ["B1-assign", ASSIGN]];
  test.each(rows)("%s builds and answers as Node", async (id, src) => {
    await checkRow(scratch, program(id, src), lane);
    expect(steer.plain, "it builds with void mode off").toBe(true);
  });

  const VIS = "const vis: (p: { x: number }) => void = (p) => p; const q = { x: 2, z: 4 };\nconst r: unknown = vis(q); console.log(\"b\");\n";
  test.each([
    ["a value that is no object", 'console.log(r === undefined, r === null, r === 1, r === "x", r === true, r !== undefined, typeof r, q.z);'],
    ["itself", "const t = r; console.log(r === t, [r].includes(t), q.z);"],
    ["a Set of values that are no objects", 'const s = new Set<unknown>([1, "a", undefined]); console.log(s.has(r), s.has(1)); s.add(r); s.add(r); console.log(s.size, s.has(r), s.has("a"), q.z);'],
  ])("the copy against %s", async (what, src) => {
    await checkRow(scratch, program(`S-${what.replace(/\W+/g, "-")}`, VIS + src), lane);
    expect(steer.retry).toMatchObject({ round: "S", checkedReads: 0, opaque: true });
  });
  // In Node each compares one object with itself. (`Object.is` over dynamic
  // values and a switch over objects are refused, as before void mode.)
  test.each([
    ["===", "console.log(r === (q as unknown));"],
    ["a second copy", "const t: unknown = vis(q); console.log(r === t);"],
    ["includes", "const xs: unknown[] = [q]; console.log(xs.includes(r));"],
    ["indexOf", "const xs: unknown[] = [q]; console.log(xs.indexOf(r));"],
    ["a Set", "const s = new Set<unknown>([q]); console.log(s.has(r));"],
    ["a Map", "const m = new Map<unknown, number>(); m.set(r, 1); console.log(m.get(q));"],
  ])("the copy against the object, by %s, is the object", async (what, src) => {
    await checkRow(scratch, program(`S-same-${what.replace(/\W+/g, "-")}`, `${VIS}${src}\nconsole.log(q.z);`), lane);
    expect(steer.retry).toMatchObject({ round: "S" });
  });
});

/** h gives 5, none nothing. */
const PRE = "const h: () => void = () => 5; const none: () => void = () => {};\n";
/** Right before void mode, by luck or because nothing shows the value: none
 * may stop or change. */
const L_ROWS: readonly (readonly [id: string, body: string])[] = [
  ["given and compared with another value", "const v: unknown = h(); console.log(v === 1);"],
  ["nothing given", "const v: unknown = none(); console.log(v === 1, v === undefined);"],
  ["given and never read", 'const v: unknown = h(); const l = (x: unknown): void => {}; l(h()); console.log("k");'],
  ["given to a variable that is awaited", 'const v = h(); await v; console.log("k");'],
  ["given and no instance", "class Q { n = 1; } const v: unknown = h(); console.log(v instanceof Q, new Q().n);"],
  ["given and read in dead code", 'const v: unknown = h(); if ([1].length > 1) console.log(v === 5); console.log("k");'],
  ["a falsy value as a condition", 'const z: () => void = () => 0; const v: unknown = z(); console.log(v ? "t" : "f");'],
  ["a promise adopted", 'const g: () => void = async () => { await null; console.log("in"); }; const v = g(); await v; console.log("after");'],
  ["an exception", 'const f: (b: boolean) => void = (b) => { if (b) throw new Error("x"); return 5; }; let v: unknown = 0; try { v = f(true); } catch { console.log("caught"); } console.log(v === 1);'],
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
  test.each(L_ROWS)("%s", async (id, body) => {
    await checkRow(scratch, program(`L-${id.replace(/\W+/g, "-")}`, PRE + body), lane);
    byL();
  });
  // The wrong answer the program had before void mode, and no other: Node's,
  // for functions that return undefined.
  test("a value that shows reads undefined, as before void mode", async () => {
    const of = (value: string): Record<string, string> => program("", `const g: () => void = () => ${value}; const v: unknown = g(); console.log(v === undefined, v === 5, typeof v);`).files;
    await checkRow(scratch, { id: "L-shows", files: of("5"), nodeFiles: of("undefined") }, lane);
    byL();
  });

  // What builds with void mode off builds, whatever the other rounds do.
  test.each([...BUILT_BEFORE, ["B1-assign", ASSIGN] as const])("the guarantee: %s", async (id, src) => {
    await checkRow(scratch, program(`L-${id}`, src), lane);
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
    await checkRow(scratch, { id: "L-modules", files: { ...MODULES, "main.ts": main("h(); console.log(one(none), one(h));") } }, lane);
    byL();
  });
});

test("round L in library mode", async () => {
  steer.how = "refuse";
  const dir = join(scratch, "L-library");
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, `${PRE}export function one(give: number): number { const v: unknown = give === 1 ? h() : 7; return v === 1 ? 1 : 2; }\n`);
  const res = await compile(entry, { backend: "wasm", outPath: join(dir, "m.wasm"), outDir: dir, library: {} });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  expect(steer.retry?.round).toBe("L");
  const { imports } = res.library as { imports: { module: string; name: string; result: string | null }[] };
  const host: Record<string, Record<string, () => number | undefined>> = {};
  for (const i of imports) (host[i.module] ??= {})[i.name] = () => (i.result === null ? undefined : 0);
  const { instance } = await WebAssembly.instantiate(readFileSync(res.binaryPath), host);
  const one = instance.exports["one"] as (give: number) => number;
  expect(one(0)).toBe(2);
  expect(one(1)).toBe(2);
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
  test("a read that is as before void mode", async () => {
    steer.how = "check";
    expect(await built("before", `${PRE}const v: unknown = h(); console.log(v === 1);`)).toMatchObject({ checkedReads: 1, asBefore: true });
  });
  // Nothing refuses these: a place that holds only undefined.
  test("a sort's comparator that nobody sees", async () => {
    expect(await built("sort", `${PRE}try { [2, 1].sort(h() as undefined); } catch {} console.log("k");`)).toMatchObject({ checkedReads: 0, asBefore: true });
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
