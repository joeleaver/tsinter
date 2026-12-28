/* Record families (SEMANTICS.md S179) beside a closed slot (S173) that only a
 * later level has: more than one level may build the program with families, as
 * far as the refusals tell, and the first of them does not (GH #1221;
 * frontend/lowering/last-step.ts 9, record-family-choice.ts). Each program has
 * to equal Node on both lanes, after just these lowerings with families. The
 * order over made-up rounds: lowering-rounds.test.ts. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { AmbientUnions } from "../src/frontend/lowering/ambient-union-rounds.js";
import type { ClosedSlotChoice } from "../src/frontend/lowering/closed-slot-choice.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { FamilyChoice, type RoundLowerings } from "../src/frontend/lowering/record-family-choice.js";
import { TupleArms } from "../src/frontend/lowering/tuple-arms.js";
import { RecordFamilies } from "../src/frontend/types/record-families.js";
import type { IrRecordShape, IrType } from "../src/ir/nodes.js";
import { compile } from "../src/index.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import { check, type Row } from "./two-lane-rows.js";

/** The lowerings with families, and is the later part left out? */
const seen = vi.hoisted(() => ({ lowered: [] as string[], onlyFirst: false }));

vi.mock("../src/frontend/lowering/record-family-choice.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/record-family-choice.js")>();
  const logged = (part: string, round: RoundLowerings): RoundLowerings => ({
    ...round,
    lower: (s) => {
      const r = round.lower(s);
      seen.lowered.push(`${part}: ${s.closedSlots.level}${s.ambientUnions.on ? ", crossed" : ""}: ${r.module === null ? "refused" : "built"}`);
      return r;
    },
  });
  class Logged extends real.FamilyChoice {
    override first(round: RoundLowerings): LowerResult | null {
      return super.first(logged("first", round));
    }
    override get hasLater(): boolean {
      return !seen.onlyFirst && super.hasLater;
    }
    override later(round: RoundLowerings): LowerResult | null {
      return super.later(logged("later", round));
    }
  }
  return { ...real, FamilyChoice: Logged };
});
beforeEach(() => {
  seen.lowered.length = 0;
  seen.onlyFirst = false;
});

/** Two types that must be one shape. */
const FAMILY = `interface W { w: number }
interface S { w: number; s?: string }
const a: W = { w: 1 };
const list: S[] = [];
const keep = (x: S): void => { list.push(x); };
keep(a);
a.w = 5;
console.log(list[0] === a, list[0]);
`;
/** A member with two signatures, and one that names a generic function. */
const GET = `function get(name: string): string;
function get(n: number, m: number): number;
function get(a: string | number, m?: number): string | number { return typeof a === "string" ? a + "!" : a + (m ?? 0); }
`;
const API = `${GET}const pick = <T,>(x: T): T => x;
interface Api { get(name: string): string; get(n: number, m: number): number; pick<T>(x: T): T }
const api: Api = { get, pick };
console.log(api.get("a"), api.get(1, 2));
`;
const CALL = `console.log(api.pick(3) + 1);\n`;
/** The same, the member's function under another name: no level compiles it. */
const OTHER = API.replace("const pick =", "const other =").replace("{ get, pick }", "{ get, pick: other }");
/** A generic member that the level "generic" has, and one that names a function. */
const PICK_ONLY = `interface Run { run<T extends string>(k: T): number; v: number }
const runner: Run = { run(k: string) { return k.length; }, v: 1 };
console.log(runner.run("ab"), runner.v);
const pick = <T,>(x: T): T => x;
interface Pick1 { pick<T>(x: T): T; v: number }
const picks: Pick1 = { pick, v: 2 };
console.log(picks.v);
`;
const READY = `const ready: Promise<void> = Promise.resolve();\nready.then((v) => { console.log("ready"); });\n`;
/** Compiles only with GH #1133's lift. */
const READ = `interface A { n: number } interface B { n: number; t: string }
const b: B = { n: 2, t: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
`;
const AMBIENT = { files: { "g.d.ts": "declare function f(x: unknown): { n: number } | number;\n" } };
const REF = `/// <reference path="./g.d.ts" />\n`;
const INSTALL = `const made = { n: 4 };
(globalThis as unknown as Record<string, unknown>).f = (x: number): { n: number } | number => (x > 0 ? made : x);
`;
const USE = `const r = f(1), q = f(-2);\nif (typeof r !== "number") r.n++;\nconsole.log(r === made, made.n, q);\n`;

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}export {};\n`, ...more });

const LATER = ["first: member: refused", "later: forwarded: built"];
const PROGRAMS: [Row, string[]][] = [
  [row("issue-1221", `interface Handle { readonly comp: number; readonly action?: string }
