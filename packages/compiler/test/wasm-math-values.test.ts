/* GH #1105: `Math` methods read as function values, both lanes against
 * Node. */
import { describe, it } from "vitest";
import { STATIC_MATH_FNS } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const FIXED = Object.entries(STATIC_MATH_FNS).flatMap(([name, e]) => (e !== undefined && e.variadic !== true && name !== "random" ? [{ name, arity: e.arity }] : []));

const ROWS: Row[] = [
  {
    id: "MATHV-01 every fixed-arity method: kept, held, boxed",
    src: `${FIXED.map(({ name }) => `const ${name} = Math.${name};`).join("\n")}
function one(f: (x: number) => number, x: number): number { return f(x); }
function two(f: (x: number, y: number) => number, x: number, y: number): number { return f(x, y); }
const xs = [0.5, -2.5, 3];
for (const x of xs) {
${FIXED.map(({ name, arity }) => (arity === 1
      ? `  console.log("${name}", ${name}(x), one(${name}, x), one(Math.${name}, x), (${name} as any)(String(x)));`
      : `  console.log("${name}", ${name}(x, 2), two(${name}, x, 2), two(Math.${name}, x, 2), (${name} as any)(String(x)));`)).join("\n")}
}
${FIXED.map(({ name }) => `{ const v: any = ${name}; console.log(v, v.name, v.length, String(v), v === Math.${name}, ${name} === Math.${name}); }`).join("\n")}
`,
  },
  {
    id: "MATHV-02 identity: modules, holders, an any and back",
    src: `import { sqrt, floor as fl } from "./m.ts";
import * as m from "./m.ts";
const ops = { sqrt: Math.sqrt, floor: fl };
const u: any = Math.sqrt;
const back: (x: number) => number = u;
const wide: (x: number, y: string) => number = sqrt;
const same = (f: (x: number) => number): boolean => f === Math.sqrt;
console.log(sqrt === Math.sqrt, m.sqrt === sqrt, ops.sqrt === sqrt, u === sqrt, back === sqrt, wide === sqrt, same(sqrt), same(fl), same(u));
console.log(new Set([sqrt, Math.sqrt, back]).size, [Math.floor, Math.sqrt].indexOf(sqrt));
console.log(sqrt(25), m.floor(2.5), ops.sqrt(9), back(16), wide(4, "x"), typeof sqrt, sqrt);
const s = Math.sqrt;
const a: any = s;
console.log(a.name, a.length, a);
u.tag = 7;
console.log(a.tag);
`,
    files: { "m.ts": "export const sqrt = Math.sqrt;\nexport const floor = Math.floor;\n" },
  },
  {
    id: "MATHV-03 argument counts",
    src: `const none: () => number = Math.sqrt as any;
const one: (x: number) => number = Math.pow as any;
const floor = Math.floor, imul = Math.imul as any, atan2 = Math.atan2 as any, clz = Math.clz32 as any;
console.log(none(), one(2), imul(3), imul(), imul(3, 4, 5), atan2(1), clz(), clz(1, 2));
console.log([1.5, 2.5].map(floor), [1.5, 2.5].map((x) => floor(x)), [3, 4, 5].reduce(Math.imul), [2, 3, 2].reduce(Math.pow));
const im = Math.imul;
console.log([3, 4, 5].reduce(im), [1.2, 3.4].map(floor).length);
`,
  },
  {
    id: "MATHV-04 ToNumber through any, and its order",
    src: `const log: string[] = [];
const num = (n: string, v: number): any => ({ valueOf() { log.push(n); return v; } });
const pow: any = Math.pow;
const sqrt = Math.sqrt;
const any16: any = "16";
console.log(pow(num("a", 2), num("b", 5)), log.join());
console.log(sqrt(any16), sqrt(num("c", 9)), pow("2", true), pow(null, undefined), (sqrt as any)([4]), (sqrt as any)({}));
const bad: any = { valueOf() { throw new Error("boom"); } };
try { pow(num("d", 1), bad); } catch (e) { console.log((e as Error).message, log.join()); }
try { pow(bad, num("e", 1)); } catch (e) { console.log((e as Error).message, log.join()); }
`,
  },
  {
    id: "MATHV-05 random, and a method picked at run time",
    src: `const rnd = Math.random;
const r = rnd();
const pick = (up: boolean): ((x: number) => number) => (up ? Math.ceil : Math.floor);
const v: any = rnd;
let f = Math.sqrt;
console.log(r >= 0 && r < 1, rnd === Math.random, v.name, v.length, v("x") < 1, pick(true)(1.5), pick(false)(1.5), f(4));
f = Math.cbrt;
console.log(f(8), f === Math.cbrt);
`,
  },
  {
    id: "MATHV-06 a const read before it is initialized",
    src: `function early(): number { return root(4); }
try { console.log(early()); } catch (e) { console.log((e as Error).message); }
const root = Math.sqrt;
console.log(early());
`,
  },
  { id: "MATHV-07 control: the array callbacks", src: `console.log([1, 4].map(Math.sqrt), [1, 5, 2].map(Math.max as unknown as (x: number, i: number) => number), [3, 4].reduce(Math.imul));\n` },
  {
    id: "MATHV-08 max, min and hypot through a const that is only called",
    src: `const hypot = Math.hypot, max = Math.max;
const min = (Math.min);
const h2 = hypot;
const xs = [3, 4, 12], none: number[] = [];
const log: string[] = [];
const num = (n: string, v: number): any => ({ valueOf() { log.push("value " + n); return v; } });
const at = (n: string, v: number): number => { log.push("eval " + n); return v; };
console.log(hypot(), hypot(-3), hypot(3, 4), hypot(1, 2, 3, 4), h2(5, 12), (h2)(3, 4));
console.log(max(), max(1), max(1, 5, 2), max(NaN, 1), min(), min(4), min(4, -0, 0) === 0, 1 / min(0, -0));
console.log(hypot(...xs), hypot(1, ...xs, 2), max(...xs), max(...none), min(20, ...xs), h2(...xs));
console.log(hypot(num("a", 3), at("b", 4)), max("7" as any, true as any, null as any), min(undefined as any, 1), log.join());
function inner(k: number): number {
  const local = Math.hypot;
  const again = local;
  const close = (x: number): number => again(x, k) + local(x);
  return close(3);
}
class V { constructor(readonly x: number, readonly y: number) {} len(): number { return hypot(this.x, this.y); } }
console.log(inner(4), new V(6, 8).len());
const unused = Math.hypot;
`,
  },
  {
    id: "MATHV-09a max and hypot imported, renamed, re-exported",
    src: `import { hypot, h as g, top } from "./m.ts";
import { again } from "./re.ts";
console.log(hypot(3, 4), g(5, 12), top(1, 9, 3), again(8, 15));
type F = typeof hypot;
const own: F = (...values: number[]): number => values.length;
console.log(own(1, 2, 3));
`,
    files: {
      "m.ts": "export const hypot = Math.hypot;\nexport { hypot as h };\nexport const top = Math.max;\nexport const sqrt = Math.sqrt;\n",
      "re.ts": 'export { h as again } from "./m.ts";\n',
    },
  },
  {
    id: "MATHV-09b through import * as",
    src: `import * as m from "./m.ts";
const mine = m.hypot;
const xs = [6, 8];
console.log(m.hypot(6, 8), (m.hypot)(3, 4), m.hypot(...xs), m.top(2, 1), mine(9, 12), m.sqrt(16), m.sqrt === Math.sqrt);
`,
    files: { "m.ts": "export const hypot = Math.hypot;\nexport { hypot as h };\nexport const top = Math.max;\nexport const sqrt = Math.sqrt;\n" },
  },
  {
    id: "MATHV-09c a default export",
    src: `import least from "./least.ts";
console.log(least(4, 2), least());
`,
    files: { "least.ts": "const least = Math.min;\nexport default least;\n" },
  },
  {
    id: "MATHV-10 max called before the const holds it",
    src: `const text = (f: () => number): string => { try { return String(f()); } catch (e) { return (e as Error).name + ": " + (e as Error).message; } };
let args = 0;
const arg = (): number => ++args;
function early(): number { return top(arg(), 5); }
console.log(text(early), args);
const top = Math.max;
const alias = top;
console.log(text(early), args, alias(1, 2));
function local(before: boolean): number {
  if (before) return hoisted();
  const least = Math.min;
  function hoisted(): number { return least(arg(), 7); }
  return hoisted();
}
function closure(): string {
  const f = (): number => big(1, arg());
  const a = text(f);
  const big = Math.max;
  return a + " / " + text(f);
}
function loop(): string {
  const out: string[] = [];
  for (let i = 0; i < 2; i++) {
    const f = (): number => root(i + 4) + big(i, 1);
    out.push(text(f));
    const root = Math.sqrt;
    const big = Math.max;
    out.push(text(f));
  }
  return out.join(" / ");
}
console.log(text(() => local(true)), text(() => local(false)), args);
console.log(closure(), args);
console.log(loop());
{
  const block = Math.hypot;
  const f = (): number => block(3, 4);
  console.log(f());
}
`,
  },
  {
    id: "MATHV-11 an import cycle: read before their module ran",
    src: `import { run, viaNs } from "./a.ts";
import { hypot } from "./b.ts";
console.log(run(), viaNs(), hypot(3, 4));
`,
    files: {
      "a.ts": `import { hypot, sqrt, viaB } from "./b.ts";
import * as b from "./b.ts";
export function viaNs(): number { return b.hypot(6, 8); }
export function run(): number { return hypot(3, 4) + sqrt(16); }
export const text = (f: () => number): string => { try { return String(f()); } catch (e) { return (e as Error).message; } };
export const aDone = 1;
console.log("a", viaB, run());
`,
      "b.ts": `import { run, viaNs } from "./a.ts";
let seen = "";
try { seen = String(run()); } catch (e) { seen = (e as Error).message; }
try { seen += " / " + String(viaNs()); } catch (e) { seen += " / " + (e as Error).message; }
export const hypot = Math.hypot;
seen += " / " + String(viaNs());
try { seen += " / " + String(run()); } catch (e) { seen += " / " + (e as Error).message; }
export const sqrt = Math.sqrt;
export const viaB = seen;
`,
    },
  },
  {
    id: "MATHV-12 holders and an optional call",
    src: `const sqrt = Math.sqrt;
const byName = new Map<string, (x: number) => number>([["sqrt", sqrt], ["floor", Math.floor]]);
byName.set("sign", Math.sign);
const table: Record<string, (x: number) => number> = { sqrt, cbrt: Math.cbrt };
class Op { constructor(readonly f: (x: number) => number) {} run(x: number): number { return this.f(x); } }
let current: ((x: number) => number) | undefined = undefined;
current = Math.abs;
const list = [Math.floor, Math.ceil, sqrt];
console.log(byName.get("sqrt")!(16), byName.get("floor")!(1.5), byName.get("sign")!(-3), byName.get("sqrt") === Math.sqrt);
console.log(table["sqrt"]!(9), table["cbrt"]!(27), new Op(Math.trunc).run(-1.5), current(-4), current === Math.abs);
console.log(list.map((f) => f(2.25)).join(), list.includes(Math.ceil), list.indexOf(Math.sqrt));
console.log(sqrt?.(25));
`,
  },
  {
    id: "MATHV-13 slots with other parameters",
    src: `const opt: (x: number, y?: number) => number = Math.sqrt;
const none: (x: number, y: number, z: number) => number = Math.pow;
const each = (f: (x: number, i: number, all: number[]) => number): number[] => [4, 9].map(f);
const wide: (x: number) => number | string = Math.floor;
const quiet: (x: number) => void = Math.floor;
quiet(1);
console.log(opt(16), opt(16, 2), none(2, 3, 4), each(Math.sqrt), each(Math.pow), wide(1.5));
`,
  },
  { id: "MATHV-14 a variadic method passed on", src: `const run = (f: (...xs: number[]) => number): number => f(3, 4);\nconst hypot = Math.hypot;\nconsole.log(hypot(3, 4), run(hypot));\n`, refuses: /^SC1090$/, refusesText: /Math methods as values \(call 'hypot' directly\)/ },
  { id: "MATHV-15 a tuple spread through the const", src: "const pow = Math.pow;\nconst pair: [number, number] = [2, 5];\nconsole.log(pow(...pair));\n", refuses: /^SC1090$/, refusesText: /^spread arguments/ },
  { id: "MATHV-16 control: the same spread, direct", src: "const pair: [number, number] = [2, 5];\nconsole.log(Math.pow(...pair));\n", refuses: /^SC2020$/ },
  { id: "MATHV-17 a JavaScript source", entry: "main.js", src: "const sqrt = Math.sqrt, hypot = Math.hypot;\nconst ops = [Math.floor, sqrt];\nconsole.log(sqrt(16), hypot(3, 4), hypot(), ops[0](2.5), ops[1] === Math.sqrt);\n" },
];

