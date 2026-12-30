/* `a ?? b` where the left's type enters the default's array type
 * (exprs/nullish.ts, tuple-arms.ts): the result is the left itself, on both
 * WasmGC lanes. Every row but the last once needed a copy that a program
 * could tell from the left.
 *
 * And `m ?? {}` in a slot wider than m's type (exprs/empty-literal.ts, #1313):
 * the empty literal is built as m's type, a map.
 *
 * And `c ? { ...v } : {}`, `(c ? { ...v } : null) ?? {}`, `m ?? { ...v }` in the
 * slot of a map (exprs/slot-map.ts, #1323): the object keeps the keys the
 * checker's type `{}` does not name. Under `satisfies` a map is no slot, and in
 * the slot `R | K` a value of type K is a K: it keeps its own type. So does an
 * object with a `then` to call. */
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
    id: "defaulted-spread-in-a-map-slot",
    src: `${SPREAD}
const f = (a: unknown, b: unknown): R =>
  (typeof a === "object" && a !== null ? { ...a } : undefined) ?? (typeof b === "object" && b !== null ? { ...b } : null) ?? {};
const g = (a: unknown): R => (typeof a === "object" && a !== null ? { ...a } : null) || {};
const h = (m: { b?: number } | undefined, v: object): R => m ?? { ...v };
for (const v of vs) console.log(f(v, 1), f(1, v), g(v));
console.log(h(undefined, vs[0] as object), h({ b: 3 }, {}));`,
  },
  {
    id: "conditional-spread-in-a-dynamic-slot",
    src: `${SPREAD}
const f = (v: unknown): Record<string, any> => (typeof v === "object" && v !== null ? { ...v } : {});
const g = (v: unknown): object | null => (typeof v === "object" && v !== null ? { ...v } : null);
for (const v of vs) console.log(f(v)["b"], Object.keys(f(v)), g(v));`,
  },
  {
    id: "a-map-that-only-checks",
    src: `${SPREAD}
const f = (c: boolean, m: { k: number } | undefined, v: object) => {
  const s = (c ? { ...v, k: 1 } : { ...v, k: 2 }) satisfies R;
  const t = { o: m ?? { ...v, k: 3 } } satisfies { o: R };
  const g = () => (c && (m ? { ...v, k: 4 } : { ...v, k: 5 })) satisfies R | false;
  const u = g();
  return s.k + t.o.k * 10 + (u ? u.k * 100 : 0);
};
console.log(f(true, undefined, {}), f(false, { k: 7 }, {}), f(true, { k: 7 }, {}));
interface K { k: number }
const either = (m: K | undefined, v: object) => { const r: R | K = m ?? { ...v, k: 2 }; return r.k + 1; };
const cast = async (c: boolean, v: object): Promise<R | K> => (c ? { ...v, k: 1 } : { ...v, k: 2 });
console.log(either({ k: 1 }, vs[0] as object), either(undefined, vs[0] as object), ((await cast(true, vs[0] as object)) as K).k);
const g = async (c: boolean, v: object): Promise<R> => (c ? { ...v } : {});
console.log(Object.keys(await g(true, { then: (done: (x: object) => void) => done({}) })).length);
export {};`,
  },
];

describe.each(["wasm", "wasm-native"] as const)("a ?? b of a wider type than a's (%s)", (backend) => {
  for (const row of ROWS) {
    test(row.id, { timeout: 120_000 }, () => check(row, backend));
  }
});