const make = () => { const h = { comp: 3 }; return h; };
const one = make();
const handles: Handle[] = [];
const keep = (h: Handle): void => { handles.push(h); };
keep(one);
console.log(handles[0] === one);
${API}${CALL}`), LATER],
  // All that is refused lies in the generic member's function.
  [row("three-able-levels", `${FAMILY}${API.replace("const pick = <T,>(x: T): T => x;", "function pick<T>(x: T): T { return x; }").replace("const api: Api = { get, pick };\nconsole.log(api.get(\"a\"), api.get(1, 2));\n", "")}interface Run { run<T extends string>(k: T): number; v: number }
const runner: Run = { run(k: string) {
  const api: Api = { get, pick };
  console.log(api.get(k), api.get(1, 2), api.pick(k));
  return api.pick(k.length);
}, v: 1 };
console.log(runner.run("ab"), runner.v);
`), ["first: generic: refused", "later: member: refused", "later: forwarded: built"]],
  // With the crossing and without it, at the first level and then at the later.
  [row("crossed", `${REF}${FAMILY}${API}${CALL}${INSTALL}${USE}`, AMBIENT), ["first: member, crossed: refused", "first: member: refused", "later: forwarded, crossed: built"]],
  [row("crossing-refused", `${REF}${FAMILY}${API}${CALL}try {
  console.log(typeof f(Object.getOwnPropertyDescriptors({ a: 1 })));
} catch (e) { console.log((e as Error).name, (e as Error).message); }
`, AMBIENT), ["first: member, crossed: refused", "first: member: refused", "later: forwarded, crossed: refused", "later: forwarded: built"]],
  // Only the second round has the lift, so only its later level builds.
  [row("a-lift", `${FAMILY}${API}${CALL}${READ}console.log(read(b), read(3));\n`), LATER],
  // No round before the later levels is asked for the lift: the function that
  // needs it is compiled for the calls that they send it.
  [row("a-lift-only-the-later-level-asks-for", `${FAMILY}${GET}interface A { n: number } interface B { n: number; t: string }
const b: B = { n: 2, t: "x" };
const read = <T extends string>(k: T, r: number | A | B): number => (typeof r === "number" ? r : r.n) + k.length;
interface Api { get(name: string): string; get(n: number, m: number): number; read<T extends string>(k: T, r: number | A | B): number }
const api: Api = { get, read };
console.log(api.get("a"), api.get(1, 2));
console.log(api.read("ab", b), api.read("c", 3));
`), ["first: member: refused", "later: forwarded: refused", "later: forwarded: built"]],

  // Families and forwarded members in one program.
  [row("identity", `${FAMILY}${API}const p = api.pick(a), q = api.pick(list[0]!), r = api.pick<S>(a);
console.log(p === a, q === a, r === q, r === list[0], api.pick(list) === list);
const other: S = { w: 5 };
console.log(api.pick(other) === r, list.indexOf(api.pick(r)), list.includes(other), new Set<S>([a, q, r, other]).size);
`), LATER],
  [row("writes-both-ways", `${FAMILY}${API}const r = api.pick<S>(a);
r.s = "x";
r.w++;
console.log(a, list, a.w, "s" in a, Object.keys(a));
a.w = 9;
console.log(r.w, r.s, list[0]!.w, api.pick(a).w);
delete r.s;
console.log(r, a, Object.keys(list[0]!), r.s === undefined);
r.s = undefined;
console.log(a, Object.keys(a), JSON.stringify(a), "s" in r);
`), LATER],
  [row("printing", `${FAMILY}${API}const r = api.pick<S>({ s: "k", w: 2 }), t = api.pick<S>({ w: 3, s: "l" });
