/* The net under the overlay's text (src/frontend/overlay/placing.ts,
 * docs/design/narrowing-after-calls.md §5.2, "Where the assignment goes"),
 * end to end, with the rules that normally place a read's assignment
 * switched off: every rewrite is the plain one, and whatever it breaks has
 * to be noticed by the trees, or by the type the read is left with.
 *
 *   texts        each statement of the text suite: the reads that change its
 *                tree move to a place that does not, and all find one
 *   places       every program of the places suite, with its answer
 *   again        programs that narrow the variable again between a wider
 *                place and the read
 *   own use      a read put back from a wider place: owed a check of its
 *                whole type unless its own use is sure to need the narrowing
 *   last resort  the wider places off as well: a read keeps its narrowing,
 *                and a replaced value of another type stops */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { Placing } from "../src/frontend/overlay/placing.js";
import { rewriteFile } from "../src/frontend/overlay/rewrite.js";
import { JS_PLACES, PLACES, USE_S } from "./overlay-place-programs.js";
import { JS_TEXTS, parts, programOf, TEXT_DECLS, textReads, TS_TEXTS } from "./overlay-place-texts.js";
import { check, type Row } from "./two-lane-rows.js";

const rules = vi.hoisted(() => ({ wider: true }));
vi.mock("../src/frontend/overlay/place.js", async (original) => {
  const real = await original<typeof import("../src/frontend/overlay/place.js")>();
  const { copyTarget } = await import("../src/frontend/overlay/chain.js");
  return {
    ...real,
    placeOf: (read: never) => ({ kind: "copy", node: real.isWidenedShorthand(read) ? read : copyTarget(read) }),
    widerPlaces: (...a: Parameters<typeof real.widerPlaces>) => (rules.wider ? real.widerPlaces(...a) : []),
    unendedBefore: () => null,
    operandAfterAngle: () => null,
    castBefore: () => false,
  };
});

const on = { narrowingOverlay: true } as const;
const DECLS = `class B { n = 1; m(): string { return "m" + this.n } }
class D1 extends B { a = 1; k = "d1" }
class D2 extends B { b = 1; k = "d2"; constructor() { super(); this.n = 2 } }
let x: B = new D1()
let s = "a" as "a" | "b"
const o = { a: 1, b: 2 }
type U = { t: "a"; n: number } | { t: "b"; z: string; n: number }
let u = { t: "a", n: 1 } as U
const lo = 1, hi = 3
const put = (): boolean => { x = new D2(); s = "b"; u = { t: "b", z: "z", n: 2 }; return true }
const reset = (): boolean => { x = new D1(); s = "a"; u = { t: "a", n: 1 }; return true }
const log = (...v: (string | number | boolean)[]): boolean => { console.log(v.map((e) => String(e)).join(" ")); return true }`;

/** Each has a read of `x` or of `u` whose plain rewrite breaks the parse,
 * after a test that narrows it again. Left as narrow as before, it would
 * stop: `put` gives `u` its other member. */
const AGAIN: [id: string, body: string][] = [
  ["and", `log(x instanceof D1 && (put(), log(lo < hi, hi > x.n)))
reset()
log(u.t === "a" && (put(), log(lo < hi, hi > u.n)))`],
  ["and-chain", `log(x instanceof D1 && put() && log(lo < hi, hi > x.n) && log(x.n))
reset()
log(u.t === "a" && put() && log(lo < hi, hi > u.n) && log(u.n))`],
  ["conditional", `log(u.t === "a" ? (put(), log(lo < hi, hi > u.n)) : "no")
reset()
log(u.t !== "a" ? "no" : (put(), log(lo < hi, hi > u.n)))`],
  ["or", `log(u.t !== "a" || (put(), log(lo < hi, hi > u.n)))`],
  ["inner", `log(u.t === "a" && put() && log(lo < hi, hi > u.n, (u.t as string) === "b" ? "replaced" : "kept"))`],
  ["assigned", `log((u = { t: "a", n: 1 }, put(), log(lo < hi, hi > u.n)))`],
  ["if", `if (u.t === "a" && (put(), log(lo < hi, hi > u.n))) log(u.n)`],
  ["while", `let i = 0
while (u.t === "a" && put() && log(lo < hi, hi > u.n)) if (i++ < 2) reset()
log(i)`],
  ["for", `for (let i = 0; u.t === "a" && i < 3; put(), log(lo < hi, hi > u.n), i < 2 && reset(), i++) log(i, u.n)`],
  ["loop-body", `if (u.t === "a") for (let i = 0; i < 3; i++) {
  put()
  log(lo < hi, hi > u.n)
  i < 1 && reset()
}`],
  ["loop-one-statement", `if (u.t === "a" && x instanceof D1) for (let i = 0; i < 2; i++) put(), log(lo < hi, hi > u.n, hi > x.n), reset()`],
  ["no-braces", `if (u.t === "a") if (put()) log(lo < hi, hi > u.n)`],
  ["labels", `if (u.t === "a") { put(); switch (lo) { case 1: log(lo < hi, hi > u.n); l: log(lo < hi, hi > u.n) } }`],
  ["arrow", `const f = (t: U, set: () => void) => t.t === "a" && (set(), log(lo < hi, hi > t.n))
f(u, () => {})
const g = (): boolean => u.t === "a" && (put(), log(lo < hi, hi > u.n))
g()`],
  ["field", `class F { v = u.t === "a" && (put(), log(lo < hi, hi > u.n)) }
new F(); reset(); new F()`],
  ["static-field", `class F { static v = u.t === "a" && (put(), log(lo < hi, hi > u.n)) }
log(F.v)`],
  ["default", `const f = (v = u.t === "a" && (put(), log(lo < hi, hi > u.n))): void => { log(v) }
f(); reset(); f()
function h(w = u.t === "a" && (put(), log(lo < hi, hi > u.n))): void { log(w) }
reset(); h()`],
  ["directive", `function f(): void {
  "use strict"
  if (u.t !== "a") return
  put()
  log(lo < hi, hi > u.n)
}
f()`],
  ["fresh-reads", `if (x instanceof D1) log(x.n, (put(), lo < hi), hi > x.n)`],
  ["member", `const r: { v: U } = { v: u }
const turn = (): boolean => { r.v = { t: "b", z: "z", n: 2 }; return true }
log(r.v.t === "a" && (turn(), log(lo < hi, hi > r.v.n)))`],
  ["element", `const r: B[] = [x]
const turn = (): boolean => { r[0] = new D2(); return true }
log(r[0] instanceof D1 && (turn(), log(lo < hi, hi > r[0]!.n)))`],
  ["two-in-one", `log(u.t === "a" && x instanceof D1 && (put(), log(lo < hi, hi > u.n + x.n, hi >> u.n > x.n)))`],
];

