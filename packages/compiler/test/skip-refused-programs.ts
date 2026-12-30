/* The programs of the wasm-skip-refused tests: a module constant that no lowering
 * without closed slots compiles (OVER), beside what makes the lowerings after
 * the first matter. The pieces are put together by name; the files a program
 * needs are found by the types it uses. */

const TYPES = `interface One { readonly blueprint: string }\ninterface Row { readonly comp: string; readonly row: string }\n`;
const F = `function f(name: string): One;
function f(comp: string, row: string): Row;
function f(name: string, row?: string): One | Row { return row !== undefined ? { comp: name, row } : { blueprint: name }; }
`;
/** Refused for good at `over`; builds with a closed slot. */
const OVER = `${TYPES}${F}interface Over { get(name: string): One; get(comp: string, row: string): Row; readonly v: number }
export const over: Over = { get get() { return f; }, v: 1 };
console.log(over.get("a").blueprint, over.get("a", "b").row);
`;
/** No slot for `over` then: two literals implement the interface. */
const TWO = `const over2: Over = { get get() { return f; }, v: 2 };\nconsole.log(over2.get("z").blueprint);\n`;
/** Two types that must be one shape (S179). */
const family = (n = ""): { decl: string; push: string; use: string } => ({
  decl: `interface W${n} { w${n}: number }\ninterface S${n} { w${n}: number; s${n}?: string }\nconst a${n}: W${n} = { w${n}: 1 };\nconst list${n}: S${n}[] = [];\n`,
  push: `list${n}.push(a${n});\n`,
  use: `a${n}.w${n} = 5;\nconsole.log(list${n}[0] === a${n}, list${n}[0]);\n`,
});
const whole = ({ decl, push, use }: ReturnType<typeof family>): string => decl + push + use;
const FAMILY = whole(family());
/** Compiles only with GH #1133's lift. */
const READ = `interface A { n: number }
interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
console.log(read(b), read(3));
`;
/** Compiles only with GH #1134's lift. */
const GETTER = `interface Btn { press(): number }\nconst seven = (): number => 7;\nconst btn: Btn = { get press() { return seven; } };\nconsole.log(btn.press());\n`;
/** Compiles only with a new form, GH #1104's. */
const IN = `interface Na { n: number }\ninterface Sb { s: string }\nconst has = (r: number | Na | Sb): boolean => typeof r === "object" && "s" in r;\nconsole.log(has({ s: "x" }), has({ n: 1 }), has(4));\n`;
/** Compiles only with a link to the file (GH #1107). */
const LINK = `import { k } from "@x/m";\nconsole.log(k);\n`;
const PT = `declare module "@x/pt" { export interface Pt { x: number; y: number } }\n`;
/** Compiles only with the types of the block. */
const ADD = `const add = (p: Pt, q: Pt): Pt => ({ x: p.x + q.x, y: p.y + q.y });\nconst s = add({ x: 1, y: 2 }, { x: 3, y: 4 });\nconsole.log(s.x, s.y);\n`;
/** Compiles only with a shared tuple. */
const TUPLE = `type Pair = [number, number];
const pair: Pair = [1, 2];
const other: number[] = [9, 8];
const pick = (t: Pair | undefined): number[] => { const r: number[] = t ?? other; r[0] = r[0]! + 10; return r; };
console.log(pick(pair), pick(undefined), pair, other);
`;
/** The family's pair stands in the statement that the tuple refuses. */
const HIDDEN = `${family().decl}type Pair = [number, number];
const pair: Pair = [1, 2];
const other: number[] = [9, 8];
const both = (r: number[], n: number): number => { r[0] = r[0]! + 10; return r.length + n; };
const t: Pair | undefined = process.argv.length > 50 ? undefined : pair;
console.log(both(t ?? other, list.push(a)), pair);
${family().use}`;
/** An ambient union that crosses. */
const AMBIENT = `const made = { n: 4 };
(globalThis as unknown as Record<string, unknown>).amb = (x: number): { n: number } | number => (x > 0 ? made : x);
const q = amb(1);
if (typeof q !== "number") q.n++;
console.log(q === made, made.n, amb(-2));
`;
/** A shared tuple makes the call's receiver `any`. */
const ARM = `type P2 = [number, number];
const tup = (k: number): P2 | undefined => (k > 0 ? [k, 2] : undefined);
const pk = (xs: number[], v: any): any => (xs.push(1), v);
`;
/** Asks for GH #1133's lift, and closed slots do without it. */
const ASK = `interface Aa { n: number }
interface Bb { n: number; s?: string }
type Uu = number | Aa | Bb;
const raw: any = JSON.parse(process.argv.length > 50 ? "5" : '{"n":7}');
${ARM}const hh = pk(tup(process.argv.length) ?? [3], raw) as Uu;
if (typeof hh !== "number") hh.n = 9;
console.log(typeof hh === "number" ? hh : hh.n, raw.n, hh === raw);
`;
const PROXY = `const p = new Proxy({}, {});\nconsole.log(typeof p);\n`;
const GP = `(globalThis as any).gp = { x: 1, w: 5 };\nconsole.log(gp.x, JSON.stringify(gp));\n`;
/** Refused at a member a closed slot could cover, but a shared tuple builds it. */
const COVERED = `interface H { n: number; gen<T extends string>(k: T): number }
const raw: any = { n: 1, gen: (k: string): number => k.length };
${ARM}const h = pk(tup(process.argv.length) ?? [3], raw) as H;
console.log(h.n, h.gen("abc"));
const g = <T extends string>(k: T): number => k.length;
const lit: H = { n: 2, gen: g };
console.log(lit.n);
`;
/** Tests for a missing Map (GH #1199): one that is there, one that is not. */
const MISSING = `let mm: Map<string, number>;
const fill = (): void => { mm = new Map([["k", 1]]); };
const g1 = (): void => { try { console.log(mm.get("k")); } catch (e) { console.log(e instanceof TypeError); } };
g1(); fill();
for (const h of [g1]) h();
`;
/** Built without the shared checks (S175), and so without those tests, only
 * where the crossing compiles `bad`. (There a missing Map stops the program by
 * S175, so MISSING goes in without its first call.) */
