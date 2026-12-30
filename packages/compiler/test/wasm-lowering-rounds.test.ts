/* Programs that hold a getter for a method (GH #1134), and the round of the
 * lowering (frontend/lowering/lowering-rounds.ts) that builds each.
 *
 * In the oldest four rounds the getter is not lifted. Each such program has to
 * build in its own round, to the byte as if there were no newer one, and equal
 * Node on both lanes. The getter lifted, the uses of the record stop in
 * JavaScript and come out empty through a dynamic import() (SEMANTICS.md S178).
 *
 * The getter's own two rounds: the first leaves the types of own `declare
 * module` blocks off, and the programs built there stop, are refused or answer
 * wrongly with them on.
 *
 * The new forms' pair: an index record in a slot with fixed fields (GH #1135),
 * `in` beside a primitive (GH #1104) and a class instance passed as its
 * structure (GH #1137). */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { iceDiag } from "../src/diagnostics/registry/process.js";
import { type Round, ROUNDS } from "../src/frontend/lowering/lowering-rounds.js";
import { check, type Row } from "./two-lane-rows.js";

/** What was on in each lowering, and what it came to. */
const lowered = vi.hoisted(() => ({
  seen: [] as string[],
  /** Rounds that are to fail once they have run. */
  fails: {} as Record<string, "throws" | "SC9001">,
  /** No early stop (own-module-types.ts). */
  neverStops: false,
}));

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower, step) => {
    lowered.seen.push("lowered");
    return real.lowerInRounds(program, options, refusalsStand, (round) => {
      const { ownModules, refusalLifts } = round;
      // (`lifted` would note each form as used: refusal-lifts.ts.)
      const on = [ownModules.on && "types", refusalLifts.offers("field of the records left") && "field", refusalLifts.offers("getter for a method") && "getter", refusalLifts.offers("spread of a converted list") && "spread", refusalLifts.offers("index record as fixed fields") && "index", refusalLifts.offers("in beside a primitive") && "in", refusalLifts.offers("module implemented by a file") && "files", refusalLifts.offers("class instance as its structure") && "structure", refusalLifts.offers("read of a tested list") && "list", refusalLifts.offers("phantom field") && "phantom"].filter(Boolean).join("+") || "none";
      if (lowered.neverStops) ownModules.mayStop = null;
      let end = "stopped";
      try {
        const result = lower(round);
        const fails = lowered.fails[on];
        end = fails ?? (result.module === null ? "refused" : "built");
        if (fails === "throws") throw new Error("a test's");
        return fails === undefined ? result : { ...result, module: null, diagnostics: [iceDiag("a test's", result.diagnostics[0]!.loc)] };
      } finally {
        lowered.seen.push(`${on}: ${end}`);
      }
    }, step); // (the step after the last round: wasm-last-step.test.ts)
  };
  return { ...real, lowerInRounds };
});

