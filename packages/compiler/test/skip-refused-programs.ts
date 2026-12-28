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
const bag = (members: string, value: string): string =>
  `${TYPES}${F}interface Bag { ${members} }\nexport const bag: Bag = { ${value} };\nconsole.log(bag.a, bag.get("x").blueprint);\n`;
const GET = "get(n: string): One; get(n: string, r: string): Row";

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
  if (src.includes("(p: Pt")) head += `import type { Pt } from "@x/pt";\n`;
  return { "main.ts": `${head}${src}export {};\n`, ...files };
}

export const NAMES = Object.keys(SOURCES) as ProgramName[];
