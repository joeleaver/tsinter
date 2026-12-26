/* Types that many paths lead to: each is asked about once (GH #1047). Asked
 * again at each place that names it, the time grew exponentially with the
 * number of types, for `console.log` (src/frontend/lowering/inspect/support.ts)
 * and for JSON of a record with getters (src/frontend/lowering/builtins/
 * accessor-json.ts). */
import { describe, expect, test } from "vitest";
import type { IrType } from "../src/ir/nodes.js";
import { inspectSupport } from "../src/frontend/lowering/inspect/support.js";
import { check } from "./two-lane-rows.js";

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const record = (id: number): IrType => ({ kind: "record", shapeId: `r${id}` }) as unknown as IrType;

/** `inspectSupport` for the first of some records, each with the members
 * `next` names, and how often a record was looked up. */
const asked = (next: (i: number) => IrType[]): { why: string | null; times: number } => {
  let times = 0;
  const get = (id: string): unknown => {
    times++;
    return { id, fields: next(Number(id.slice(1))).map((type, i) => ({ name: `f${i}`, type })) };
  };
  const L = { shapes: { get }, unions: { get: () => undefined }, classes: { get: () => undefined }, fmt: (t: IrType) => t.kind };
  return { why: inspectSupport(L as unknown as Parameters<typeof inspectSupport>[0], record(0)), times };
};

test("each record is looked up once, in a cycle and in a chain", () => {
  const list = (elem: IrType): IrType => ({ kind: "array", elem });
  expect(asked((i) => [record((i + 1) % 18), list(record((2 * i + 1) % 18)), record((i + 5) % 18)])).toEqual({ why: null, times: 18 });
  expect(asked((i) => (i < 17 ? [record(i + 1), list(record(i + 1))] : []))).toEqual({ why: null, times: 18 });
});

test("a member with no form is found behind a record met before", () => {
  const bytes = { kind: "bytes", elem: "u8" } as IrType;
  // r0 { r1, r1, r2 }, r1 { r0 }, r2 { r1, bytes }
  const { why } = asked((i) => [[record(1), record(1), record(2)], [record(0)], [record(1), bytes]][i]!);
  expect(why).toContain("typed arrays inside composites");
});

const PRE = "async function f(): Promise<Uint8Array> { return new Uint8Array([1]); }\n";
const NAMING = `${range(30).map((i) => `type A${i} = { m${i}: number; l: A${(i + 1) % 30}[]; r: A${(2 * i + 1) % 30}[]; u: A${(i + 3) % 30} | A${(i + 5) % 30} | string };`).join("\n")}
${PRE}function run(): void {
  let q = null; q = f(); void q;
  let x = null;
  const a: A0 = { m0: 1, l: [{ m1: 2, l: [], r: [], u: "t" }], r: [], u: "s" };
  x = a;
  console.log(x);
}
run();`;
/** The pair of the pair ... of a getter's record, 24 deep: never made. */
const GETTERS = `interface G { readonly v: number; readonly w: number }
const g = (n: number): G => ({ get v() { return n; }, w: n + 1 });
${range(24).map((i) => `interface P${i} { readonly b: ${i === 0 ? "G" : `P${i - 1}`}; readonly a: ${i === 0 ? "G" : `P${i - 1}`} }`).join("\n")}
const two: P1 = { b: { b: g(1), a: g(2) }, a: { b: g(3), a: g(4) } };
console.log(JSON.stringify(two));
const deep: P23[] = [];
for (const p of deep) console.log(JSON.stringify(p));`;

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  test("30 types that name each other, printed through a `let` typed by its writes", { timeout: 60_000 }, () => check({ id: "naming", src: NAMING }, backend));
  test("JSON of a record whose getters many paths lead to", { timeout: 60_000 }, () => check({ id: "getters", src: GETTERS }, backend));
});