beforeEach(() => {
  lowered.seen.length = 0;
  lowered.fails = {};
  lowered.neverStops = false;
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-rounds-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const PT = { "pt.d.ts": `declare module "@x/pt" { export interface Pt { x: number; y: number } }\n` };
const USES_PT = `/// <reference path="./pt.d.ts" />\nimport type { Pt } from "@x/pt";\n`;
const API = `export interface Api { press(): number; readonly at: { x: number; y: number } }\n`;
const PLAIN = `export const api: Api = { press() { return 7; }, at: { x: 1, y: 2 } };\n`;
/** The getter for a method, in a function never called. */
const NEVER = `function dead(): Api { return { get press() { return () => 8; }, at: { x: 1, y: 2 } }; }\n`;
/** The same in code that runs. Its own type is the literal's where that has a
 * static form, which it has with the types of the block; without, it is Api's,
 * and the getter refused. */
const SATISFIES = `function mk(): number { ({ get press() { return () => 8; }, at: { x: 1, y: 2 } as Pt } satisfies Api); return 1; }\nconsole.log(mk());\n`;
/** Compiles only with GH #1133's lift. */
const READ = `interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
console.log(read(b), read(3));
`;

/** The ways to use the record that a dual method would spoil. */
const uses = (id: string, lib: string, files: Record<string, string> = {}): Row[] => [
  ...Object.entries({
    values: "console.log(Object.values(api).length);",
    spread: "const c = { ...api, z: 1 };\nconsole.log(c.press(), c.z);",
    untyped: "function f(x) { return x.press(); }\nconsole.log(f(api));",
  }).map(([use, src]): Row => ({ id: `${id}-js-${use}`, entry: "main.js", src: `import { api } from "./lib.ts";\n${src}`, files: { "lib.ts": lib, ...files } })),
];
const imported = (id: string, lib: string): Row => ({
  id: `${id}-import`,
  dynamic: true,
  src: `export {};\nconst m = await import("./lib.ts");\nconsole.log(typeof m.api.press, Object.keys(m.api), m.api.at.x);`,
  files: { "lib.ts": lib },
});

/** A program whose `read` needs both the lift and the type. */
const read = (id: string, fns: string): Row => ({
  id,
  src: `${USES_PT}${API}${PLAIN}${NEVER}interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
${fns}
console.log(read(b), read(3), Object.values(api).length);`,
  files: PT,
});

/** By the number of the round that builds them, with the rounds they take. */
const PROGRAMS: [round: number, seen: string[], rows: Row[]][] = [
  [1, ["none: built"], [...uses("one", API + PLAIN + NEVER), imported("one", API + PLAIN + NEVER)]],
  [2, ["none: refused", "field: built"], [...uses("two", API + PLAIN + NEVER + READ), imported("two", API + PLAIN + NEVER + READ)]],
  // `on-lit-drop-values` of PR 1147's review is the first.
  [3, ["none: refused", "types: built"], uses("three", USES_PT + API + PLAIN + SATISFIES, PT)],
  [4, ["none: refused", "field: refused", "types: refused", "types+field: built"], uses("four", USES_PT + API + PLAIN + SATISFIES + READ, PT)],
  // Only the code that the lift compiles asks for the type: the round with the
  // types alone would repeat the first, and the next must still run.
  [4, ["none: refused", "field: refused", "types+field: built"], [read("four-only-lifted-code-meets-the-type",
    `function pt(): number { const q: Pt = { x: 1, y: 2 }; return q.x + q.y; }
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n + pt());`)]],
  // The other way round: only with the types is the read met.
  [4, ["none: refused", "types: refused", "types+field: built"], [read("four-only-typed-code-meets-the-read",
    `function norm(n: number, p: Pt): number { return n + p.x + p.y; }
const read = (r: number | A | B): number => (typeof r === "number" ? r : norm(r.n, { x: 1, y: 2 }));`)]],
];

/** A getter for a method that the program calls. */
const PRESS = `interface Dev { press(): number; readonly version: number }
const dev: Dev = { get press() { return () => 7; }, version: 1 };
console.log(dev.press());
`;
const pressed = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: USES_PT + PRESS + src, ...more, files: { ...PT, ...more.files } });
const ORDER = `const p: Pt = { y: 1, x: 2 };\nconsole.log(Object.keys(p), JSON.stringify(p));\n`;

/** Built in the getter's rounds: the one without the types, where they do
 * harm, and the one with them, where they are needed. */
const GETTER_PROGRAMS: [round: number, seen: string[], rows: Row[]][] = [
  [5, ["none: refused", "field+getter: built"], [
    // With the types: the interface's key order, silently.
    pressed("five-order", ORDER, { dynamic: true }),
    // A stop (S115).
    pressed("five-any", `const p: Pt = { x: 1, y: 2 };\nconst a: any = p;\na.z = 3;\na.x = 9;\nconsole.log(p.x, Object.keys(p), "z" in p);`, { dynamic: true }),
    // Refused.
    pressed("five-wide-record", `const w = { x: 1, y: 2, z: 3 };\nconst p: Pt = w;\nconsole.log(Object.keys(p), JSON.stringify(p), p === w);\nw.x = 5;\nconsole.log(p.x);`, { dynamic: true }),
    pressed("five-wide-class", `class C { x = 1; y = 2; z = 3; }\nconst c = new C();\nconst p: Pt = c;\nconsole.log(Object.keys(p), JSON.stringify(p), p instanceof C);\nc.x = 5;\nconsole.log(p.x);`, { dynamic: true }),
    pressed("five-import", `const m = await import("./lib.ts");\nconsole.log(m.p.x, Object.keys(m.p), m.sum(m.p));`, {
      dynamic: true,
      files: { "lib.ts": `${USES_PT}export const p: Pt = { x: 1, y: 2 };\nexport const sum = (q: Pt): number => q.x + q.y;\n` },
    }),
  ]],
  // The program asks for the types and has them on alone first; the getter's
  // round with them would stop (S115).
  [5, ["none: refused", "types: refused", "field+getter: built"], [
    { id: "five-global-write", src: `/// <reference path="./g.d.ts" />\n/// <reference path="./pt.d.ts" />\n${PRESS}(globalThis as any).gp = { x: 1, w: 5 };\nconsole.log(gp.x, JSON.stringify(gp));`, files: { ...PT, "g.d.ts": `declare var gp: import("@x/pt").Pt;\n` } },
  ]],
  [6, ["none: refused", "types: refused", "field+getter: refused", "types+field+getter: built"], [
    pressed("six-needs-both", `const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });\nconst s = add({ x: 1, y: 2 }, { x: 3, y: 4 });\nconsole.log(s.x, s.y);`),
  ]],
];

