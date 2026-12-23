/* GH #870 beside GH #686: a program that develop refuses for its generic
 * functions, and that reads what a `() => void` function returned. tsinter
 * reads undefined there, so the program stays refused where that function
 * returns something (lowering/thenables/void-reads.ts, SEMANTICS.md S165 (h)).
 *
 * VR rows are the 19 programs the reviews of PR #933 found compiled into a
 * wrong answer. READ and CROSS rows give the value another way: read by an
 * expression, or by dynamic code the function went into. KEPT rows compile:
 * the void functions of the first ones return nothing, or nobody reads what
 * they return; the last ones are programs develop builds, read and all.
 *
 * Every row runs on both lanes, overlay off and on. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** The refusal of a generic function in an `any` slot, develop's. */
const REFUSAL = /generic function/;
const ID = "function id<T>(x: T): T { return x; } const f: any = id;\n";
const VOID = "const o = { x: 1 }; const g: () => void = () => o;\n";
const refused = (id: string, src: string): Row => ({ id, refuses: /SC1090/, refusesText: REFUSAL, src });

const TOUCH = {
  arr: "function touch<T>(t: T[], v: T): number { t[0] = v; return t.length; }",
  none: "function touch<T>(t: T): T { return t; }",
  set: "function touch<T extends { x: number }>(t: T): T { t.x = 5; return t; }",
  setany: "function touch<T>(t: T): T { (t as any).x = 5; return t; }",
};
const HOLDER = { any: "const h: any = touch;", rec: "const h: Record<string, any> = { on: touch, n: 1 };" };
const USE = {
  if: `if ((h as any).on) console.log("on");`,
  call: "const q: any = { x: 1 }; if ((h as any).on) (h as any).on(q); console.log(q);",
  none: "console.log(typeof h);",
};
const READ_AS = {
  any: "const v: any = g(); console.log(v.x, f(o));",
  json: "const v: unknown = g(); console.log(JSON.stringify(v), f(o));",
  keys: "const v: any = g(); console.log(Object.keys(v), f(o));",
  log: "const v = g(); console.log(v, f(o));",
  set: "const v: any = g(); v.x = 4; console.log(f(o));",
  typeof: "const v = g(); console.log(typeof v, v === g(), f(o));",
};
type Found = [keyof typeof TOUCH, keyof typeof HOLDER, keyof typeof USE, keyof typeof READ_AS];
const FOUND: Found[] = [
  ["arr", "any", "none", "keys"], ["arr", "any", "none", "set"], ["arr", "rec", "if", "any"], ["arr", "rec", "if", "keys"],
  ["arr", "rec", "none", "set"], ["none", "any", "call", "keys"], ["none", "any", "if", "any"], ["none", "rec", "if", "keys"],
  ["none", "rec", "if", "typeof"], ["set", "any", "call", "typeof"], ["set", "rec", "call", "log"], ["set", "rec", "none", "any"],
  ["set", "rec", "none", "set"], ["setany", "any", "call", "keys"], ["setany", "any", "if", "log"], ["setany", "any", "none", "log"],
  ["setany", "rec", "if", "any"], ["setany", "rec", "none", "json"],
];