const UNCHECKED = `import { Readable } from "node:stream";
const rs = new Readable({ read() { throw new Error("e"); } });
rs.on("error", () => { console.log("err"); });
function bad(n: number): number { if (n > 5) throw "plain"; return n; }
rs.read();
${AMBIENT.replace("amb(1)", "amb(bad(1))")}`;
/** Uses that develop compiles since: none needs a lift. */
const NEWER = `const tu: [number, number] = [1, 7];
for (let i = 0; i < 2; i++) console.log(tu[i]);
const ho = Array<number>(3);
ho.fill(2);
console.log(ho, String(tu));
const lists: string[][] = [1, 2].map(() => []);
lists[0]!.push("x");
console.log(lists);
function keys<K extends { [k: string]: string }>(p: K): number { let n = 0; for (const k of Object.keys(p)) if (p[k] !== undefined) n++; return n; }
console.log(keys({}), keys({ a: "x" }));
`;
const bag = (members: string, value: string): string =>
  `${TYPES}${F}interface Bag { ${members} }\nexport const bag: Bag = { ${value} };\nconsole.log(bag.a, bag.get("x").blueprint);\n`;
const GET = "get(n: string): One; get(n: string, r: string): Row";

/** Compiles only in the second go of the step (GH #1138). */
const LITERAL = `function held(n: "x"): number;
function held(n: "t"): string;
function held(n: string): number | string { return n === "x" ? 1 : "s"; }
const holder = { held };
console.log(holder.held("x"), holder.held("t"), holder.held === held);
`;
/** The type of a file's module, which a lowering meets only once `over` has
 * its slot. */