list.push(r, t);
console.log(r, t, [r], { r }, api.pick([t]));
console.log(JSON.stringify(list), String(api.pick(r)), \`\${api.pick(t.s)}\`);
const d: any = api.pick(r);
console.log(d, d.s, Object.entries(d));
const got = api.pick(r), copy: S = { ...r, w: 7 };
console.log(api.pick(copy), { ...got, z: 1 }, structuredClone(api.pick(r)));
`), LATER],
  [row("keys", `${FAMILY}${API}const r = api.pick<S>(a), t = api.pick<S>({ s: "k", w: 2 });
console.log(Object.keys(r), Object.keys(t), Object.values(r), Object.entries(t), "s" in r, "s" in t);
for (const k in api.pick(t)) console.log(k);
r.s = "late";
console.log(Object.keys(a), Object.keys(api.pick(a)), Object.hasOwn(a, "s"));
`), LATER],
  // The member's own function names one type, and its caller the other.
  [row("returns-a-family-record", `${FAMILY}${GET}const seenBy: W[] = [];
const wrap = <T extends string>(k: T, x: W): W => { seenBy.push(x); x.w += k.length; return x; };
const find = <T extends string>(k: T): S | null => (k === "none" ? null : list[0]!);
interface Api { get(name: string): string; get(n: number, m: number): number; wrap<T extends string>(k: T, x: W): W; find<T extends string>(k: T): S | null }
const api: Api = { get, wrap, find };
console.log(api.get("a"), api.get(1, 2));
const r: S = api.wrap("ab", list[0]!);
r.s = "x";
console.log(r === a, a, seenBy[0] === r, seenBy);
const f = api.find("a"), n = api.find("none");
console.log(f === a, f, n, f?.s, n?.s);
if (f !== null) { f.w = 1; keep(f); }
console.log(a.w, list.length, list[0] === list[1]);
`), LATER],
  [row("a-callback", `${FAMILY}${GET}const each = <T,>(xs: T[], fn: (x: T) => void): number => { for (const x of xs) fn(x); return xs.length; };
interface Api { get(name: string): string; get(n: number, m: number): number; each<T>(xs: T[], fn: (x: T) => void): number }
const api: Api = { get, each };
console.log(api.get("a"), api.get(1, 2));
console.log(api.each(list, (x) => { x.s = "c" + x.w; }), a);
console.log(api.each([a], (x) => { x.w = 0; }), list, list[0] === a);
`), LATER],
];

PROGRAMS.push(
  // The object lacks its member at the level "member", and nothing refused says so.
  [row("a-kept-member-left-out", `${FAMILY}${GET}interface Held { hold<T>(x: T): T; n: number }
const held: Held = { hold(x) { return x; }, n: 1 };
console.log(Object.keys(held));
interface Over { get(name: string): string; get(n: number, m: number): number }
interface Run { run<T extends string>(k: T): number; v: number }
const runner: Run = { run(k: string) {
  const over: Over = { get };
  console.log(over.get(k), over.get(1, 2));
  return k.length;
}, v: 1 };
console.log(runner.run("ab"), runner.v);
`), ["first: generic: refused", "later: kept: built"]],
);

const DROPS = `const g: () => void = () => 5;\nconst v = g();\nconsole.log(v === undefined);\n`;
const LOST = "this function's result would be lost";
/** What the hint says of the line where `at` is. */
const says = (src: string, member: "generic" | "interface", at: string, reason: string): string => `the ${member} member could compile, but at main.ts:${src.slice(0, src.indexOf(at)).split("\n").length} ${reason}`;
/** Refused every way. `hint`: what the refusal says of a member that could
 * compile; `alone`: without the later levels, where that is something else. */
