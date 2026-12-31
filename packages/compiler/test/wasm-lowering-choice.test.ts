/* A refused program that needs several rules at once: a closed slot for a
 * generic interface member (SEMANTICS.md S173), tuples shared through a `??`,
 * a conditional or a union's arm (S164), and ambient unions that cross
 * (S115). Each rule alone has its own tests (wasm-sole-literal*.test.ts,
 * wasm-tuple-arms*.test.ts, ambient-global-own-views.test.ts), and so have
 * the last two together (ambient-union-tuple-arms.test.ts); here is what
 * closed slots do with the others, and which lowerings a program gets
 * (frontend/lowering/lowering-choice.ts and, after them, last-step.ts). The default
 * of a `??` that is lost with a tuple on its left (GH #1026, keep-default.ts)
 * is kept in the plain lowering's module only. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import type { ScrDiagnostic } from "../src/diagnostics/registry/diagnostic.js";
import { loadProgram } from "../src/frontend/program.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { lowerToIr } from "../src/frontend/lowering/lower-entry.js";
import { AmbientUnions } from "../src/frontend/lowering/ambient-union-rounds.js";
import { ClosedSlotChoice, ClosedSlots } from "../src/frontend/lowering/closed-slot-choice.js";
import { chooseKeepingDefaults, type KeepingSettings } from "../src/frontend/lowering/keep-default.js";
import { lastStep, RefusedRound, withHint } from "../src/frontend/lowering/last-step.js";
import { chooseLowering, type LowerSettings } from "../src/frontend/lowering/lowering-choice.js";
import { atKey, TupleArms } from "../src/frontend/lowering/tuple-arms.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import { RecordFamilies } from "../src/frontend/types/record-families.js";
import type { IrRecordShape } from "../src/ir/nodes.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import { check, type Row } from "./two-lane-rows.js";

const API = `interface Api { get<T extends string>(k: T): { n: number }; v: number }
const api: Api = { get(k: string) { return { n: k.length }; }, v: 1 };
`;
const TUPLES = `const keep: [number, number] = [2, 1];
const other: number[] = [3];
`;
/** A keyed write that stops for a key its type does not name, once some copy
 * of a Parts is made (S125). */
const PARTS = `interface Parts { a: number[]; b?: number[]; c?: number[] }
const fill = (p: Parts): Parts => { for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each]; return p; };
`;
const SHARE = `const f = (t: [number, number] | undefined): number[] => { const r: number[] = t ?? other; r[0] = 5; return r; };
`;
const GET = `api.get("ab").n`;

/** A `??` whose default is lost, or kept in a second lowering. */
const LIST = `type T = [number, number];
const l: T[] = [];
const d = [0];
`;
const LOSES = `(l[0] as T | undefined) ?? d`;

const row = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};\n` });

const MATCH: Row[] = [
  row("both", `${API}${TUPLES}${SHARE}console.log(f(keep), keep, f(undefined), other, ${GET});`),
  row("one-function", `${API}${TUPLES}function main(t: [number, number] | undefined): void { const r: number[] = t ?? other; r[0] = ${GET}; console.log(r, keep, other); }\nmain(keep);\nmain(undefined);`),
  row("result", `interface Api { pair<T extends string>(k: T): [number, number] | undefined; v: number }
${TUPLES}const api: Api = { pair(k: string): [number, number] | undefined { return k === "a" ? keep : undefined; }, v: 1 };
const r: number[] = api.pair("a") ?? other;
r[0] = 5;
r.push(9);
const s: number[] = api.pair("b") ?? other;
s[0] = 6;
console.log(r, keep.length, keep[0], s, other, s === other);`),
  row("argument", `interface Api { sum<T extends string>(k: T, xs: number[]): number; v: number }
const api: Api = { sum(k: string, xs: number[]) { xs[0] = 7; return xs.length + k.length; }, v: 1 };
${TUPLES}function main(t: [number, number] | undefined): void { console.log(api.sum("a", t ?? other)); }\nmain(keep);\nmain(undefined);\nconsole.log(keep, other);`),
  row("in-the-member", `${TUPLES}interface Api { set<T extends string>(k: T, t: [number, number] | undefined): number; v: number }
const api: Api = { set(k: string, t: [number, number] | undefined) { const r: number[] = t ?? other; r[0] = k.length; return r.length; }, v: 1 };
console.log(api.set("abcd", keep), api.set("abcde", undefined), keep, other);`),
  row("never-called", `${API}${TUPLES}${SHARE}console.log(f(keep), keep, api.v);`),
  row("conditional", `${API}${TUPLES}const mk = (c: boolean): number[] => c ? keep : [];\nconst r = mk(true);\nr[0] = ${GET};\nconsole.log(r, keep, mk(false));`),
  row("union-arm", `${API}${TUPLES}const h = (o: { xs?: number[] }): void => { if (o.xs) o.xs[0] = ${GET}; };\nh({ xs: keep });\nconsole.log(keep);`),
  row("compared-by-arm", `${API}${TUPLES}${SHARE}const a: number[] = keep;\nconst u: number[] | [number, number] = keep;\nconst w: number[] | [number, number] = a;\nconsole.log(f(keep), u === w, new Set([u, w]).size, ${GET});`),
  row("slot-alone", `${API}console.log(${GET});`),
  // The interface's type is asked for at every step, under two instantiations.
  row("asked-again-and-again", `interface Field { readonly name: string; readonly width: number }
