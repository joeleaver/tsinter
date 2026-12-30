/* A generic interface member for which its one object literal names a
 * top-level generic function (SEMANTICS.md S173; types/forwarded-member.ts,
 * calls/forwarded-member.ts). Nothing but the level "forwarded" compiles a
 * program that calls one. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { ClosedSlotChoice } from "../src/frontend/lowering/closed-slot-choice.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { lastStep, RefusedRound } from "../src/frontend/lowering/last-step.js";
import { chooseLowering, type LowerSettings } from "../src/frontend/lowering/lowering-choice.js";
import { loadProgram } from "../src/frontend/program.js";
import { pairSignatures } from "../src/frontend/types/forwarded-member.js";
import { buildSoleLiteralIndex } from "../src/frontend/types/sole-literal.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import { check, type Row } from "./two-lane-rows.js";

const API = `interface Api { pick<T>(x: T): T; readonly version: number }
`;
const PICK = `const pick = <T,>(x: T): T => x;
`;
const GETTER = `${API}${PICK}const api: Api = { get pick() { return pick; }, version: 1 };
`;
const DATA = `${API}${PICK}const api: Api = { pick: pick, version: 1 };
`;
const SHORT = `${API}${PICK}const api: Api = { pick, version: 1 };
`;
const CALLS = `console.log(api.pick(3) + 1, api.pick("a").length);
`;

/** A result that is a mapped type over the call's own type. (A function that
 * fills a `Record` and casts it to one is refused, also when called itself.) */
const CONTROLS = `interface Kind { readonly declares: string }
type Handles<A extends Readonly<Record<string, Kind>>> = { readonly [Name in keyof A]: { readonly declares: A[Name]["declares"] } };
interface Pw { controls<Actions extends Readonly<Record<string, Kind>>>(set: string, actions: Actions): Handles<Actions>; readonly v: number }
`;
const CONTROLS_FN = `const controls = <Actions extends Readonly<Record<string, Kind>>>(set: string, actions: Actions): Handles<Actions> => {
  if (set === "") throw new TypeError("no name");
  for (const name of Object.keys(actions)) console.log(set + "/" + name);
  return actions as Handles<Actions>;
};
`;
const USES_CONTROLS = `const c = pw.controls("walk", { jump: { declares: "button" }, left: { declares: "axis" } });
const d = pw.controls("fly", { up: { declares: "axis" } });
console.log(c.jump.declares, c.left, d.up.declares, pw.v, Object.keys(c), c, d);
try { pw.controls("", { a: { declares: "b" } }); } catch (e) { console.log((e as Error).message); }
`;

