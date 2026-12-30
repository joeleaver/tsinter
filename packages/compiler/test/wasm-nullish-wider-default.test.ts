/* `a ?? b` where the left's type enters the default's array type
 * (exprs/nullish.ts, tuple-arms.ts): the result is the left itself, on both
 * WasmGC lanes. Every row but the last once needed a copy that a program
 * could tell from the left.
 *
 * And `m ?? {}` in a slot wider than m's type (exprs/empty-literal.ts, #1313):
 * the empty literal is built as m's type. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const MAKE = `const make = (b: boolean): [number, number] | undefined => b ? [1, 2] : undefined;
const d: number[] = [3];`;

const NAMES = "const names = (given: Readonly<Record<string, unknown>>): string => Object.keys(given).map((k) => `${k}=${String(given[k])}`).join();";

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
const b = (m?: { a?: string; b?: number }): string => names(m ?? {});
console.log(a(), a({ to: "Ada" }), b(), b({ b: 1 }));`,
  },
  {
    // S125: a number must not get into the map of strings.
    id: "empty-literal-default-written",
    src: `const f = (m?: Record<string, string>): void => { const r: Record<string, unknown> = m ?? {}; r["n"] = 5; console.log(r, m); };
f(); f({ a: "x" });`,
    refuses: /SC1090/,
    refusesText: /S125/,
  },
];

describe.each(["wasm", "wasm-native"] as const)("a ?? b of a wider type than a's (%s)", (backend) => {
  for (const row of ROWS) {
    test(row.id, { timeout: 120_000 }, () => check(row, backend));
  }
});
