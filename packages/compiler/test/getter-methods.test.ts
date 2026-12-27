/* GH #1134: a getter that returns a function supplies a member the interface
 * declares as a method (types/dual-members.ts declaredMethod). Every read of
 * the member runs the getter, a call's read included. The method is dual only
 * in a program refused without that (lowering/lowering-rounds.ts): the rows of
 * UNCHANGED hold such a literal, or one like it, and build without. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const API = "interface Api { press(): number; readonly version: number }\nconst press = (): number => 7;\n";
/** A getter that counts its runs in `n`, and answers a new function each time. */
const COUNTED = `${API}let n = 0;\nconst api: Api = { get press() { n++; const m = n; return () => m * 10; }, version: 1 };\n`;
const LITERAL = "{ get press() { return press; }, version: 1 }";
/** A function never called that holds the literal. */
const DEAD = `${API}function dead(): Api { return ${LITERAL}; }\n`;

const BUILDS: Row[] = [
  { id: "issue", src: `${API}const api: Api = ${LITERAL};\nconsole.log(api.press(), api.version);` },
  { id: "dynamic", src: `${API}const api: Api = ${LITERAL};\nconsole.log(api.press(), api.version);`, dynamic: true },
  {
    id: "each-read-runs-it",
    src: `${COUNTED}console.log(api.press(), api.press(), n);
const p = api.press; console.log(p(), p(), n);
api.press; console.log(n, api.press === api.press, n, typeof api.press, n);
const { press: q, version } = api; console.log(q(), q(), version, n);
console.log(api["press"](), (api.press)(), (0, api.press)(), api.press?.(), n);
const f = (g: () => number) => g() + g(); console.log(f(api.press), [1, 2].map(api.press), n);`,
  },
  {
    id: "asking-for-the-key-does-not",
    src: `${COUNTED}console.log("press" in api, Object.keys(api), n);\nfor (const k in api) console.log(k, n);`,
  },
  {
    id: "order-of-effects",
    src: `interface Two { m(a: number): number }
const two: Two = { get m() { console.log("get"); return (a: number) => { console.log("call", a); return a; }; } };
const arg = (): number => { console.log("arg"); return 3; };
const recv = (): Two => { console.log("recv"); return two; };
console.log(recv().m(arg()));
const bad = (): number => { console.log("bad"); throw new Error("x"); };
try { two.m(bad()); } catch { console.log("caught"); }`,
  },
  {
    id: "beside-plain-methods",
    src: `${API}const all: Api[] = [{ press() { return 1; }, version: 1 }, { press: () => 2, version: 2 }, { press, version: 3 }, ${LITERAL}];
for (const x of all) console.log(x.press(), x.version);
all[0]!.press = () => 5; console.log(all[0]!.press(), all[2]!.press === all[3]!.press);
try { all[3]!.press = () => 6; } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
console.log(all[3]!.press());`,
  },
  {
    id: "destructured-beside-plain-methods",
    src: `${COUNTED}const plain: Api = { press() { return 5; }, version: 2 };
const f = ({ press }: Api): number => press();
const g = ({ press: p = () => 0, version }: Api): number => p() + version;
for (const x of [api, plain]) { const { press: q } = x; console.log(q(), f(x), g(x), n); }`,
  },
  {
    id: "with-a-setter",
    src: `${API}let p = press;
const api: Api = { get press() { return p; }, set press(f: () => number) { console.log("set"); p = f; }, version: 1 };
console.log(api.press()); api.press = () => 8; console.log(api.press());`,
  },
  {
    id: "throws-and-undefined",
    src: `${API}const a: Api = { get press(): () => number { throw new RangeError("g"); }, version: 1 };
const b: Api = { get press() { return undefined as unknown as () => number; }, version: 1 };
try { a.press(); } catch (e) { console.log(e instanceof RangeError, (e as Error).message); }
console.log(b.press === undefined);`,
  },
  {
    id: "declared-in-other-ways",
    src: `interface Big { press(): number; version: number; z: string }
interface Sub extends Pick<Big, "press"> { own: number }
interface Gen<T> { press(): T }
interface X { a(x: number, y?: string): string } interface Y { b(...xs: number[]): number }
const s: Sub = { get press() { return () => 1; }, own: 2 };
const o: Omit<Big, "z"> = { get press() { return () => 3; }, version: 4 };
const r: Readonly<Big> = { get press() { return () => 5; }, version: 6, z: "z" };
const g: Gen<string> = { get press() { return () => "g"; } };
const xy: X & Y = { get a() { return (x: number, y?: string) => x + (y ?? "-"); }, get b() { return (...xs: number[]) => xs.length; } };
console.log(s.press(), o.press(), r.press(), g.press(), xy.a(1), xy.a(2, "q"), xy.b(), xy.b(1, 2));`,
  },
  {
    id: "where-the-literal-stands",
    src: `${API}const f = (a: Api): number => a.press();
const mk = (): Api => (${LITERAL});
const frozen: Api = Object.freeze(${LITERAL});
class K { api: Api = ${LITERAL}; }
const m = new Map<string, Api>([["a", ${LITERAL}]]);
console.log(f(${LITERAL}), mk().press(), frozen.press(), new K().api.press(), m.get("a")!.press(), (${LITERAL} as Api).press());`,
  },
  // Refused for two reasons, each lifted (GH #1133 too).
  {
    id: "beside-a-field-of-the-records-left",
    src: `${COUNTED}interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
console.log(read({ n: 1 }), read(b), read(3), api.press(), api.press(), n);`,
  },
  {
    id: "a-field-of-the-records-left-that-is-such-a-method",
    src: `${COUNTED}interface Other { press(): number; s: string }
const other: Other = { press() { return 5; }, s: "x" };
const read = (r: number | Api | Other): number => { if (typeof r === "number") return r; const p = r.press; return p() + p(); };
console.log(read(api), n, read(other), n, read(3), n, read(api), n);`,
  },
  {
    id: "a-field-of-the-records-left-inside-the-getter",
    src: `${API}interface A { n: number } interface B { n: number; s: string }
const u = [{ n: 1 }, { n: 2, s: "x" }, 3] as (number | A | B)[];
const api: Api = { get press() { const r = u[1]!; const v = typeof r === "number" ? r : r.n; return () => v; }, version: 1 };
console.log(api.press(), api.version);`,
  },
  { id: "javascript-main", entry: "main.js", src: 'import { api } from "./lib.ts";\nconsole.log(api.press());', files: { "lib.ts": `${API}export const api: Api = ${LITERAL};\n` } },
];