const MATCH: Row[] = [
  { id: "getter", src: `${GETTER}${CALLS}export {};` },
  { id: "data", src: `${DATA}${CALLS}export {};` },
  { id: "shorthand", src: `${SHORT}${CALLS}export {};` },
  { id: "parenthesized", src: `${API}const pick = (<T,>(x: T): T => x);\nconst api: Api = { get pick() { return (pick); }, version: 1 };\n${CALLS}export {};` },
  { id: "declaration-below", src: `${API}const open = (): Api => ({ pick, version: 1 });\nconst api = open();\n${CALLS}console.log(open().pick(true));\nfunction pick<T>(x: T): T { return x; }\nexport {};` },
  { id: "function-expression", src: `${API}const pick = function pick<X>(x: X): X { return x; };\nconst api: Api = { pick, version: 1 };\n${CALLS}const a: any = api;\nconsole.log(a.pick.name, a.pick.length);\nexport {};` },
  { id: "print-dynamic", src: `${DATA}${CALLS}const a: any = api;\nconsole.log(a);\nconsole.log([a], JSON.stringify(a), Object.keys(a));\nexport {};` },
  { id: "keys", src: `${GETTER}${CALLS}console.log(Object.keys(api), "pick" in api, "other" in api);\nfor (const k in api) console.log(k);\nexport {};` },
  { id: "keys-data", src: `${SHORT}${CALLS}console.log(Object.keys(api), "pick" in api, "other" in api);\nfor (const k in api) console.log(k);\nexport {};` },
  { id: "freeze", src: `${GETTER}Object.freeze(api);\n${CALLS}console.log(Object.isFrozen(api), Object.keys(api));\nexport {};` },
  { id: "freeze-data", src: `${DATA}const same = Object.freeze(api);\n${CALLS}console.log(Object.isFrozen(api), same.pick("s"));\nexport {};` },
  { id: "spread", src: `${DATA}${CALLS}const more = { ...api, extra: 2 };\nconsole.log(more.pick(5), more.extra, Object.keys(more));\nexport {};` },
  { id: "dynamic-read", src: `${DATA}${CALLS}const a: any = api;\nconsole.log(a.pick.name, a.pick.length, typeof a.pick, a.pick === a.pick, a.other);\nexport {};` },
  { id: "order", src: `${GETTER}const at = (n: number): Api => { console.log("receiver", n); return api; };
const arg = (n: number): number => { console.log("argument", n); return n; };
console.log(at(1).pick(arg(2)), at(3).pick(at(4).pick(arg(5))));
try { at(6).pick(((): number => { throw new Error("no"); })()); } catch (e) { console.log((e as Error).message); }
export {};` },
  { id: "same-object", src: `${GETTER}interface Pos { x: number; tag?: string }
const home: Pos = { x: 1 };
const got = api.pick(home);
got.x = 9;
const list = [1, 2];
api.pick(list).push(3);
const f = (n: number): number => n * 2;
console.log(got === home, home, list, api.pick(f) === f, api.pick({ a: 1, b: [2] }), api.pick<number | null>(null), api.pick<unknown>(4));
export {};` },
  { id: "record-result", src: `${CONTROLS}${CONTROLS_FN}const pw: Pw = { get controls() { return controls; }, v: 1 };\n${USES_CONTROLS}export {};` },
  { id: "record-result-data", src: `${CONTROLS}${CONTROLS_FN}const pw: Pw = { controls: controls, v: 1 };\n${USES_CONTROLS}export {};` },
  { id: "record-result-shorthand", src: `${CONTROLS}${CONTROLS_FN}const pw: Pw = { controls, v: 1 };\n${USES_CONTROLS}export {};` },
  { id: "record-result-imported", src: `import { controls } from "./controls.ts";
import type { Pw } from "./types.ts";
const pw: Pw = { get controls() { return controls; }, v: 1 };
${USES_CONTROLS}`, files: { "types.ts": CONTROLS.replace(/^(?=interface|type)/gm, "export "), "controls.ts": `import type { Handles, Kind } from "./types.ts";\nexport ${CONTROLS_FN}` } },
  { id: "two-parameters", src: `interface Api { pair<A, B>(a: A, b: B): { a: A; b: B }; twice<T>(x: T, n?: number): T[] }
function pair<X, Y>(a: X, b: Y): { a: X; b: Y } { return { a, b }; }
const twice = <T,>(x: T, n?: number): T[] => { const out: T[] = []; for (let i = 0; i < (n ?? 2); i++) out.push(x); return out; };
const api: Api = { pair, get twice() { return twice; } };
console.log(api.pair(1, "x"), api.pair("y", true).b, api.twice("t"), api.twice(4, 3), api.twice(1, undefined));
export {};` },
  { id: "inferred-result", src: `interface Api { wrap<T>(v: T): { v: T } }
const wrap = <T,>(v: T) => ({ v });
const api: Api = { wrap };
console.log(api.wrap(1).v + 1, api.wrap("s"));
export {};` },
  { id: "generic-caller", src: `${GETTER}const via = <T,>(x: T): T[] => [api.pick(x)];\nconsole.log(via(1), via("s"));\nexport {};` },
  { id: "direct-too", src: `${GETTER}${CALLS}console.log(pick(4), pick("b"));\nexport {};` },
  { id: "two-members", src: `interface One { pick<T>(x: T): T }\ninterface Two { pick<T>(x: T): T; n: number }\n${PICK}const one: One = { pick };\nconst two: Two = { get pick() { return pick; }, n: 1 };\nconsole.log(one.pick(1), two.pick("s"), one.pick([2]), two.pick(3));\nexport {};` },
  { id: "optional-chain", src: `${GETTER}const maybe = (on: boolean): Api | undefined => (on ? api : undefined);\nconsole.log(maybe(true)?.pick(1), maybe(false)?.pick(1));\nexport {};` },
  { id: "await", src: `${GETTER}const wait = async (n: number): Promise<number> => n;\nconst run = async (): Promise<number> => api.pick(await wait(3)) + 1;\nvoid run().then((n) => console.log(n));\nexport {};` },
  { id: "imported", src: `import { pick as chosen } from "./index.ts";\n${API}const open = (): Api => ({ get pick() { return chosen; }, version: 1 });\nconst api = open();\n${CALLS}export {};`, files: { "index.ts": `export { pick } from "./pick.ts";\n`, "pick.ts": `export const pick = <T,>(x: T): T => x;\n` } },
  { id: "beside-other-forms", src: `function f(n: string): { a: string };
function f(n: string, m: string): { b: string };
function f(n: string, m?: string): { a: string } | { b: string } { return m !== undefined ? { b: n + m } : { a: n }; }
interface All { get(n: string): { a: string }; get(n: string, m: string): { b: string }; pick<T>(x: T): T; keep<T>(x: T): T }
${PICK}const all: All = { get get() { return f; }, get pick() { return pick; }, keep(x) { return x; } };
console.log(all.get("a").a, all.get("a", "b").b, all.pick(1), all.keep("k"), all.pick(all.get("c")).a);
export {};` },
  { id: "swapped-names", src: `interface Api { pair<A, B>(a: A, b: B): { a: A; b: B } }
const pair = <B, A>(a: B, b: A): { a: B; b: A } => ({ a, b });
const api: Api = { pair };
console.log(api.pair(1, "x").a + 1, api.pair("y", true).a.length);
export {};` },
  { id: "swapped-places", src: `interface Api { pair<A, B>(a: A, b: B): { a: A; b: B } }
const pair = <A, B>(a: B, b: A): { a: B; b: A } => ({ a, b });
const api: Api = { pair };
console.log(api.pair(1, "x").a + 1, api.pair("y", true).a.length);
export {};` },
  { id: "void-result", src: `interface Api { put<T>(x: T): void }
const seen: string[] = [];
const put = <T,>(x: T): void => { seen.push(typeof x); };
const api: Api = { get put() { return put; } };
api.put(1); api.put("s"); api.put({ a: 1 });
console.log(seen);
export {};` },
  { id: "throws-in-order", src: `interface Api { pick<T>(x: T): T; readonly version: number }
function pick<T>(x: T): T { if (typeof x === "string") throw new Error("pick " + x); return x; }
const api: Api = { get pick() { return pick; }, version: 1 };
const none = (): Api => { throw new Error("receiver"); };
const arg = (s: string): string => { console.log("argument", s); return s; };
try { none().pick(arg("a")); } catch (e) { console.log((e as Error).message); }
try { api.pick(arg("b")); } catch (e) { console.log((e as Error).message); }
export {};` },
  // GH #1168: the call that writes `{}` has an instance of its own here too (exprs/empty-keys-loop.ts).
  { id: "empty-argument-frozen-getter", src: `interface Lib { define<F extends { [k: string]: string }>(name: string, fields: F): string; readonly v: number }
function define<F extends { [k: string]: string }>(name: string, fields: F): string {
  let n = 0;
  for (const k of Object.keys(fields)) if (fields[k] !== undefined) n++;
  return name + n + "/" + Object.keys(fields).length;
}
const lib: Lib = Object.freeze({ get define() { return define; }, v: 1 });
console.log(lib.define("one", { a: "x" }), lib.define("none", {}), Object.isFrozen(lib));
export {};` },
  { id: "no-receiver", src: `${GETTER}const list: Api[] = [api];
const at = (i: number): Api => list[i]!;
for (const i of [0, 1]) try { console.log(at(i).pick(i)); } catch (e) { console.log((e as Error).name); }
export {};` },
  { id: "before-its-state", src: `interface Api { note<T>(x: T): T }
const api: Api = { get note() { return note; } };
try { api.note(1); } catch (e) { console.log((e as Error).name); }
const seen: number[] = [];
function note<T>(x: T): T { seen.push(1); return x; }
console.log(api.note("a"), seen);
export {};` },
  // The type arguments a call writes: `null` and `undefined` are not to be seen in its other types.
  { id: "written-type-null", src: `interface Api { box<T>(x: T | null): { v: T } }
function box<V>(x: V | null): { v: V } { const list: V[] = [x as V]; return { v: list[0]! }; }
const api: Api = { box };
console.log(api.box<number | null>(null), api.box<string | null>("s").v, api.box<number>(1).v + 1);
export {};` },
  { id: "written-type-optional", src: `interface Api { opt<T>(x?: T): T[] }
function opt<T>(x?: T): T[] { const o: T[] = []; o.push(x as T); return o; }
const api: Api = { opt };
console.log(api.opt<number | undefined>(undefined), api.opt<number | undefined>(3), api.opt<string | undefined>());
export {};` },
  { id: "written-type-direct-too", src: `interface Api { box<T>(x: T | null): { v: T } }
function box<T>(x: T | null): { v: T } { const list: T[] = [x as T]; return { v: list[0]! }; }
const api: Api = { box };
console.log(api.box<number | null>(1), box<number | null>(null));
export {};` },
  { id: "written-type-default", src: `interface Api { box<T, N = string>(x: T | null, n?: N): { v: T; n: N[] }; tag<T, Tag = string>(x: T | null): { v: T } }
function box<V, W = number>(x: V | null, n?: W): { v: V; n: W[] } { const list: V[] = [x as V]; return { v: list[0]!, n: n === undefined ? [] : [n] }; }
function tag<V, W = number>(x: V | null): { v: V } { const none: W[] = []; const list: V[] = [x as V]; return { v: list[none.length]! }; }
const api: Api = { box, get tag() { return tag; } };
console.log(api.box<number | null>(null, "n"), api.box<string | null>(null), api.box<number | null, boolean>(2, true), api.tag<number | null>(null));
export {};` },
  { id: "written-type-other-signature", src: `interface Api { pair<A, B>(a: A | null, b: B): { a: A; b: B }; wrap<T>(v: T | null): { v: T } }
const pair = <A, B>(a: B | null, b: A): { a: B; b: A } => { const list: B[] = [a as B]; return { a: list[0]!, b }; };
const wrap = <T,>(v: T | null) => { const list: T[] = [v as T]; return { v: list[0]! }; };
const api: Api = { pair, wrap };
console.log(api.pair<string, number>("y", 1).b + 1, api.pair<number, string>(1, "x"), api.wrap<string>("s").v.length);
export {};` },
  { id: "one-name-two-functions", src: `${API}interface Other { pick<T>(x: T): T; readonly n: number }
function pick<T>(x: T): T { return x; }
const other = function pick<T>(x: T): T { console.log("other"); return x; };
const api: Api = { pick, version: 1 };
const b: Other = { get pick() { return other; }, n: 2 };
console.log(b.pick(3), api.pick(2), b.pick("s"), api.pick("t"));
export {};` },
];