const BEHIND = `console.log(over.get(((p: Pf): string => String(p.x))({ x: 1, y: 2 })).blueprint);\n`;

/** The interface's member J is stored as its class C in the first lowering of a
 * round, where the constant is refused at the method after it, and as its record,
 * which is dynamic, in the second: the constant compiles then (S157). */
const J = `interface J { name: string; x: any }
class C implements J { name = "c"; x: any = 1; hidden = 2; }
function t(v: J): string { return v instanceof C ? "C" + v.hidden : "r" + v.name; }
console.log(t(new C()));
const m = new Map<string, { name: string; x: any }>([["a", { name: "m", x: 2 }]]);
`;
const bagOf = (a: string, value: string): string => `interface Bag { a: ${a}; m(x: string): string; m(x: number): number }
export const bag: Bag = { a: new C(), ${value} };
console.log(bag.a.name, bag.m("q"), bag.m(4));
`;
const ID = "const idf = (x: any): any => x;\n";
const REREAD = "const r: Map<string, J> = m;\nconsole.log(t(r.get(\"a\")!));\n";
const FM = `function fm(x: string): string;
function fm(x: number): number;
function fm(x: any): any { return x; }
`;
const VALUES = { arrow: "m: (x: any): any => x", method: "m(x: any): any { return x; }", fn: "m: idf", getter: "get m() { return idf; }" };
const LIFTED = { "": "", ", a lift, optional": READ.replace("s: string", "s?: string"), ", a lift": READ, ", a getter": GETTER };
/** The value that makes J a record enters it in the statement that a lift
 * compiles: every lowering of the first round refuses the constant. */
const later = (value: string, s: string): string => `${J}${ID}${FM}const both = (n: number, r: Map<string, J>): string => n + t(r.get("a")!);
interface A { n: number }
interface B { n: number; ${s}: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): string => (typeof r === "number" ? "" + r : both(r.n, m));
console.log(read(b), read(3));
${bagOf("J", value)}`;
const LATER = { arrow: VALUES.arrow, fn: VALUES.fn, overloaded: "m: fm", getter: "get m() { return fm; }" };

/** Programs that a rule over mapped types calls refused for good. */
export const CLASS_OR_RECORD: Readonly<Record<string, string>> = Object.fromEntries([
  ...Object.entries(VALUES).flatMap(([v, value]) => [
    ...Object.entries(LIFTED).map(([l, more]) => [`class, then record: ${v}${l}`, J + REREAD + ID + bagOf("J", value) + more]),
    [`any: ${v}`, J + REREAD + ID + bagOf("any", value)],
  ]),
  ...Object.entries(LATER).flatMap(([v, value]) => [
    [`record by a lift: ${v}`, later(value, "s")],
    [`record by a lift, optional: ${v}`, later(value, "s?")],
  ]),
]);

/** Types whose mapping runs out of steps: asking for one reports. */
const graph = (kind: "type" | "interface"): string => {
  const at = (k: number): string => `N${k % 30}`;
  return Array.from({ length: 30 }, (_, i) => {
    const body = `{ kind: "n${i}"; left: ${at(i + 1)} | ${at(i + 2)} | null; right: Array<${at(i + 3)} | ${at(i + 5)}>; meta: { start: number; inner: ${at(i + 7)} | ${at(i + 11)} | null } }`;
    return kind === "type" ? `type N${i} = ${body};\n` : `interface N${i} ${body}\n`;
  }).join("");
};
const BIG = `interface I { a: N0 | null; n: number }\nexport const v: I = { a: null, n: 1 };\nconsole.log(v.n);\n`;
/** `groups`: TSINTER_RECURSIVE_GROUPS. */
export const TOO_BIG: Readonly<Record<string, { source: string; groups?: "off" }>> = {
  "type literals": { source: graph("type") + BIG },
  "type literals, then an overloaded method": { source: `${graph("type")}${TYPES}${F}interface I { a: N0 | null; ${GET} }\nexport const v: I = { a: null, get: f };\nconsole.log(v.a);\n` },
  "interfaces": { source: graph("interface") + BIG, groups: "off" },
};