const STOPS: Row[] = [
  { id: "string", src: `if (s === "a") { \n  put()\n  log("before")\n  s.length === 1 && log(lo)\n}`, fence: { stdout: "before\n", text: /'s' was narrowed to '"a"'.*S122/ } },
  { id: "class", src: `if (x instanceof D1) { put(); log("before"); log(lo < hi, hi > x.n) }`, fence: { stdout: "before\n", text: /'x' was narrowed to 'D1'.*S122/ } },
  { id: "number", src: `let v = 1 as 1 | 2 | 3\nconst f = (): void => { v = 2 }\nif (v !== 2) { f(); log("before"); log(lo < hi, hi > v) }`, fence: { stdout: "before\n", text: /'v' was narrowed to '1 \| 3'/ } },
  { id: "boolean", src: `let v = true as boolean\nconst f = (): void => { v = false }\nif (v) {\n  f()\n  log("before")\n  v ? log(1) : log(2)\n}`, fence: { stdout: "before\n", text: /'v' was narrowed to 'true'.*S122/ } },
  { id: "tag", src: `let v: string | number | null = 1 as string | number | null\nconst f = (): void => { v = null }\nif (typeof v === "number") { f(); log("before"); log(lo < hi, hi > v) }`, fence: { stdout: "before\n", text: /'v' was narrowed to 'number'/ } },
  { id: "tag-and-value", src: `let v: "a" | "b" | 1 | null = "a" as "a" | "b" | 1 | null\nconst f = (): void => { v = "b" }\nif (v === "a" || v === null) { f(); log("before"); log(lo < hi, "c" > v!) }`, fence: { stdout: "before\n", text: /'v' was narrowed to '/ } },
  { id: "dynamic", src: `let v: unknown = 1\nconst f = (): void => { v = "two" }\nif (typeof v === "number") { f(); log("before"); log(lo < hi, hi > v) }`, fence: { stdout: "before\n", text: /SC1100/ } },
  { id: "record", src: `if (u.t === "a") { put(); log("before"); log(lo < hi, hi > u.n) }`, fence: { stdout: "before\n", text: /'u' was narrowed to/ } },
  { id: "dynamic-boolean", src: `let v: unknown = true\nconst f = (w: unknown): void => { v = w }\nif (typeof v === "boolean") {\n  f(false)\n  log(lo)\n  v ? log(1) : log(2)\n  f("x")\n  log(hi)\n  v ? log(1) : log(2)\n}`, fence: { stdout: "1\n2\n3\n", text: /'v' was narrowed to 'boolean'/ } },
  // Nothing tells the members of P apart but a property's value.
  { id: "one-layout", src: `type P = { k: "a"; v: number } | { k: "b"; v: number }\nlet p = { k: "a", v: 1 } as P\nconst f = (): void => { p = { k: "b", v: 2 } }\nif (p.k === "a") { f(); log(lo < hi, hi > p.v) }`, refuses: /^SC1090$/, refusesWith: /^checking a narrowed variable again/ },
  { id: "one-layout-uncalled", src: `type P = { k: "a"; v: number } | { k: "b"; v: number }\nlet p = { k: "a", v: 1 } as P\nconst f = (): void => { p = { k: "b", v: 2 } }\nfunction never(): void { if (p.k === "a") { f(); log(lo < hi, hi > p.v) } }\nlog("done")` },
  // Not replaced, or by a value of the same type: right.
  { id: "same", src: `const again = (): void => { x = new D1(); s = "a" }\nif (x instanceof D1 && s === "a") { \n  again()\n  s.length === 1 && log(lo < hi, hi > x.n)\n  log(x.n, o[s])\n}` },
  { id: "unreached", src: `if (s === "b") {\n  put()\n  s.length === 1 && log(lo)\n}\nlog("done")` },
];

/** Each read's plain rewrite breaks the parse (`a < b, c > (…` is a generic
 * call), so it is widened from a copy of the comparison, and is then put
 * back. */
const OWN_DECLS = `type Mode = "view" | "edit" | 7
let mode: Mode = "view" as Mode
const toggle = (): void => { mode = "edit" }
const xs = [1, 2, 3]
const lo = 1, hi = 3
const f = (a: boolean, b: boolean): void => { console.log(a, b) }`;
const OWN: Row[] = [
  // The error is at the read's own chain, and nothing else in the
  // comparison names anything: an ordinary put-back, and Node's answer.
  { id: "own-member", src: `${OWN_DECLS}
if (mode === "view") { toggle(); f(lo < hi, xs.length > mode.length) }` },
  { id: "own-unknown", src: `let v: unknown = [1]
const note = (): void => { v = [1, 2, 3, 4] }
const xs = [1, 2, 3]
const lo = 1, hi = 3
const f = (a: boolean, b: boolean): void => { console.log(a, b) }
if (Array.isArray(v)) { note(); f(lo < hi, xs.length > v.length) }` },
  // The same error, but the expression the read starts names more than it:
  // what is widened with it may be what needs the narrowing. So the whole
  // type is checked, and "edit" is not the "view" it was narrowed to.
  { id: "named-beside", src: `${OWN_DECLS}
let n = 0
console.log("before")
if (mode === "view") { toggle(); f(lo < hi, xs.length > mode.length + n) }`, fence: { stdout: "before\n", text: /'mode' was narrowed to '"view"'/ } },
  // The checker reports the operator's error at its left operand, which the
  // copy widens: checked whole, too, and 2 is not the 1 it was narrowed to.
  { id: "operator", src: `let k: 1 | 2 | string = 1 as 1 | 2 | string
const put = (): void => { k = 2 }
const xs = [1, 2, 3, 4]
const lo = 1, hi = 3
const f = (a: boolean, b: boolean): void => { console.log(a, b) }
if (k === 1) { put(); console.log("before"); f(lo < hi, xs.length > k) }`, fence: { stdout: "before\n", text: /'k' was narrowed to '1'/ } },
];

const dir = mkdtempSync(join(tmpdir(), "overlay-net-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("a place for every read", () => {
  test.each([...TS_TEXTS.map((r) => ["p.ts", ...r] as const), ...JS_TEXTS.map((r) => ["p.js", ...r] as const)])("%s: %s", (file, _name, src) => {
    const path = join(mkdtempSync(join(dir, "t-")), file);
    writeFileSync(path, TEXT_DECLS + src);
    const p = programOf([path]);
    try {
      const sf = p.getSourceFile(path)!;
      const reads = textReads(p, sf);
      const placing = new Placing(p, new Set());
      if (parts(p, [rewriteFile(sf, reads, placing.placesOf(reads))]).length > 0) placing.settle(sf, reads);
      expect(placing.without(reads).map((r) => r.getStart(sf))).toEqual([]);
      expect(parts(p, [rewriteFile(sf, reads, placing.placesOf(reads))])).toEqual([]);
    } finally {
      p.dispose();
    }
  }, 60_000);
});

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`without the rules (${backend})`, () => {
    for (const p of PLACES) test(p.id, () => check({ id: p.id, src: p.src(USE_S), ...on, overlay: { putBack: p.putBack ?? 0 } }, backend), 120_000);
    for (const p of JS_PLACES) test(p.id, () => check({ id: p.id, src: p.src(USE_S), entry: "main.mjs", ...on }, backend), 120_000);
  });
  describe(`narrowed again before the read (${backend})`, () => {
    for (const [id, body] of AGAIN) test(id, () => check({ id, src: `${DECLS}\n${body}`, ...on }, backend), 120_000);
  });
  describe(`put back from a wider place (${backend})`, () => {
    for (const row of OWN) test(row.id, () => check({ ...row, ...on }, backend), 120_000);
  });
  describe(`no place left (${backend})`, () => {
    for (const row of STOPS) {
      test(row.id, async () => {
        rules.wider = false;
        try {
          await check({ ...row, src: `${DECLS}\n${row.src}`, ...on }, backend);
        } finally {
          rules.wider = true;
        }
      }, 120_000);
    }
  });
}
