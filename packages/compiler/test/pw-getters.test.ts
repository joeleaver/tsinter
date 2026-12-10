/* Getters as data members, PR 1: dual members (types/dual-members.ts,
 * lowering/dual-pass.ts), the fresh-literal slot of an integrity call
 * (types/fresh-literal-slot.ts), accessor entries in print/keys/JSON
 * (inspect/accessor-record.ts, accessor-members.ts,
 * builtins/accessor-json.ts) and tuple indexing by a union of literal
 * indices (exprs/tuple-union-index.ts). The corpus programs 3100-3106 run
 * the surfaces against Node; these rows pin the edges and the shapes that
 * refuse by name at build time. */
import { describe, test } from "vitest";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("pw-getters");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUNS: Row[] = [
  row(
    "PWG-01 a dual member of record type: the getter answers a fresh record each read, the field a fixed one",
    `interface V { x: number }
interface Body { readonly pos: V; readonly id: number }
let n = 0;
const live: Body = { get pos() { n++; return { x: n }; }, id: 1 };
const fixed: Body = { pos: { x: 9 }, id: 2 };
const xs = [live, fixed].map((b) => b.pos.x + b.pos.x);
console.log(xs.join(","), n, live.pos === live.pos, fixed.pos === fixed.pos);
console.log(live, fixed, JSON.stringify(live), JSON.stringify(fixed));
`,
  ),
  row(
    "PWG-02 a getter throwing propagates through a read, a print-free JSON, and a destructuring",
    `interface T { readonly v: number; readonly w: number }
const t: T = { get v(): number { throw new RangeError("no v"); }, w: 1 };
try { console.log(t.v); } catch (e) { console.log(e instanceof RangeError, (e as Error).message); }
try { const { w, v } = t; console.log(w, v); } catch (e) { console.log("destructure", (e as Error).message); }
try { console.log(JSON.stringify([t].length), JSON.stringify(t)); } catch (e) { console.log("json", (e as Error).message); }
console.log(t);
`,
  ),
  row(
    "PWG-03 a setter-only member reads undefined through Object.keys/JSON and prints [Setter]; the data form prints its value",
    `interface S { sink: number; tag: string }
let got = 0;
const s: S = { set sink(v: number) { got = v; }, tag: "s" };
s.sink = 4;
console.log(got, Object.keys(s), JSON.stringify(s), s);
`,
  ),
  row(
    "PWG-04 a width copy into a narrower interface keeps the non-dual members; the dual member stays live on the original",
    `interface Knob { scale: number; label: string }
interface Labelled { label: string }
let b = 1;
const k: Knob = { get scale() { return b; }, set scale(v: number) { b = v; }, label: "k" };
const l: Labelled = k;
b = 5;
console.log(l.label, k.scale);
`,
  ),
  row(
    "PWG-05 a frozen literal's getter stays live through a parameter, an array and a return",
    `interface Tick { readonly dt: number }
let dt = 1;
const mk = (): Tick => Object.freeze({ get dt() { return dt; } });
const ticks: Tick[] = [mk(), Object.freeze({ dt: 7 })];
const sum = (ts: Tick[]): number => ts.reduce((a, t) => a + t.dt, 0);
console.log(sum(ticks));
dt = 3;
console.log(sum(ticks), ticks);
`,
  ),
  row(
    "PWG-06 tuple union index over a tuple of records, a nested tuple, and a literal-typed const",
    `const pairs: readonly (readonly [{ i: number }, { i: number }])[] = [[{ i: 1 }, { i: 2 }], [{ i: 3 }, { i: 4 }]];
const side = (which: 0 | 1): number[] => pairs.map((p) => p[which].i);
console.log(side(0), side(1));
const grid: [[number, number], [number, number]] = [[1, 2], [3, 4]];
const cell = (r: 0 | 1, c: 0 | 1): number => grid[r][c];
console.log(cell(0, 1), cell(1, 0));
`,
  ),
  row(
    "PWG-07 (review) an object rest over a dual record copies the getter's value, not the getter; later changes do not reach it",
    `interface Knob { scale: number; label: string }
let n = 2;
const g: Knob = { scale: 0, label: "g" };
const k: Knob = { get scale() { return n; }, label: "k" };
const { label, ...rest } = k;
const { label: l2, ...rest2 } = g;
n = 9;
console.log(label, rest, rest.scale, JSON.stringify(rest), l2, rest2, k.scale);
`,
  ),
  row(
    "PWG-08 (review) assert.deepStrictEqual compares a dual member's value and a pure getter's answer, never the closures",
    `import assert from "node:assert";
interface Knob { scale: number; label: string }
let n = 2;
const g: Knob = { get scale() { return 2; }, label: "g" };
const g2: Knob = { get scale() { return n; }, label: "g" };
const h: Knob = { scale: 2, label: "g" };
const eq = (a: Knob, b: Knob): string => { try { assert.deepStrictEqual(a, b); return "eq"; } catch { return "neq"; } };
console.log(eq(g, g2), eq(g, h), eq(h, g2));
n = 3;
console.log(eq(g, g2), eq(g, h));
const p = { get v() { return n; }, w: 1 };
const q = { get v() { return 3; }, w: 1 };
const peq = (a: typeof p, b: typeof p): string => { try { assert.deepStrictEqual(a, b); return "eq"; } catch { return "neq"; } };
console.log(peq(p, q));
n = 4;
console.log(peq(p, q));
`,
  ),
];

