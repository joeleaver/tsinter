/* Where the narrowing overlay's text may stand (src/frontend/overlay/place.ts,
 * docs/design/narrowing-after-calls.md §5.2), end to end: a widened read that
 * starts a statement must not join the one before it, which in code without
 * semicolons ends only because a name cannot follow it and a `(` can.
 *
 * Every program narrows two variables, replaces both in a call, and then
 * uses the first in the place under test. The second, `s`, is narrowed to a
 * literal, whose read is not checked when it is put back, so when the overlay's
 * text parsed as another program and `s` kept its narrowing, the last line
 * was wrong with no stop. `widened` counts both, so a row fails as well when
 * a read is only put back.
 *
 * Every row equals Node on both WasmGC lanes; without the line for `s` (which
 * needs the overlay) it does with the switch off, too. */
import { describe, test } from "vitest";
import { JS_PLACES, PLACES, USE_S, USE_X } from "./overlay-place-programs.js";
import { check, type Row } from "./two-lane-rows.js";

const ON: Row[] = [
  ...PLACES.map((p) => ({ id: p.id, src: p.src(USE_S), narrowingOverlay: true as const, overlay: { putBack: p.putBack ?? 0 } })),
  ...JS_PLACES.map((p) => ({ id: p.id, src: p.src(USE_S), entry: "main.mjs", narrowingOverlay: true as const, overlay: { putBack: 0 } })),
];
/** The review's program, and the one before optional chains were widened:
 * `x` can be null, so `x.m()` needs it narrowed and is put back, alone. */
const NULLABLE: Row[] = ["x?.m()", "x.m()"].map((use, i) => ({
  id: `nullable-${i}`,
  src: `class B { n = 1; m(): void { console.log("m", this.n) } }
class D extends B { a = 1 }
let x: B | null = new B()
let s: "a" | "b" = "a"
const put = () => { x = new D(); s = "b" }
function go(): void {
  if (x && s === "a") {
    put()
    ${use}
    const o = { a: 1, b: 2 }
    console.log(o[s], s)
  }
}
go()`,
  narrowingOverlay: true,
  overlay: { widened: 2 - i, putBack: i },
}));

/** A read after a `<` and a `>`: its copy stands in an object literal, and
 * widens nothing on the operator's left, which here needs the narrowing. */
const early = (use: string): string => `type P = { k: "a"; v: number } | { k: "b"; v: number }
let p = { k: "a", v: 1 } as P
const put = (): void => { p = { k: "b", v: 2 } }
const only = { a: 5 }
const one = (q: { k: "a"; v: number }): number => q.v
const lo = 1, hi = 3
const f = (a: boolean, b: boolean): void => { console.log(a, b) }
if (p.k === "a") {
  put()
  ${use}
}`;
const EARLY: Row[] = [
  // No `>` closes the `<` (a call is no type).
  { id: "early-own-chain", src: early("f(lo < hi, one(p) > p.v)"), narrowingOverlay: true },
  // It does, but nothing replaced p since it was read there: p.v is no
  // stale read of its own.
  { id: "early-fresh", src: early("f(lo < hi, only[p.k] > p.v)"), narrowingOverlay: true },
  // (A getter there that replaces p: wasm-narrowing-overlay-early.test.ts.)
];

const OFF: Row[] = [...PLACES.map((p) => ({ id: p.id, src: p.src(USE_X) })), ...JS_PLACES.filter((p) => p.overlayOnly !== true).map((p) => ({ id: p.id, src: p.src(USE_X), entry: "main.mjs" }))];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`places of the overlay's text (${backend})`, () => {
    for (const row of [...NULLABLE, ...ON, ...EARLY]) test(row.id, () => check(row, backend), 120_000);
    for (const row of OFF) test(`${row.id}, switch off`, () => check(row, backend), 120_000);
  });
}
