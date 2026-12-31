/* Phantom fields (GH #1166, frontend/types/phantom-fields.ts): an optional
 * field typed by a type parameter that nothing in the program writes has one
 * slot in every instantiation, so `Tag<number>` and `Tag<boolean>` are one
 * shape. Rows that equal Node on both lanes, the programs that stay refused
 * with the words they had, those that never needed it and keep their bytes,
 * and the other new forms beside it. The order of the builds, over lowerings
 * made up: lowering-rounds-failed-builds.test.ts. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { Lift } from "../src/frontend/lowering/refusal-lifts.js";
import { analyze, compile } from "../src/index.js";
import { build, nodeRun, outputOf, program, write } from "./implemented-module-programs.js";
import { AS_BEFORE, BESIDE_SLOTS, BY_RULE, DYNAMIC, EV_DEFINED, EV_FROM_UNKNOWN, EV_GUARD, EV_IMPORT, EV_LIB, EV_MAIN, EV_SAVE, EV_TYPES, EV_TYPES_EXPORTED, GET, NB, NEAR, OTHERS, QUIET, STATIC, T, USES, WAYS } from "./phantom-field-programs.js";
import { check, type Row } from "./two-lane-rows.js";

const state = vi.hoisted(() => ({
  /** A form that is not there. */
  off: null as string | null,
  /** Of each lowering, whether it had the phantom fields. */
  seen: [] as boolean[],
}));

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const lowerInRounds: typeof real.lowerInRounds = (prog, options, refusalsStand, lower, step) => {
    const { asksPhantoms, ...result } = real.lowerInRounds(prog, options, refusalsStand, (round) => {
      state.seen.push(round.refusalLifts.offers("phantom field"));
      return lower(round);
    }, step, real.ROUNDS.map((on) => on.filter((s) => s !== state.off)));
    return asksPhantoms === undefined || state.off === "phantom field" ? result : { ...result, asksPhantoms };
  };
  return { ...real, lowerInRounds };
});

beforeEach(() => {
  state.off = null;
  state.seen.length = 0;
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-phantom-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, target: "es2022", module: "nodenext", allowImportingTsExtensions: true, noEmit: true }, include: ["*.ts"] });

/** What the build of the program says or gives: its refusal in full, or its
 * bytes. Every build of an id is at the same path, which a module holds. A file
 * that is null is not written. */