const REFUSALS: { row: Row; expected: string }[] = [
  {
    row: row(
      "PWG-R1 a keyed read by a run-time key of a record with a dual member refuses by name (the accessor slots leave the fields no one common type)",
      `interface P { a: number; b: number }
const p: P = { get a() { return 1; }, b: 2 };
const key: keyof P = Math.random() > 2 ? "a" : "b";
console.log(p[key]);
`,
    ),
    expected: "SC1090 dynamic keyed reads of '{ get a(): number; set a(number); a: number; b: number }'",
  },
  {
    row: row(
      "PWG-R2 a keyed write by a run-time key of a record with a dual member refuses by name",
      `interface P { a: number; b: number }
let s = 0;
const p: P = { get a() { return 1; }, set a(v: number) { s = v; }, b: 2 };
const key: keyof P = Math.random() > 2 ? "a" : "b";
p[key] = 3;
console.log(s);
`,
    ),
    expected: "SC1090 dynamic keyed writes to records without an index signature",
  },
  {
    row: row(
      "PWG-R3 Object.values/entries over an accessor-carrying record refuse by name",
      `interface P { a: number; b: number }
const p: P = { get a() { return 1; }, b: 2 };
console.log(Object.values(p));
`,
    ),
    expected: "SC1090 Object.values over values and entries of records carrying get/set accessors",
  },
  {
    row: row(
      "PWG-R4 an accessor satisfying an OPTIONAL data member keeps the refusal (the key comes and goes)",
      `interface O { v?: number }
const o: O = { get v() { return 1; } };
console.log(o.v);
`,
    ),
    expected: "SC1090 a get/set accessor satisfying the data property 'v'",
  },
  {
    row: row(
      "PWG-R5 a program's own generic identity keeps the literal's own shape: the copy into the dual shape refuses by name",
      `interface C { readonly dt: number }
const id = <T>(x: T): T => x;
const a: C = { get dt() { return 1; } };
const b: C = id({ get dt() { return 2; } });
console.log(a.dt, b.dt);
`,
    ),
    expected: "a copy would freeze one getter answer",
  },
  {
    row: row(
      "PWG-R6 a width copy into a type whose member is plain data refuses by name (it would freeze one getter answer)",
      `interface Knob { readonly scale: number; readonly label: string }
interface Scaled { readonly scale: number }
const k: Knob = { get scale() { return 1; }, label: "k" };
const plain: Scaled = { scale: 2 };
const s: Scaled = k;
console.log(s.scale, plain.scale);
`,
    ),
    expected: "a copy would freeze one getter answer",
  },
  {
    row: row(
      "PWG-R8 a width copy of a dual record whose plain field the program writes keeps S125's refusal",
      `interface Knob { scale: number; label: string }
interface Labelled { label: string }
let b = 1;
const k: Knob = { get scale() { return b; }, label: "k" };
const l: Labelled = k;
k.label = "m";
console.log(l.label, k.scale);
`,
    ),
    expected: "the program writes to the original's fields",
  },
  {
    row: row(
      "PWG-R7 a spread of an accessor-carrying record keeps its refusal",
      `interface P { a: number; b: number }
const p: P = { get a() { return 1; }, b: 2 };
const q = { ...p };
console.log(q.a);
`,
    ),
    expected: "SC1090",
  },
];

describe("getters as data members: dual members, fresh literals, accessor print/keys/JSON, tuple union index", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
});
