/* GH #1176: `for (const c of [aSet, bSet, aMap]) c.clear();`, a loop over a
 * literal of Sets and Maps of different types (frontend/lowering/stmts/
 * for-of-collections.ts), on both lanes against Node. Which lowerings such a
 * program takes: wasm-lowering-rounds.test.ts. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const HEAD = `interface Row { id: number; name: string }
const seen = new Set<number>([1, 2]);
const names = new Set<string>(["x"]);
const flags = new Set<boolean>([true]);
const rows = new Map<string, Row>([["k", { id: 1, name: "n" }]]);
const places = new Map<number, { at: number[] }>([[1, { at: [1] }]]);
const show = (): void => { console.log(seen.size, names.size, flags.size, rows.size, places.size); };
const says = (f: () => void): void => {
  try { f(); console.log("no throw"); }
  catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
};
`;
const DIFFERENT = /element type '(Set<number> \| Map<string, Row>|Map<string, Row> \| Set<number>)' does not compile/;

const ROWS: Row[] = [
  { id: "FC-1 three Sets and a Map", src: `${HEAD}for (const c of [seen, names, flags, rows]) c.clear();\nshow();` },
  { id: "FC-2 two Maps and a Set, in fields and locals", src: `${HEAD}class Board {
  private at = new Map<string, Row>([["a", { id: 1, name: "a" }]]);
  private taken = new Set<string>(["t"]);
  reset(): void {
    const marks = new Map<number, { n: number }>([[1, { n: 1 }]]);
    for (const c of [this.at, marks, this.taken]) c.clear();
    console.log(this.at.size, marks.size, this.taken.size);
  }
}
new Board().reset();` },
  { id: "FC-3 break, continue, return and labels", src: `${HEAD}const find = (n: number): string => {
  for (const c of [seen, names, rows]) {
    if (c.size === n) return "found";
    if (c.size > 1) continue;
    c.clear();
  }
  return "none";
};
console.log(find(7));
show();
for (const c of [names, seen, flags]) { if (c.size === 2) break; c.clear(); }
show();
outer: for (const n of [1, 2]) {
  for (const c of [seen, flags]) {
    if (c.size === n) continue outer;
    console.log(n, c.size);
  }
}` },
  { id: "FC-4 the elements are read once, before the first turn", src: `${HEAD}let a = new Set([1, 2]);
let m = new Map([["k", 1]]);
const [a0, m0] = [a, m];
for (const c of [a, m]) {
  a = new Set([7]);
  m = new Map([["n", 2]]);
  c.clear();
}
console.log(a0.size, m0.size, a.size, m.size);` },
  { id: "FC-5 an element that is undefined after all", src: `${HEAD}const none: Map<string, Row>[] = [];
says(() => { for (const c of [seen, none[0]!, names]) c.clear(); });
show();
says(() => { for (const c of [names, none[0]!]) console.log(c.size); });` },
  { id: "FC-6 size", src: `${HEAD}let text = "";
for (const c of [seen, names, rows]) {
  text += \`\${c.size}\`;
  if (c.size) c.clear();
  text += c.size + 5;
}
console.log(text);` },
  { id: "FC-7 passed on", src: `${HEAD}const sizeOf = (x: { size: number }): number => x.size;
for (const c of [seen, rows]) { c.clear(); console.log(sizeOf(c)); }`, refuses: /SC2009/, refusesText: DIFFERENT },
  // The dynamic arm of `need` lowers its other instance, where both elements are
  // of one type, in the middle of this loop's body.
  { id: "FC-8 another instance lowered inside the body", src: `type Item = { name: string; count: number };
function need<H extends { name: string }, A, B>(held: H, a: Set<A>, b: Set<B>, n: number): H {
  for (const c of [a, b]) {
    if (n > 0) {
      const loose: any = { name: "in", count: 1 };
      const item: Item = loose;
      item.count += 1;
      const same = need(item, new Set([1, 2]), new Set([3]), n - 1);
      same.count += 1;
      console.log(loose.count, loose === same);
    }
    console.log(n, c.size);
    c.clear();
    console.log(n, c.size);
  }
  return held;
}
const o = { name: "o", count: 0 };
console.log(need(o, new Set([1]), new Set(["x", "y"]), 1) === o);` },
];

describe("a loop over a literal of Sets and Maps of different types (GH #1176)", () => {
  for (const row of ROWS) for (const backend of ["wasm", "wasm-native"] as const) test(`${row.id} (${backend})`, () => check(row, backend), 120_000);
});
