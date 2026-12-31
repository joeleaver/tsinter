/* A record's missing key and a stored `undefined` (SEMANTICS.md S119 (i)):
 * every reader and every copy tells the two apart, as in Node. The AGV rows
 * do it in a program that an ambient union's crossing (S115, GH #1001) alone
 * gives a conversion from a dynamic value (GH #1042). */
import { describe, test } from "vitest";
import { checkDiffers, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("ambient-union-missing-keys");
const LANES = ["wasm", "wasm-native"] as const;

/** `f` is in every program and never defined; its use (CHECKS) checks a
 * dynamic value. `g` is a use that some programs define and cross. */
const DTS = "declare function f(x: unknown): { n: number } | number;\ndeclare const g: { n: number } | number;\n";
const row = (id: string, body: string): Row => ({ id, files: { "g.d.ts": DTS, "main.ts": `/// <reference path="./g.d.ts" />\n${body}${CHECKS}` } });

/** A program with a record that lacks its key `b`, and one that does not. */
// (`parsed` makes a record: a const holding `JSON.parse` keeps the dynamic object.)
const plain = (id: string, body: string): Row => ({ id, files: { "main.ts": `type R = { a: string; b: string };
const lacks = JSON.parse('{"a":"x"}') as R;
const whole: R = { a: "1", b: "2" };
const parsed = (text: string): R => JSON.parse(text) as R;
${body}` } });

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
/** An undefined stored under a computed key. */
const STORED = `interface S { n: number; [k: string]: unknown }
const s: S = { n: 1 };
const kn: string = ["n"][0]!;
s[kn] = undefined;
`;
/** An undefined in a literal. */
const EXPLICIT = `const arr: number[] = [1];
const e = { x: arr[5]!, y: 2 };
console.log(e);
`;
const DEFINE = "(globalThis as unknown as Record<string, unknown>).g = 5;\n";
const USE = `const r = g;
console.log(typeof r === "number" ? r : r.n);
`;
const readers = (x: string): string => `console.log(${x});
console.log(Object.keys(${x}).join(), Object.entries(${x}).length);
console.log(Object.hasOwn(${x}, "b"), Object.hasOwn(${x}, "n"));
for (const key in ${x}) console.log("key", key);
console.log(JSON.stringify(${x}));
const d: any = ${x};
console.log(d, Object.keys(d).join());
`;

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
  row("AGV-43 a missing key, a crossing, and an explicit undefined printed after it", `(globalThis as unknown as Record<string, unknown>).f = (x: unknown): number => (x === null ? 0 : 7);
${KEYED}${CHECKS}${EXPLICIT}`),
  row("AGV-50 a missing key is absent in a program that never defines the name", `${KEYED}${readers("rec.q")}console.log("b" in rec.q, Object.values(rec.q).length);
`),
  row("AGV-52 a missing key is absent before and after a use crosses, in a record written before or after", `${DEFINE}${KEYED}const had = "b" in rec.q;
console.log(rec.q);
${USE}console.log(rec.q, had, "b" in rec.q);
rec[k] = JSON.parse('{"a":2}');
console.log(rec.q, "b" in rec.q);
`),
  row("AGV-53 an undefined stored under a computed key prints before and after a use crosses", `${DEFINE}${KEYED}${STORED}console.log(s);
${USE}console.log(s);
const s2: S = { n: 1 };
s2[kn] = undefined;
console.log(s2);
`),
  row("AGV-55 a record with an explicit undefined prints before and after a use crosses", `${DEFINE}${KEYED}${EXPLICIT}${USE}console.log(e);
`),
  plain("MK-1 a spread hands on that a key is missing, twice over, and with an explicit undefined elsewhere (GH #1421)", `const show = (r: R): void => {
  const o = { ...r, z: 1 };
  const again = { ...o };
  console.log(o, Object.keys(again), "b" in o, JSON.stringify(again));
};
show(lacks);
show(whole);
show({ a: "1", b: undefined! });
`),
  plain("MK-2 a merge takes the earlier value where the later record lacks the key (GH #1429)", `const over = (d: R, o: R | undefined): void => {
  const m = { ...d, ...o };
  console.log(m, Object.keys(m));
};
over(whole, lacks);
over(whole, undefined);
over(lacks, lacks);
over(lacks, { a: "1", b: undefined! });
`),
  plain("MK-3 a value that throws among the fields of a copy leaves nothing behind", `const boom = (on: boolean): string => {
  if (on) throw new Error("no");
  return "ok";
};
for (const on of [true, false]) {
  try {
    const o = { ...lacks, c: boom(on) };
    console.log(o);
  } catch (e) {
    console.log((e as Error).message);
  }
}
`),
  plain("MK-4 a dynamic object made by a spread has no key the record lacks", `const d: any = { ...lacks };
console.log(Object.keys(d), d, "b" in d);
`),
  plain("MK-5 a missing key created last, with a value or with undefined, is listed last", `const v = parsed('{"a":"x"}');
v.b = "late";
console.log(v, Object.keys(v));
const u = parsed('{"a":"x"}');
u.b = undefined!;
const c = { ...u };
console.log(u, Object.keys(u), "b" in c);
`),
  plain("MK-8 a run-time key names a missing key of a record that keeps an order for its index signature", `type H = { a: string; b: string; [k: string]: string };
const names: string[] = ["a", "n"];
const fill = (h: H): void => {
  h["7"] = "1";
  for (const n of names) h[n] = "v";
  console.log(Object.keys(h), JSON.stringify(h));
};
fill(JSON.parse('{"b":"x"}') as H);
`),
];

/** A key created later than one that follows it in the type is listed in the
 * type's place (SEMANTICS.md S041): Node's output, and ours. */
const DIFFER: { row: Row; node: string; ours: string }[] = [
  {
    row: plain("MK-6 a key created with undefined before one that follows it in the type", `const r = parsed('{"b":"x"}');
r.a = undefined!;
console.log(Object.keys(r), r);
`),
    node: "[ 'b', 'a' ] { b: 'x', a: undefined }\n",
    ours: "[ 'a', 'b' ] { a: undefined, b: 'x' }\n",
  },
  {
    row: plain("MK-7 a key created with a value after one that follows it and holds undefined, seen through a copy", `const r = parsed("{}");
r.b = undefined!;
r.a = "v";
console.log(Object.keys({ ...r }));
`),
    node: "[ 'b', 'a' ]\n",
    ours: "[ 'a', 'b' ]\n",
  },
];

describe("a missing key and a stored undefined", () => {
  for (const { row: r, node, ours } of DIFFER) {
    test(r.id, async () => {
      for (const lane of LANES) await checkDiffers(scratch, r, lane, node, ours);
    });
  }
  for (const r of AS_NODE) {
    test(r.id, async () => {
      for (const lane of LANES) await checkRow(scratch, r, lane);
    });
  }
});
