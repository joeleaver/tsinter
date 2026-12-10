/* Array-extending interfaces, PR 2 (frontend array-extras/define.ts and
 * values.ts): Object.defineProperty onto an array or tuple core, through a
 * generic helper's instances too, and static Object.values/entries over a
 * value that may carry named members. The corpus programs 3095-3098 run
 * the whole surface against Node; these rows pin the edges, the S158
 * stop (a run-time key that is an index or an inherited member's name),
 * and the shapes that refuse by name at build time. */
import { describe, test } from "vitest";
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
    expected: "Object.defineProperty onto an array or tuple with a key of type 'number' (only a string key is supported)",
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
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
});
