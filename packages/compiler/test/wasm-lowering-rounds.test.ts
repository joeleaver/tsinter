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
 * The search for a dynamic value (GH #1321), the type inside a NoInfer (GH
 * #1136), the keys of a spread in a map slot (#1323), the map result that
 * fills a tuple (GH #1318), the run-time key in a record of fixed fields
 * (GH #1317), the list of Sets or Maps, the loop over Sets and Maps of
 * different types (GH #1176), the merges and null tests beside a copy (#1330)
 * and Object.assign into a record (GH #1154) have no round of their own: each
 * is on in a further walk over the same rounds. */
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
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower) => {
    lowered.seen.push("lowered");
    return real.lowerInRounds(program, options, refusalsStand, (round) => {
      const { ownModules, refusalLifts } = round;
      const on = [ownModules.on && "types", refusalLifts.lifted("field of the records left") && "field", refusalLifts.lifted("getter for a method") && "getter", refusalLifts.lifted("search for a dynamic value") && "search", refusalLifts.lifted("type inside a NoInfer") && "noinfer", refusalLifts.lifted("keys of a spread in a map slot") && "keys", refusalLifts.lifted("map result that fills a tuple") && "fill", refusalLifts.lifted("run-time key in a record of fixed fields") && "in", refusalLifts.lifted("list of Sets or Maps") && "lists", refusalLifts.lifted("loop over Sets and Maps of different types") && "loop", refusalLifts.lifted("merges and null tests beside a copy") && "merges", refusalLifts.lifted("Object.assign into a record") && "assign"].filter(Boolean).join("+") || "none";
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
    });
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

/** #1323: refused without the lift. */
const KEYS = `const f = (c: boolean, v: object): Record<string, unknown> => (c ? { ...v, k: 1 } : { k: 2 });
console.log(f(true, JSON.parse('{"b":1}') as object), f(false, {}));
`;
/** GH #1321: JavaScript whose search for a dynamic value never runs, beside a
 * copy of a dynamic value. Compiled, the search would have the copy refused
 * (S125): it hands on a `number[]`, or compares a `{ b: number }`. */
const neverSearched = (id: string, list: string, src: string): Row => ({
  id,
  src: `import { never } from "./m.js";\n${src}\nif (process.argv.length > 99) console.log(never(1));`,
  files: { "m.js": `const L = ${list};\n/** @param {any} x */\nexport function never(x) { return L.includes(x); }\n` },
});
const HAS = `const L = ["a", "b"];\nconst has = (x: any): boolean => L.includes(x);\nconsole.log(has("a"), has(1));\n`;
/** A `declare module` block with a type too large to map (types/map-type.ts):
 * 2^19 paths, and each ends in a record that reaches the first again. */
const HUGE = `declare module "@x/h" {
${Array.from({ length: 19 }, (_, i) => `type L${i} = { a?: L${i + 1}; b?: L${i + 1} };`).join("\n")}
type L19 = { first?: L0 };
export interface H { x: number; big?: L0 }
}
`;
/** The round is the one each has without its `f`. */
const KEYS_PROGRAMS: typeof GETTER_PROGRAMS = [
  [1, ["none: refused", "keys: built"], [
    // With the getter lifted, the record would come out empty (S178, #1355).
    // (--dynamic has no spread of an `object` into a map, but one of a map.)
    { id: "one-keys-beside-a-getter-never-called", dynamic: true, files: { "lib.ts": API + PLAIN + NEVER },
      src: `export {};\n${KEYS.replace("v: object", "v: Record<string, unknown>").replace("as object", "as Record<string, unknown>")}const m = await import("./lib.ts");\nconsole.log(Object.keys(m.api).length, typeof m.api.press, JSON.stringify(m.api.at));` },
  ]],
  // The round with the types finds one of them too large. Without them it is no
  // type of the program's, in the second walk as in the first.
  [1, ["none: refused", "types: refused", "keys: built"], [
    { id: "one-keys-beside-a-huge-type", entry: "main.js",
      files: { "s.ts": `${KEYS}export {};\n`, "t.ts": `/// <reference path="./h.d.ts" />\nexport {};\n`, "h.d.ts": HUGE },
      src: `import "./s.ts";\nimport "./t.ts";\n/** @param {import("@x/h").H} h */\nfunction f(h) { return h.x; }\ntry { console.log(f({ x: 1 })); } catch (e) { console.log("caught"); }` },
  ]],
  [5, ["none: refused", "field+getter: refused", "keys: refused", "field+getter+keys: built"], [
    { id: "five-keys-and-a-getter", src: PRESS + KEYS },
  ]],
];
/** #1330: only a program refused without the lift has it. In the first two the
 * use is met in a generic function of an `any` slot alone, whose lowering (GH
 * #870) S125 refuses, and the program is built without the function: with it
 * the first would stop, and the second print undefined (the default lost). */
const FULL = `type F = { rows: { a: number }; season: number };\nconst full: F = { rows: { a: 1 }, season: 2 };\n`;
const IN_ANY = `${FULL}const o: { f: any } = { f: <T,>(q: T) => { const p: Partial<F> = full; const m: Record<string, unknown> = { ...p }; return 0; } };\n`;
const MERGE_PROGRAMS: typeof GETTER_PROGRAMS = [
  [1, ["none: built"], [
    { id: "one-merge-in-any-before-a-stop", src: `${IN_ANY}const bad = (): void => { const a: any = "x"; const n: number = a; };\nif (o.f) bad();\nconsole.log("end");` },
    { id: "one-merge-in-any-beside-a-default", src: `${IN_ANY}type P = [number, number];\nconst l: P[] = [];\nconst z: P | number = (l[0] as P | undefined) ?? 7;\nconsole.log(z);` },
  ]],
  [1, ["none: refused", "merges: built"], [
    { id: "one-merge-through-optional-members", src: `${FULL}const merge = (p: Partial<F>): Record<string, unknown> => ({ ...p });\nconsole.log(JSON.stringify(merge(full)));` },
  ]],
];
/** GH #1318: a map result that fills a tuple. */
const FILL = `type P3 = [number, number, number];\nconst t: P3 = [1, 2, 3];\nconst u = t.map((x) => x * 2) as P3;\nconsole.log(u, u.length);\n`;
/** The round is the one each has without its search and its fill. */
const SEARCH_PROGRAMS: typeof GETTER_PROGRAMS = [
  [1, ["none: built"], [
    neverSearched("one-search-list", "[1, 2]", `const u: any = JSON.parse("[1,2]");\nconst l = u as number[];\nconst keep: number[][] = [l];\nconsole.log(keep.length, l[1], u.length);`),
    neverSearched("one-search-record", "[{ b: 1 }]", `const u: any = JSON.parse('{"b":5}');\nconst ps: { b: number }[] = [];\nps.push(u as { b: number });\nconsole.log(ps[0]!.b, u.b);`),
  ]],
  [1, ["none: refused", "search: built"], [
    // With the getter lifted, the record would come out empty (S178).
    { id: "one-search-beside-a-getter-never-called", dynamic: true, files: { "lib.ts": API + PLAIN + NEVER },
      src: `export {};\n${HAS}const m = await import("./lib.ts");\nconsole.log(Object.keys(m.api).length, typeof m.api.press, JSON.stringify(m.api.at));` },
    { id: "one-search", src: `const L = ["a", "b"];\nconst has = (x: unknown): boolean => L.includes(x as any);\nconsole.log(has("a"), has(1), L.indexOf(JSON.parse('"b"')));` },
  ]],
  [2, ["none: refused", "field: refused", "search: refused", "field+search: built"], [
    { id: "two-search-and-read", src: READ + HAS },
  ]],
  // The round with the types finds one of them too large. Without them it is no
  // type of the program's, in the second walk as in the first.
  [1, ["none: refused", "types: refused", "search: built"], [
    { id: "one-search-beside-a-huge-type", entry: "main.js",
      files: { "s.ts": `${HAS}export {};\n`, "t.ts": `/// <reference path="./h.d.ts" />\nexport {};\n`, "h.d.ts": HUGE },
      src: `import "./s.ts";\nimport "./t.ts";\n/** @param {import("@x/h").H} h */\nfunction f(h) { return h.x; }\ntry { console.log(f({ x: 1 })); } catch (e) { console.log("caught"); }` },
  ]],
  // The types alone do for the getter. With its lift, Object.values would stop.
  [3, ["none: refused", "types: refused", "field+getter: refused", "search: refused", "types+search: built"], [
    { id: "three-search-in-ts-beside-js", entry: "main.js", files: { "lib.ts": USES_PT + API + PLAIN + SATISFIES, "s.ts": `${HAS}export {};\n`, ...PT },
      src: `import "./s.ts";\nimport { api } from "./lib.ts";\nconsole.log(Object.values(api).length);` },
  ]],
  // Both of the later lifts, each needed.
  [1, ["none: refused", "search: refused", "search+fill: built", "fill: refused"], [{ id: "one-search-and-fill", src: HAS + FILL }]],
  // The search is met in JavaScript, which defers its refusal: it goes off again.
  [1, ["none: refused", "search: refused", "search+fill: built", "fill: built"], [
    neverSearched("one-fill-beside-a-search-never-run", "[1, 2]", FILL),
  ]],
  // The field's lift is on with the getter's, though the first round did not
  // ask for it: without it `o.a` has no function (GH #870).
  [5, ["none: refused", "field+getter: refused", "search: refused", "field+getter+search: built"], [
    { id: "five-search-and-a-function-in-any", src: `function rd<T>(x: T, r: number | A | B): number { return typeof r === "number" ? r : r.n; }
interface A { n: number } interface B { n: number; s: string }
const o: { a: any } = { a: rd };\nconsole.log(typeof o.a);\n${PRESS}${HAS}` },
  ]],
];

const LIST = `const xs: NoInfer<number[]> = [1];\nxs.push(2);\nconsole.log(xs.length);\n`;
const NO_INFER_PROGRAMS: typeof GETTER_PROGRAMS = [
  [1, ["none: built"], [
    // TypeScript drops it around a primitive type, and a function type maps.
    { id: "one-noinfer-gone", src: `const or = <V extends string>(xs: readonly V[], d: NoInfer<V>): V => xs[0] ?? d;\nconst on = (f: NoInfer<(n: number) => void>): void => f(3);\non((n) => { console.log(n, or(["a"], "a")); });` },
    // Its JavaScript stops when it runs, as it does without the lift.
    { id: "one-noinfer-in-js", files: { "j.js": `/** @param {NoInfer<number[]>} xs */\nexport function go(xs) { xs.push(2); console.log(xs.length); }\n` },
      src: `import { go } from "./j.js";\nconsole.log(typeof go);` },
  ]],
  [1, ["none: refused", "noinfer: built"], [{ id: "one-noinfer", src: LIST }]],
  // The older lift is tried alone first, and is needed as well.
  [1, ["none: refused", "search: refused", "search+noinfer: built", "noinfer: refused"], [{ id: "one-noinfer-and-search", src: LIST + HAS }]],
];

/** GH #1317: `k in r` for a run-time key and a record of fixed fields. */
const IN = `const SIZES = { s: 1, m: 2 };\nconst isSize = (k: string): boolean => k in SIZES;\nconsole.log(isSize("s"), isSize("zz"));\n`;
const HAS_JS = { "m.js": `/** @param {{ a: number }} r @param {string} k */\nexport function has(r, k) { return k in r; }\n` };
const JS_IN = { text: /'in' with computed \(non-literal\) keys .*m\.js:2/, stdout: "" };
const IN_PROGRAMS: typeof GETTER_PROGRAMS = [
  [1, ["none: refused", "in: built"], [
    { id: "one-in", src: IN },
    // JavaScript stops there as ever, also where TypeScript has the lift on.
    { id: "one-in-beside-javascript", src: `import { has } from "./m.js";\n${IN}console.log(has({ a: 1 }, "a"));`, files: HAS_JS, fence: { ...JS_IN, stdout: "true false\n" } },
  ]],
  [1, ["none: built"], [
    { id: "one-in-javascript", src: `import { has } from "./m.js";\nconsole.log(has({ a: 1 }, "a"));`, files: HAS_JS, fence: JS_IN },
  ]],
  // The older lift is tried alone first, and is needed as well.
  [1, ["none: refused", "search: refused", "search+in: built", "in: refused"], [{ id: "one-in-and-search", src: IN + HAS }]],
];

/** GH #1176: `Set<T>[]` and `Map<K, V>[]`. */
const LISTS = `const seen: Set<number>[] = [];\nseen.push(new Set([1]));\nconsole.log(seen[0]!.has(1), [new Map([["a", 1]])]);\n`;
const LISTS_JS = { "l.js": `export function ok() { console.log("ok"); }\nexport function sizes() { const a = [new Set([1])]; a[0].add(2); console.log(a[0].size); }\n` };
const LISTS_PROGRAMS: typeof GETTER_PROGRAMS = [
  [1, ["none: refused", "lists: built"], [{ id: "one-lists", src: LISTS }]],
  // JavaScript that builds keeps its stop, with or without TypeScript beside it.
  [1, ["none: built"], [
    { id: "one-lists-in-js", src: `import { ok, sizes } from "./l.js";\nok();\nsizes();`, files: LISTS_JS, fence: { text: /holding 'Set<number>' values in a dynamic .*l\.js:2/, stdout: "ok\n" } },
    { id: "one-lists-only-js", entry: "main.js", src: `import { ok, sizes } from "./l.js";\nok();\nsizes();`, files: LISTS_JS, fence: { text: /holding 'Set<number>' values in a dynamic .*l\.js:2/, stdout: "ok\n" } },
  ]],
  // The older lift is tried alone first, and is needed as well.
  [1, ["none: refused", "search: refused", "search+lists: built", "lists: refused"], [{ id: "one-lists-and-search", src: LISTS + HAS }]],
];
/** GH #1154: `Object.assign` into a record. */
const ASSIGN = `const box: { w: number; s?: string } = { w: 1 };\nObject.assign(box, { s: "x" });\nconsole.log(box);\n`;
const ASSIGN_PROGRAMS: typeof GETTER_PROGRAMS = [
  [1, ["none: refused", "assign: built"], [{ id: "one-assign", src: ASSIGN }]],
  // The older lifts are tried alone first, and are needed as well.
  [1, ["none: refused", "in: refused", "in+assign: built", "assign: refused"], [{ id: "one-assign-and-in", src: ASSIGN + IN }]],
];

/** GH #1176: a loop over a literal of Sets and Maps of different types. */
const LOOP = `const a = new Set([1]); const b = new Map([["k", { n: 1 }]]); for (const c of [a, b]) c.clear(); console.log(a.size, b.size);\n`;
const LOOP_PROGRAMS: typeof GETTER_PROGRAMS = [
  [1, ["none: refused", "loop: built"], [{ id: "one-loop", src: LOOP }]],
  // The older lift is tried alone first, and is needed as well.
  [1, ["none: refused", "lists: refused", "lists+loop: built", "loop: refused"], [{ id: "one-loop-and-lists", src: LISTS + LOOP }]],
  [1, ["none: refused", "loop: refused", "loop+merges: built", "merges: refused"], [{ id: "one-merge-and-loop", src: `${LOOP}${FULL}const merge = (p: Partial<F>): Record<string, unknown> => ({ ...p });\nconsole.log(JSON.stringify(merge(full)));` }]],
];

/** Programs that the form, compiled without its lift, made stop or answer
 * wrongly (GH #1386). The lowering tries the use and drops it: `o.f` is
 * missing (GH #870), or the crossing of `fz`. */
const FN_BAD = `const bad = (): void => { const a: any = "x"; const n: number = a; };\n`;
const FN_KS = `const SIZES = { s: 1, m: 2 }; const ks = ["s", "zz"];\n`;
const inFn = (body: string): string => `const o: { f: any } = { f: <T,>(q: T) => { ${body} return 0; } };\n`;
const thenBad = (id: string, before: string, body: string): Row => ({ id, src: `${FN_BAD}${before}\n${inFn(body)}if (o.f) bad();\nconsole.log("end");\nexport {};` });
const thenRun = (id: string, before: string, body: string): Row => ({ id, src: `const t: [number, number] = [1, 2];\n${before}\n${inFn(body)}if (o.f) o.f(1);\nconsole.log("end");\nexport {};` });
const POP = "const y: any = t; y.pop();";
const REF_G = `/// <reference path="./g.d.ts" />\n`;
const FZ = { "g.d.ts": "declare function fz(x: unknown): { n: number } | number;\n" };
const USE_FZ = `const use = (): void => { const r = fz(ks[0]! in SIZES); if (typeof r !== "number") console.log(r.n); };\nif (typeof fz !== "undefined") use();\n`;
const OR_LIST = `type T2 = [number, number]; const l: T2[] = []; const d: number[] = [1];\n`;
const LIST_OR = `const z: number[] = (l[0] as T2 | undefined) ?? d; console.log(z);\nexport {};`;
const OR_SEVEN = `const l: [number, number][] = []; type T2 = [number, number];\n`;
const SEVEN = `const z: T2 | number = (l[0] as T2 | undefined) ?? 7; console.log(z);\nexport {};`;
const LEFT_ALONE: Row[] = [
  thenRun("in-stop", FN_KS, `const s = ks[0]! in SIZES; ${POP}`),
  thenBad("in-if", FN_KS, "const s = ks[0]! in SIZES;"),
  thenRun("in-json", FN_KS, `const s = ks[0]! in SIZES; const n: number = JSON.parse("\\"x\\"");`),
  thenRun("in-T-key", FN_KS, `const s = (q as unknown as string) in SIZES; ${POP}`),
  thenBad("f-guard-local", `const ks = ["a"];`, "const R = { a: 1, b: 2 }; const s = ks.filter((k) => k in R).length;"),
  thenBad("rest-in-gen", `class A { n = 1; m = 2; } class B extends A { x = "x"; }\nconst b: A = new B(); const { n, ...r } = b;\nconsole.log(r);`, "const s = String(q) in r;"),
  { id: "kd-in", src: FN_KS + OR_LIST + inFn("const s = ks[0]! in SIZES;") + LIST_OR },
  { id: "k7-in", src: FN_KS + OR_SEVEN + inFn("const s = ks[0]! in SIZES;") + SEVEN },
  { id: "a-kd-in", src: REF_G + FN_KS + OR_LIST + USE_FZ + LIST_OR, files: FZ },
  { id: "a7-in", src: REF_G + FN_KS + OR_SEVEN + USE_FZ + SEVEN, files: FZ },
  { id: "s-order-in", src: `${FN_KS}const ab: { a: number; b: number } = { b: 2, a: 1 };\n${inFn("const s = ks[0]! in SIZES;")}if (o.f && JSON.stringify(ab) !== '{"b":2,"a":1}') console.log("order lost");\nconsole.log("end");\nexport {};` },
  thenRun("in-numkey", `const R = { 1: "a", 2: "b" }; const ns = [1, 5];`, `const s = ns[0]! in R; ${POP}`),
  thenBad("f-union", `const R = { a: 1, 1: 2 }; const us: (string | number | null)[] = ["a", 1, null];`, "const s = (us[0]! as string | number) in R;"),
  thenBad("f-unionnull", `const R = { a: 1, null: 2 }; const us: (string | null)[] = ["a", null];`, "const s = (us[0] as string) in R;"),
  thenRun("in-anykey", "const SIZES = { s: 1, m: 2 };", `const k: any = q; const s = k in SIZES; ${POP}`),
  thenRun("in-optional", `const R: { a?: number; b: number } = { b: 1 }; const ks = ["s", "zz"];`, `const s = ks[0]! in R; ${POP}`),
  thenBad("f-getter", `const R = { get a() { return 1; }, b: 2 }; const ks = ["a"];`, "const s = ks[0]! in R;"),
  thenBad("f-frozen", `const R = Object.freeze({ a: 1 }); const ks = ["a"];`, "const s = ks[0]! in R;"),
  thenBad("f-missing", `const gone: { a: number }[] = []; const ks = ["a"];`, "try { console.log(ks[0]! in gone[0]!); } catch { }"),
  thenBad("f-missing-any", "const gone: { a: number }[] = [];", "const k: any = q; try { console.log(k in gone[0]!); } catch { }"),
  thenBad("lists-if", "", "const a: Set<number>[] = [new Set([1])]; const n = a.length;"),
  { id: "lists-seven", src: OR_SEVEN + inFn("const a = [new Map([[1, 2]])];") + SEVEN },
  thenBad("loop-if", "", LOOP),
  { id: "loop-seven", src: OR_SEVEN + inFn(LOOP) + SEVEN },
];

const FN_W = `type W = { w: number; s?: string }; const t0: W = { w: 0 }; const o0: W = { w: 2, s: "o" }; const maybe = (n: number): W | undefined => (n > 0 ? o0 : undefined);\n`;
const USE_ASSIGN = `const use = (): void => { const r = fz(Object.assign(t0, { w: 4 })); if (typeof r !== "number") console.log(r.n); };\nif (typeof fz !== "undefined") use();\n`;
/** The same for Object.assign into a record. */
const ASSIGN_LEFT_ALONE: Row[] = [
  thenBad("assign-maybe-if", FN_W, "Object.assign(t0, maybe(1));"),
  thenBad("assign-literal-if", FN_W, `Object.assign(t0, { s: "x" });`),
  thenBad("assign-two-if", FN_W, "Object.assign(t0, o0, o0);"),
  thenBad("assign-lift-if", `${FN_W}const s0: { s: string } = { s: "x" };`, "Object.assign(t0, s0);"),
  { id: "assign-k7", src: FN_W + OR_SEVEN + inFn("const s = Object.assign(t0, { w: 4 });") + SEVEN },
  { id: "assign-a-kd", src: REF_G + FN_W + OR_LIST + USE_ASSIGN + LIST_OR, files: FZ },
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

for (const [round, seen, rows] of [...GETTER_PROGRAMS, ...SEARCH_PROGRAMS, ...NO_INFER_PROGRAMS, ...KEYS_PROGRAMS, ...IN_PROGRAMS, ...LISTS_PROGRAMS, ...LOOP_PROGRAMS, ...MERGE_PROGRAMS, ...ASSIGN_PROGRAMS]) {
  describe(`built in round ${round}, ${rows[0]!.id} and the like: ${seen.length} lowerings`, () => {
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

describe("a program that was right without `k in r`, a list of Sets or a loop over them is built without it (GH #1317, GH #1176)", () => {
  for (const row of LEFT_ALONE) {
    for (const backend of ["wasm", "wasm-native"] as const) {
      test(`${row.id} (${backend})`, async () => {
        await check(row, backend);
        // (Some take a second build, for a default that is kept.)
        expect(lowered.seen).toContain("none: built");
        expect(lowered.seen.filter((s) => /\b(in|lists|loop):/.test(s))).toEqual([]);
      }, 120_000);
    }
  }
});

describe("a program that was right without Object.assign into a record is built without it (GH #1154)", () => {
  for (const row of ASSIGN_LEFT_ALONE) {
    for (const backend of ["wasm", "wasm-native"] as const) {
      test(`${row.id} (${backend})`, async () => {
        await check(row, backend);
        expect(lowered.seen).toContain("none: built");
        expect(lowered.seen.filter((s) => /assign:/.test(s))).toEqual([]);
      }, 120_000);
    }
  }
});

describe("with --dynamic the types stay off", () => {
  const row = (id: string): Row => pressed(id, READ + ORDER, { dynamic: true });
  for (const how of ["throws", "SC9001"] as const) {
    test(`after a round that ends with ${how}, and the next builds`, async () => {
      lowered.fails = { field: how };
      await check(row(`dynamic-after-${how}`), "wasm");
      expect(lowered.seen).toEqual(["lowered", "none: refused", `field: ${how}`, "field+getter: built"]);
    }, 120_000);
    test(`after rounds that end with ${how}, and none builds`, async () => {
      lowered.fails = { field: how, "field+getter": how };
      // The driver reports what a lowering throws, or throws it on.
      await expect(moduleOf(row(`dynamic-all-${how}`), "p")).rejects.toThrow("a test's");
      expect(lowered.seen).toEqual(["lowered", "none: refused", `field: ${how}`, `field+getter: ${how}`]);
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
