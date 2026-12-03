/* GH #214 H3: the constructors that make a DYNAMIC array with holes, or
 * with undefined elements, each against Node on both lanes
 * (docs/design/dynamic-array-holes.md §6). Array elisions, `new Array(n)`
 * and `Array(n)` into an `any[]`/`unknown[]` slot or an untyped JavaScript
 * binding make real holes; `Array.from({ length: n })` makes `undefined`
 * elements. Before H3 each was a refusal (SC1090, SC2020, SC2011). The
 * shapes they make also run through every observer in
 * `wasm-dyn-array-holes-matrix.test.ts`; the rows here are the edges: the
 * argument forms, the invalid lengths, the dense limit (S152). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { LANES, buildRun, nodeRun, slug } from "./dyn-holes-lanes.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-h3-holes-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Each row: a program whose output must be Node's, byte for byte. */
const TS_ROWS: Record<string, string> = {
  // (`inner` is annotated: a bare `[, 1]` as an object field is a TYPED
  // `(number | undefined)[]`, whose hole is S119's, not H3's.)
  "elisions into any[] and unknown[]": `const a: any[] = [1, , 3];
const u: unknown[] = [, "x", ,];
const only: any[] = [, ,];
const inner: unknown[] = [, 1];
const nested: any[] = [[1, , 2], , { k: inner }];
console.log(a, a.length, 1 in a, u, u.length, Object.keys(u), only, only.length, nested);
console.log(a.map((x: any) => x * 2), a.filter(() => true), JSON.stringify(u), a.join("-"));`,
  "elisions around a spread": `const xs: any[] = [1, 2];
const a: any[] = [, ...xs, , 3, ,];
const b: any[] = [...xs, ,];
console.log(a, a.length, Object.keys(a), b, b.length, 2 in b);`,
  "an elision literal into an 'any' value and an any[] parameter": `function keys(p: any[]): string[] { return Object.keys(p); }
const v: any = [, 1, , 2];
console.log(v, keys([7, , 9]), keys(v));`,
  "new Array(n) and Array(n)": `const a: any[] = new Array(3);
const u: unknown[] = new Array(0);
const c: any[] = Array(2);
const one: unknown[] = Array(1);
console.log(a, a.length, 0 in a, u, u.length, c, one, Object.keys(c));
a[1] = "m";
console.log(a, a.indexOf(undefined), a.findIndex((x: any) => x === undefined), [...a]);`,
  "new Array: the elements forms": `const s: any[] = new Array("3");
const two: unknown[] = new Array(1, 2);
const none: any[] = new Array();
const b: any[] = Array<any>(true, "x", null);
const ud: any[] = new Array(undefined);
console.log(s, two, none, none.length, b, ud, ud.length, 0 in ud);`,
  "new Array of a dynamic argument: a number is the length": `const vs: any = JSON.parse('[2, "x", 1.5, -1, null, [3], 0]');
for (const v of vs) {
  try {
    const a: any[] = new Array(v);
    const c: any[] = Array(v);
    console.log(a, a.length, c.length);
  } catch (e: any) {
    console.log(e.name, e.message);
  }
}`,
  // A static type with a number arm is decided by the run-time value, as
  // the spec does: a number is the length, anything else the one element.
  "new Array(x) and Array(x) of a type with a number arm": `function opt(n?: number): any[] { return new Array(n); }
function orU(n: number | undefined): any[] { return new Array(n); }
function orN(n: number | null): unknown[] { return Array(n); }
function orS(n: number | string): any[] { return new Array(n); }
function orB(n: number | boolean): unknown[] { return Array(n); }
enum E { A = 2, B = "b" }
function en(e: E): any[] { return new Array(e); }
function gen<T>(x: T): any[] { return new Array(x); }
const made = [opt(2), opt(), opt(undefined), orU(3), orU(undefined), orN(2), orN(null), orS(2), orS("2"),
  orB(2), orB(true), en(E.A), en(E.B), gen(2), gen("s")];
for (const a of made) console.log(a, a.length, 0 in a, Object.keys(a));
for (const n of [-1, 1.5]) {
  try {
    console.log(orU(n));
  } catch (e: any) {
    console.log(e.name, e.message);
  }
}`,
  "new Array(n): lengths that are not array lengths": `for (const n of [-1, 1.5, NaN, Infinity, -Infinity, 2 ** 32, -0, 4]) {
  try {
    const a: unknown[] = new Array(n);
    console.log(n, a.length);
  } catch (e: any) {
    console.log(n, e.name, e.message, e instanceof RangeError);
  }
}`,
  "Array.from({ length }): undefined elements, ToLength": `for (const n of [0, -1, 1.7, NaN, 3]) {
  const a: any[] = Array.from({ length: n });
  console.log(a, a.length, 0 in a, Object.keys(a));
}
const d: any = JSON.parse("2");
const u: unknown[] = Array.from({ length: d });
console.log(u, u.length, 1 in u);
const s: any = JSON.parse('"2"');
const fs: any[] = Array.from({ length: s });
console.log(fs, fs.length, 1 in fs);
for (const v of JSON.parse('["x", null, true, "1e1", [2], "-3", " 3 ", {}]')) {
  const b: unknown[] = Array.from({ length: v });
  console.log(JSON.stringify(v), b.length);
}
for (const n of [2 ** 32, Infinity]) {
  try {
    const b: any[] = Array.from({ length: n });
    console.log(b.length);
  } catch (e: any) {
    console.log(e.name, e.message);
  }
}`,
  // ToLength's ToNumber, not Number(): a BigInt length is V8's TypeError
  // (Number(2n) would be 2), a Symbol one too.
  "Array.from({ length }) of a bigint: ToNumber's TypeError": `function fl(s: any): any {
  try { return Array.from({ length: s }).length; } catch (e: any) { return e.name + ": " + e.message; }
}
console.log(fl(2n), fl(JSON.parse("3")), fl(BigInt(0)));`,
  "Array.from({ length }) of a symbol: ToNumber's TypeError": `function fl(s: any): any {
  try { return Array.from({ length: s }).length; } catch (e: any) { return e.name + ": " + e.message; }
}
console.log(fl(Symbol("q")), fl(2));`,
  // A TYPED target (S119's holes) takes the same run-time decision: a
  // number is the length, anything else the one element. (Printing the
  // holes is S119's stop, below.)
  "typed new Array(x) of a type with a number arm": `function orU(n: number | undefined): (number | undefined)[] { return new Array(n); }
function opt(n?: number): (number | undefined)[] { return new Array(n); }
function orS(n: number | string): (number | string)[] { return new Array(n); }
function num(n: number | undefined): number[] { return new Array(n); }
function anyN(n: any): number[] { return new Array(n); }
for (const a of [orU(2), orU(undefined), opt(3), opt()]) console.log(a.length, a[0], String(a[a.length - 1]));
for (const a of [orS(2), orS("2")]) console.log(a.length, a[0], String(a[a.length - 1]));
for (const a of [num(2), num(undefined), anyN(2), anyN(JSON.parse("1"))]) console.log(a.length, a[0], String(a[a.length - 1]));
for (const n of [-1, 1.5]) {
  try {
    console.log(orU(n).length);
  } catch (e: any) {
    console.log(e.name, e.message);
  }
}`,
};

