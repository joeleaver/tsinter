/* GH #1055 (SEMANTICS.md S125 (Q)): adapters whose types nest. Two fields
 * of every level have the type below, so there are 2^24 ways down to the
 * lowest and 25 types: a judgement that goes every way does not end, one that
 * works each pair of types out once takes a moment (hence no tighter limit
 * than the files' own). And types that contain themselves, entered from
 * either end. */
import { describe, expect, test } from "vitest";
import { WidthPlanning } from "../src/frontend/lowering/width-planning.js";
import { defineWidthRows, type Row } from "./width-identity-rows.js";

const LEVELS = 24;
const COPY = /only by a copy the program could tell from the object JavaScript shares, SEMANTICS\.md S125 .*\[SC1090 at a call through a function-typed slot\]/;
const NOT_A_COPY = /invoked through a .* slot \((the parameter types|parameter \d+) cannot convert .*\[SC1090 at a call through a function-typed slot\]/;
const STOPS = { stdout: "start\n", text: NOT_A_COPY };
const NAME = `type Name = string | { kind: string };`;

/** The types `L0`… and their wider `W0`…, `level(k, X)` the members of level
 * k, whose level below is `X`k-1. */
const nest = (level: (below: string) => string, bottom: (names: string, own: string) => string): string => {
  const out = [NAME, `interface L0 { ${bottom("string[]", "L")} }`, `interface W0 { ${bottom("readonly Name[]", "W")} }`];
  for (let k = 1; k <= LEVELS; k++) for (const X of ["L", "W"]) out.push(`interface ${X}${k} { ${level(`${X}${k - 1}`)} }`);
  return out.join("\n");
};
const names = (type: string): string => `v: ${type}`;
/** One way down, by turns: `q.a!.b!.a!`…, and the value that has it. */
const way = Array.from({ length: LEVELS }, (_, i) => (i % 2 === 0 ? "a" : "b"));
const chain = (none: string): string => `const l0: L0 = { v: ["p", "q"] };\n${way.map((_, i) => {
  const side = way[LEVELS - 1 - i]!;
  return `const l${i + 1}: L${i + 1} = { ${side}: l${i}${none === "" ? "" : `, ${side === "a" ? "b" : "a"}: ${none}`} };`;
}).join("\n")}`;
const down = `q.${way.join("!.")}!.v`;

const ROWS: Row[] = [
  // ── each level twice in the one above ─────────────────────────────
  {
    id: "AN-01-two-fields",
    src: `${nest((X) => `a: ${X}; b: ${X}`, names)}
interface Api { f(q: L${LEVELS}): number }
const api: Api = { f: (q: W${LEVELS}) => (q.a === undefined ? 0 : 1) };
console.log("start", typeof api.f);
export {};`,
  },
  {
    id: "AN-02-two-fields-or-null",
    src: `${nest((X) => `a: ${X} | null; b: ${X} | null`, names)}
interface Api { f(q: L${LEVELS}): number }
const api: Api = { f: (q: W${LEVELS}) => { let n = q.b === null ? 1 : 2; for (const v of ${down}) n += v === "q" ? 10 : 100; return n; } };
${chain("null")}
console.log("start");
console.log(api.f(l${LEVELS}));
export {};`,
  },
  {
    id: "AN-03-two-optional-fields",
    src: `${nest((X) => `a?: ${X}; b?: ${X}`, names)}
interface Api { f(q: L${LEVELS}): number }
const api: Api = { f: (q: W${LEVELS}) => (q.b === undefined ? 1 : 2) + ${down}.length };
${chain("")}
console.log("start");
console.log(api.f(l${LEVELS}));
export {};`,
  },
  {
    id: "AN-04-a-union-of-two-records",
    src: `${NAME}
interface LX0 { x: number; v: string[] }
interface LY0 { y: number; v: string[] }
interface WX0 { x: number; v: readonly Name[] }
interface WY0 { y: number; v: readonly Name[] }
${Array.from({ length: LEVELS }, (_, i) => ["L", "W"].map((S) => ["X", "Y"].map((T) =>
    `interface ${S}${T}${i + 1} { ${T.toLowerCase()}: number; a: ${S}X${i} | ${S}Y${i} | null; b: ${S}X${i} | ${S}Y${i} | null }`).join("\n")).join("\n")).join("\n")}
interface Api { f(q: LX${LEVELS}): number }
const api: Api = { f: (q: WX${LEVELS}) => (q.a === null ? 1 : 2) + (q.b === null ? 10 : 20) };
const y0: LY0 = { y: 0, v: ["p"] };
const x1: LX1 = { x: 1, a: null, b: y0 };
${Array.from({ length: LEVELS - 1 }, (_, i) => `const x${i + 2}: LX${i + 2} = { x: 1, a: x${i + 1}, b: null };`).join("\n")}
console.log("start");
console.log(api.f(x${LEVELS}));
export {};`,
  },
  {
    // (An array of copies is not followed.)
    id: "AN-05-two-arrays",
    src: `${nest((X) => `a: ${X}[]; b: ${X}[]`, names)}
interface Api { f(q: L${LEVELS}): number }
const api: Api = { f: (q: W${LEVELS}) => q.a.length };
console.log("start");
console.log(api.f({ a: [], b: [] }));
export {};`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AN-06-a-result",
    src: `${nest((X) => `a: ${X} | null; b: ${X} | null`, names)}
interface Api { get(n: number): W${LEVELS} }
const api: Api = { get: (n: number): L${LEVELS} => ({ a: null, b: null }) };
console.log("start");
console.log(api.get(1).a === null);
export {};`,
  },
  // ── a type that contains itself, below them or around them ────────
  {
    id: "AN-10-over-a-type-that-contains-itself",
    src: `${nest((X) => `a: ${X} | null; b: ${X} | null`, (type, own) => `v: ${type}; next: ${own}0 | null`)}
interface Api { f(q: L${LEVELS}): number }
const api: Api = { f: (q: W${LEVELS}) => (q.a === null ? 1 : 2) };
console.log("start");
console.log(api.f({ a: null, b: null }));
export {};`,
    stops: STOPS,
  },
  {
    id: "AN-11-the-lowest-holds-the-highest",
    src: `${nest((X) => `a: ${X} | null; b: ${X} | null`, (type, own) => `v: ${type}; top: ${own}${LEVELS} | null`)}
interface Api { f(q: L${LEVELS}): number; g(q: L0): number }
const api: Api = { f: (q: W${LEVELS}) => (q.a === null ? 1 : 2), g: (q: W0) => q.v.length };
console.log("start");
console.log(api.g({ v: ["p"], top: null }), api.f({ a: null, b: null }));
export {};`,
    stops: STOPS,
  },
  // ── two types that contain each other, from both ends ─────────────
  ...["f({ v: [\"p\"], b: null })", "g({ w: [\"p\"], a: null })"].map((call, i): Row => ({
    id: `AN-2${i}-each-in-the-other-from-${i === 0 ? "one" : "the-other"}-end`,
    src: `${NAME}
interface A { v: string[]; b: B | null }
interface B { w: string[]; a: A | null }
interface WA { v: readonly Name[]; b: WB | null }
interface WB { w: readonly Name[]; a: WA | null }
interface Api { f(q: A): number; g(q: B): number }
const api: Api = { f: (q: WA) => q.v.length, g: (q: WB) => q.w.length };
console.log("start");
console.log(api.${call});
export {};`,
    stops: STOPS,
  })),
  {
    // (The part that contains itself moves as it is.)
    id: "AN-22-each-in-the-other-not-copied",
    src: `${NAME}
interface Ping { n: number; pong: Pong | null }
interface Pong { m: number; ping: Ping | null }
interface Api { f(q: { at: Ping; v: string[] }): number; g(q: { at: Pong; v: string[] }): number }
const api: Api = {
  f: (q: { at: Ping; v: readonly Name[] }) => q.at.n + q.v.length,
  g: (q: { at: Pong; v: readonly Name[] }) => q.at.m + q.v.length,
};
const ping: Ping = { n: 1, pong: null };
const pong: Pong = { m: 2, ping };
ping.pong = pong;
console.log("start");
console.log(api.f({ at: ping, v: ["p"] }), api.g({ at: pong, v: ["p", "q"] }));
export {};`,
  },
  {
    // `X` into `Z` is asked about, begins no end (its `next`), and fails on
    // `extra`: `Y` is the arm. What was assumed of `next` on the way is not
    // the answer for `X | null` into `Z | null` anywhere else.
    id: "AN-23-an-arm-that-contains-itself-is-not-taken",
    src: `${NAME}
interface X { v: string[]; next: X | null }
interface Y { v: readonly Name[] }
interface Z { v: readonly Name[]; next: Z | null; zextra: number }
interface Api { f(q: { a: X; b: X }): number }
const api: Api = { f: (q: { a: Y | Z; b: Y | Z }) => (q.a === null ? 1 : 2) };
const x: X = { v: ["p"], next: null };
x.next = x;
console.log("start");
console.log(api.f({ a: x, b: { v: [], next: x } }));
export {};`,
  },
];

defineWidthRows("GH #1055 adapters whose types nest", ROWS);

/* The memory itself, against working everything out: over made-up pairs, each
 * of which holds when the pairs inside it do ("every"), or when exactly one
 * does (as a record finds its arm in a union), one in progress being taken
 * to hold. */
describe("WidthPlanning", () => {
  interface Pair { of: "every" | "one"; inside: number[]; fails: boolean }
  const ask = (pairs: Pair[], at: number, planning: WidthPlanning): boolean => {
    const key = String(at);
    return planning.worked(key, () => {
      if (planning.has(key)) return true;
      const pair = pairs[at]!;
      if (pair.fails) return false;
      planning.add(key);
      try {
        return pair.of === "every" ? pair.inside.every((x) => ask(pairs, x, planning)) : pair.inside.filter((x) => ask(pairs, x, planning)).length === 1;
      } finally {
        planning.delete(key);
      }
    });
  };

  test("gives the answers that working each out anew gives", () => {
    let seed = 1;
    const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    let holds = 0;
    for (let round = 0; round < 3000; round++) {
      const size = 2 + next(6);
      const pairs = Array.from({ length: size }, (): Pair => ({
        of: next(2) === 0 ? "every" : "one",
        inside: Array.from({ length: next(4) }, () => next(size)),
        fails: next(6) === 0,
      }));
      const all = pairs.map((_, i) => i);
      const anew = all.map((i) => ask(pairs, i, new WidthPlanning()));
      const planning = new WidthPlanning();
      expect(planning.once(() => [...all, ...all].map((i) => ask(pairs, i, planning))), JSON.stringify(pairs)).toEqual([...anew, ...anew]);
      holds += anew.filter((x) => x).length;
    }
    expect(holds).toBeGreaterThan(1000);
  });

  test("works a pair out once, and forgets it afterwards", () => {
    const pairs = Array.from({ length: 40 }, (_, i): Pair => ({ of: "every", inside: i === 0 ? [] : [i - 1, i - 1], fails: false }));
    const planning = new WidthPlanning();
    expect(planning.once(() => ask(pairs, 39, planning))).toBe(true);
    pairs[0]!.fails = true;
    expect(planning.once(() => ask(pairs, 39, planning))).toBe(false);
  });
});