const RECORDS = `interface A { n: number }\ninterface B { n: number; s: string }\n`;
/** Compiles only with GH #1104's form. */
const HAS = `const has = (r: number | A | B): boolean => typeof r === "object" && "s" in r;
console.log(has({ n: 1, s: "q" }), has({ n: 1 }), has(4));
`;
/** Programs that meet such an `in`: built before the new forms' pair where they
 * can be, else in the pair's first round, or in the one with the types. */
const IN_PROGRAMS: [round: number, seen: string[], rows: Row[]][] = [
  [1, ["none: built"], [
    // The build without the generic function is kept; with it, a stop (S015).
    { id: "in-one-slot", src: `${RECORDS}let cur = { n: 1, s: "x" } as number | A | B;
const put = (x: number | A | B): void => { cur = x; };
const o: { f: any; k: number } = { f: <T,>(t: T) => { if (typeof cur !== "number") return "toString" in cur; return 0; }, k: 1 };
if (o.f) o.f(1);
console.log(o.k);` },
    // The refusal is a stop of the statement, and the program never comes to it.
    { id: "in-one-js", entry: "main.js", src: `/** @param {{ v: number } | { op: string } | null} t @param {boolean} go */
function f(t, go) { if (go) { console.log("v" in t); } return "skipped"; }
console.log(f({ v: 1 }, false));` },
  ]],
  [7, ["none: refused", "field+getter+spread+index+in+files+structure+list: built"], [
    { id: "in-seven", src: RECORDS + HAS },
    // With the types: the interface's key order, silently.
    { id: "in-seven-order", src: USES_PT + RECORDS + HAS + ORDER, files: PT, dynamic: true },
  ]],
  [7, ["none: refused", "field: refused", "field+getter+spread+index+in+files+structure+list: built"], [{ id: "in-seven-field", src: RECORDS + HAS + `const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);\nconsole.log(read({ n: 2 }), read(3));` }]],
  [7, ["none: refused", "field+getter: refused", "field+getter+spread+index+in+files+structure+list: built"], [{ id: "in-seven-getter", src: RECORDS + HAS + PRESS }]],
  [8, ["none: refused", "types: refused", "types+field+getter+spread+index+in+files+structure+list: built"], [
    // The type is an arm: only with it is the `in` met.
    { id: "in-eight-arm", src: `${USES_PT}${RECORDS}const p: Pt = { x: 1, y: 2 };\nconst has = (r: number | A | Pt): boolean => typeof r === "object" && "x" in r;\nconsole.log(has(p), has({ n: 1 }), has(4), p.x + p.y);`, files: PT },
  ]],
];

/** The module of `row`, and the lowerings it took. */
async function moduleOf(row: Row, which: string): Promise<{ bytes: Buffer; seen: string[] }> {
  const dir = join(scratch, `${row.id}-${which}`);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries({ [row.entry ?? "main.ts"]: row.src + "\n", ...row.files })) writeFileSync(join(dir, name), text);
  lowered.seen.length = 0;
  const result = await compile(join(dir, row.entry ?? "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", ...(row.dynamic ? { dynamic: true } : {}) });
  if (!result.ok) throw new Error(result.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  return { bytes: readFileSync(result.binaryPath), seen: [...lowered.seen] };
}