const JS_ROWS: Record<string, string> = {
  "new Array, Array() and Array.from in JavaScript": `const a = new Array(3);
const c = Array(2);
const f = Array.from({ length: 2 });
function mk(n) { return new Array(n); }
console.log(a, c, f, mk(2), mk("x"), mk(), mk(1, 2));
a[1] = 5;
console.log(a, Object.keys(a), a.map((x) => x + 1), f.map((x) => typeof x));
try { mk(-1); } catch (e) { console.log(e.name, e.message); }`,
  "Array.from({ length }) of a non-number in JavaScript: ToNumber": `function fl(s) { return Array.from({ length: s }); }
console.log(fl("2"), fl(2), fl("x").length, fl(true), fl(null).length);`,
  "Array.from({ length }) of a bigint or a symbol in JavaScript: ToNumber's TypeError": `function fl(s) {
  try { return Array.from({ length: s }).length; } catch (e) { return e.name + ": " + e.message; }
}
console.log(fl(2n), fl(Symbol("q")), fl("2"));`,
  "an elision among dynamic elements in JavaScript": `function g(x) { return [x, , x]; }
const r = g("s");
console.log(g(1), r, r.length, 1 in r, Object.keys(r));`,
};

describe("H3 Node rows (GH #214)", () => {
  for (const lane of LANES) {
    for (const [rows, js] of [[TS_ROWS, false], [JS_ROWS, true]] as const) {
      for (const [id, src] of Object.entries(rows)) {
        test(`${id} [${lane}]`, async () => {
          const { built, entry } = await buildRun(scratch, `row-${slug(id)}`, src, lane, js ? "js" : "ts");
          if ("refused" in built) throw new Error(`${id} refused on ${lane}: ${built.refused}`);
          expect(built.got).toEqual(nodeRun(entry));
        }, 300_000);
      }
    }
  }
});