const STOPS: Row[] = [
  { id: "from-dynamic", src: `${DATA}const d: any = api;
console.log(api.pick(1));
try { d.pick(1); } catch { console.log("caught"); }
export {};`, fence: { text: /'pick', a generic member of an interface, called from dynamic code/, stdout: "1\n" } },
  // Else the call would not see what is stored.
  { id: "stored-from-dynamic", src: `${DATA}const d: any = api;
console.log(api.pick(1));
d.pick = (x: any) => 5;
console.log(api.pick(1));
export {};`, fence: { text: /./, stdout: "1\n" } },
  { id: "from-another-object", src: `${DATA}const o = { version: 2, pick: (x: number): number => 5 };
console.log(api.pick(1));
console.log((o as unknown as Api).pick(1));
export {};` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`forwarded interface members (${backend})`, () => {
    for (const row of [...MATCH, ...STOPS]) test.concurrent(row.id, () => check(row, backend), 120_000);
  });
}

/** Compiles `src`: is it built, what does the lowering at the level
 * "forwarded" refuse, if one is made, and the module's bytes. `without`: that
 * level is left out. `dir`: where the program is, which its bytes may name. */
async function levels(src: string, files: Record<string, string> = {}, without = false, dir = ""): Promise<{ ok: boolean; says: string; tried: string[]; offered: string[]; bytes: Buffer | null }> {
  dir ||= await mkdtemp(join(tmpdir(), "tsinter-forwarded-"));
  const whole = vi.spyOn(ClosedSlotChoice.prototype, "isWhole");
  const real = ClosedSlotChoice.levels.bind(ClosedSlotChoice);
  const offered: string[] = [];
  const spy = vi.spyOn(ClosedSlotChoice, "levels").mockImplementation((...of) => {
    const all = real(...of);
    offered.push(...all.map((c) => c.level));
    return without ? all.filter((c) => c.level !== "forwarded") : all;
  });
  try {
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
    await writeFile(join(dir, "main.ts"), `${src}\nexport {};\n`);
    const res = await compile(join(dir, "main.ts"), { backend: "wasm", outPath: join(dir, "main.wasm"), outDir: dir });
    const tried = whole.mock.contexts.map((c) => (c as ClosedSlotChoice).level as string);
    const at = tried.lastIndexOf("forwarded");
    const result = at < 0 ? null : (whole.mock.calls[at]![0] as LowerResult);
    return { ok: res.ok, says: result === null ? "not tried" : result.diagnostics.map((d) => d.message).join("\n"), tried, offered, bytes: res.ok ? await readFile(res.binaryPath!) : null };
  } finally {
    spy.mockRestore();
    whole.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
}

/** Refused, by the lowering that would else build the program, or before it:
 * null where the member has no slot at all. */
describe("refused", () => {
  const field = (own: string): Record<string, string> => ({ "f.ts": `interface Field { ${own} }\nexport const make = <T,>(x: T): Field => ({ a: 1, b: "s" }) as unknown as Field;\nexport const all = <T extends Record<string, string>>(x: T): { [K in keyof T]: Field } => x as unknown as { [K in keyof T]: Field };\n` });
  test.each<[string, string, RegExp | null, Record<string, string>?]>([
    // The two signatures say other types.
    ["another-type-of-the-name", `import { make } from "./f.ts";\ninterface Field { a: number }\ninterface Api { make<T>(x: T): Field }\nconst api: Api = { make };\nconsole.log(api.make(1).a);`, /whose result is a/, field("a: number; b: string")],
    ["another-type-in-a-mapped-one", `import { all } from "./f.ts";\ninterface Field { a: number }\ninterface Api { all<T extends Record<string, string>>(x: T): { [K in keyof T]: Field } }\nconst api: Api = { get all() { return all; } };\nconsole.log(api.all({ k: "v" }).k.a);`, /whose result is a/, field("a: number; b: string")],
    ["written-null-in-another-signature", `interface Api { put<T>(v: T | null): void }\nconst put = <T,>(v: T | null) => { const list: T[] = [v as T]; console.log(list); };\nconst api: Api = { put };\napi.put<number | null>(null);`, /'T \| null' cannot be compiled/],
    ["parameter-type", `interface Api { of<T>(x: T, o: { a: number; b: number }): T }\nconst of = <T,>(x: T, o: { a: number }): T => (o.a > 0 ? x : x);\nconst api: Api = { of };\nconsole.log(api.of(1, { a: 1, b: 2 }));`, /whose parameter 2 has another compiled type/],
    ["constraint", `interface Api { of<T extends { a: number }>(x: T): T }\nconst of = <T extends { a: number; b?: string }>(x: T): T => x;\nconst api: Api = { of };\nconsole.log(api.of({ a: 1 }).a);`, /with the same constraints/],
    ["number-of-type-parameters", `interface Api { of<T>(x: T, y: T): T }\nconst of = <T, U>(x: T, y: T | U): T => x;\nconst api: Api = { of };\nconsole.log(api.of(1, 2));`, /in the same order/],
    ["type-only-in-the-body", `interface Api { of<T>(x: T): number }\nconst of = <T,>(x: unknown): number => (x === undefined ? 0 : 1);\nconst api: Api = { of };\nconsole.log(api.of(1));`, /types that are not known/],
    ["keyof", `interface Api { of<T, K extends keyof T>(v: T, k: K): T[K] }\nconst of = <T, K extends keyof T>(v: T, k: K): T[K] => v[k];\nconst api: Api = { of };\nconsole.log(api.of({ a: 1 }, "a"));`, /'keyof'/],
    ["void-type", `${GETTER}const nothing = (): void => {};\napi.pick(nothing());`, /type without a value|not known/],
    ["copied-argument", `interface Pos { x: number; tag?: string }\ninterface Api { put<T>(k: T, p: Pos): number }\nconst put = <T,>(k: T, p: Pos): number => { p.tag = "t"; return p.x; };\nconst api: Api = { put };\nconst from: { x: number } = { x: 1 };\nconsole.log(api.put("k", from), from);`, /it would be a copy/],
    ["read-on-in-a-chain", `interface Api { list<T>(x: T): T[] }\nfunction list<T>(x: T): T[] { return [x]; }\nconst api: Api = { list };\nconst g = (on: boolean): Api | undefined => (on ? api : undefined);\nconsole.log(g(true)?.list("s").length);`, /whose result, a '.*', is read as a/],
    ["spread-argument", `interface Api { two<T>(a: T, b: T): T }\nconst two = <T,>(a: T, b: T): T => b;\nconst api: Api = { two };\nconst xs: [number, number] = [1, 2];\nconsole.log(api.two(...xs));`, /spread argument/],
    // The function may not be there yet, or be told apart.
    ["const-below", `${API}const api: Api = { get pick() { return pick; }, version: 1 };\n${PICK}${CALLS}`, /may not be initialized yet/],
    ["const-in-a-function", `${API}${PICK}const open = (): Api => ({ pick, version: 1 });\nconsole.log(open().pick(1));`, /may not be initialized yet/],
    ["const-in-a-cycle", `import { open } from "./f.ts";\nexport interface Api { pick<T>(x: T): T }\nexport const pick = <T,>(x: T): T => x;\nconsole.log(open().pick(1));`, /may not be initialized yet/, { "f.ts": `import { pick, type Api } from "./main.ts";\nexport const open = (): Api => ({ get pick() { return pick; } });\n` }],
    ["identity", `${DATA}const f: (x: number) => number = pick;\nconsole.log(api.pick(1), f(2));`, /a generic function as a value/],
    ["identity-in-any", `${DATA}${CALLS}const [a, q]: any[] = [api, pick];\nconsole.log(a.pick === q);`, /^not tried$/],
    ["identity-in-an-any-variable", `${DATA}${CALLS}const a: any = api;\nconst q: any = pick;\nconsole.log(a.pick === q);`, /^not tried$/],
    // Another object as the interface: the call would not see what it holds.
    ["cast-literal", `${DATA}${CALLS}const e = { version: 2 } as Api;\ntry { e.pick(1); } catch { console.log("none"); }`, /./],
    ["from-a-dynamic-object", `${DATA}${CALLS}const d: any = { version: 2, pick: (x: any) => 5 };\nconsole.log((d as Api).pick(1));`, /./],
    ["class", `${DATA}${CALLS}class C implements Api { version = 2; pick<T>(x: T): T { return x; } }\nconst c: Api = new C();\nconsole.log(c.pick(2));`, /./],
    ["assigned", `${DATA}${CALLS}Object.assign(api, { pick: (x: number): number => 5 });\nconsole.log(api.pick(1));`, /./],
    // The member other than called by its name.
    ["read-as-a-value", `${DATA}const p = api.pick;\nconsole.log(p(1));`, /^not tried$/],
    ["destructured", `${DATA}const { pick: p } = api;\nconsole.log(p(1));`, /^not tried$/],
    ["element-access", `${DATA}console.log(api["pick"](1));`, /^not tried$/],
    // Dynamic code would read another `name` or `length` than Node's (S020).
    ["another-name", `interface Api { of<T>(x: T): T }\n${PICK}const api: Api = { of: pick };\nconsole.log(api.of(1));`, /'name' or 'length'/],
    ["another-name-of-its-own", `${API}const pick = function named<T>(x: T): T { return x; };\nconst api: Api = { pick, version: 1 };\n${CALLS}`, /'name' or 'length'/],
    ["default-for-a-parameter", `interface Api { of<T>(x: T, n?: number): T }\nconst of = <T,>(x: T, n = 2): T => x;\nconst api: Api = { of };\nconsole.log(api.of(1));`, /'name' or 'length'/],
    ["more-arguments", `interface Api { of<T>(x: T, more: number): T }\nconst of = <T,>(x: T): T => x;\nconst api: Api = { of };\nconsole.log(api.of("a", 1));`, /more arguments than the function takes/],
    ["optional-call", `${GETTER}console.log(api.pick?.(1));`, /other than as 'object.member/],
    // Literals that are none of the interface, for the member's field.
    ["another-literal-pick", `${DATA}${CALLS}const other = <T,>(x: T): T => 5 as unknown as T;\nconst p: Pick<Api, "pick"> = { pick: other };\nconsole.log(p.pick(1));`, /./],
    ["another-literal-extends", `${DATA}${CALLS}interface More extends Api { more: number }\nconst other = <T,>(x: T): T => 5 as unknown as T;\nconst m: More = { pick: other, version: 2, more: 3 };\nconsole.log(m.pick(1));`, null],
    ["literal-in-generic-code", `interface Api { pick<T>(x: T): T }\nfunction pick<T>(x: T): T { return x; }\nfunction make<U>(u: U): Api { console.log(typeof u); return { pick }; }\nconsole.log(make(1).pick(1));`, null],
    ["another-function-stored", `interface Api { pick<T>(x: T): T }\n${PICK}const other = <T,>(x: T): T => x;\nconst api: Api = { pick };\napi.pick = other;\nconsole.log(api.pick(1));`, /./],
    // What Node prints of a function in a record is not known (an older limit).
    ["printed", `${GETTER}${CALLS}console.log(api);`, /no inspect lowering/],
    ["to-json", `${DATA}${CALLS}console.log(JSON.stringify(api));`, /JSON.stringify/],
    ["getter-to-dynamic", `${GETTER}${CALLS}const a: any = api;\nconsole.log(a.version);`, /can cross the boundary/],
    ["spread-getter", `${GETTER}${CALLS}console.log({ ...api, extra: 2 }.extra);`, /get\/set accessor/],
    // No such member.
    ["async", `interface Api { of<T>(x: T): Promise<T> }\nconst of = async <T,>(x: T): Promise<T> => x;\nconst api: Api = { of };\nvoid api.of(1);`, null],
    ["rest", `interface Api { of<T>(...xs: T[]): number }\nconst of = <T,>(...xs: T[]): number => xs.length;\nconst api: Api = { of };\nconsole.log(api.of(1, 2));`, null],
    ["this", `interface Api { of<T>(x: T): T; n: number }\nfunction of<T>(this: Api, x: T): T { console.log(this.n); return x; }\nconst api: Api = { of, n: 1 };\nconsole.log(api.of(1));`, null],
    ["arguments", `interface Api { of<T>(x: T, y?: T): number }\nfunction of<T>(x: T, y?: T): number { return arguments.length; }\nconst api: Api = { of };\nconsole.log(api.of(1));`, null],
    ["let", `${API}let pick = <T,>(x: T): T => x;\npick = <T,>(x: T): T => x;\nconst api: Api = { get pick() { return pick; }, version: 1 };\n${CALLS}`, null],
    ["local-function", `${API}const open = (): Api => { const pick = <T,>(x: T): T => x; return { pick, version: 1 }; };\nconsole.log(open().pick(1));`, null],
    ["second-literal", `${GETTER}const more: Api = { pick, version: 2 };\n${CALLS}console.log(more.version);`, null],
    ["busy-getter", `${API}${PICK}let n = 0;\nconst api: Api = { get pick() { n++; return pick; }, version: 1 };\n${CALLS}console.log(n);`, null],
    ["optional-member", `interface Api { pick?<T>(x: T): T }\n${PICK}const api: Api = { pick };\nconsole.log(api.pick!(1));`, null],
  ])("%s", async (_, src, says, files) => {
    const got = await levels(src, files);
    expect(got.ok, got.says).toBe(false);
    if (says === null) expect(got.offered).not.toContain("forwarded");
    else expect(got.says).toMatch(says);
  });
});

/** The level comes last, so a program that builds without it keeps its code:
 * one row for each way to build. */
describe("the bytes of a program that builds without the level", () => {
  const LAZY = `interface Lazy { lazy<T>(x: T): T; readonly on: boolean }\nconst given = <T,>(x: T): T => x;\nconst lazy: Lazy = { lazy: given, on: true };\nconsole.log(lazy.on, given(1));\n`;
  const OVER = `function f(n: string): { a: string };
function f(n: string, m: string): { b: string };
function f(n: string, m?: string): { a: string } | { b: string } { return m !== undefined ? { b: n + m } : { a: n }; }
interface Over { get(n: string): { a: string }; get(n: string, m: string): { b: string } }
const over: Over = { get get() { return f; } };
console.log(over.get("a").a);
`;
  const TUPLE = `const other: number[] = [3];\nconst share = (t: [number, number] | undefined): number[] => { const r: number[] = t ?? other; r[0] = 5; return r; };\nconsole.log(share([2, 1]), share(undefined));\n`;
  test.each<[string, string, string[]]>([
    ["plain", LAZY, []],
    // A round builds it, and the levels are asked for after the last one only.
    ["shared tuples", `${LAZY}${TUPLE}`, []],
    ["generic", `${LAZY}interface Get { get<T extends string>(k: T): { n: number } }\nconst get: Get = { get(k: string) { return { n: k.length }; } };\nconsole.log(get.get("ab").n);`, ["generic", "forwarded"]],
    ["member", `${LAZY}${OVER}`, ["generic", "member", "forwarded"]],
    ["kept", `${LAZY}interface Echo { of<T>(v: T): T }\nconst echo: Echo = { of(v) { return v; } };\nconsole.log(echo.of(1));`, ["generic", "kept", "forwarded"]],
  ])("%s", async (_, src, offered) => {
    const dir = join(tmpdir(), `tsinter-forwarded-bytes-${process.pid}`);
    const compiled = async (without: boolean): ReturnType<typeof levels> => {
      await mkdir(dir);
      return levels(src, {}, without, dir);
    };
    const [got, before] = [await compiled(false), await compiled(true)];
    expect(got.ok && before.ok, got.says).toBe(true);
    expect(got.offered).toEqual(offered);
    expect(got.tried).not.toContain("forwarded");
    expect(got.bytes!.equals(before.bytes!)).toBe(true);
  });
  test("the other lowerings come first, though the level says it is needed", () => {
    const refused = { module: null, diagnostics: [] } as unknown as LowerResult;
    const choice = (level: string): ClosedSlotChoice => ({ level, needed: level === "forwarded", loss: null, note: () => {}, mayBuild: () => true, isWhole: () => false, hint: () => null }) as unknown as ClosedSlotChoice;
    const tried: string[] = [];
    const lower = ({ tupleArms, closedSlots }: LowerSettings): LowerResult => {
      tried.push(`${closedSlots.level}${tupleArms.share ? ", shared" : ""}`);
      tupleArms.found = true;
      return refused;
    };
    const round = new RefusedRound();
    expect(chooseLowering({}, () => false, lower, round)).toBe(refused);
    expect(lastStep({}, round, lower, () => [choice("generic"), choice("forwarded")])).toEqual({ built: null, hint: null, lost: false, refusal: null, later: null });
    expect(tried).toEqual(["none", "none, shared", "generic, shared", "forwarded, shared"]);
  });
  test("a program that needs it", async () => {
    const got = await levels(`${GETTER}${CALLS}`);
    expect([got.ok, got.tried.at(-1)]).toEqual([true, "forwarded"]);
    expect((await levels(`${GETTER}${CALLS}`, {}, true)).ok).toBe(false);
  });
});

/** The comparison of the two signatures as they are written. A "same" is
 * taken on trust, so it has to be right; a "differ" is looked into. */
describe("the written signatures", () => {
  const FIELD = "interface Field { a: number }\n";
  test.each<[string, string, string, "same" | "differ" | null, string?]>([
    ["equal", "<T>(x: T): T", "<T,>(x: T): T", "same"],
    ["renamed", "<T, U>(x: T, y: U): [T, U]", "<A, B>(p: A, q: B): [A, B]", "same"],
    ["names swapped, places not", "<A, B>(x: A, y: B): [A, B]", "<B, A>(x: B, y: A): [B, A]", "same"],
    ["places swapped", "<A, B>(x: A, y: B): [A, B]", "<A, B>(x: B, y: A): [B, A]", "differ"],
    ["one place swapped", "<A, B>(x: A, y: B): [A, B]", "<A, B>(x: A, y: B): [A, A]", "differ"],
    ["mapped", "<T extends Record<string, number>>(x: T): { readonly [K in keyof T]: string }", "<U extends Record<string, number>>(x: U): { readonly [N in keyof U]: string }", "same"],
    ["mapped, another value", "<T extends Record<string, number>>(x: T): { [K in keyof T]: string }", "<T extends Record<string, number>>(x: T): { [K in keyof T]: number }", "differ"],
    ["mapped, not readonly", "<T extends object>(x: T): { readonly [K in keyof T]: string }", "<T extends object>(x: T): { [K in keyof T]: string }", "differ"],
    ["mapped, optional", "<T extends object>(x: T): { [K in keyof T]?: string }", "<T extends object>(x: T): { [K in keyof T]: string }", "differ"],
    ["mapped, optional taken away", "<T extends object>(x: T): { [K in keyof T]?: string }", "<T extends object>(x: T): { [K in keyof T]-?: string }", "differ"],
    ["mapped, inner names swapped", "<T>(x: T): { [A in keyof T]: { [B in keyof T]: A } }", "<T>(x: T): { [B in keyof T]: { [A in keyof T]: A } }", "differ"],
    ["optional field", "<T>(x: T): { v: T; n?: number }", "<T>(x: T): { v: T; n: number }", "differ"],
    ["optional parameter", "<T>(x: T, n?: number): T", "<T>(x: T, n: number): T", "differ"],
    ["a default for an optional parameter", "<T>(x: T, n?: number): T", "<T>(x: T, n: number = 1): T", "same"],
    ["a field's name", "<T>(x: T): { v: T }", "<T>(x: T): { w: T }", "differ"],
    ["keyof", "<T>(x: T): keyof T", "<T>(x: T): T", "differ"],
    ["keyof and readonly", "<T>(x: T): keyof T[]", "<T>(x: T): readonly T[]", "differ"],
    ["readonly field", "<T>(x: T): { readonly v: T }", "<T>(x: T): { v: T }", "differ"],
    ["mapped, readonly added and taken away", "<T extends object>(x: T): { +readonly [K in keyof T]: T }", "<T extends object>(x: T): { -readonly [K in keyof T]: T }", "differ"],
    ["readonly array", "<T>(x: T): readonly T[]", "<T>(x: T): T[]", "differ"],
    ["literal", "<T>(x: T): 1 | \"a\"", "<T>(x: T): 2 | \"a\"", "differ"],
    ["negative literal", "<T>(x: T): 1", "<T>(x: T): -1", "differ"],
    ["function type", "<T>(x: T, f: (v: T) => string): T", "<U>(x: U, f: (v: U) => string): U", "same"],
    ["one type, declared once", "<T>(x: T): Shared", "<T>(x: T): Shared", "same"],
    ["another type of the name", "<T>(x: T): Field", "<T>(x: T): Field", "differ", `${FIELD.replace("}", "; b?: string }")}`],
    ["another type of the name, mapped", "<T extends object>(x: T): { [K in keyof T]: Field }", "<T extends object>(x: T): { [K in keyof T]: Field }", "differ", FIELD],
    ["a type parameter for a type", "<Field>(x: Field): Field", "<T>(x: T): Field", "differ", FIELD],
    ["typeof", "<T>(x: T): typeof limit", "<T>(x: T): typeof limit", "differ"],
    ["no result written", "<T>(x: T): T", "<T>(x: T)", "differ"],
    ["constraint", "<T extends string>(x: T): T", "<T extends number>(x: T): T", null],
    ["constraint of another type of the name", "<T extends Field>(x: T): T", "<T extends Field>(x: T): T", null, FIELD],
    ["constraint that the interface lacks", "<T>(x: T): T", "<T extends string>(x: T): T", null],
    ["constraint that the function lacks", "<T extends string>(x: T): T", "<T>(x: T): T", "same"],
    ["constraints crossed", "<A extends string, B extends number>(x: A, y: B): A", "<B extends number, A extends string>(x: A, y: B): A", null],
    ["defaults", "<T = string>(x: T): T", "<T = number>(x: T): T", "same"],
    ["number of type parameters", "<T>(x: T): T", "<T, U>(x: T, y?: U): T", null],
  ])("%s", async (_, asked, given, want, own = "") => {
    const dir = await mkdtemp(join(tmpdir(), "tsinter-forwarded-"));
    try {
      await writeFile(join(dir, "shared.ts"), "export interface Shared { s: number }\nexport const limit = 5;\n");
      await writeFile(join(dir, "f.ts"), `import { limit, type Shared } from "./shared.ts";\n${own}export const f = ${given} => { throw new Error(); };\n`);
      await writeFile(join(dir, "main.ts"), `import { limit, type Shared } from "./shared.ts";\nimport { f } from "./f.ts";\n${FIELD}interface Api { m${asked} }\nconst api = { m: f } as Api;\n`);
      await withSourceWorld(async () => {
        const load = loadProgram(join(dir, "main.ts"));
        try {
          const checker = load.program.getTypeChecker();
          const files = load.program.getSourceFiles().filter((sf) => !sf.isDeclarationFile);
          const index = buildSoleLiteralIndex(checker, { isStdlibFile: (sf) => load.program.isSourceFileDefaultLibrary(sf), dynamic: false }, files, "forwarded");
          const [[d, member]] = [...index.own.members] as [[ts.Node, { form: string; fn: ts.Node }]];
          expect(member.form).toBe("forwarded");
          expect(pairSignatures(checker, d as ts.SignatureDeclaration, member.fn as ts.ArrowFunction)).toBe(want);
        } finally {
          load.dispose();
        }
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