const REFUSED: [Row, string[], { hint: string | null; alone?: null }?][] = [
  [row("no-later-level-either", `${FAMILY}${OTHER}${CALL}`), ["first: member: refused", "later: forwarded: refused"]],
  [row("no-later-level-either-crossed", `${REF}${FAMILY}${OTHER}${CALL}${INSTALL}${USE}`, AMBIENT), ["first: member, crossed: refused", "first: member: refused", "later: forwarded, crossed: refused", "later: forwarded: refused"]],
  // The later level gives a module, but one that loses a function's result
  // (S172). Only that level can say so.
  [row("a-later-module-that-is-not-whole", `${FAMILY}${API}${CALL}${DROPS}`), ["first: member: refused", "later: forwarded: built"], { hint: says(FAMILY + API + CALL + DROPS, "interface", "() => 5", LOST), alone: null }],
  // Both levels give such a module: the first one's loss is told.
  [row("two-modules-that-are-not-whole", `${FAMILY}${PICK_ONLY}${DROPS}`), ["first: generic: built", "later: forwarded: built"], { hint: says(FAMILY + PICK_ONLY + DROPS, "generic", "() => 5", LOST) }],
  // No level gives one; the hint is of a literal that kept a member from a slot.
  [row("a-hint-with-a-later-level", `${FAMILY}${OTHER}${CALL}${READY}`), ["first: member: refused", "later: forwarded: refused"], { hint: says(FAMILY + OTHER + CALL + READY, "interface", "(v) =>", "this function has a parameter 'v' of type void, and a value given for it would be lost") }],
  [row("elsewhere", `${FAMILY}${API}${CALL}console.log(typeof new Proxy({}, {}));\n`), []],
];

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  test.each(PROGRAMS.map(([r, want]) => ({ id: r.id, r, want })))("$id", async ({ r, want }) => {
    await check(r, backend);
    expect(seen.lowered).toEqual(want);
  }, 120_000);
});