const REFUSED: Row[] = [
  { id: "optional-method", src: "interface A { press?(): number }\nconst a: A = { get press() { return () => 1; } };\nconsole.log(a.press?.());", refuses: /SC1090/, refusesText: /accessor satisfying the data property 'press'/ },
  { id: "generic-method", src: "interface A { press<T>(x: T): T }\nconst a: A = { get press() { return <T>(x: T): T => x; } };\nconsole.log(a.press(1));", refuses: /SC/ },
  { id: "this-in-the-getter", src: `${API}const api: Api = { get press() { const v = this.version; return () => v; }, version: 1 };\nconsole.log(api.press());`, refuses: /SC1090/, refusesText: /references to 'this' in object literal get\/set accessors/ },
  { id: "standard-library-method", src: 'const p: PromiseLike<number> = { get then() { return ((f: (x: number) => void) => { f(4); }) as PromiseLike<number>["then"]; } };\n(async () => { console.log(await p); })();', refuses: /SC1090/, refusesText: /accessor satisfying the data property 'then'/ },
  // Left out by declaredMethod alone: each builds, and answers as Node, without its condition there.
  { id: "generic-method-mapped-to-data", src: "interface A { id<T>(x: T): T; v: number }\ntype Flags = { [K in keyof A]: boolean };\nconst f: Flags = { get id() { return true; }, v: true };\nconsole.log(f.id, f.v);", refuses: /SC1090/, refusesText: /accessor satisfying the data property 'id'/ },
  { id: "standard-library-method-inherited", src: 'interface Mine extends Pick<Date, "getTime"> { n: number }\nconst a: Mine = { get getTime() { return () => 5; }, n: 1 };\nconsole.log(a.getTime(), a.n);', refuses: /SC1090/, refusesText: /accessor satisfying the data property 'getTime'/ },
  { id: "json", src: `${API}const api: Api = ${LITERAL};\nconsole.log(JSON.stringify(api));`, refuses: /SC1090/, refusesText: /JSON\.stringify of/ },
  { id: "to-json", src: "interface A { toJSON(): number; v: number }\nconst a: A = { get toJSON() { return () => 7; }, v: 1 };\nconsole.log(JSON.stringify({ a }));", refuses: /SC1090/, refusesText: /JSON\.stringify of/ },
  // The second lowering's refusal: what is left to say.
  { id: "values-of-such-a-record", src: `${API}const api: Api = ${LITERAL};\nconsole.log(Object.values(api).length);`, refuses: /^SC1090$/, refusesText: /Object\.values/ },
];

/** A module GH #1133's lift alone builds, with a getter for a method in a
 * function never called. */
const BOTH = `${API}export type { Api };
export function dead(): Api { return ${LITERAL}; }
interface A { n: number } interface B { n: number; s: string }
export const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
export const api: Api = { press() { return 7; }, version: 1 };
`;
/** What a dual method would do harm to without the module being refused: a stop
 * in JavaScript, and through a dynamic import() nothing at all (SEMANTICS.md
 * S178). */