for (const [round, seen, rows] of PROGRAMS) {
  describe(`built in round ${round}, with a getter for a method: ${seen.length} lowerings`, () => {
    for (const row of rows) {
      for (const backend of ["wasm", "wasm-native"] as const) test(`${row.id} (${backend})`, () => check(row, backend), 120_000);
      test(`${row.id}: its round, and its bytes`, async () => {
        const now = await moduleOf(row, "p");
        expect(now.seen).toEqual(["lowered", ...seen]);
        const list = ROUNDS as Round[];
        const newer = list.splice(4);
        expect(newer.length).toBeGreaterThan(0);
        try {
          expect(now.bytes.equals((await moduleOf(row, "p")).bytes)).toBe(true);
        } finally {
          list.push(...newer);
        }
      }, 120_000);
    }
  });
}

for (const [round, seen, rows, whose] of [...GETTER_PROGRAMS.map((p) => [...p, "one of the getter's"] as const), ...IN_PROGRAMS.map((p) => [...p, "with an `in` beside a primitive"] as const)]) {
  describe(`built in round ${round}, ${whose}: ${seen.length} lowerings`, () => {
    for (const row of rows) {
      for (const backend of ["wasm", "wasm-native"] as const) {
        test(`${row.id} (${backend})`, async () => {
          await check(row, backend);
          expect(lowered.seen).toEqual(["lowered", ...seen]);
        }, 120_000);
      }
    }
  });
}

describe("with --dynamic the types stay off", () => {
  const row = (id: string): Row => pressed(id, READ + ORDER, { dynamic: true });
  for (const how of ["throws", "SC9001"] as const) {
    test(`after a round that ends with ${how}, and the next builds`, async () => {
      lowered.fails = { field: how };
      await check(row(`dynamic-after-${how}`), "wasm");
      expect(lowered.seen).toEqual(["lowered", "none: refused", `field: ${how}`, "field+getter: built"]);
    }, 120_000);
    test(`after rounds that end with ${how}, and none builds`, async () => {
      lowered.fails = { field: how, "field+getter": how, "field+getter+spread+index+in+files+structure+list": how };
      // The driver reports what a lowering throws, or throws it on.
      await expect(moduleOf(row(`dynamic-all-${how}`), "p")).rejects.toThrow("a test's");
      expect(lowered.seen).toEqual(["lowered", "none: refused", `field: ${how}`, `field+getter: ${how}`, `field+getter+spread+index+in+files+structure+list: ${how}`]);
    }, 120_000);
  }
});

describe("the early stop holds for the getter's round without the types", () => {
  const src = `${PRESS}/// The constant's own getter is for a method of the block's type.
export const own: typeof M.own = { get press() { return () => 8; }, at: { x: 1, y: 2 } };
console.log(own.press(), own.at.x);
`.replace("///", "//");
  const row: Row = {
    id: "stop",
    src: `/// <reference path="./m.d.ts" />\nimport type * as M from "@x/m";\n${src}`,
    files: { "m.d.ts": `declare module "@x/m" { export const own: { press(): number; readonly at: { x: number; y: number } } }\n` },
  };
  for (const [neverStops, seen] of [
    [false, ["none: stopped", "types: refused", "types+field+getter: built"]],
    // The round it rules out is refused too.
    [true, ["none: refused", "types: refused", "field+getter: refused", "types+field+getter: built"]],
  ] as const) {
    test(neverStops ? "left out of it, that round is refused" : "a constant with a getter for a method of its type", async () => {
      lowered.neverStops = neverStops;
      await check({ ...row, id: `stop-${neverStops}` }, "wasm");
      expect(lowered.seen).toEqual(["lowered", ...seen]);
    }, 120_000);
  }
});

describe("the early stop holds for the round of `in` beside a primitive without the types", () => {
  // The constant's own literal has one too.
  const row: Row = {
    id: "in-stop",
    src: `/// <reference path="./m.d.ts" />\nimport type * as M from "@x/m";\n${RECORDS}${HAS}const r = [{ n: 1, s: "q" }, 4][0] as number | A | B;
export const own: typeof M.own = { yes: typeof r === "object" && "s" in r, at: { x: 1, y: 2 } };
console.log(own.yes, own.at.x);`,
    files: { "m.d.ts": `declare module "@x/m" { export const own: { yes: boolean; readonly at: { x: number; y: number } } }\n` },
  };
  for (const [neverStops, seen] of [
    [false, ["none: stopped", "types: refused", "types+field+getter+spread+index+in+files+structure+list: built"]],
    [true, ["none: refused", "types: refused", "field+getter+spread+index+in+files+structure+list: refused", "types+field+getter+spread+index+in+files+structure+list: built"]],
  ] as const) {
    test(neverStops ? "left out of it, that round is refused" : "a constant of the block's type", async () => {
      lowered.neverStops = neverStops;
      await check({ ...row, id: `in-stop-${neverStops}` }, "wasm");
      expect(lowered.seen).toEqual(["lowered", ...seen]);
    }, 120_000);
  }
});

