/* GH #856: a test that only asks whether a member is there never calls the
 * getter that supplies it (the presence helper of lowering/dual-pass.ts), and
 * answers true for an accessor whatever its getter returns.
 *
 * GH #886: the same for Object.isFrozen/isSealed, which also tell an
 * accessor property from a data one. */
import { describe, test } from "vitest";
import { checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("dual-presence");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUNS: Row[] = [
  row(
    "DP-01 `in`, Object.keys and for-in answer for a getter, a getter returning undefined, a setter and a data value, running nothing",
    `interface T { u: number | undefined }
let runs = 0;
const g: T = { get u(): number | undefined { runs++; return 2; } };
const h: T = { get u(): number | undefined { runs++; return undefined; } };
const s: T = { set u(v: number | undefined) { runs++; } };
const d: T = { u: undefined };
function mk(): T { runs += 100; return h; }
for (const x of [g, h, s, d]) {
  console.log("in", "u" in x, runs);
  console.log("keys", Object.keys(x), runs);
  for (const k in x) console.log("forin", k, runs);
}
console.log("u" in mk(), runs);
console.log(g.u, h.u, s.u, runs);
`,
  ),
  row(
    "DP-02 the same for members whose type has no undefined, in a program where a checked value can lack a key",
    `interface P { n: number; o: { q: number }; b: boolean; s: string; f: () => number; k: number | null }
let runs = 0;
const g: P = { get n(): number { runs++; return 2; }, get o(): { q: number } { runs++; return { q: 1 }; }, get b(): boolean { runs++; return true; }, get s(): string { runs++; return "s"; }, get f(): () => number { runs++; return () => 1; }, get k(): number | null { runs++; return null; } };
const w: P = { set n(v: number) { runs++; }, set o(v: { q: number }) { runs++; }, set b(v: boolean) { runs++; }, set s(v: string) { runs++; }, set f(v: () => number) { runs++; }, set k(v: number | null) { runs++; } };
for (const x of [g, w]) {
  console.log("n" in x, "o" in x, "b" in x, "s" in x, "f" in x, "k" in x, runs);
  console.log(Object.keys(x), runs);
  for (const k in x) console.log(k, runs);
}
interface Z { z: number; y: number }
const z = JSON.parse('{"y":1}') as Z;
console.log("z" in z, "y" in z);
`,
  ),
  row(
    "DP-03 through a Partial view: an accessor's key is there whatever the getter returns, a missing key is not",
    `interface T { u: number | undefined; a: number }
type Q = Partial<T>;
let runs = 0;
const g: T = { get u(): number | undefined { runs++; return undefined; }, a: 1 };
const s: T = { set u(v: number | undefined) { runs++; }, a: 1 };
const q: Q = g;
const qs: Q = s;
const p: { a?: number } = { a: 4 };
const e: Q = p;
for (const x of [q, qs, e]) console.log("u" in x, "a" in x, runs);
console.log("u" in g, "u" in s, runs);
`,
  ),
  row(
    "DP-04 `in` on a field, a call result (evaluated once), a generic parameter, in a filter and as a guard",
    `interface T { u: number | undefined; n: number }
class Box { t: T; constructor(t: T) { this.t = t; } }
let runs = 0;
const g: T = { get u(): number | undefined { runs++; return undefined; }, get n(): number { runs++; return 1; } };
const b = new Box(g);
let calls = 0;
function get(): T { calls++; return g; }
console.log("u" in b.t, "u" in get(), calls, runs);
const key: string = ["u", "n"][0]!;
if (!("u" in g)) console.log("no"); else console.log("yes", runs);
const list = [g, { u: 1, n: 2 } as T].filter((x) => "u" in x);
console.log(list.length, runs);
Object.freeze(b);
console.log("u" in b.t, runs, key);
function gen<X extends T>(x: X): boolean { return "u" in x; }
console.log(gen(g), runs);
`,
  ),
  row(
    "DP-05 assert.deepStrictEqual runs each getter once per comparison: its key check runs none",
    `import assert from "node:assert";
interface T { u: number | undefined; n: number }
let runs = "";
const log = (label: string): void => { console.log(label, runs.split("").sort().join("")); };
const g: T = { get u(): number | undefined { runs += "u"; return undefined; }, get n(): number { runs += "n"; return 1; } };
const h: T = { get u(): number | undefined { runs += "U"; return undefined; }, get n(): number { runs += "N"; return 1; } };
assert.deepStrictEqual(g, h);
log("both getters");
assert.deepStrictEqual(g, { u: undefined, n: 1 } as T);
log("getter and data");
`,
  ),
  row(
    "DP-06 a read, destructuring with a default or a rest, and JSON.stringify still run the getter, as often and in the same order",
    `interface P { n: number; u: number | undefined }
let runs = "";
const g: P = { get n(): number { runs += "n"; return 2; }, get u(): number | undefined { runs += "u"; return undefined; } };
const { u, n } = g; console.log(u, n, runs);
const { n: nn, ...rest } = g; console.log(nn, rest, runs);
console.log(JSON.stringify(g), runs);
const { u: dd = 7 } = g; console.log(dd, runs);
console.log(g, runs);
const k: keyof P = "u"; console.log(k in g, runs);
`,
  ),
  row(
    "DP-07 optional and data members and an `any` receiver answer as before beside a dual member",
    `let runs = 0;
interface T { u: number | undefined }
const typed: T = { get u(): number | undefined { runs++; return undefined; } };
const a: any = { u: 1, p: undefined };
const o: { u?: number; w: number } = { w: 1 };
const o2: { u?: number; w: number } = { u: 3, w: 1 };
const o3: { d: number | undefined } = { d: undefined };
console.log("u" in typed, "u" in a, "p" in a, "z" in a, runs);
console.log("u" in o, "u" in o2, "w" in o, "d" in o3, Object.keys(o), Object.keys(o2), Object.keys(o3), runs);
`,
  ),
  row(
    "DP-08 isFrozen/isSealed through a Partial view run no getter or setter, at every level (GH #886)",
    `interface T { u: number | undefined; n: number | undefined }
let runs = "";
function mk(k: number): T {
  if (k === 0) return { get u(): number | undefined { runs += "u"; return undefined; }, get n(): number | undefined { runs += "n"; return 1; } };
  if (k === 1) return { set u(v: number | undefined) { runs += "U"; }, set n(v: number | undefined) { runs += "N"; } };
  if (k === 2) return { get u(): number | undefined { runs += "u"; return 3; }, set u(v: number | undefined) { runs += "U"; }, get n(): number | undefined { runs += "n"; return undefined; }, set n(v: number | undefined) { runs += "N"; } };
  if (k === 3) return { u: undefined, n: 1 };
  return { get u(): number | undefined { runs += "u"; throw new Error("boom"); }, n: 2 };
}
for (let k = 0; k < 5; k++) for (let level = 0; level < 4; level++) {
  const q: Partial<T> = mk(k);
  if (level === 1) Object.preventExtensions(q);
  if (level === 2) Object.seal(q);
  if (level === 3) Object.freeze(q);
  console.log(k, level, Object.isFrozen(q), Object.isSealed(q), Object.isExtensible(q), "[" + runs + "]");
}
`,
  ),
  row(
    "DP-09 sealed beside an accessor, a data field holding a value answers, wherever it sorts",
    `interface T { a: number | undefined; m: number | undefined; z: number | undefined }
let runs = "";
const get = (): number | undefined => { runs += "g"; return 1; };
const first: T = { get a() { return get(); }, m: undefined, z: 5 };
const last: T = { a: 5, m: undefined, get z() { return get(); } };
const middle: T = { a: undefined, get m() { return get(); }, z: 5 };
for (const g of [first, last, middle]) {
  const q: Partial<T> = g;
  Object.seal(q);
  console.log(Object.isFrozen(q), Object.isSealed(q), "[" + runs + "]");
}
`,
  ),
  row(
    "DP-10 beside an accessor, a data field holding undefined stops nothing unless sealed isFrozen needs it",
    `interface T { n: number | undefined; u: number | undefined }
let runs = "";
for (let level = 0; level < 4; level++) {
  const g: T = { get n(): number | undefined { runs += "n"; return 1; }, u: undefined };
  const q: Partial<T> = g;
  if (level === 1) Object.preventExtensions(q);
  if (level === 2) Object.seal(q);
  if (level === 3) Object.freeze(q);
  if (level !== 2) console.log(Object.isFrozen(q));
  console.log(Object.isSealed(q), Object.isExtensible(q), "[" + runs + "]");
}
`,
  ),
];

/** Sealed, isFrozen asks whether any data property exists. With an accessor
 * beside data fields that all hold undefined, the shape cannot tell an
 * absent one (Node: true) from a present one (Node: false). */
const sealedQuery = (id: string, g: string): Row => row(
  id,
  `interface T { n: number | undefined; u: number | undefined }
const full: T = { get n(): number | undefined { return 1; }, u: undefined };
const g: Partial<T> = ${g};
const q: Partial<T> = g;
Object.seal(q);
console.log(Object.isSealed(q));
console.log(Object.isFrozen(q), full.u);`,
);

const STOPS: Row[] = [
  sealedQuery("DP-11 present and undefined", "full"),
  sealedQuery("DP-12 absent", "{ get n(): number | undefined { return 1; } }"),
];

describe("a presence test never runs the getter of a dual member (GH #856)", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});

describe("sealed isFrozen beside an accessor stops by name on an ambiguous data field (SEMANTICS.md S091)", () => {
  for (const r of STOPS) {
    test(r.id, async () => {
      const fence = "Object.isFrozen/isSealed of an optional field holding undefined on a non-extensible object";
      await checkFenced(scratch, r, "wasm", "true\n", fence);
      await checkFenced(scratch, r, "wasm-native", "true\n", fence);
    });
  }
});