const OLDER_LIFT_ALONE: Row[] = [
  ...Object.entries({
    values: "console.log(read(3), Object.values(api).length);",
    entries: "console.log(read(3)); for (const [k, v] of Object.entries(api)) console.log(k, typeof v);",
    spread: "const c = { ...api, z: 1 };\nconsole.log(read(3), c.press(), c.z);",
    untyped: "function f(x) { return x.press(); }\nconsole.log(read(3), f(api));",
  }).map(([id, src]): Row => ({ id: `older-lift-js-${id}`, entry: "main.js", src: `import { api, read } from "./lib.ts";\n${src}`, files: { "lib.ts": BOTH } })),
  {
    id: "older-lift-js-helper",
    src: 'import { count } from "./help.js";\nimport { api, read } from "./lib.ts";\nconsole.log(read(3), count(api));',
    files: { "lib.ts": BOTH, "help.js": '/** @param {import("./lib.ts").Api} a */\nexport function count(a) { return Object.values(a).length; }\n' },
  },
  ...Object.entries({
    value: "console.log(m.api.version);",
    keys: "console.log(typeof m.api.press, Object.keys(m.api), m.api.version);",
    call: "console.log(m.api.press());",
  }).map(([id, src]): Row => ({
    id: `older-lift-import-${id}`,
    dynamic: true,
    src: `export {};\nconst m = await import("./lib.ts");\n${src}`,
    files: { "lib.ts": BOTH.replaceAll("export function", "function").replace("export const read", "const read") + "console.log(read(3));\n" },
  })),
];

/** A record with a getter, read through a dynamic import(): it comes out empty
 * (SEMANTICS.md S178). */
const EMPTY: Row[] = [
  {
    id: "import-of-a-getter-for-a-method",
    dynamic: true,
    src: 'export {};\nconst m = await import("./lib.ts");\nconsole.log(typeof m.api.press, Object.keys(m.api).length, m.api.version);\ntry { console.log(m.api.press()); } catch (e) { console.log(e instanceof TypeError); }',
    files: { "lib.ts": `${API}export const api: Api = ${LITERAL};\n` },
    gap: { issue: "GH #1148", stdout: "undefined 0 undefined\ntrue\n" },
  },
  {
    id: "import-of-a-getter-for-data",
    dynamic: true,
    src: 'export {};\nconst m = await import("./lib.ts");\nconsole.log(m.p.v);',
    files: { "lib.ts": "export interface P { v: number }\nexport const p: P = { get v() { return 3; } };\n" },
    gap: { issue: "GH #1148", stdout: "undefined\n" },
  },
];

const JS = `/** @typedef {{ press(): number, version: number }} Api */\nconst press = () => 7;\n`;
const UNCHANGED: Row[] = [
  { id: "never-called", src: `${DEAD}console.log("a");` },
  {
    id: "never-called-beside-uses-a-getter-refuses",
    src: `${DEAD}const api: Api = { press() { return 7; }, version: 1 };
for (const k of ["version", "press"] as (keyof Api)[]) console.log(typeof api[k]);
console.log(Object.values(api).length); for (const [k, v] of Object.entries(api)) console.log(k, typeof v);`,
  },
  { id: "never-called-beside-a-class", src: `${DEAD}class K { version = 3; press = (): number => 5; }\nconst api: Api = new K(); console.log(api.press(), api.version);` },
  { id: "function-typed-property", src: `interface P { press: () => number }\nlet n = 0;\nconst p: P = { get press() { n++; return () => n; } };\nconsole.log(p.press(), p.press(), n);` },
  // Refused at the field read (GH #1133), and built with that lift alone, as
  // before the getter's: no such method is dual.
  {
    id: "never-called-beside-a-lifted-read-and-uses-a-getter-refuses",
    src: `${DEAD}interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
const api: Api = { press() { return 7; }, version: 1 };
console.log(read(b), read(3), Object.values(api).length, api.press());`,
  },
  {
    id: "never-called-beside-a-lifted-read-and-destructuring",
    src: `${DEAD}interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
const api: Api = { press() { return 7; }, version: 1 };
const { press: p, version } = api;
const f = ({ press: q }: Api): number => q();
console.log(read(b), read(3), p(), version, f(api));`,
  },
  { id: "js-never-called", entry: "main.js", src: `${JS}/** @returns {Api} */\nfunction f() { return ${LITERAL}; }\nconsole.log("a");` },
  { id: "js-reached", entry: "main.js", src: `${JS}console.log("a");\n/** @type {Api} */\nconst api = ${LITERAL};\nconsole.log(api.version);`, fence: { stdout: "a\n", text: /expected field 'press' is missing/ } },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a getter for a method (${backend})`, () => {
    for (const row of [...BUILDS, ...REFUSED, ...UNCHANGED, ...OLDER_LIFT_ALONE, ...EMPTY]) test(row.id, () => check(row, backend), 120_000);
  });
}