const SOURCES = {
  "a slot": OVER,
  "a lift": OVER + READ,
  "a getter": OVER + GETTER,
  "a getter, a lift, a family": OVER + GETTER + READ + FAMILY,
  "own types": OVER + ADD,
  "own types, a getter, a lift": OVER + GETTER + ADD + READ,
  "own types, a lift, a family": OVER + ADD + READ + FAMILY,
  "own types asked for that would do harm, a tuple, a family": OVER + GP + TUPLE + FAMILY,
  "the crossing": OVER + AMBIENT,
  "the crossing, a tuple, a family": OVER + AMBIENT + TUPLE + FAMILY,
  "a lift asked for": OVER + ASK,
  "a lift asked for, a family": OVER + ASK + FAMILY,
  "a lift asked for, two families": OVER + ASK + FAMILY + whole(family("2")),
  "a lift asked for, a tuple, a hidden family": OVER + ASK + HIDDEN,
  "a lift asked for, the crossing, a tuple, a family": OVER + ASK + AMBIENT + TUPLE + FAMILY,
  "everything asked for": OVER + ASK + ADD + AMBIENT + TUPLE + FAMILY,
  "a lift asked for, then needed": OVER + ASK + READ,
  "a lift, and JavaScript": `import { js } from "./js.js";\nconsole.log(js);\n${OVER}${READ}`,
  "a form": OVER + IN,
  "a form, a lift": OVER + IN + READ,
  "a form, own types": OVER + IN + ADD,
  "a link": OVER + LINK,
  "a link, own types, a family": OVER + LINK + ADD + FAMILY,
  "types of a file's module": OVER + ADD.replaceAll("Pt", "Pf"),
  "types of a file's module, a form": OVER + ADD.replaceAll("Pt", "Pf") + IN,
  "a Proxy, types of a file's module, a link": OVER + PROXY + ADD.replaceAll("Pt", "Pf") + LINK,
  "a missing value, a lift": OVER + MISSING + READ,
  "a missing value, a lift asked for, a family": OVER + MISSING + ASK + FAMILY,
  "a missing value, the crossing, a lift": OVER + MISSING + AMBIENT + READ,
  "a missing value, the crossing, a tuple, a family": OVER + MISSING + AMBIENT + TUPLE + FAMILY,
  "a missing value, a crossing without the tests, a lift": OVER + MISSING.replace("g1(); fill", "fill") + UNCHECKED + READ,
  "a missing value, two literals, the crossing": OVER + MISSING + AMBIENT + TWO,
  "develop's newer uses, a missing value, a form": OVER + NEWER + MISSING + IN,
  "a literal's member": OVER + LITERAL,
  "a literal's member, a lift": OVER + LITERAL + READ,
  "a literal's member, a lift asked for, a family": OVER + LITERAL + ASK + FAMILY,
  "a literal's member, own types, a form": OVER + LITERAL + ADD + IN,
  "a literal's member, two literals, a lift": OVER + LITERAL + TWO + READ,
  "a literal's member, a Proxy, a lift asked for": OVER + LITERAL + PROXY + ASK,
  "types of a file's module behind the slot, a lift asked for": OVER + BEHIND + ASK,
  "types of a file's module behind the slot, a literal's member, a lift asked for": OVER + BEHIND + LITERAL + ASK,
  "two literals": OVER + TWO,
  "two literals, a lift asked for": OVER + ASK + TWO + FAMILY,
  "a Proxy, everything asked for": OVER + PROXY + ADD + READ + TUPLE + AMBIENT,
  "a Proxy, a getter, own types, a lift": OVER + GETTER + ADD + READ + PROXY,
  "a tuple builds it": COVERED,
  "any before the method": bag(`a: any; ${GET}`, "a: 1, get: f"),
  "any after the method": bag(`${GET}; a: any`, "get: f, a: 1"),
  "an own type before the method": `${TYPES}${F}interface Bag { at: Pt; ${GET} }\nexport const bag: Bag = { at: { x: 1, y: 2 }, get: f };\nconsole.log(bag.get("x").blueprint);\n${ADD}`,
} as const;