/* ---- where the constructors stop by name ----------------------------- */

const DENSE_STOP = "a write that grows a dynamic array past 67108864 elements while leaving holes (Node keeps a sparse array; this build allocates every hole — SEMANTICS.md S152) is not supported";

const STOPS: Record<string, { src: string; js?: true; stdout: string; text: string }> = {
  // S152: every hole (and, for Array.from, every undefined) is allocated
  "new Array(n) past the dense limit": {
    src: `console.log("before");\nconst a: any[] = new Array(67108865);\nconsole.log(a.length);`,
    stdout: "before\n",
    text: DENSE_STOP,
  },
  "Array.from({ length }) past the dense limit": {
    src: `console.log("before");\nconst a: unknown[] = Array.from({ length: 67108865 });\nconsole.log(a.length);`,
    stdout: "before\n",
    text: DENSE_STOP,
  },
  // A JavaScript literal whose elements have a static type is a TYPED
  // array (number | string here): its elision keeps S119's representation
  // and its observers' fence, which H3 does not change.
  "a typed JavaScript literal's elision keeps S119": {
    src: `const a = [1, , "x"];\nconsole.log(a.length);\nconsole.log(a);`,
    js: true,
    stdout: "3\n",
    text: "printing (util.inspect) over an array that may hold holes",
  },
  // The brief's scenario: Node prints \`[ <2 empty items> ]\`; a typed
  // array's holes are S119's, whose printing stops by name, the same as
  // for new Array(2) with a plain number.
  "typed new Array(x) of a number-arm union keeps S119's print stop": {
    src: `function orU(n: number | undefined): (number | undefined)[] { return new Array(n); }\nconsole.log("before");\nconsole.log(orU(2));`,
    stdout: "before\n",
    text: "printing (util.inspect) over an array that may hold holes",
  },
};

describe("H3 named stops (GH #214)", () => {
  for (const lane of LANES) {
    for (const [id, f] of Object.entries(STOPS)) {
      test(`${id} [${lane}]`, async () => {
        const { built } = await buildRun(scratch, `stop-${slug(id)}`, f.src, lane, f.js === true ? "js" : "ts");
        if ("refused" in built) throw new Error(`${id} refused on ${lane}: ${built.refused}`);
        expect(built.got.stdout).toBe(f.stdout);
        expect(built.got.exitCode).toBe(1);
        expect(built.got.stderr).toContain(f.text);
      }, 300_000);
    }
  }
});

/* ---- where a typed target refuses at compile time --------------------- */

const REFUSALS: Record<string, { src: string; js?: true; text: string }> = {
  // The one element of a non-number (a string) cannot be a number[]
  // element: refused by name, never a [2]. (TypeScript rejects this program
  // itself; with JSDoc types in JavaScript the site builds its own
  // `(number | string)[]`, whose copy into `number[]` is S125's stop.)
  "typed new Array(x) whose one element the element type cannot hold": {
    src: `/** @param {number | string} n @returns {number[]} */\nfunction orS(n) { return new Array(n); }\nconsole.log(orS(2).length);`,
    js: true,
    text: "SC1090 a '(number | string)[]' value where 'number[]' is expected",
  },
  // The call form into a typed array keeps its refusal.
  "typed Array(x) of a number-arm union": {
    src: `function orU(n: number | undefined): (number | undefined)[] { return Array(n); }\nconsole.log(orU(2).length);`,
    text: "SC2020",
  },
};

describe("H3 typed-target refusals (GH #214)", () => {
  for (const lane of LANES) {
    for (const [id, f] of Object.entries(REFUSALS)) {
      test(`${id} [${lane}]`, async () => {
        const { built } = await buildRun(scratch, `refuse-${slug(id)}`, f.src, lane, f.js === true ? "js" : "ts");
        if (!("refused" in built)) throw new Error(`${id} compiled on ${lane}: ${JSON.stringify(built.got)}`);
        expect(built.refused).toContain(f.text);
      }, 300_000);
    }
  }
});