interface Schema { choice<N extends string>(name: string): Field & { readonly names?: N }; readonly version: number }
const schemas: Schema[] = [];
for (const version of [1, 2, 3]) schemas.push({ choice(name: string) { return { name: name + version, width: version }; }, version });
class Holder<X> { constructor(readonly schema: Schema, readonly extra: X) {} first(): Schema { return this.schema; } }
function pick<X>(s: Schema, x: X): { s: Schema; x: X } { return { s, x }; }
const held = [new Holder(schemas[0]!, 1).first(), new Holder(schemas[1]!, "a").first(), pick(schemas[2]!, true).s, pick(schemas[0]!, "b").s];
for (const s of held) { const c = s.choice<"red" | "blue">("t"); console.log(c.name, c.width, c.names, s.version, schemas.indexOf(s)); }
const m = new Map<string, Schema>(held.map((s, i): [string, Schema] => [String(i), s]));
console.log(m.get("3")?.choice("x").name, m.get("9")?.choice("x").name, held[0] === held[3]);`),
  // A default behind an element that is no tuple, which both keep.
  row("default-of-a-string", `const names: string[] = [];
${API}const s = (names[0] as string | undefined) ?? "x";
console.log(s, ${GET});`),
  // No slot needed: the plain lowering's module, with its default kept.
  row("default-kept-beside-a-class", `interface Api { get<T extends string>(k: T): { n: number }; v: number }\nclass A implements Api { get<T extends string>(k: T): { n: number } { return { n: k.length }; } v = 1; }\nconst api = new A();\n${LIST}const z: number[] = ${LOSES};\nconsole.log(z === d, ${GET}, api.v);`),
  row("tuple-alone", `${TUPLES}${SHARE}console.log(f(keep), keep, f(undefined), other);`),
];

/** A function whose result is lost to `=> void`. */
const G = "const g: () => void = () => 5;\n";

const refused = (id: string, src: string, more: Partial<Row> = {}): Row => ({ ...row(id, src), refuses: /SC1090/, ...more });
const SHAPE = /record shapes must match exactly or width-coerce: expected '\{ v: number \}'/;
const LOST = /this function's result would be lost/;
const REFUSED: Row[] = [
  // A guard of the tuples (GH #1025), beside a closed slot.
  refused("deeply-compared-by-arm", `import assert from "node:assert";\n${API}${TUPLES}${SHARE}const same = (x: number[] | [number, number], y: number[] | [number, number]): void => assert.deepStrictEqual(x, y);\nsame(keep, keep);\nconsole.log(f(keep), ${GET});`),
  // The function would be undefined there.
  refused("generic-function-in-an-any", `${API}const o: { a: any } = { a: <T>(x: T): T => x };\nconsole.log(typeof o.a, ${GET});`),
  refused("maps-compared-by-content", `import assert from "node:assert";\n${API}${TUPLES}${SHARE}const u: number[] | [number, number] = keep;\nconst w: number[] | [number, number] = other;\nassert.deepStrictEqual(new Map([[{ a: 1 }, 1]]), new Map([[{ a: 1 }, 1]]));\nconsole.log(f(keep), u === w, ${GET});`),
  // Refusals of closed slots, beside a shared tuple.
  refused("two-literals", `${API}${TUPLES}${SHARE}const b: Api = { get(k: string) { return { n: 1 }; }, v: 1 };\nconsole.log(f(keep), ${GET}, b.get("a").n);`),
  refused("elsewhere", `import { EventEmitter } from "node:events";\n${API}${TUPLES}${SHARE}console.log(f(keep));\nconst e = new EventEmitter();\ne.on("x", (x: Api) => { console.log(x.get("m").n); });\nconst fs: any = e.listeners("x");\nfs[0](api);`),
  // Only the lowering with closed slots gets to that copy.
  refused("a-keyed-write-stop-of-its-own", `${API}${PARTS}console.log(api.get(String((JSON.parse('{"a":[1]}') as Parts).a.length)).n, fill({ a: [1] }));`),
  // A default that is lost (GH #1026): no lowering with a slot keeps one, so
  // none is the program, whichever refusal comes first.
  refused("lost-default-first", `${LIST}const z: number[] = ${LOSES};\n${API}console.log(z === d, ${GET});`, { refuses: /./, refusesText: SHAPE }),
  refused("lost-default-last", `${API}console.log(${GET});\n${LIST}const z: number[] = ${LOSES};\nconsole.log(z === d);`, { refuses: /./, refusesText: SHAPE }),
  refused("lost-default-in-the-member", `${LIST}interface Api { get<T extends string>(k: T): number; v: number }
const api: Api = { get(k: string) { const z: number[] = ${LOSES}; return z === d ? k.length : 0; }, v: 1 };\nconsole.log(api.get("ab"));`, { refuses: /./, refusesText: SHAPE }),
  refused("lost-default-as-its-argument", `${LIST}interface Api { get<T extends string>(k: T, xs: number[]): boolean; v: number }
