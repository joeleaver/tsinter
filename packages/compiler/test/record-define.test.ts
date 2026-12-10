/* Object.defineProperty onto index-signature records (frontend
 * record-attrs/, SEMANTICS.md S160): the corpus programs 3120-3122 run the
 * whole surface against Node; these rows pin the edges, the S160 stops
 * (a run-time key naming a member the type declares in a struct slot, a
 * redefinition no typed SameValue answers, a value-less add the type
 * cannot hold, an integrity query over attributes the level does not
 * carry) and the shapes that refuse by name at build time. */
import { describe, test } from "vitest";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("record-define");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const RUNS: Row[] = [
  row(
    "RD-01 a generic asserts helper defines onto a Record; the narrowed value reads the members and flows into the interface type",
    `interface Heard { readonly name: string; readonly seat: number; readonly [f: string]: string | number }
function defineField<T extends object, K extends string, V>(o: T, key: K, value: V): asserts o is T & { readonly [P in K]: V } {
  Object.defineProperty(o, key, { value: value, enumerable: true });
}
const one: Record<string, string | number> = { hp: 3 };
defineField(one, "name", "hit");
defineField(one, "seat", 2);
const h: Heard = Object.freeze(one);
console.log(h, h.name.length, h.seat * 2, Object.keys(h), h === one);
`,
  ),
  row(
    "RD-02 a hybrid record (a member that keeps its struct slot) takes defines of its other keys",
    `type B = { v: number };
type H = { [k: string]: B; main: { v: number; w: number } };
const m0 = { v: 1, w: 2 };
const h: H = { main: m0, z: { v: 3 } };
function addAt(k: string): void {
  Object.defineProperty(h, k, { value: { v: 9 }, enumerable: k !== "q2" });
}
addAt("q");
addAt("q2");
console.log(h["q"]!.v, h["q2"]!.v, h["z"]!.v, h.main.w, Object.keys(h));
`,
  ),
  row(
    "RD-03 Object.isFrozen and isSealed of records whose attributes the level carries",
    `const a: Record<string, number> = { x: 1 };
Object.defineProperty(a, "y", { value: 2, enumerable: true });
console.log(Object.isFrozen(a), Object.isSealed(a), Object.isExtensible(a));
Object.freeze(a);
console.log(Object.isFrozen(a), Object.isSealed(a), Object.isExtensible(a));
const b: Record<string, number> = {};
Object.defineProperty(b, "y", { value: 2 });
console.log(Object.isFrozen(b), Object.isSealed(b), b);
`,
  ),
];

/* SEMANTICS.md S160: what a define cannot carry out stops by name where
 * Node would go on. */
const S160_KEY = "Object.defineProperty onto an index-signature record with a key that is a member the record's type declares beside its index signature (SEMANTICS.md S160) is not supported yet";
const STOPS: { row: Row; out: string; fence: string }[] = [
  {
    row: row("RD-S1 a run-time key naming a member with its own struct slot stops by name", `type B = { v: number };
type H = { [k: string]: B; main: { v: number; w: number } };
const m0 = { v: 1, w: 2 };
const h: H = { main: m0 };
function addAt(k: string): void {
  Object.defineProperty(h, k, { value: { v: 9 }, enumerable: true });
}
addAt("q");
console.log(Object.keys(h));
addAt("main");
console.log("unreached");
`),
    out: "[ 'main', 'q' ]\n",
    fence: S160_KEY,
  },
  {
    row: row("RD-S2 redefining a locked key's value of a type with no typed SameValue stops by name", `class P {
  n: number;
  constructor(n: number) {
    this.n = n;
  }
}
const r: Record<string, P> = {};
function put(k: string, v: P): void { Object.defineProperty(r, k, { value: v, enumerable: true }); }
put("a", new P(1));
console.log(r["a"]!.n);
put("a", new P(2));
console.log("unreached");
`),
    out: "1\n",
    fence: "Object.defineProperty onto an index-signature record that redefines the value of a read-only, non-configurable key of type 'P' (SEMANTICS.md S160)",
  },
  {
    row: row("RD-S3 a value-less define adding a key whose undefined the type cannot hold stops by name", `const r: Record<string, number> = {};
function put(k: string): void { Object.defineProperty(r, k, { enumerable: true }); }
Object.defineProperty(r, "b", { value: 2, enumerable: true, writable: true });
put("b");
console.log(r);
put("c");
console.log("unreached");
`),
    out: "{ b: 2 }\n",
    fence: "Object.defineProperty onto an index-signature record with no 'value' member, adding a key whose undefined the type 'number' cannot hold (SEMANTICS.md S160)",
  },
  {
    row: row("RD-S4 Object.isFrozen of a non-extensible record whose keys have attributes stops by name", `const r: Record<string, number> = { a: 1 };
Object.defineProperty(r, "b", { value: 2, enumerable: true });
Object.preventExtensions(r);
console.log(r);
console.log(Object.isFrozen(r));
`),
    out: "{ a: 1, b: 2 }\n",
    fence: "Object.isFrozen/isSealed of a sealed or non-extensible index-signature record that Object.defineProperty gave attributes (SEMANTICS.md S160)",
  },
];