describe("an index record in a slot with fixed fields", () => {
  const CAST = `const r: Record<string, number> = { a: 8, b: 1 };
const g = (): { a: number; b: number } => r as { a: number; b: number };
`;
  const MODULE = { "m.d.ts": `declare module "@x/m" { export const own: { press(): number; readonly at: { x: number; y: number } } }\n` };
  const own = `/// <reference path="./m.d.ts" />\nimport type * as M from "@x/m";\n${CAST}export const own: typeof M.own = { press() { return g().a; }, at: { x: 1, y: 2 } };\nconsole.log(own.press(), own.at.x, g());`;
  for (const [row, seen] of [
    [{ id: "index-seven", src: `${CAST}console.log(g().a, g());` }, ["none: refused", "field+getter+spread+index+in+files+structure+list: built"]],
    [{ id: "index-seven-getter", src: `${CAST}${PRESS}console.log(g().a);` }, ["none: refused", "field+getter: refused", "field+getter+spread+index+in+files+structure+list: built"]],
    // The early stop rules out the round without the types.
    [{ id: "index-stop", src: own, files: MODULE }, ["none: stopped", "types: refused", "types+field+getter+spread+index+in+files+structure+list: built"]],
    // Left out of it, that round is refused.
    [{ id: "index-never-stops", src: own, files: MODULE }, ["none: refused", "types: refused", "field+getter+spread+index+in+files+structure+list: refused", "types+field+getter+spread+index+in+files+structure+list: built"]],
  ] as [Row, string[]][]) {
    test(row.id, async () => {
      lowered.neverStops = row.id === "index-never-stops";
      await check(row, "wasm");
      expect(lowered.seen).toEqual(["lowered", ...seen]);
    }, 120_000);
  }
});

describe("a class instance passed as its structure", () => {
  const CALL = `class Host { get(f: string): number { return f.length; } }
const use = (o: { get(f: string): number }): number => o.get("abc");
`;
  const WIDE = `class Wide { get(f: string | number, n = 1): number { return n; } }\n`;
  const MODULE = { "m.d.ts": `declare module "@x/m" { export const own: { press(): number; readonly at: { x: number; y: number } } }\n` };
  const own = `/// <reference path="./m.d.ts" />\nimport type * as M from "@x/m";\n${CALL}export const own: typeof M.own = { press() { return use(new Host()); }, at: { x: use(new Host()), y: 2 } };\nconsole.log(own.press(), own.at.x);`;
  for (const [row, seen] of [
    [{ id: "structure-seven", src: `${CALL}console.log(use(new Host()));` }, ["none: refused", "field+getter+spread+index+in+files+structure+list: built"]],
    // (A method of another signature: the older instance over a class,
    // width-instances.ts, takes none, so only the form can.)
    [{ id: "structure-seven-declared", src: `${WIDE}function use(o: { get(f: string): number }): void { console.log(o.get("ab")); }\nuse(new Wide());` }, ["none: refused", "field+getter+spread+index+in+files+structure+list: built"]],
    [{ id: "structure-seven-generic", src: `${WIDE}function use<K>(o: { get(f: string): number }, k: K): void { console.log(o.get("ab"), k); }\nuse(new Wide(), 1);` }, ["none: refused", "field+getter+spread+index+in+files+structure+list: built"]],
    // The early stop rules out the round without the types.
    [{ id: "structure-stop", src: own, files: MODULE }, ["none: stopped", "types: refused", "types+field+getter+spread+index+in+files+structure+list: built"]],
    // Left out of it, that round is refused.
    [{ id: "structure-never-stops", src: own, files: MODULE }, ["none: refused", "types: refused", "field+getter+spread+index+in+files+structure+list: refused", "types+field+getter+spread+index+in+files+structure+list: built"]],
  ] as [Row, string[]][]) {
    test(row.id, async () => {
      lowered.neverStops = row.id === "structure-never-stops";
      await check(row, "wasm");
      expect(lowered.seen).toEqual(["lowered", ...seen]);
    }, 120_000);
  }
});