const api: Api = { get(k: string, xs: number[]) { return xs === d; }, v: 1 };\nconsole.log(api.get("a", ${LOSES}));`, { refuses: /./, refusesText: SHAPE }),
  // The void check (S172), with both rules.
  refused("void-both", `${API}${TUPLES}${SHARE}${G}const v = g();\nconsole.log(f(keep), ${GET}, v === undefined);`, { refuses: /./, refusesHint: LOST }),
];

const STOPS: Row[] = [
  // The plain lowering stops at it too.
  { ...row("beside-a-keyed-write-stop", `${API}${PARTS}const read = (text: string): Parts => JSON.parse(text) as Parts;
console.log(${GET}, read('{"a":[1]}'));
const as = <K extends string>(v: string): K => v as K;
const p = fill({ a: [1] });
p[as<"b">("c")] = [4];
console.log(p);`), fence: { text: /a keyed write to another field of a record the program copies \(S125\)/, stdout: "2 { a: [ 1 ] }\n" } },
];

/** The ambient globals of the rows below. */
const AMBIENT = `declare function f(x: unknown): { n: number } | number;
declare function pair(i: number): [number, number] | false | null;
interface Sock { ref: string; kind: "2d" | "3d" }
declare function sock(i: number): Sock | number;
declare function clip(i: number): number[] | false | null;
`;
const ambient = (id: string, src: string, more: Partial<Row> = {}): Row => ({ ...row(id, `/// <reference path="./g.d.ts" />\n${src}`), files: { "g.d.ts": AMBIENT }, ...more });
const INSTALL = `const made = { n: 4 };
const G = globalThis as unknown as Record<string, unknown>;
G.f = (x: number): { n: number } | number => (x > 0 ? made : x);
`;
const USE = `const a = f(1), b = f(-2);\nif (typeof a !== "number") a.n++;\nconsole.log(a === made, made.n, b);\n`;
const SHARED = `const g = (t: [number, number] | undefined): number[] => { const r: number[] = t ?? other; r[0] = 5; return r; };\n`;
const never = (arg: string): string => `try {\n  const r = f(${arg});\n  console.log(typeof r);\n} catch (e) {\n  console.log((e as Error).name, (e as Error).message);\n}\n`;
/** A child process, which the backend refuses beside a `net` server. Here only
 * the crossing's argument has one, so the module would get an event loop. */
const NET = `import * as net from "node:net";\nimport { spawn } from "node:child_process";\n`;
const SPAWNS = `((): number => { spawn("true", [], { stdio: "ignore" }); return 1; })()`;

const CROSSING: Row[] = [
  // One record shape for the function's result and the call's (S179).
  ambient("result-one-shape", `interface Api { one<T extends { n: number }>(k: number): T | number; v: number }
const api = { one(k: number) { return f(k); }, v: 1 } as Api;
${INSTALL}const r = api.one<{ n: number; label?: string }>(1), q = api.one<{ n: number; label?: string }>(-1);
console.log(typeof r === "number" ? r : r.label ?? "none", q, r === made);
if (typeof r !== "number") r.label = "L";
console.log(made, f(1), api.one<{ n: number; label?: string }>(1));`),
  ambient("slot", `${API}${INSTALL}${USE}console.log(${GET});`),
  // Three refusals or stops, each lifted by another rule.
  ambient("slot-tuple", `${API}${TUPLES}${SHARED}${INSTALL}${USE}console.log(${GET}, g(keep), keep, g(undefined), other);`),
  ambient("one-expression", `${API}${TUPLES}${SHARED}${INSTALL}const r = f(g(typeof f(-1) === "number" ? keep : undefined).length + ${GET});\nconsole.log(r === made, keep);`),
  ambient("never-defined", `${API}${TUPLES}${SHARED}${never("1")}console.log(${GET}, g(keep), keep);`),
  // The only use is an argument of the covered call: no lowering without the slot sees it.
  ambient("use-in-a-covered-call", `interface Api { put<T extends string>(k: T, o: { n: number } | number): number; v: number }
const seen: ({ n: number } | number)[] = [];
const api: Api = { put(k: string, o: { n: number } | number) { seen.push(o); if (typeof o !== "number") o.n++; return k.length; }, v: 1 };
${INSTALL}console.log(api.put("ab", f(1)), api.put("a", f(-1)), made.n, seen[0] === made, seen[1]);`),
  ambient("result", `interface Api { get<T extends string>(k: T): { n: number } | number; v: number }
const api: Api = { get(k: string) { return f(k.length - 1); }, v: 1 };
${INSTALL}const r = api.get("abc");
if (typeof r !== "number") r.n++;
console.log(r === made, made.n, api.get("a"));`),
  ambient("tuple-argument", `interface Api { sum<T extends string>(k: T, xs: number[]): number; v: number }
const api: Api = { sum(k: string, xs: number[]) { xs[0] = 7; return xs.length + k.length; }, v: 1 };
${TUPLES}${INSTALL}G.pair = (i: number): [number, number] | false | null => (i > 0 ? keep : i === 0 ? false : null);
for (const i of [1, 0, -1]) { const t = pair(i); console.log(api.sum("a", (t === false ? null : t) ?? other)); }
console.log(keep, other);`),
  ambient("game", `interface Field { name: string; width: number }
interface Schema { choice<Names extends string>(name: string): Field & { readonly names?: Names }; readonly version: number }
const s: Schema = { choice(name: string) { return { name, width: 5 }; }, version: 1 };
${TUPLES}${SHARED}${INSTALL}G.sock = (i: number): Sock | number => (i < 0 ? i : { ref: "r" + i, kind: i > 1 ? "3d" : "2d" });
G.clip = (i: number): number[] | false | null => { if (i < 0) return null; const out: number[] = []; for (let k = 0; k < i; k++) out.push(k); return i === 0 ? false : out; };
const at = sock(2);
const team = s.choice<"red" | "blue">(typeof at === "number" ? "none" : at.ref);
console.log(team.name, team.width, team.names, Object.keys(team), sock(-3));
const c = clip(3);
if (c) { c.push(9); console.log(c, c.length); }
console.log(clip(0), clip(-1), g(keep), keep);`),
  // The crossing is refused, dies, or changes what the module is as a whole: the closed slots stay.
  ambient("crossing-refused", `${API}${never("Object.getOwnPropertyDescriptors({ a: 1 })")}console.log(${GET});`),
  ambient("crossing-refused-tuple", `${API}${TUPLES}${SHARED}${never("Object.getOwnPropertyDescriptors(keep)")}console.log(${GET}, g(keep), keep);`),
  ambient("crossing-brings-a-loop", `${NET}${API}${never(SPAWNS)}console.log(${GET}, typeof net.createServer);`, { nodeTypes: true }),
  ambient("crossing-brings-a-loop-tuple", `${NET}${API}${TUPLES}${SHARED}${never(SPAWNS)}console.log(${GET}, g(keep), keep, typeof net.createServer);`, { nodeTypes: true }),
  ambient("crossing-throws", `${API}${never('Object.keys({ "\\uD800": 1 }).length')}console.log(${GET});`),
];