/** The program's bytes, or what its refusal says. */
async function build(r: Row, onlyFirst: boolean): Promise<{ bytes: Buffer | null; says: string; hint: string | null; lowered: string[] }> {
  const dir = await mkdtemp(join(tmpdir(), "tsinter-later-levels-"));
  try {
    // One path for all: a module holds its sources' names.
    await mkdir(join(dir, "out"));
    for (const [name, text] of Object.entries({ "main.ts": r.src, ...r.files })) await writeFile(join(dir, name), text);
    seen.lowered.length = 0;
    seen.onlyFirst = onlyFirst;
    const c = await compile(join(dir, "main.ts"), { outPath: join(dir, "out/p.wasm"), outDir: join(dir, "out"), backend: "wasm" });
    // (Of each hint, what is said of a member that could compile, apart.)
    const could = /(?:; )?(the (?:generic|interface) member could compile, but at .*)$/s;
    const hints = c.ok ? [] : c.diagnostics.map((d) => could.exec(d.hint ?? "")?.[1]).filter((h) => h !== undefined);
    expect(hints.length).toBeLessThan(2);
    return {
      hint: hints[0] ?? null,
      bytes: c.ok ? await readFile(join(dir, "out/p.wasm")) : null,
      says: c.ok ? "" : JSON.stringify(c.diagnostics.map((d) => [d.code, d.message, d.hint?.replace(could, ""), d.loc.start, d.loc.end])),
      lowered: [...seen.lowered],
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("without the later levels", () => {
  test.each(PROGRAMS.map(([r]) => r))("$id is refused", async (r) => {
    expect((await build(r, true)).bytes).toBeNull();
  }, 120_000);
  test.each(REFUSED.map(([r, want, hint]) => ({ id: r.id, r, want, hint })))("$id, refused with them too, says the same", async ({ r, want, hint }) => {
    const now = await build(r, false);
    expect([now.bytes, now.lowered]).toEqual([null, want]);
    expect(now.says).not.toBe("");
    const alone = await build(r, true);
    expect(now.says).toBe(alone.says);
    const told = hint?.hint ?? null;
    expect([now.hint, alone.hint]).toEqual([told === null ? null : expect.stringContaining(told), hint?.alone === null || told === null ? null : now.hint]);
  }, 120_000);
  test("a program that the first able level builds has no later lowering", async () => {
    const now = await build(row("first", `${FAMILY}${API}console.log(pick(3) + 1);\n`), false);
    expect(now.bytes).not.toBeNull();
    expect(now.lowered).toEqual(["first: member: built"]);
  }, 120_000);
});

describe("which lowerings", () => {
  const HERE = { file: "main.ts", start: 0, end: 1, line: 1, column: 1 };
  /** Types whose pairs make one family more with each step. */
  const shapes: Record<string, IrRecordShape> = Object.fromEntries(["s", "t", "u"].map((name) => [name, { id: name, fields: [{ name, type: { kind: "string" }, optional: true }, { name: "w", type: { kind: "f64" } }] } as IrRecordShape]));
  shapes["W"] = { id: "W", fields: [{ name: "w", type: { kind: "f64" } }] };
  const note = (r: RecordFamilies, id: string, start = 0): void => r.note([["W", id]], { ...HERE, start }, { shape: (i) => shapes[i] ?? null, arms: () => null });

  /** The lowerings of `first` and `later` where the levels named are able, with
   * the crossing or without; `grows`: the lowerings that find one more pair. */
  function choose(able: { on: string[]; off: string[] }, builds: readonly string[], ambient = false, grows: Record<string, string> = {}, loses: Record<string, string> = {}): { losses: (string | null)[]; first: string[]; later: string[]; built: string | null; hasLater: boolean } {
    const lowered: string[] = [];
    const plain = { module: null, diagnostics: [{ code: "SC1090", message: "plain", loc: { ...HERE, start: 9 } }] } as unknown as LowerResult;
    const noted = new RecordFamilies(null);
    note(noted, "s");
    const off = new AmbientUnions(false);
    if (ambient) off.noteUse({ getSourceFile: () => ({ fileName: "main.ts" }), getStart: () => 0, end: 1 } as unknown as ts.Expression);
    const level = (name: string): ClosedSlotChoice => {
      const made = { level: name, loss: null as string | null, note: () => {}, mayBuild: (crossing: boolean) => able[crossing ? "on" : "off"].includes(name), isWhole: (r: LowerResult) => {
        made.loss = loses[(r as LowerResult & { name: string }).name] ?? null;
        return r.module !== null && made.loss === null;
      } };
      return made as unknown as ClosedSlotChoice;
    };
    const round: RoundLowerings = {
      slotsOf: () => ["generic", "member", "forwarded"].map(level),
      lower: (s) => {
        const pairs = ["s", "t", "u"].filter((id) => { const t = new RecordFamilies(s.recordFamilies); note(t, id); return !t.grew; }).join("");
        const name = `${s.closedSlots.level}${s.ambientUnions.on ? "+" : ""} ${pairs}`;
        lowered.push(name);
        if (grows[name] !== undefined) note(s.recordFamilies, grows[name], 1);
        const module = builds.includes(name) ? { functions: [], records: [], unions: [] } : null;
        return { module, diagnostics: [], name } as unknown as LowerResult;
      },
    };
    const choice = new FamilyChoice({}, [{ result: plain, tupleArms: new TupleArms(false), crossing: false }], noted, off);
    let built = choice.first(round);
    const hasLater = built === null && choice.hasLater;
    const first = lowered.splice(0);
    const losses = [choice.loss];
    built ??= choice.later(round);
    losses.push(choice.loss);
    return { losses, first, later: lowered, built: (built as (LowerResult & { name: string }) | null)?.name ?? null, hasLater };
  }
  const ALL = ["generic", "member", "forwarded"];

  test("the first able level first, then the others in their order", () => {
    expect(choose({ on: [], off: ALL }, [])).toMatchObject({ first: ["generic s"], later: ["member s", "forwarded s"], built: null, hasLater: true });
    expect(choose({ on: [], off: ALL }, ["member s", "forwarded s"])).toMatchObject({ first: ["generic s"], later: ["member s"], built: "member s", hasLater: true });
    expect(choose({ on: [], off: ALL }, ["generic s", "member s"])).toMatchObject({ first: ["generic s"], later: [], built: "generic s", hasLater: false });
    expect(choose({ on: [], off: ["forwarded"] }, [])).toMatchObject({ first: ["forwarded s"], later: [], built: null, hasLater: false });
    expect(choose({ on: [], off: [] }, [])).toMatchObject({ first: [], later: [], built: null, hasLater: false });
  });
  test("each with the crossing and without it", () => {
    const two = ["member", "forwarded"];
    expect(choose({ on: two, off: two }, [], true)).toMatchObject({ first: ["member+ s", "member s"], later: ["forwarded+ s", "forwarded s"] });
    expect(choose({ on: two, off: two }, ["forwarded s"], true).built).toBe("forwarded s");
    expect(choose({ on: two, off: two }, ["forwarded+ s", "forwarded s"], true)).toMatchObject({ later: ["forwarded+ s"], built: "forwarded+ s" });
    // Without the crossing at the first level comes before the crossing at a later one.
    expect(choose({ on: two, off: two }, ["member s", "forwarded+ s"], true)).toMatchObject({ later: [], built: "member s" });
    // Every able level is taken once, though the first one differs.
    expect(choose({ on: two, off: ["forwarded"] }, [], true)).toMatchObject({ first: ["member+ s", "forwarded s"], later: ["forwarded+ s"] });
  });
  test("the first value lost is told, whichever level loses it", () => {
    const lossesOf = (loses: Record<string, string>, builds: string[] = []): (string | null)[] => choose({ on: ALL, off: ALL }, builds, true, {}, loses).losses;
    expect(lossesOf({})).toEqual([null, null]);
    expect(lossesOf({ "generic s": "first", "member+ s": "later" })).toEqual(["first", "first"]);
    expect(lossesOf({ "member s": "one", "forwarded+ s": "two" })).toEqual([null, "one"]);
    expect(lossesOf({ "forwarded s": "last" })).toEqual([null, "last"]);
    // One that loses a value is not the program, and the next level may be.
    expect(choose({ on: [], off: ALL }, ["generic s", "member s", "forwarded s"], false, {}, { "generic s": "first", "member s": "one" })).toMatchObject({ built: "forwarded s" });
  });
  test("without slots, where a pair found late lifts all that is refused", () => {
    // { w } and { w; s } are no pair, but one family by { w; s? }.
    const w = { name: "w", type: { kind: "f64" } };
    const three = {
      W: { id: "W", fields: [w] },
      Q: { id: "Q", fields: [{ name: "s", type: { kind: "string" } }, w] },
      O: { id: "O", fields: [{ name: "s", type: { kind: "union", unionId: "U" }, optional: true }, w] },
    } as unknown as Record<string, IrRecordShape>;
    const types = { shape: (id: string) => three[id] ?? null, arms: () => [{ kind: "undefinedT" }, { kind: "string" }] as IrType[] };
    const noted = new RecordFamilies(null);
    noted.note([["W", "Q"]], { ...HERE, start: 9 }, types);
    noted.note([["W", "O"]], HERE, types);
    const plain = { module: null, diagnostics: [{ code: "SC1090", message: "plain", loc: { ...HERE, start: 9 } }] } as unknown as LowerResult;
    const lowered: string[] = [];
    const level = (name: string): ClosedSlotChoice => ({ level: name, note: () => {}, mayBuild: () => true, isWhole: () => false }) as unknown as ClosedSlotChoice;
    const round: RoundLowerings = {
      slotsOf: () => ["member", "forwarded"].map(level),
      lower: (s) => {
        lowered.push(s.closedSlots.level);
        if (s.closedSlots.level === "forwarded") s.recordFamilies.note([["Q", "O"]], { ...HERE, start: 1 }, types);
        return { module: null, diagnostics: [] } as unknown as LowerResult;
      },
    };
    const choice = new FamilyChoice({}, [{ result: plain, tupleArms: new TupleArms(false), crossing: false }], noted, new AmbientUnions(false));
    expect([choice.first(round), choice.later(round)]).toEqual([null, null]);
    expect(lowered).toEqual(["member", "forwarded", "none"]);
  });
  test("with the pairs that the lowerings before it found", () => {
    const two = ["member", "forwarded"];
    expect(choose({ on: [], off: two }, ["forwarded st"], false, { "member s": "t" })).toEqual({ first: ["member s", "member st"], later: ["forwarded st"], built: "forwarded st", hasLater: true, losses: [null, null] });
    expect(choose({ on: [], off: two }, ["forwarded stu"], false, { "member s": "t", "forwarded st": "u" })).toMatchObject({ later: ["forwarded st", "forwarded stu"], built: "forwarded stu" });
  });
});