export type ProgramName = keyof typeof SOURCES;

/** The files of a program, the entry `main.ts` first. */
export function filesOf(name: ProgramName): Record<string, string> {
  return withTypes(SOURCES[name]);
}

/** @x/m has a link to its file; @x/pf has none, as its file is a .cts one. */
const PATHS: Readonly<Record<string, string>> = {
  "package.json": `{"type":"module"}`,
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, target: "es2022", module: "nodenext", allowImportingTsExtensions: true, noEmit: true, paths: { "@x/m": ["./m.ts"], "@x/pf": ["./pf.cts"] } },
    files: ["api.d.ts", "main.ts", "pf.cts"],
  }),
  "api.d.ts": `declare module "@x/m" { export const k: number }\ndeclare module "@x/pf" { export interface Pf { x: number; y: number } }\n`,
  "m.ts": "export const k: number = 5;\n",
  "pf.cts": "const q = 1;\n",
};

/** Class C implements I by the block's J, and not by the file's, which the links
 * lead to: in the rounds with them I's constant is refused for good, in the
 * others it may be stored as C. The last pair has no links, and is tried for
 * the type Pf. */
export const DIFFERS: Readonly<Record<string, string>> = {
  ...PATHS,
  "tsconfig.json": PATHS["tsconfig.json"]!.replace(`"@x/pf"`, `"@x/i":["./i.ts"],"@x/pf"`),
  "i.ts": "export interface I { m(x: string): string; m(x: number): number }\n",
  "api.d.ts": `declare module "@x/m" { import type { I } from "@x/i"; export interface J extends I {} export const J: number }\ndeclare module "@x/pf" { export interface Pf { x: number; y: number } }\n`,
  "m.ts": "export interface J { z?: number }\nexport const J: number = 5;\n",
  "main.ts": `import { J } from "@x/m";
import type { I } from "./i.ts";
import type { Pf } from "@x/pf";
class C implements J { m(x: string): string; m(x: number): number; m(x: any): any { return x; } hidden = 2; }
const t = (v: I): string => (v instanceof C ? "C" + v.hidden : "r");
export const bag: I = { m: (x: any): any => x };
console.log(J, t(new C()), bag.m("q"));
${ADD.replaceAll("Pt", "Pf")}`,
};

function withTypes(src: string): Record<string, string> {
  const files: Record<string, string> = {};
  let head = "";
  if (src.includes("amb(") || src.includes("gp.x")) {
    head += `/// <reference path="./g.d.ts" />\n`;
    files["g.d.ts"] = `declare function amb(x: unknown): { n: number } | number;\n${src.includes("gp.x") ? `declare var gp: import("@x/pt").Pt;\n` : ""}`;
  }
  if (src.includes("./js.js")) files["js.js"] = "export const js = 1;\n";
  if (src.includes("Pt") || src.includes("gp.x")) {
    head += `/// <reference path="./pt.d.ts" />\n`;
    files["pt.d.ts"] = PT;
  }
  if (src.includes("@x/m") || src.includes("(p: Pf")) Object.assign(files, PATHS);
  if (src.includes("(p: Pf")) head += `import type { Pf } from "@x/pf";\n`;
  if (src.includes("(p: Pt")) head += `import type { Pt } from "@x/pt";\n`;
  return { "main.ts": `${head}${src}export {};\n`, ...files };
}

export const NAMES = Object.keys(SOURCES) as ProgramName[];