/** What the plain lowering says, and nothing of the crossing's argument. */
const PLAIN_ONLY = /^(calls of the generic method 'get'|record shapes must match|'\?\?' where the default|'new Proxy')/;
const CROSSING_REFUSED: Row[] = [
  ambient("elsewhere", `${API}${TUPLES}${SHARED}const p = new Proxy({}, {});\nconsole.log(typeof p, ${GET}, g(keep));\n${never("Object.getOwnPropertyDescriptors(keep)")}`, { refuses: /./, refusesText: /'new Proxy'/, refusesWith: PLAIN_ONLY }),
  ambient("two-literals", `${API}const b: Api = { get(k: string) { return { n: 1 }; }, v: 1 };\n${INSTALL}console.log(f(1), ${GET}, b.get("a").n);`, { refuses: /./, refusesWith: PLAIN_ONLY }),
  // The guards hold with the crossing on.
  ambient("void", `${API}${G}${INSTALL}const v = g();\nconsole.log(f(1), ${GET}, v === undefined);`, { refuses: /./, refusesHint: LOST }),
  // (`tags`: without it the two are one shape, S179, the row result-one-shape.)
  ambient("result-field-lost", `interface Api { one<T extends { n: number }>(k: number): T | number; v: number }
const api = { one(k: number) { return f(k); }, v: 1 } as Api;
${INSTALL}const r = api.one<{ n: number; label?: string; tags?: { t: string }[] }>(1);
console.log(typeof r === "number" ? r : r.label ?? "none");`, { refuses: /./ }),
];
const CROSSING_STOPS: Row[] = [
  ambient("dynamic-object", `${API}console.log(${GET});\n(globalThis as unknown as Record<string, unknown>).f = (): unknown => JSON.parse('{"n":3}');\nconst r = f(1);\nconsole.log(typeof r);`, { fence: { text: /Cannot store object into a '\{ n: number \}' slot/, stdout: "2\n" } }),
];

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  for (const [kind, rows] of [["match", MATCH], ["refused", REFUSED], ["stops", STOPS], ["crossing", CROSSING], ["crossing-refused", CROSSING_REFUSED], ["crossing-stops", CROSSING_STOPS]] as const) {
    test.each(rows.map((r) => ({ ...r, id: `${kind}-${r.id}` })))("$id", (r) => check(r, backend));
  }
});

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "tsinter-again-"));
  await writeFile(join(dir, "package.json"), '{"type":"module"}\n');
});
afterAll(() => rm(dir, { recursive: true, force: true }));

// The void check is not asked of the tuples alone. The program's answer is
// wrong (GH #686), so it is built and not run.
test.each(["wasm", "wasm-native"] as const)("%s: a program of the tuples alone that loses a void result still builds", async (backend) => {
  const entry = join(dir, `lost-${backend}.ts`);
  await writeFile(entry, `${G}const v = g();\n${TUPLES}${SHARE}console.log(f(keep), v === undefined);\nexport {};\n`);
  const res = await compile(entry, { backend, outPath: join(dir, `lost-${backend}${backend === "wasm" ? ".wasm" : ""}`), outDir: dir });
  expect(res.ok ? [] : res.diagnostics.map((d) => d.message)).toEqual([]);
});