const REFUSALS: { row: Row; expected: string }[] = [
  {
    row: row("RD-R1 an accessor descriptor refuses by name", `const r: Record<string, number> = {};\nObject.defineProperty(r, "k", { get() { return 1; } });\nconsole.log(r);\n`),
    expected: "Object.defineProperty onto an index-signature record with an accessor descriptor (get or set)",
  },
  {
    row: row("RD-R2 a descriptor that is not an object literal refuses by name", `const r: Record<string, number> = {};\nconst desc = { value: 1 };\nObject.defineProperty(r, "k", desc);\nconsole.log(r);\n`),
    expected: "Object.defineProperty onto an index-signature record with a descriptor that is not an object literal",
  },
  {
    row: row("RD-R3 a literal key naming a member with its own struct slot refuses by name (SEMANTICS.md S160)", `type B = { v: number };\ntype H = { [k: string]: B; main: { v: number; w: number } };\nconst m0 = { v: 1, w: 2 };\nconst h: H = { main: m0 };\nObject.defineProperty(h, "main", { value: { v: 2 } });\nconsole.log(h);\n`),
    expected: "with the key 'main', a member the record's type declares beside its index signature (SEMANTICS.md S160)",
  },
  {
    row: row("RD-R4 a key that is not a string refuses by name", `const r: Record<string, number> = {};\nconst k: number = 1.5;\nObject.defineProperty(r, k, { value: 0 });\nconsole.log(r);\n`),
    expected: "Object.defineProperty onto an index-signature record with a key of type 'number' (only a string key is supported)",
  },
  {
    row: row("RD-R5 a record with attributes crossing into dynamic code refuses by name (SEMANTICS.md S160)", `const r: Record<string, number> = {};\nObject.defineProperty(r, "b", { value: 2, enumerable: true });\nconst x: unknown = r;\nconsole.log(x);\n`),
    expected: "a record that Object.defineProperty gave attributes, crossing into dynamic code",
  },
  {
    row: row("RD-R6 util.format %o (showHidden) over a record with attributes refuses by name (SEMANTICS.md S160)", `const r: Record<string, number> = { a: 1 };\nObject.defineProperty(r, "h", { value: 7 });\nconsole.log("%o", r);\n`),
    expected: "util.format %o over a record that Object.defineProperty gave attributes",
  },
  {
    row: row("RD-R7 a class instance holding a record with attributes crossing into dynamic code refuses by name (SEMANTICS.md S160)", `class Box {\n  r: Record<string, number> = {};\n}\nconst b = new Box();\nObject.defineProperty(b.r, "h", { value: 7 });\nconst x: unknown = b;\nconsole.log(x);\n`),
    expected: "crossing into dynamic code",
  },
];

describe("Object.defineProperty onto index-signature records (S160)", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const { row: r, out, fence } of STOPS) {
    test(r.id, async () => {
      await checkFenced(scratch, r, "wasm-native", out, fence);
    });
  }
  for (const { row: r, expected } of REFUSALS) {
    test(r.id, async () => {
      await checkRefuses(scratch, r, expected);
    });
  }
});
