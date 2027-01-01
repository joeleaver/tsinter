/* A record's missing key and a stored `undefined` (SEMANTICS.md S119 (i)) in
 * a program that only the crossing of an ambient union (S115, GH #1001) gives
 * the marks that tell the two apart. Until a use of the crossing begins at
 * run time, every reader answers as in the program without it: the field is
 * present (GH #1042). From then on the marks count. */
import { describe, test } from "vitest";
import { checkDiffers, checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("ambient-union-missing-keys");
const LANES = ["wasm", "wasm-native"] as const;

/** `f` is in every program and never defined; its use (CHECKS) turns the
 * marks on. `g` is a use that some programs define and cross. */
const DTS = "declare function f(x: unknown): { n: number } | number;\ndeclare const g: { n: number } | number;\n";
const row = (id: string, body: string): Row => ({ id, files: { "g.d.ts": DTS, "main.ts": `/// <reference path="./g.d.ts" />\n${body}${CHECKS}` } });

/** A use whose argument alone checks a parsed record. */
const CHECKS = `if (typeof f !== "undefined") {
  const q = f(((): number => { const p: Q = JSON.parse('{"a":1,"b":"x"}'); return p.a; })());
  console.log(typeof q);
}
`;
/** A checked value stored under a computed key, in a field it lacks a key of. */
const KEYED = `interface Q { a: number; b: string }
interface R { q: Q; [k: string]: unknown }
const rec: R = { q: { a: 0, b: "x" } };
const k: string = ["q"][0]!;
const v: unknown = JSON.parse('{"a":1}');
rec[k] = v;
console.log(rec.q.a);
`;
/** An undefined stored under a computed key, which sets no mark. */
const STORED = `interface S { n: number; [k: string]: unknown }
const s: S = { n: 1 };
const kn: string = ["n"][0]!;
s[kn] = undefined;
`;
/** An undefined in a literal, which sets one. */
const EXPLICIT = `const arr: number[] = [1];
const e = { x: arr[5]!, y: 2 };
console.log(e);
`;
const DEFINE = "(globalThis as unknown as Record<string, unknown>).g = 5;\n";
const USE = `const r = g;
console.log(typeof r === "number" ? r : r.n);
`;
/** The readers that do not themselves give a program the marks (a spread, a
 * rest and a structuredClone do). */
const readers = (x: string): string => `console.log(${x});
console.log(Object.keys(${x}).join(), Object.entries(${x}).length);
console.log(Object.hasOwn(${x}, "b"), Object.hasOwn(${x}, "n"));
for (const key in ${x}) console.log("key", key);
console.log(JSON.stringify(${x}));
const d: any = ${x};
console.log(d, Object.keys(d).join());
`;
const FENCE = "telling a missing record key from a field holding an explicit undefined";

const AS_NODE: Row[] = [
  row("AGV-40 a parsed record stored under a computed key lacks a key, and an explicit undefined is printed, in a program that never defines the name", `${KEYED}${EXPLICIT}console.log("end");
`),
  row("AGV-41 the crossing is kept in a program with such a write: another global crosses, and the missing key is absent from then on", `${DEFINE}${KEYED}${USE}console.log(rec.q, Object.keys(rec.q).length, "b" in rec.q);
`),
  row("AGV-48 an undefined stored under a computed key prints, beside a record that lacks a key, in a program that never defines the name (GH #1042)", `${KEYED}${STORED}console.log(s);
`),
  row("AGV-49 every other reader has that field too, Object.assign and a write through an any included", `${KEYED}${STORED}${readers("s")}console.log(Object.assign({ a: 5, n: 8 }, s));
const w: S = { n: 1 };
const dw: any = w;
dw[kn] = undefined;
console.log(w, dw);
`),
  row("AGV-51 a use of a name nothing defined throws, and begins no crossing", `${KEYED}${STORED}try {
  const r = g;
  console.log(typeof r);
} catch (x) { console.log((x as Error).name); }
console.log(s, Object.keys(s).join());
`),
  row("AGV-54 a crossed record keeps its identity and its writes, and a missing key is absent beside it", `const mine = { n: 3 };
(globalThis as unknown as Record<string, unknown>).g = mine;
${KEYED}const r = g;
if (typeof r !== "number") {
  r.n++;
  console.log(r === mine, mine);
}
console.log(rec.q, Object.keys(rec.q).join());
`),
];

/** Registered (S119 (i)): Node's output, and ours. */
const DIFFER: { row: Row; node: string; ours: string }[] = [
  {
    row: row("AGV-50 a missing key counts as present in a program that never defines the name, as in one without the use (GH #1042)", `${KEYED}${readers("rec.q")}console.log("b" in rec.q, Object.values(rec.q).length);
`),
    node: `1\n{ a: 1 }\na 1\nfalse false\nkey a\n{"a":1}\n{ a: 1 } a\nfalse 1\n`,
    ours: `1\n{ a: 1, b: undefined }\na,b 2\ntrue false\nkey a\nkey b\n{"a":1}\n{ a: 1, b: undefined } a,b\ntrue 2\n`,
  },
  {
    row: row("AGV-52 a missing key counts as present until a use crosses, and is absent after it, in a record written before or after", `${DEFINE}${KEYED}const had = "b" in rec.q;
console.log(rec.q);
${USE}console.log(rec.q, had, "b" in rec.q);
rec[k] = JSON.parse('{"a":2}');
console.log(rec.q, "b" in rec.q);
`),
    node: "1\n{ a: 1 }\n5\n{ a: 1 } false false\n{ a: 2 } false\n",
    ours: "1\n{ a: 1, b: undefined }\n5\n{ a: 1 } true false\n{ a: 2 } false\n",
  },
  {
    row: row("AGV-53 an undefined stored under a computed key prints until a use crosses, and counts as a missing key after it, stored before or after", `${DEFINE}${KEYED}${STORED}console.log(s);
${USE}console.log(s);
const s2: S = { n: 1 };
s2[kn] = undefined;
console.log(s2);
`),
    node: "1\n{ n: undefined }\n5\n{ n: undefined }\n{ n: undefined }\n",
    ours: "1\n{ n: undefined }\n5\n{}\n{}\n",
  },
];

const STOPS: { row: Row; before: string }[] = [
  {
    row: {
      id: "AGV-43 once a use has crossed, such a program stops at S119 (i)'s fence",
      files: { "g.d.ts": DTS, "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).f = (x: unknown): number => (x === null ? 0 : 7);
${KEYED}${CHECKS}${EXPLICIT}` },
    },
    before: "1\nnumber\n",
  },
  {
    row: row("AGV-55 a record with an explicit undefined prints until a use crosses, and stops at that fence after it", `${DEFINE}${KEYED}${EXPLICIT}${USE}console.log(e);
`),
    before: "1\n{ x: undefined, y: 2 }\n5\n",
  },
];

describe("a missing key and a stored undefined, before and after an ambient union crosses", () => {
  for (const r of AS_NODE) {
    test(r.id, async () => {
      for (const lane of LANES) await checkRow(scratch, r, lane);
    });
  }
  for (const { row: r, node, ours } of DIFFER) {
    test(r.id, async () => {
      for (const lane of LANES) await checkDiffers(scratch, r, lane, node, ours);
    });
  }
  for (const { row: r, before } of STOPS) {
    test(r.id, async () => {
      for (const lane of LANES) await checkFenced(scratch, r, lane, before, FENCE);
    });
  }
});