async function outcome(id: string, src: string, more: { files?: Record<string, string | null>; dynamic?: true } = {}): Promise<{ said: string } | { bytes: Buffer }> {
  const dir = join(scratch, id);
  for (const [name, text] of Object.entries({ "main.ts": `${src}\nexport {};\n`, "tsconfig.json": TSCONFIG, ...more.files })) {
    if (text === null) continue;
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const r = await compile(join(dir, "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", dynamic: more.dynamic });
  return r.ok ? { bytes: readFileSync(r.binaryPath) } : { said: JSON.stringify(r.diagnostics.map((d) => [d.code, d.message, d.hint, d.loc.start]), null, 1) };
}
const without = async <R>(form: Lift, run: () => Promise<R>): Promise<R> => {
  state.off = form;
  try {
    return await run();
  } finally {
    state.off = null;
  }
};

/** One program, each of `programs` a module of it. */
const together = (id: string, programs: Readonly<Record<string, string>>): Row => ({
  id,
  src: Object.keys(programs).map((name) => `import "./${name}.ts";`).join("\n"),
  files: Object.fromEntries(Object.entries(programs).map(([name, src]) => [`${name}.ts`, `${src}\nexport {};\n`])),
  tsconfig: TSCONFIG,
});

/** Another form's use: it needs the spread of a converted list. */
const SPREAD = `const xs: number[] = [1, 2], out: (number | string)[] = ["a"];
out.push(...xs);`;

/** Reads of the field through a union of records, whose other arms answer
 * something of their own. */
const THROUGH_UNIONS = {
  "narrowed-to-two-arms": `interface A1<V> { readonly kind: "a"; readonly ghost?: V; readonly n: number }
interface D1<V> { readonly kind: "d"; readonly ghost?: V; readonly s: string }
type U = A1<number> | D1<number> | { readonly kind: "e"; readonly e: number };
const u = (t: U): string => { if (t.kind === "e") return "e" + t.e; return t.kind + String(t.ghost === 1); };
const all: U[] = [{ kind: "a", n: 1 }, { kind: "d", s: "s" }, { kind: "e", e: 4 }];
for (const t of all) console.log(u(t));`,
  "beside-an-index-signature": `const pick = (n: number): Tag<number> | Record<string, string> => (n > 1 ? N : { a: "b" });
const u = pick([1, 2].length);
console.log(u.ghost === 1, u.kind);`,
};

/** A type the field is declared as that has no representation, so no read can
 * answer at it. */
const NO_TYPE = `type Q = number | Map<string, number>;
interface Any<V> { readonly kind: string; readonly ghost?: V }
const M: Any<Q> = { kind: "m" };
const pickQ = (n: number): Any<Q> | Record<string, string> => (n > 1 ? M : { a: "b" });
const q = pickQ([1, 2].length);`;

const ROWS: Row[] = [
  together("nothing-dynamic", STATIC),
  together("into-dynamic-values-and-back", DYNAMIC),
  together("quiet-collections", QUIET),
  ...Object.entries({ ...EV_DEFINED, ...BESIDE_SLOTS, ...USES }).map(([id, src]) => ({ id, src })),
  { id: "events-global", src: EV_MAIN + EV_SAVE, files: { "types.d.ts": EV_TYPES, "events.ts": EV_LIB }, tsconfig: TSCONFIG },
  { id: "events-module", src: EV_IMPORT("./types.d.ts") + EV_MAIN + EV_FROM_UNKNOWN, files: { "types.d.ts": EV_TYPES_EXPORTED, "events.ts": EV_IMPORT("./types.d.ts") + EV_LIB + EV_GUARD }, tsconfig: TSCONFIG },
  { id: "events-declare-module", src: EV_IMPORT("evtypes") + EV_MAIN, files: { "types.d.ts": `declare module "evtypes" {\n${EV_TYPES_EXPORTED}\n}`, "events.ts": EV_IMPORT("evtypes") + EV_LIB }, tsconfig: TSCONFIG },
  {
    id: "a-keyed-record-that-stays-any",
    src: `${T}\n${NB}
const rec: Record<string, unknown> = { kind: "n" }; rec["gho" + "st"] = 7;
const a: any = rec; const t: Tag<number> = a;
console.log(f(N), f(B), f(t), t.ghost);`,
  },
  ...Object.entries(THROUGH_UNIONS).map(([id, src]) => ({ id, src: `${T}\n${NB}\nconsole.log(f(N), f(B));\n${src}` })),
  {
    id: "a-type-with-no-representation-only-asked-about",
    src: `${T}\n${NB}\n${NO_TYPE}
console.log(f(N), f(B), M.ghost === undefined, typeof M.ghost, String(M.ghost), M.ghost, q.ghost === undefined, typeof q.ghost, q.kind);
if (M.ghost) console.log("yes"); else console.log("no");
if (q.ghost) console.log("yes"); else console.log("no");
const w = M.ghost && 5;
console.log(w);`,
  },
  {
    // The left side of `&&` can be falsy in the other arm too, and either side
    // of `===` can have that arm's value.
    id: "a-type-with-no-representation-beside-a-real-falsy-value",
    src: `${T}\n${NB}\n${NO_TYPE}
type Texts = Record<string, string | boolean | null>;
type Numbers = Record<string, number>;
const text = (v: string | boolean | null): Any<Q> | Texts => { const r: Texts = {}; r["gho" + "st"] = v; return r; };
const num = (v: number): Any<Q> | Numbers => { const r: Numbers = {}; r["gho" + "st"] = v; return r; };
const five = (r: Any<Q> | Texts) => r.ghost && 5;
const x = (r: Any<Q> | Numbers) => r.ghost && "x";
console.log(f(N), f(B));
for (const r of [M, text(""), text(false), text(null), text("b")]) {
  const kept = { v: five(r) };
  console.log(kept, five(r), r.ghost === r.ghost, r.ghost === M.ghost, r.ghost === "");
}
for (const r of [M, num(0), num(NaN), num(1)]) {
  const kept = { v: x(r) };
  console.log(kept, x(r), r.ghost === r.ghost, r.ghost === M.ghost, r.ghost === 0);
}`,
  },
  { id: "the-issue-with-dynamic", src: STATIC["01-issue"], dynamic: true },
];

describe.each(["wasm", "wasm-native"] as const)("equal Node on %s", (backend) => {
  for (const row of ROWS) {
    test(row.id, async () => {
      await check(row, backend);
      expect(state.seen.at(-1)).toBe(true);
    }, 120_000);
  }
});

describe("refused, with all the words it has where there is no such form", () => {
  const same = (id: string, src: string, more: Parameters<typeof outcome>[2] = {}): void => {
    test(id, async () => {
      const now = await outcome(id, src, more);
      expect(now).toHaveProperty("said");
      expect(now).toEqual(await without("phantom field", () => outcome(id, src, more)));
    }, 120_000);
  };
  describe("the rule for dynamic values", () => {
    for (const [id, src] of BY_RULE) same(id, src);
    same("json-with-dynamic", BY_RULE[0]![1], { dynamic: true });
    // Refused for several uses, and each is named.
    same("n6-all-messages", `${T}
const o: any = JSON.parse('{"kind":"n","gho":1}');
const make = <V extends Val>(kind: string): Tag<V> => Object.freeze({ kind: kind });
const N = make<number>("n"), B = make<boolean>("b");
const is = (g: Tag | null): g is Tag => g === N || g === B;
const t = o as Tag<number>;
console.log(is(N), is(B), is(t));`);
    // With the fields it would be a module that no engine takes (GH #1084).
    same("a-module-that-does-not-load", `${T}\n${NB}\nconsole.log(f(N), f(B));\nnew Promise<void>(async () => {});`);
    // The import would come out empty (SEMANTICS.md S178), for another
    // object's getter too. With a tsconfig.json it is refused for something else.
    same("n7-import-beside-a-getter", `${T}\n${NB}\nconsole.log(f(N), f(B));
const m = await import("./lib.ts");
console.log(Object.keys(m.api).length, typeof m.api.press);`, {
      dynamic: true,
      files: {
        "tsconfig.json": null,
        "lib.ts": `export interface Api { press(): number; readonly at: number }
export const api: Api = { press() { return 7; }, at: 1 };
export const real: Api = { get press() { return () => 8; }, at: 1 };
`,
      },
    });
  });
  describe("a record that gets out of its Set or Map", () => {
    for (const [id, src] of WAYS) same(id, src);
  });
  describe("a field that something writes, or may", () => {
    for (const [id, src] of NEAR) same(id, src);
    same("a-computed-name", `${T}\nconst key = ["gho", "st"].join("") as "ghost";\nconst K = { kind: "k", [key]: 7 };\n${NB}\nconst t: Tag<number> = K;\nconsole.log(f(N), f(B), f(t), t.ghost);`);
    same("declared-in-a-dts", `${T}\n${NB}\nconsole.log(f(N), f(B));`, { files: { "raw.d.ts": "interface Raw { readonly kind: string; readonly ghost: number }\n" } });
  });
});

describe("refused for another reason too, with the words it has without the form", () => {
  // The number would have to go into a type with no place for it.
  const compared: [id: string, src: string] = ["a-type-with-no-representation-compared-through-a-union", `${T}\n${NB}\n${NO_TYPE}\nconsole.log(f(N), f(B), q.ghost === 1);`];
  for (const [id, src] of [...OTHERS, compared]) {
    test(id, async () => {
      const now = await outcome(id, src);
      expect(now).toHaveProperty("said");
      expect(state.seen).toContain(true);
      expect(now).toEqual(await without("phantom field", () => outcome(id, src)));
    }, 120_000);
  }
});

describe("builds without the form, and is that build to the byte", () => {
  for (const [id, src] of AS_BEFORE) {
    test(id, async () => {
      const now = await outcome(id, src);
      expect(now).toHaveProperty("bytes");
      expect(state.seen).not.toContain(true);
      expect(now).toEqual(await without("phantom field", () => outcome(id, src)));
    }, 120_000);
  }
});

describe("beside another form", () => {
  /** Another form alone builds them, or the last step: no lowering has the
   * phantom fields, whatever asked for them. */
  const spread: [id: string, src: string][] = [
    ...Object.entries(THROUGH_UNIONS).map(([id, src]): [string, string] => [`${id}-and-another-form`, `${T}\nconst N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };\n${SPREAD}\nconsole.log(out.join(), B.kind);\n${src}`]),
    ["compared-beside-another-form", `${T}
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
${SPREAD}
console.log(N.ghost === 1, B.ghost !== true, B, out.join());`],
    // With them the generic function would compile, and its body stop the
    // program: without, the slot is empty (GH #870).
    ["beside-a-generic-function-in-a-slot", `${T}
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
${SPREAD}
console.log(out.length);
const pair: [number, number] = [1, 2];
const o: { f: any } = { f: <Z,>(q: Z) => { const g: Tag = N; const s = g === B; const y: any = pair; y.pop(); return s; } };
if (o.f) o.f(1);
console.log("end");`],
    ["n2-the-rule-refuses-the-lift", `${T}
const o: any = JSON.parse('{"kind":"n","gho":1}');
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
const t = o as Tag<number>;
${SPREAD}
console.log(t.kind, N.kind, B.kind, out.length);`],
    ["n4-never-asked-for", `${T}
const N: Tag<number> = { kind: "n" };
${SPREAD}
console.log(N.ghost ?? 1, out.join());`],
    ["n4-asked-for-and-in-the-way", `${T}
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
${SPREAD}
console.log(Object.values(N).length, B, out.join());`],
    ["read-where-the-slot-gets-out", `${T}
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
${SPREAD}
interface D<V> { readonly aa: V; readonly ghost?: V }
interface E<V> { readonly aa: V; readonly ghost?: V; readonly c: V }
const at = (t: D<number> | E<number>, k: "aa" | keyof D<number>): boolean => t[k] === 1;
console.log(at({ aa: 1 }, "aa"), at({ aa: 2, c: 1 }, "aa"), N.kind, B.kind, out.join());`],
    ["out-of-a-set-in-a-map", `${T}
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
${SPREAD}
const inner = new Set<any>(), m = new Map<string, Set<any>>();
m.set("a", inner); m.get("a")!.add(N);
for (const x of inner) x["gho" + "st"] = 7;
console.log(N, N.ghost, B, out.join());`],
    ["parsed-as-a-type-with-the-field", `${T}
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
${SPREAD}
interface Real { kind: string; ghost: number }
const r = JSON.parse('{"kind":"r","gho' + 'st":7}') as Real;
const t: Tag<number> | undefined = r;
console.log(t?.ghost, t, B, out.join());`],
    // Built after the last round only.
    ["in-the-way-in-the-last-step", `${T}
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
${GET}
${SPREAD}
const h = { get, tag: N };
console.log(h.get("x"), h.tag, Object.values(N).length, B, out.join());`],
  ];
  for (const [id, src] of spread) {
    test(id, async () => {
      const now = await outcome(id, src);
      expect(now).toHaveProperty("bytes");
      expect(state.seen).not.toContain(true);
      expect(now).toEqual(await without("phantom field", () => outcome(id, src)));
      await check({ id, src }, "wasm");
      await check({ id, src }, "wasm-native");
    }, 120_000);
  }

  const ISSUE = `${T}\n${NB}\nconsole.log(f(N), f(B));`;
  // With the phantom fields alone the first two lower to a module that only the
  // validator refuses, and the third to one that only the emitter does. The
  // fourth's module is not valid either, and is built without the crossing.
  test.each([
    ["a list cast to a tuple", `const ls = ["k", "v"];\nconsole.log((ls as [string, string])[0]);`, false],
    ["a list that a guard says is a tuple", `const isPair = (x: string[]): x is [string, string] => x.length === 2;\nconst ls = ["k", "v"];\nif (isPair(ls)) console.log(ls[1]);`, false],
    ["a loop variable that a generator's closure takes", `function* g(): Generator<number> { for (let i = 0; i < 2; i++) { const f = () => i; yield f(); } }
for (const x of g()) console.log(x);`, false],
    ["an ambient union that must not cross", `declare function amb(x: unknown): { n: number } | number;
try { const r = amb(JSON.stringify(null)); console.log(typeof r); } catch (e) { console.log((e as Error).name); }`, true],
    ["nothing", "", true],
  ])("coverage says what the build does, beside %s", async (name, use, builds) => {
    const id = `analyzed-${name.replaceAll(/\W/g, "-")}`;
    const src = `${ISSUE}\n${use}`;
    const now = await outcome(id, src);
    expect("bytes" in now).toBe(builds);
    const said = analyze(join(scratch, id, "main.ts"), { backend: "wasm" }).coverage.diagnostics;
    expect(said.map((d) => [d.code, d.message, d.hint, d.loc.start])).toEqual("said" in now ? JSON.parse(now.said, (_, v) => v ?? undefined) : []);
  }, 120_000);
  /** Each needs both forms. */
  const both: [form: Lift, use: string][] = [
    ["spread of a converted list", `${SPREAD}\nconsole.log(out.join());`],
    ["index record as fixed fields", `const r: Record<string, number> = { a: 8, b: 1 };
const g = (): { a: number; b: number } => r as { a: number; b: number };
console.log(g().a);`],
    ["in beside a primitive", `interface P { n: number }
interface Q { s: string }
const has = (r: number | P | Q): boolean => typeof r === "object" && "s" in r;
console.log(has({ s: "x" }), has({ n: 1 }), has(4));`],
    ["class instance as its structure", `class Host { get(f: string): number { return f.length; } }
const use = (o: { get(f: string): number }): number => o.get("abc");
console.log(use(new Host()));`],
    ["module implemented by a file", `import { v } from "@x/m";\nconsole.log(v);`],
    ["read of a tested list", `interface P { n: number }
const all = (xs: readonly (P | "none")[]): void => {
  if (!Array.isArray(xs)) return;
  for (let i = 0; i < xs.length; i++) { const e: P | "none" | undefined = xs[i]; if (e !== undefined && typeof e !== "string") console.log(e.n); }
};
all([{ n: 1 }, "none"]);`],
  ];
  for (const [form, use] of both) {
    test(`needs both: ${form}`, async () => {
      const entry = write(program(form, "export const v: number;", "export const v: number = 1;", `${ISSUE}\n${use}`));
      const node = nodeRun([entry]);
      expect([node.stderr, node.status]).toEqual(["", 0]);
      for (const backend of ["wasm", "wasm-native"] as const) {
        const built = await outputOf(await build(entry, backend), form, backend);
        expect([built.stdout, built.exitCode]).toEqual([node.stdout, 0]);
      }
      expect((await without("phantom field", () => build(entry, "wasm"))).ok).toBe(false);
      // The read is no refusal: without the form it stops when it runs.
      if (form !== "read of a tested list") expect((await without(form, () => build(entry, "wasm"))).ok).toBe(false);
    }, 120_000);
  }
});