/** Each keeps the refusal of the value: the whole program calls and uses it.
 * `codes` names a second diagnostic, of the use itself. */
const REFUSED: { what: string; src: string; files?: Record<string, string>; codes?: RegExp }[] = [
  { what: "itself, passed on", src: "const run = (f: (...xs: number[]) => number): number => f(3, 4);\nconsole.log(run(Math.hypot));" },
  { what: "in an object", src: "const ops = { max: Math.max };\nconsole.log(ops.max(1, 2));" },
  { what: "a const in an object", src: "const max = Math.max;\nconst ops = { max };\nconsole.log(ops.max(1, 2), max(1, 2));" },
  { what: "a let", src: "let max = Math.max;\nconsole.log(max(1, 2));" },
  { what: "an annotated const", src: "const max: (a: number, b: number) => number = Math.max;\nconsole.log(max(1, 2));" },
  { what: "compared", src: "const max = Math.max;\nconsole.log(max === Math.max, max(1, 2));", codes: /^SC1090 SC1090$/ },
  { what: "printed", src: "const max = Math.max;\nconsole.log(max(1, 2), max);" },
  { what: "its name and length", src: "const max = Math.max;\nconsole.log(max(1, 2), max.name, max.length);", codes: /^SC1090 SC2020$/ },
  { what: "call", src: "const max = Math.max;\nconsole.log(max.call(null, 1, 2));", codes: /^SC1090 SC1090$/ },
  { what: "an optional call", src: "const max = Math.max;\nconsole.log(max?.(1, 2));" },
  { what: "a const of the const, passed on", src: "const run = (f: (...xs: number[]) => number): number => f(3, 4);\nconst max = Math.max;\nconst m2 = max;\nconsole.log(max(1, 2), run(m2));" },
  { what: "passed on by another module", src: 'import { max } from "./m.ts";\nconst run = (f: (...xs: number[]) => number): number => f(3, 4);\nconsole.log(run(max));', files: { "m.ts": "export const max = Math.max;\nconsole.log(max(1, 2));\n" } },
  { what: "its module taken whole", src: 'import * as m from "./m.ts";\nconst { max } = m;\nconsole.log(max(1, 2));', files: { "m.ts": "export const max = Math.max;\n" }, codes: /^SC1090 SC1013$/ },
];

describe.each(["wasm", "wasm-native"] as const)("Math methods as values on %s", (backend) => {
  it.each(ROWS)("$id", (row) => check(row, backend), 120_000);
});

describe("max, min and hypot stay refused as values", () => {
  it.each(REFUSED.map(({ what, src, files, codes }, i) => ({ what, row: { id: `MATHV-R${i} ${what}`, src, files, refuses: codes ?? /^SC1090$/, refusesText: /^Math methods as values \(call '(max|hypot)' directly\)/ } satisfies Row })))("$what", ({ row }) => check(row, "wasm"), 120_000);
});