describe("a refusal after the lowering keeps the first lowering's diagnostics", () => {
  const STR = `interface Api { get<T extends string>(k: string): string }\nconst api: Api = { get(k: string) { return k + "!"; } };\n`;
  test.each<[string, string, boolean]>([
    ["spawn", `import * as net from "node:net";\nimport { spawn } from "node:child_process";\n${STR}console.log(api.get("x"));\nspawn("true", [], { stdio: "ignore" });\nnet.createServer();\nexport {};\n`, false],
    ["spawn-both", `import * as net from "node:net";\nimport { spawn } from "node:child_process";\n${STR}${TUPLES}${SHARE}console.log(f(keep), api.get("x"));\nspawn("true", [], { stdio: "ignore" });\nnet.createServer();\nexport {};\n`, false],
    ["spawn-crossing", `/// <reference path="./g.d.ts" />\n${NET}${STR}${never(SPAWNS)}console.log(api.get("x"));\nspawn("true", [], { stdio: "ignore" });\nnet.createServer();\nexport {};\n`, false],
    ["library-crossing", `/// <reference path="./g.d.ts" />\n${STR}export function f1(n: { a: number }): number { ${never("api")}return api.get("a").length + n.a; }\n`, true],
    ["library-record", `${STR}export function f(n: { a: number }): number { return api.get("a").length + n.a; }\n`, true],
    ["library-interface", `${STR}export function f(a: Api): number { return a.get("a").length; }\n`, true],
  ])("%s", async (id, src, library) => {
    const entry = join(dir, `${id}.ts`);
    await writeFile(join(dir, "g.d.ts"), AMBIENT);
    await writeFile(entry, src);
    const res = await compile(entry, { backend: "wasm", outPath: join(dir, `${id}.wasm`), outDir: dir, ...(library ? { library: {} } : {}) });
    expect(res.ok).toBe(false);
    const messages = res.ok ? [] : res.diagnostics.map((d) => `${d.code} ${d.message}`);
    expect(messages.filter((m) => m.startsWith("SC1090 calls of the generic method 'get'"))).toHaveLength(1);
    expect(messages.filter((m) => !/^SC(1090|2002) /.test(m))).toEqual([]);
  });
});

// A library's checks come after the lowering: they refuse the clock that only
// the crossing's argument reads, and the closed slots are built without it.
describe("a crossing refused after the lowering", () => {
  const CLOCK = `export function late(): number {\n  let r = 0;\n  try {\n    r = typeof f(Date.now()) === "number" ? 1 : 2;\n  } catch {\n    r = 3;\n  }\n  return r + ${GET};\n}\n`;
  test.each<[string, string]>([
    ["slot", `${API}${CLOCK}`],
    ["slot-tuple", `${API}${TUPLES}${SHARED}${CLOCK}export function both(): number { return g(keep).length; }\n`],
  ])("%s", async (id, src) => {
    const entry = join(dir, `late-${id}.ts`);
    await writeFile(join(dir, "g.d.ts"), AMBIENT);
    const build = async (text: string) => {
      await writeFile(entry, `/// <reference path="./g.d.ts" />\n${text}`);
      return compile(entry, { backend: "wasm", outPath: join(dir, `late-${id}.wasm`), outDir: dir, library: {} });
    };
    const res = await build(src);
    expect(res.ok ? [] : res.diagnostics.map((d) => d.message)).toEqual([]);
    // Refused every way, it has the plain lowering's diagnostics, not the clock's.
    const refused = await build(`${src}const b: Api = { get(k: string) { return { n: 1 }; }, v: 1 };\nexport const more = (): number => b.get("a").n;\n`);
    expect(refused.ok ? ["built"] : refused.diagnostics.map((d) => d.message).filter((m) => !PLAIN_ONLY.test(m))).toEqual([]);
  });
});

