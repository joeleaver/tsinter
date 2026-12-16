/* Array-extending interfaces, PR 2 (frontend array-extras/define.ts and
 * values.ts): Object.defineProperty onto an array or tuple core, through a
 * generic helper's instances too, and static Object.values/entries over a
 * value that may carry named members. The corpus programs 3095-3098 run
 * the whole surface against Node; these rows pin the edges, the S158
 * stop (a run-time key that is an index or an inherited member's name),
 * and the shapes that refuse by name at build time. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { PROTO_NAMES } from "../src/frontend/types/array-iface.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("array-iface-define");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUNS: Row[] = [
  row(
    "AID-01 a generic asserts helper defines onto an array core; the narrowed value reads the member",
    `interface Tag { name: string }
function defineField<T extends object, K extends string, V>(o: T, key: K, value: V): asserts o is T & { readonly [P in K]: V } {
  Object.defineProperty(o, key, { value: value, enumerable: true });
}
const xs: number[] = [1, 2, 3];
const tag: Tag = { name: "t" };
defineField(xs, "tag", tag);
console.log(xs.tag === tag, xs.tag.name, xs, Object.keys(xs));
const ys: string[] = ["a"];
defineField(ys, "count", 1);
console.log(ys.count + 1, ys);
`,
  ),
  row(
    "AID-03 (review) a strict write through a dynamic view to a read-only member throws Node's '[object Array]' TypeError, defined or frozen",
    `"use strict";
interface M extends Array<number> { m: number }
const a = [1, 2];
Object.defineProperty(a, "k", { value: 1, enumerable: true });
const x: any = a;
try { x.k = 5; } catch (e) { console.log((e as Error).message); }
try { x["k"] = 6; } catch (e) { console.log((e as Error).message); }
const b: M = Object.assign([3], { m: 1 });
Object.freeze(b);
const y: any = b;
try { y.m = 2; } catch (e) { console.log((e as Error).message); }
try { y.z = 2; } catch (e) { console.log((e as Error).message); }
const c: M = Object.assign([4], { m: 1 });
const w: any = c;
w.m = 9;
w.q = 3;
console.log(a, b, c, x.k, y.m);
`,
  ),
  { id: "AID-04 (review) a sloppy write through a dynamic view to a read-only member is skipped", files: {
    "package.json": `{"type":"commonjs"}`,
    "main.ts": `const a = [1, 2];
Object.defineProperty(a, "k", { value: 1, enumerable: true });
const x: any = a;
x.k = 5;
x["k"] = 6;
console.log(a, x.k);
`,
  } },
  row(
    "AID-05 (review) Object.values/entries/keys over a dense array list every element where the program has made holes elsewhere",
    `function put(o: number[], k: string, v: number): void { Object.defineProperty(o, k, { enumerable: true, value: v }); }
const a: number[] = [1];
put(a, "x", 2);
const h: number[] = [];
h[2] = 1;
const d: number[] = [];
d[0] = 5;
d[1] = 6;
console.log(Object.values<number>(d), Object.entries<number>(d), Object.keys(d), Object.values<number>(a), h.length);
`,
  ),
  row(
    "AID-02 defineProperty answers its target; a shorthand descriptor, a template key and a configurable member that is redefined",
    `"use strict";
const value = 5;
const a: number[] = [];
const same = Object.defineProperty(a, \`k\`, { value, configurable: true });
console.log(same === a, a, a.length);
Object.defineProperty(a, "k", { enumerable: true, value: 6 });
console.log(a, Object.keys(a));
`,
  ),
];

const REFUSALS: { row: Row; expected: string }[] = [
  {
    row: row("AID-R1 an accessor descriptor refuses by name", `const a: number[] = [];\nObject.defineProperty(a, "k", { get() { return 1; } });\nconsole.log(a);\n`),
    expected: "Object.defineProperty onto an array or tuple with an accessor descriptor (get or set)",
  },
  {
    row: row("AID-R2 a descriptor that is not an object literal refuses by name", `const a: number[] = [];\nconst desc = { value: 1 };\nObject.defineProperty(a, "k", desc);\nconsole.log(a);\n`),
    expected: "Object.defineProperty onto an array or tuple with a descriptor that is not an object literal",
  },
  {
    row: row("AID-R3 a literal index key refuses by name (SEMANTICS.md S158)", `const a: number[] = [1];\nObject.defineProperty(a, "0", { value: 2 });\nconsole.log(a);\n`),
    expected: "with the key '0', an array index or the name of an Array.prototype or Object.prototype member (such as 'length') (SEMANTICS.md S158)",
  },
  {
    row: row("AID-R4 a literal 'length' key refuses by name (SEMANTICS.md S158)", `const a: number[] = [1];\nObject.defineProperty(a, "length", { value: 0 });\nconsole.log(a);\n`),
    expected: "with the key 'length'",
  },
  {
    row: row("AID-R5 a key that is not a string refuses by name", `const a: number[] = [1];\nconst k: number = 1.5;\nObject.defineProperty(a, k, { value: 0 });\nconsole.log(a);\n`),
    expected: "Object.defineProperty onto an array or tuple with a key of type 'number' (only a string or symbol key is supported)",
  },
  {
    row: row("AID-R6 Object.values over a member whose declared type the result does not hold refuses by name", `interface L extends Array<number> { tag: string }\nconst l: L = Object.assign([1], { tag: "x" });\nconsole.log(Object.values<number>(l));\n`),
    expected: "Object.values over an array with named members: the member 'tag' is declared 'string'",
  },
];

/* SEMANTICS.md S158: a key known only at run time that turns out to name
 * an element or an inherited member stops by name where Node would define
 * (or redefine) it. */
