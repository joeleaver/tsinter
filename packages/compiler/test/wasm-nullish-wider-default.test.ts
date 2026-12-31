/* `a ?? b` where the left's type enters the default's array type
 * (exprs/nullish.ts, tuple-arms.ts): the result is the left itself, on both
 * WasmGC lanes. Every row but the last once needed a copy that a program
 * could tell from the left.
 *
 * And `m ?? {}` in a slot wider than m's type (exprs/empty-literal.ts, #1313):
 * the empty literal is built as m's type, a map.
 *
 * And `c ? { ...v } : {}` and the like in the slot of a map (exprs/slot-map.ts,
 * #1323), in programs that are refused without that lift: the object keeps the
 * keys the checker's type `{}` does not name. In programs that build without it
 * the copy into the map is made in the arms (spread-arm-keys.ts, #1432). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const MAKE = `const make = (b: boolean): [number, number] | undefined => b ? [1, 2] : undefined;
const d: number[] = [3];`;

const NAMES = "const names = (given: Readonly<Record<string, unknown>>): string => Object.keys(given).map((k) => `${k}=${String(given[k])}`).join();";

const SPREAD = `type R = Record<string, unknown>;
const parsed = (s: string): unknown => JSON.parse(s);
const vs = [parsed('{"b":1,"a":[2],"n":null}'), 4];`;

const ROWS: Row[] = [
  {
    id: "unshared-written-and-compared",
    src: `${MAKE}\nfor (const b of [true, false, true]) { const r = make(b) ?? d; r.push(4); console.log(r, r === d); }`,
  },
  {
    id: "unshared-conditional-binding",
    src: `const mk = (): [number, number] => [1, 2];
const d: number[] = [3];
const f = (c: boolean): number[] => { const t = c ? undefined : mk(); if (t === undefined) console.log("none"); const r = t ?? d; r[0] = 9; return r; };
console.log(f(false), f(true), f(false), d);`,
  },
  {
    id: "held-tuple-only-read",
    src: `const o: { t: [number, number] | null } = { t: [1, 2] };
const d: number[] = [0];
const f = (): number[] => o.t ?? d;
console.log(f(), f().length); o.t = null; console.log(f());`,
  },
  {
    // (t ?? d) === t in Node.
    id: "identity-of-the-left",
    src: `${MAKE}\nconst t = make(true);\nconst r = t ?? d;\nconsole.log(r === d, (r as unknown) === t);`,
  },
  {
    // l.includes(t ?? d) in Node.
    id: "left-searched-for-in-an-unknown-list",
    src: `const keep: [number, number] = [2, 1];
const make = (b: boolean): [number, number] | undefined => b ? keep : undefined;
const d: number[] = [3];
const t = make(true);
const l: unknown[] = [t];
console.log(l.includes(t ?? d));`,
  },
  {
    // 0 in Node.
    id: "left-searched-for-through-an-object-binding",
    src: `const keep: [number, number] = [2, 1];
const make = (b: boolean): [number, number] | undefined => b ? keep : undefined;
const d: number[] = [3];
const t = make(true);
const l: object[] = [keep];
const o: object = t ?? d;
console.log(l.indexOf(o));`,
  },
  {
    id: "two-reads-of-one-field-compared",
    src: `const o: { t: [number, number] | null } = { t: [1, 2] };
const d: number[] = [0];
const f = (): number[] => o.t ?? d;
console.log(f() === f());`,
  },
  {
    id: "written-through-the-result",
    src: `${MAKE}\nconst t = make(true);\nconst r = t ?? d;\nr[0] = 9;\nconsole.log(t, r);`,
  },
  {
    id: "written-through-the-left",
    src: `${MAKE}\nconst t = make(true);\nconst r = t ?? d;\nif (t !== undefined) t[0] = 9;\nconsole.log(t, r);`,
  },
  {
    id: "conditional-of-a-held-tuple",
    src: `const keep: [number, number] = [1, 2];
const d: number[] = [3];
const f = (c: boolean): number[] => { const t = c ? undefined : keep; const r = t ?? d; r[0] = 9; return r; };
console.log(f(false), keep, f(true));`,
  },
  {
    id: "copied-twice",
    src: `${MAKE}\nconst f = (): number[][] => { const t = make(true); const a = t ?? d; const b = t ?? d; a[0] = 9; return [a, b]; };\nconsole.log(f());`,
  },
  {
    id: "copied-on-every-pass",
    src: `${MAKE}\nconst t = make(true);\nfor (let i = 0; i < 2; i++) { const r = t ?? d; r.push(i); console.log(r); }`,
  },
  {
    id: "held-tuple-in-a-chain",
    src: `${MAKE}\nconst keep: [number, number] = [1, 2];
const held = (b: boolean): [number, number] | undefined => b ? keep : undefined;
const r = make(false) ?? held(true) ?? d;\nr[0] = 9;\nconsole.log(r, keep);`,
  },
  {
    // A scalar arm has no conversion into the array.
    id: "scalar-arm-refuses",
    src: `const s = (n: number): string | [number, number] | undefined => n === 0 ? "s" : n === 1 ? [1, 2] : undefined;
const d: number[] = [3];
const r = s(1) ?? d;
console.log(r);`,
    refuses: /SC1090/,
    refusesText: /'\?\?' /,
  },
  {
    id: "empty-literal-default",
    src: `${NAMES}
const a = (m?: Readonly<Record<string, string>>): string => names(m ?? {}) + names(m || {}) + names(m ? m : {});
console.log(a(), a({ to: "Ada" }));`,
  },
  {
    // S125: a number must not get into the map of strings.
    id: "empty-literal-default-written",
    src: `const f = (m?: Record<string, string>): void => { const r: Record<string, unknown> = m ?? {}; r["n"] = 5; console.log(r, m); };
f(); f({ a: "x" });`,
    refuses: /SC1090/,
    refusesText: /S125/,
  },
  {
    id: "conditional-spread-in-a-map-slot",
    src: `${SPREAD}
const f = (v: unknown): R => (typeof v === "object" && v !== null ? { ...v } : {});
const g = async (v: unknown): Promise<R> => (typeof v === "object" && v !== null ? { ...v } : {});
const h = (v: unknown, c: boolean): R | null => (typeof v === "object" && v !== null ? (c ? { ...v } : { ...v, c }) : c ? {} : null);
for (const v of vs) { const r = f(v); r["w"] = 2; console.log(r, f(v) === f(v), await g(v), h(v, true), h(v, false)); }
console.log(vs);
export {};`,
  },
  {
    id: "guarded-spread-only-read",
    src: `${SPREAD}
const rec = (v: unknown): R => (typeof v === "object" && v !== null && !Array.isArray(v) ? { ...v } : {});
const nest = (v: unknown, c: boolean): R => (c ? (typeof v === "object" && v ? { ...v, k: 1 } : {}) : { k: 2 });
for (const v of vs) { const r = rec(v); console.log(r, r.b, Object.keys(r).join(), JSON.stringify(r)); for (const k in r) console.log(k); }
for (const c of [true, false]) console.log(nest(vs[0], c));
console.log(rec(parsed('{"b":1,"2":0,"a":null,"1":{"c":2}}')));`,
  },
  {
    id: "guarded-spread-stored",
    src: `${SPREAD}
const on = (v: unknown): v is object => typeof v === "object" && v !== null;
class C { r: R = on(vs[0]) ? { ...vs[0] } : {}; }
const show = (r: R): void => console.log(r);
const m: Record<string, R> = {};
for (const v of vs) { m["x"] = on(v) ? { ...v } : {}; show(on(v) ? { ...v } : {}); const l: R[] = [on(v) ? { ...v } : {}]; console.log(m, l); }
console.log(new C().r);`,
  },
  {
    id: "guarded-spread-into-a-map-of-numbers",
    src: `${SPREAD}
const f = (v: unknown): Record<string, number> => (typeof v === "object" && v !== null ? { ...v } : {});
console.log(f(parsed('{"x":1}')), f(4));`,
  },
  {
    // The typed objects in the map stay the source's own: no copy of them.
    id: "guarded-spread-shares-nested-objects",
    src: `${SPREAD}
type N = { n: number };
const src = parsed('{"a":{"n":1},"b":{"n":3}}');
const f = (v: unknown): Record<string, N> => (typeof v === "object" && v !== null ? { ...v } : {});
const reset = (m: Record<string, N>): void => { for (const k in m) m[k]!.n = 0; };
console.log(f(src).a === f(src).a);
reset(f(src));
console.log(Object.values(f(src)).reduce((s, e) => s + e.n, 0));`,
  },
  {
    // One object for each evaluation, the arms run in Node's order, and an arm
    // that is no literal is copied as it was.
    id: "guarded-spread-beside-an-effect",
    src: `${SPREAD}
const log: string[] = [];
const say = <T,>(s: string, x: T): T => { log.push(s); return x; };
const e: {} = {};
const f = (k: number): R => (say("c", k) === 0 ? { ...(say("v", vs[0]) as object) } : k === 1 ? say("e", e) : {});
const g = (r: R, n: number): string => Object.keys(r).join() + n;
console.log(g(f(0), say("n", 1)), g(f(1), 2), g(f(2), 3), log.join());`,
  },
  {
    id: "guarded-spread-with-a-default",
    src: `${SPREAD}
const f = (v: unknown): R => (typeof v === "object" && v !== null ? { ...v } : undefined) ?? {};
const g = (v: unknown): R => (typeof v === "object" && v !== null ? { ...v } : null) || { q: 2 };
for (const v of vs) console.log(f(v), g(v));`,
  },
  {
    id: "defaulted-spread-in-a-map-slot",
    src: `${SPREAD}
const f = (a: unknown, b: unknown): R =>
  (typeof a === "object" && a !== null ? { ...a } : undefined) ?? (typeof b === "object" && b !== null ? { ...b } : null) ?? {};
const h = (m: { b?: number } | undefined, v: object): R => m ?? { ...v };
for (const v of vs) console.log(f(v, 1), f(1, v));
console.log(h(undefined, vs[0] as object), h({ b: 3 }, {}));`,
  },
  {
    id: "spread-or-a-default-in-a-map-slot",
    src: `${SPREAD}
const f = (c: boolean, v: object): R => (c ? { ...v, k: 1 } : null) || { q: 2 };
console.log(f(true, vs[0] as object), f(false, {}));`,
  },
  {
    // The slot has no null, but `b` may be one: the second `||` drops it.
    id: "null-beside-a-spread-between-two-ors",
    src: `${SPREAD}
const need = (c: boolean, v: object): R => (c ? { ...v, k: 1 } : { k: 2 });
const g = (a: R | undefined, b: R | null, c: boolean, v: object): R => a || (c ? { ...v, k: 1 } : b) || { k: 2 };
console.log(need(true, {}), g({ x: 1 }, null, true, {}), g(undefined, { y: 1 }, false, {}), g(undefined, null, true, vs[0] as object), g(undefined, null, false, {}));`,
  },
  {
    id: "spread-after-and-in-a-map-slot",
    src: `${SPREAD}
const f = (c: boolean, d: boolean, v: object): R | false => c && (d ? { ...v, k: 1 } : { q: 2 });
console.log(f(true, true, vs[0] as object), f(true, false, {}), f(false, true, {}));`,
  },
  {
    // The program is lowered with the keys kept for `f`: the defaults of
    // `g` and `h`, which are no map, still have the types of their slots.
    id: "list-default-beside-a-kept-spread",
    src: `${SPREAD}
const f = (c: boolean, v: object): R => (c ? { ...v, k: 1 } : { k: 2 });
const g = (m: R | undefined): R | unknown[] => m ?? [1, "a"];
const h = (m: R | undefined): R | [number, string?] => m ?? [1];
console.log(f(true, vs[0] as object), f(false, {}), g(undefined), g({ q: 1 }), h(undefined));`,
  },
];

describe.each(["wasm", "wasm-native"] as const)("a ?? b of a wider type than a's (%s)", (backend) => {
  for (const row of ROWS) {
    test(row.id, { timeout: 120_000 }, () => check(row, backend));
  }
});