const REFUSED: Row[] = [
  ...FOUND.map(([touch, holder, use, read], i) => refused(`VR-${String(i + 1).padStart(2, "0")} ${touch}, ${holder}, ${use}, ${read}`, `${TOUCH[touch]}
${HOLDER[holder]}
const o = { x: 1, y: 2 };
const f = (p: { x: number }): number => p.x;
const g: () => void = () => o;
${USE[use]}
${READ_AS[read]}`)),
  refused("VR-19 an instance", `${ID}class K { a = <T,>(x: T): T => x; b = 1; } const g: () => void = () => new K(); const v: any = g(); console.log(v); console.log(typeof f);`),

  refused("READ-01 in an array", `${ID}${VOID}const v: any[] = [g()]; console.log(v, typeof f);`),
  refused("READ-02 the left of a ??", `${ID}${VOID}const v: any = g() ?? 7; console.log(v, typeof f);`),
  refused("READ-03 an arm of a conditional", `${ID}${VOID}const v: any = o.x === 1 ? g() : 3; console.log(v, typeof f);`),
  refused("READ-04 a condition", `${ID}${VOID}if (g() as any) console.log("yes"); console.log(typeof f);`),
  refused("READ-05 awaited", `${ID}${VOID}async function h(): Promise<void> { return g(); } async function main(): Promise<void> { const v: any = await h(); console.log(v, typeof f); } main();`),
  refused("READ-06 a then callback's parameter", `${ID}${VOID}Promise.resolve(1).then(g).then((v) => { console.log(v as any, typeof f); });`),
  refused("READ-07 passed on by another void function", `${ID}${VOID}function p(): void { return g(); } const v: any = p(); console.log(v, typeof f);`),
  refused("READ-08 of an optional call", `${ID}const o = { x: 1 }; const h: { f?: () => void } = { f: () => o }; const v: any = h.f?.(); console.log(v, typeof f);`),
  refused("READ-09 of a function dynamic code gave", `${ID}const o = { x: 1 }; const a: any = () => o; const h: () => void = a; const v: any = h(); console.log(v, typeof f);`),
  refused("READ-10 of a function dynamic code gave, in a then callback's parameter", `${ID}const o = { x: 1 }; const a: any = () => o; const h: () => void = a; Promise.resolve(1).then(h).then((v) => { console.log(v as any, typeof f); });`),
  refused("READ-11 through a slot with fewer parameters than the rest parameter takes", `${ID}const o = { x: 1 }; const r = (...a: number[]) => o; const h: (x: number) => void = r; const v: any = h(1); console.log(v, typeof f);`),

  refused("CROSS-01 the function in an any slot", `${ID}${VOID}const d: any = g; console.log(d(), typeof f);`),
  refused("CROSS-02 as a () => unknown", `${ID}${VOID}const h: () => unknown = g; console.log(h(), typeof f);`),
  refused("CROSS-03 an argument of a generic function's value", `${VOID}function run<T>(f: () => T): T { return f(); } const r: any = run; console.log(r(g));`),
  refused("CROSS-04 a record's field", `${ID}const o = { x: 1 }; const c: { cb: () => void } = { cb: () => o }; const d: any = c; console.log(d.cb(), typeof f);`),
  refused("CROSS-05 an instance's field", `${ID}const o = { x: 1 }; class K { cb: () => void = () => o; } const d: any = new K(); console.log(d.cb(), typeof f);`),
  refused("CROSS-06 an instance's method", `${ID}const o = { x: 1 }; class K { m(): void { return o as any; } } const d: any = new K(); console.log(d.m(), typeof f);`),
  refused("CROSS-07 a void promise", `${ID}${VOID}async function h(): Promise<void> { return g(); } const p: any = h(); p.then((v: any) => { console.log(v, typeof f); });`),
  refused("CROSS-08 a method of the instance's base class", `${ID}const o = { x: 1 }; class B { m(): void { return o as any; } } class K extends B { n = 1; } const d: any = new K(); console.log(d.m(), typeof f);`),
  refused("CROSS-09 a method of a subclass", `${ID}const o = { x: 1 }; class B { n = 1; } class K extends B { m(): void { return o as any; } } const b: B = new K(); const d: any = b; console.log(d.m(), typeof f);`),
];

const KEPT: Row[] = [
  { id: "KEPT-01 a callback that returns nothing, its result read", src: `${ID}let n = 0; const g: () => void = () => { n++; }; const v: any = g(); console.log(v, n, typeof f);` },
  { id: "KEPT-02 one that returns a value nobody reads", src: `${ID}const a: number[] = []; const add: (x: number) => void = (x) => a.push(x); add(1); a.slice().forEach((x) => add(x + 1)); console.log(a, f(2));` },
  { id: "KEPT-03 void handlers in a dynamic record, beside such a callback", src: `function id<T>(x: T): T { return x; } const a: number[] = [];
const hs: Record<string, any> = { id, on: () => { a.push(1); }, log: () => console.log("l") };
hs.on(); hs.log(); const w: () => void = () => a.push(9); w(); console.log(a, hs.id(3));` },
  { id: "KEPT-04 every place that drops a result", src: `${ID}let n = 0; const o = { x: 1 }; const g: () => void = () => { n++; return o; };
const p: () => void = () => g(); function q(): void { return g(); }
g(); void g(); p(); q(); for (g(); n < 8; g()) n++; const c = (g(), 3); (n > 0 ? g() : p()); n > 0 && g(); console.log(n, c, typeof f);` },
  { id: "KEPT-05 a promise of nothing kept, and its settling awaited", src: `${ID}let n = 0; const o = { x: 1 }; const g: () => void = () => { n++; return o; };
async function main(): Promise<void> { g(); } const p = main(); await p; p.then(() => { g(); console.log(n, typeof f); }); export {};` },
  { id: "KEPT-06 what develop builds: no generic function, a void result read", src: `let n = 0; const f: any = 1; const g: () => void = () => { n++; }; const v: any = g(); console.log(v, n, typeof f);` },
  { id: "KEPT-07 what develop builds: a generic function in a literal, a void result that is a value read as one", src: `function id<T>(x: T): T { return x; } const h: { a: any } = { a: id }; const o = { x: 1 }; const g: () => void = () => o;
const v: any = g(); console.log(h.a(1), v === 3, o.x);` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    describe(`GH #870 void results beside generic functions: ${backend}${overlay ? ", overlay" : ""}`, () => {
      for (const row of [...REFUSED, ...KEPT]) {
        test.concurrent(row.id, () => check(overlay ? { ...row, narrowingOverlay: true } : row, backend), 240_000);
      }
    });
  }
}