/** Which lowerings a program gets, told by lowerings that only answer. */
describe("the lowerings", () => {
  type Say = "access" | "tuple" | "foreign";
  /** misses: a check of its own fails that the baseline's passed
   * (wholeProgramOf); void: it loses a value to void. */
  type Answer = { refuses: Say[] } | "builds" | "stops" | "misses" | "lost" | "void" | "throws";
  type Name = "tuples" | "crossing" | "crossing tuples" | "slots" | "crossing slots";
  /** What the plain lowering meets. */
  interface Meets { refuses: Say[]; tuple?: true; ambient?: true }
  const SRC = `${API}${TUPLES}console.log(${GET});\nexport {};\n`;

  async function run(plain: Meets, answers: Partial<Record<Name, Answer>>, allowed = true): Promise<{ tried: string[]; kept: string; crossed: boolean }> {
    const entry = join(dir, "order.ts");
    await writeFile(entry, SRC);
    return withSourceWorld(async () => {
      const load = loadProgram(entry);
      try {
        const real = lowerToIr(load.program, load.entry, [load.entry]);
        expect(real.module).not.toBeNull();
        const at: Record<Say, number> = { access: SRC.indexOf(GET), tuple: SRC.indexOf("[3]"), foreign: SRC.indexOf("console.log") };
        const diag = (s: Say): ScrDiagnostic => ({ ...real.refusedAs![0]!, code: "SC1090", message: s, loc: { file: load.entry.fileName, start: at[s], end: at[s] + 1 } });
        const use = { getSourceFile: () => load.entry, getStart: () => 0, end: 1 } as unknown as ts.Expression;
        const tried: string[] = [];
        let first: LowerResult | null = null;
        let voids = false;
        const slotsOf = (r: LowerResult, copies: TupleArms, leftOut: ReadonlySet<ts.Node>): ClosedSlotChoice[] => ClosedSlotChoice.levels(load.program, r, copies, leftOut).map((slots) => {
          const isWhole = slots.isWhole.bind(slots);
          slots.isWhole = (...of) => {
            if (!voids) return isWhole(...of);
            slots.loss = "void";
            return false;
          };
          return slots;
        });
        const lower = ({ ambientUnions, tupleArms, closedSlots }: LowerSettings): LowerResult => {
          // Closed slots always come with shared tuples.
          if (closedSlots.on) expect(tupleArms.share).toBe(true);
          const kind = closedSlots.on ? "slots" : tupleArms.share ? "tuples" : "";
          const name = [...(ambientUnions.on ? ["crossing"] : []), ...(kind === "" ? [] : [kind])].join(" ") || "plain";
          tried.push(name);
          if (plain.ambient) ambientUnions.noteUse(use);
          if (!tupleArms.share && plain.tuple) {
            tupleArms.found = true;
            tupleArms.places.add(atKey(diag("tuple").loc));
          }
          const answer: Answer = name === "plain" ? plain : answers[name as Name] ?? { refuses: ["foreign"] };
          const wholeProgram = { missing: new Set<string>(answer === "stops" || answer === "misses" ? [name] : []), choices: new Set<string>() };
          if (answer === "throws") throw new Error(name);
          if (typeof answer === "object") {
            const refused = { ...real, module: null, diagnostics: answer.refuses.map(diag) };
            first ??= refused;
            return refused;
          }
          if (answer === "lost") closedSlots.lost = true;
          if (answer === "void") voids = true;
          tupleArms.acted = tupleArms.share && plain.tuple === true;
          const { refusedAs: _, ...built } = real;
          return { ...built, wholeProgram, ...(answer === "stops" ? { runtimeFences: [diag("foreign")] } : {}), name } as LowerResult;
        };
        // One round, then the step after it, as lowering-rounds.ts has them.
        const round = new RefusedRound();
        let result = chooseLowering({ ambientUnions: allowed }, () => false, lower, round);
        if (result.module === null) {
          const { built, hint } = lastStep({ ambientUnions: allowed }, round, lower, slotsOf);
          result = built ?? (hint === null ? result : withHint(result, hint));
        }
        const kept = result.module === null ? "refused" : (result as LowerResult & { name: string }).name;
        if (voids) expect(result.diagnostics.map((d, i) => (i === 0 ? d.hint : d))).toEqual(first!.diagnostics.map((d, i) => (i === 0 ? (d.hint === undefined ? "void" : `${d.hint}; void`) : d)));
        else if (kept === "refused") expect(result).toBe(first);
        else if (kept !== "crossing") expect(result.refusedAs).toBe(first!.diagnostics);
        return { tried, kept, crossed: result.ambientUnions === true };
      } finally {
        load.dispose();
      }
    });
  }

  test.each<[string, Meets, Partial<Record<Name, Answer>>, string[], string]>([
    ["a refused access: both rules at once", { refuses: ["access"], tuple: true }, { slots: "builds" }, ["tuples", "slots"], "slots"],
    ["each refusal one rule's: both at once", { refuses: ["access", "tuple"], tuple: true }, { slots: "builds" }, ["tuples", "slots"], "slots"],
    ["a refused tuple: the tuples alone", { refuses: ["tuple"], tuple: true }, { tuples: "builds" }, ["tuples"], "tuples"],
    ["then both, if that shows a refused access", { refuses: ["tuple"], tuple: true }, { tuples: { refuses: ["access"] }, slots: "builds" }, ["tuples", "slots"], "slots"],
    ["a refusal of neither: the tuples must lift it", { refuses: ["access", "foreign"], tuple: true }, { tuples: { refuses: ["access"] }, slots: "builds" }, ["tuples", "slots"], "slots"],
    ["they do not", { refuses: ["access", "foreign"], tuple: true }, { slots: "builds" }, ["tuples"], "refused"],
    ["there are none", { refuses: ["access", "foreign"] }, { slots: "builds" }, [], "refused"],
    ["no refused access", { refuses: ["foreign"] }, { slots: "builds" }, [], "refused"],
    ["sharing adds a stop", { refuses: ["access"], tuple: true }, { slots: "stops" }, ["tuples", "slots"], "refused"],
    ["a refused tuple whose sharing adds a stop", { refuses: ["tuple"], tuple: true }, { tuples: "stops", slots: "builds" }, ["tuples"], "refused"],
    ["a generic member is left out", { refuses: ["access"] }, { slots: "lost" }, ["slots"], "refused"],
  ])("%s", async (_, plain, answers, tried, kept) => {
    expect(await run(plain, answers)).toEqual({ tried: ["plain", ...tried], kept, crossed: false });
  });

  const USES = { ambient: true, tuple: true } as const;
  test.each<[string, Meets, Partial<Record<Name, Answer>>, string[], string]>([
    ["a refused access: the crossing against the slots without it", { refuses: ["access"], ...USES }, { slots: "builds", "crossing slots": "builds" }, ["tuples", "crossing", "crossing tuples", "slots", "crossing slots"], "crossing slots"],
    ["a crossing that is refused", { refuses: ["access"], ...USES }, { slots: "builds" }, ["tuples", "crossing", "crossing tuples", "slots", "crossing slots"], "slots"],
    ["one that throws", { refuses: ["access"], ...USES }, { slots: "builds", "crossing slots": "throws" }, ["tuples", "crossing", "crossing tuples", "slots", "crossing slots"], "slots"],
    ["one that adds a stop", { refuses: ["access"], ...USES }, { slots: "builds", "crossing slots": "stops" }, ["tuples", "crossing", "crossing tuples", "slots", "crossing slots"], "slots"],
    ["one that leaves a generic member out", { refuses: ["access"], ...USES }, { slots: "builds", "crossing slots": "lost" }, ["tuples", "crossing", "crossing tuples", "slots", "crossing slots"], "slots"],
    ["one that misses what the slots alone have", { refuses: ["access"], ...USES }, { slots: "builds", "crossing slots": "misses" }, ["tuples", "crossing", "crossing tuples", "slots", "crossing slots"], "slots"],
    ["a value lost to void: the crossing cannot help", { refuses: ["access"], ...USES }, { slots: "void", "crossing slots": "builds" }, ["tuples", "crossing", "crossing tuples", "slots"], "refused"],
    ["a new stop in a program without a tuple", { refuses: ["access"], ambient: true }, { "crossing slots": "stops" }, ["crossing", "slots", "crossing slots"], "refused"],
    ["refused without the crossing: whole by itself", { refuses: ["access"], ...USES }, { "crossing slots": "builds" }, ["tuples", "crossing", "crossing tuples", "slots", "crossing slots"], "crossing slots"],
    ["but not with a new stop", { refuses: ["access"], ...USES }, { "crossing slots": "stops" }, ["tuples", "crossing", "crossing tuples", "slots", "crossing slots"], "refused"],
    ["develop's lowerings first: the crossing", { refuses: ["tuple"], ...USES }, { crossing: "builds", slots: "builds", "crossing slots": "builds" }, ["tuples", "crossing"], "crossing"],
    ["the crossing with shared tuples", { refuses: ["tuple"], ...USES }, { tuples: "builds", "crossing tuples": "builds", "crossing slots": "builds" }, ["tuples", "crossing tuples"], "crossing tuples"],
    ["shared tuples alone, before any slot", { refuses: ["tuple"], ...USES }, { tuples: "builds", slots: "builds", "crossing slots": "builds" }, ["tuples", "crossing tuples"], "tuples"],
    ["a refusal only the crossing lifts: no slots without it", { refuses: ["access", "foreign"], ambient: true }, { crossing: { refuses: ["access"] }, slots: "builds", "crossing slots": "builds" }, ["crossing", "crossing slots"], "crossing slots"],
    ["one only both lift", { refuses: ["access", "foreign"], ...USES }, { "crossing tuples": { refuses: ["access"] }, "crossing slots": "builds" }, ["tuples", "crossing", "crossing tuples", "crossing slots"], "crossing slots"],
    ["one nothing lifts", { refuses: ["access", "foreign"], ...USES }, { slots: "builds", "crossing slots": "builds" }, ["tuples", "crossing", "crossing tuples"], "refused"],
  ])("with an ambient union: %s", async (_, plain, answers, tried, kept) => {
    expect(await run(plain, answers)).toEqual({ tried: ["plain", ...tried], kept, crossed: kept.startsWith("crossing") });
  });

  test("a build that may not cross keeps the closed slots", async () => {
    expect(await run({ refuses: ["access"], ...USES }, { slots: "builds", "crossing slots": "builds" }, false)).toEqual({ tried: ["plain", "tuples", "slots"], kept: "slots", crossed: false });
  });

  test("the hint: a slot's own loss, then that of the slots beside families, then what kept a member from a slot", () => {
    const shapes: Record<string, IrRecordShape> = { r0: { id: "r0", fields: [{ name: "w", type: { kind: "f64" } }] }, r1: { id: "r1", fields: [{ name: "s", type: { kind: "string" }, optional: true }, { name: "w", type: { kind: "f64" } }] } };
    const refused = { module: null, diagnostics: [{ code: "SC1090", message: "refused", loc: { file: "main.ts", start: 5, end: 6 } }] } as unknown as LowerResult;
    /** The hint, and is it a value lost? */
    const hint = (own: string | null, beside: string | null): [string | null, boolean] => {
      const round = new RefusedRound();
      round.open = true;
      const pairs = new RecordFamilies(null);
      pairs.note([["r0", "r1"]], { file: "main.ts", start: 0, end: 1 }, { shape: (id) => shapes[id] ?? null, arms: () => null });
      round.note(refused, round.copies, false, pairs);
      let asked = 0;
      const step = lastStep({}, round, () => refused, () => {
        const loses = asked++ === 0 ? own : beside;
        const level = { level: "generic", needed: true, loss: null as string | null, note: () => {}, mayBuild: () => true, hint: () => level.loss ?? "a literal", isWhole: () => {
          level.loss = loses;
          return false;
        } };
        return [level as unknown as ClosedSlotChoice];
      });
      return [step.hint, step.lost];
    };
    expect([hint("own", "beside"), hint("own", null), hint(null, "beside"), hint(null, null)]).toEqual([["own", true], ["own", true], ["beside", true], ["a literal", false]]);
  });

  test("two types of one shape that only a lowering with a module noted, one that is not whole, still make a family", () => {
    const shapes = new Map<string, IrRecordShape>([["r0", { id: "r0", fields: [{ name: "w", type: { kind: "f64" } }] }],
      ["r1", { id: "r1", fields: [{ name: "s", type: { kind: "string" }, optional: true }, { name: "w", type: { kind: "f64" } }] }]]);
    const refused = { module: null, diagnostics: [] } as unknown as LowerResult;
    const families = (noted: boolean): boolean[] => {
      const round = new RefusedRound();
      round.open = true;
      round.note(refused, round.copies, false, new RecordFamilies(null));
      const pairs = new RecordFamilies(null);
      if (noted) pairs.note([["r0", "r1"]], { file: "main.ts", start: 0, end: 1 }, { shape: (id) => shapes.get(id) ?? null, arms: () => null });
      round.note({ ...refused, module: {} } as LowerResult, new TupleArms(true), false, pairs);
      const tried: boolean[] = [];
      lastStep({}, round, ({ recordFamilies }) => {
        tried.push(recordFamilies.on);
        return refused;
      }, () => []);
      return tried;
    };
    expect([families(true), families(false)]).toEqual([[true], []]);
  });

  // Around them all, keep-default.ts asks for a second lowering that keeps the
  // lost defaults: of the plain module alone, with the plain settings.
  test.each<[string, { slots: boolean; refused?: true; crossing?: true }, boolean]>([
    ["the plain one", { slots: false }, true],
    ["closed slots", { slots: true }, false],
    ["closed slots and the crossing", { slots: true, crossing: true }, false],
    ["refused", { slots: false, refused: true }, false],
  ])("a lost default is lowered again only for the plain module: %s", (_, { slots, refused, crossing }, again) => {
    const result = {
      module: refused ? null : { functions: [], records: [], unions: [] },
      diagnostics: [],
      runtimeFences: [],
      wholeProgram: { missing: new Set(), choices: new Set() },
      // As lowering-choice.ts leaves them.
      ...(slots ? { refusedAs: [] } : {}),
      ...(crossing ? { ambientUnions: true } : {}),
    } as unknown as LowerResult;
    const seconds: boolean[][] = [];
    const kept = chooseKeepingDefaults(
      {},
      (lower) => lower({ ambientUnions: new AmbientUnions(crossing === true), tupleArms: new TupleArms(slots), closedSlots: new ClosedSlots(slots ? "generic" : "none") }),
      ({ ambientUnions, tupleArms, closedSlots, keptDefaults }: KeepingSettings) => {
        // The plain lowering met the `??`, before or beside the refusals.
        keptDefaults.found = true;
        if (keptDefaults.on) seconds.push([ambientUnions.on, tupleArms.share, closedSlots.on]);
        return result;
      },
    );
    expect(seconds).toEqual(again ? [[false, false, false]] : []);
    // The driver is told that the module loses one (LowerResult.lostDefaults).
    if (again) expect(kept).toEqual({ ...result, lostDefaults: true });
    else expect(kept).toBe(result);
  });

  // Only the lowering with the tuples alone asks isWhole.
  test.each<[string, string, number]>([
    ["a program of the slots alone does not get it", `${API}console.log(${GET});\nexport {};\n`, 0],
    ["a program of both rules does, before the slots", `${API}${TUPLES}${SHARE}console.log(f(keep), ${GET});\nexport {};\n`, 1],
    ["a program of the tuples does", `${TUPLES}${SHARE}console.log(f(keep));\nexport {};\n`, 1],
  ])("the tuples alone: %s", async (_, src, times) => {
    const entry = join(dir, "alone.ts");
    await writeFile(entry, src);
    const asked = vi.spyOn(TupleArms.prototype, "isWhole");
    try {
      await withSourceWorld(async () => {
        const load = loadProgram(entry);
        try {
          expect(lowerToIr(load.program, load.entry, [load.entry]).module).not.toBeNull();
        } finally {
          load.dispose();
        }
      });
      expect(asked).toHaveBeenCalledTimes(times);
    } finally {
      asked.mockRestore();
    }
  });
});