const STOP = "Object.defineProperty onto an array or tuple with a key that is an array index or the name of an Array.prototype or Object.prototype member (such as 'length') (SEMANTICS.md S158) is not supported yet";
const def = `function def(o: number[], key: string): void {\n  Object.defineProperty(o, key, { value: 1, enumerable: true });\n}\nconst a: number[] = [1, 2];\ndef(a, "ok");\nconsole.log(a);\n`;
const STOPS: { row: Row; out: string }[] = [
  { row: row("AID-S1 a run-time 'length' key stops by name", `${def}def(a, "length");\nconsole.log("unreached");\n`), out: "[ 1, 2, ok: 1 ]\n" },
  { row: row("AID-S2 a run-time index key stops by name", `${def}def(a, "5");\nconsole.log("unreached");\n`), out: "[ 1, 2, ok: 1 ]\n" },
  { row: row("AID-S3 a run-time inherited method name stops by name", `${def}def(a, "map");\nconsole.log("unreached");\n`), out: "[ 1, 2, ok: 1 ]\n" },
];

/* Review blocker: this tier stores a hole as the element's undefined,
 * and Node's Object.values/entries/keys skip holes, so a walk over an
 * array that may hold one stops by name (SEMANTICS.md S119) rather than
 * list it. Extras are live (a define elsewhere), so a plain number[]
 * takes the extras walk. */
const holes = (walk: string, id: string): Row => row(
  `${id} (review) ${walk} over an array with a hole stops by name`,
  `function put(o: number[], k: string, v: number): void { Object.defineProperty(o, k, { enumerable: true, value: v }); }
const a: number[] = [1];
put(a, "x", 2);
console.log(a);
const h: number[] = [];
h[3] = 1;
const r = ${walk}(h);
console.log("unreached", r.length);
`,
);
const HOLE_STOPS = ["Object.values<number>", "Object.entries<number>", "Object.keys"].map((walk, i) => ({
  r: holes(walk, `AID-S${4 + i}`),
  fence: `${walk.replace("<number>", "")} over an array that may hold holes`,
}));

describe("array-extending interfaces: Object.defineProperty and Object.values/entries", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const { row: r, out } of STOPS) {
    test(r.id, async () => {
      await checkFenced(scratch, r, "wasm-native", out, STOP);
    });
  }
  for (const { r, fence } of HOLE_STOPS) {
    test(r.id, async () => {
      await checkFenced(scratch, r, "wasm-native", "[ 1, x: 2 ]\n", fence);
    });
  }
  test("AID-P1 (review) the reserved names are a fixed list, equal to Array.prototype's and Object.prototype's own in the Node CI pins", () => {
    const pinned = readFileSync(join(import.meta.dirname, "../../../.node-version"), "utf8").trim();
    if (process.version !== `v${pinned}`) return;
    const live = new Set([...Object.getOwnPropertyNames(Array.prototype), ...Object.getOwnPropertyNames(Object.prototype)]);
    expect([...PROTO_NAMES].sort()).toEqual([...live].sort());
  });
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
});
