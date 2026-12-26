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
    src: `import { sqrt, floor as fl } from "./m.js";
import * as m from "./m.js";
const ops = { sqrt: Math.sqrt, floor: fl };
const u: any = Math.sqrt;
const back: (x: number) => number = u;
const wide: (x: number, y: string) => number = sqrt;
const same = (f: (x: number) => number): boolean => f === Math.sqrt;
console.log(sqrt === Math.sqrt, m.sqrt === sqrt, ops.sqrt === sqrt, u === sqrt, back === sqrt, wide === sqrt, same(sqrt), same(fl), same(u));
console.log(ops, new Set([sqrt, Math.sqrt, back]).size, [Math.floor, Math.sqrt].indexOf(sqrt));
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
  { id: "MATHV-07 control: the array callbacks", src: `console.log([1, 4].map(Math.sqrt), [1, 5, 2].reduce(Math.max as any));\n` },
  { id: "MATHV-08 a variadic method is refused by name", src: `const hypot = Math.hypot;\nconsole.log(hypot(3, 4));\n`, refuses: /SC1090/, refusesText: /Math methods as values/ },
];

describe.each(["wasm", "wasm-native"] as const)("Math methods as values on %s", (backend) => {
  it.each(ROWS)("$id", (row) => check(row, backend), 120_000);
});
