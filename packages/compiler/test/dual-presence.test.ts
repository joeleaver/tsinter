/* GH #856: a test that only asks whether a member is there never calls the
 * getter that supplies it (the presence helper of lowering/dual-pass.ts), and
 * answers true for an accessor whatever its getter returns. */
import { describe, test } from "vitest";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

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
];

describe("a presence test never runs the getter of a dual member (GH #856)", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});
