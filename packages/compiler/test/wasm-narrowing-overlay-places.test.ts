/* Where the narrowing overlay's text may stand (src/frontend/overlay/place.ts,
 * docs/design/narrowing-after-calls.md §5.2), end to end: a widened read that
 * starts a statement must not join the one before it, which in code without
 * semicolons ends only because a name cannot follow it and a `(` can.
 *
 * Every program narrows two variables, replaces both in a call, and then
 * uses the first in the place under test. The second, `s`, is narrowed to a
 * literal: nothing checks such a read at run time, so when the overlay's
 * text parsed as another program and `s` kept its narrowing, the last line
 * was wrong with no stop. `widened` counts both, so a row fails as well when
 * a read is only put back.
 *
 * Every row equals Node on both WasmGC lanes; without the line for `s` (which
 * needs the overlay) it does with the switch off, too. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const DECLS = `class B {
  n = 1
  o: { b?: B } = {}
  l: string | null = "l"
  m(y = 0): string { console.log("m", this.n, y); return "r" + this.n }
}
class D1 extends B { a = 1 }
class D2 extends B { b = 1; constructor() { super(); this.n = 2 } }
let x: B = new D1()
let s: "a" | "b" = "a"
let c = 0
const put = (): B => { x = new D2(); s = "b"; return x }
const reset = (): void => { x = new D1(); s = "a" }
type V = string | number | boolean | undefined
const say = (a: V, b: V = "", d: V = ""): void => { console.log("say", a, b, d) }`;

const USE_S = `const o = { a: 1, b: 2 }
    console.log(o[s], s)`;
const USE_X = `console.log(x?.n)`;

/** `body` after the narrowing, in a function. */
const within = (body: string) => (last: string): string => `${DECLS}
function go(): void {
  if (x instanceof D1 && s === "a") {
    ${body}
    ${last}
  }
}
go()`;

interface Place {
  id: string;
  src(last: string): string;
}

const PLACES: Place[] = [
  // Every kind of rewrite at the start of a statement.
  { id: "chain", src: within("put()\n    x?.m()") },
  { id: "chain-tail", src: within("put()\n    x?.o.b?.m()\n    x?.m().toUpperCase()") },
  { id: "member", src: within("put()\n    x.m()") },
  { id: "plain", src: within("put()\n    x\n    x.n") },
  { id: "parenthesized", src: within("put()\n    ;(x).m()\n    x!.m()") },
  {
    id: "element",
    src: (last) => `${DECLS}
let a: number[] | undefined = [1]
const swap = (): void => { put(); a = [7, 8] }
if (a && s === "a" && x instanceof D1) {
  swap()
  a?.[0]
  a?.push(9)
  a?.[c++]
  a?.[c]?.toFixed(1)
  say(a?.[0], a?.[2], a?.length)
  ${last}
}`,
  },
  { id: "nested", src: within("put()\n    x?.m(x?.n)\n    x.m(x.n)") },
  { id: "call-result", src: within("const f = put\n    f()\n    x?.m()") },
  { id: "assignment", src: within("put()\n    x.n = 5\n    x.n += 1\n    x.n++\n    x.m()") },
  { id: "operator", src: within('put()\n    x.n === 2 && say("two")\n    x ? say("yes") : say("no")\n    x.n, x.m()') },
  { id: "shorthand", src: within("put()\n    x?.m()\n    say({ x }.x.n)") },
  // What the statement before ends in.
  { id: "after-declaration", src: within("put()\n    const f = put\n    x?.m()\n    let q = { k: 1 }\n    x?.m()\n    const g = () => { say(1) }\n    x?.m()\n    g(); f(); say(q.k)") },
  { id: "after-array", src: within("put()\n    const q = [put]\n    x?.m()\n    q[0]\n    x?.m(q.length)") },
  { id: "after-widened", src: within("put()\n    x\n    x?.m()\n    c = x.n\n    x?.m(c)") },
  { id: "after-block", src: within("put()\n    { say(1) }\n    x?.m()\n    function g(): void { say(2) }\n    x?.m()\n    if (c === 0) { g() }\n    x?.m()") },
  { id: "after-function-value", src: within("put()\n    const g = function (): void { say(2) }\n    x?.m()\n    say(typeof g)") },
  { id: "after-bodies", src: within("put()\n    if (c === 0) say(1)\n    x?.m()\n    if (c === 1) say(1); else say(2)\n    x?.m()\n    while (c < 1) c++\n    x?.m()\n    for (const i of [1]) say(i)\n    x?.m()\n    l: say(3)\n    x?.m()") },
  { id: "after-do", src: within("put()\n    do c++; while (c < 2)\n    x?.m()\n    do { c++ } while (c < 4) x?.m()") },
  { id: "after-semicolon", src: within("put();\n    x?.m() ;\n    x?.m();x?.m()\n    ;\n    x?.m()") },
  { id: "after-type", src: within("put()\n    type Q = typeof s\n    x?.m()\n    let q: Q\n    x?.m()\n    const w = x as B\n    x?.m()\n    q = 'a'; say(q, w.n)") },
  // What stands between the two.
  { id: "comments", src: within("put() // one\n    // two; three\n    x?.m() /* four */\n    /* five */ x?.m() /* six\n    */ x?.m()") },
  { id: "doc-comments", src: within("put()\n    /** Doc. */\n    x?.m();\n    /** Doc. */\n    x.m()\n    say(/** Doc. */ x.n, /** Doc. */ (x).n)") },
  { id: "crlf", src: within("put()\r\n    x?.m()\r\n    x?.m()\r\n") },
  { id: "one-line", src: within("put(); x?.m(x?.n); say(x?.n, x.n)\n    x?.m(); x?.m()") },
  // A body that is one statement: a `;` there would be the body.
  { id: "if-body", src: within("put()\n    if (c === 1)\n      x?.m()\n    else\n      x?.m(1)\n    if (c === 0)\n      x?.m(2)\n    x?.m(3)") },
  { id: "loop-bodies", src: within("put()\n    for (let i = 0; i < 2; i++)\n      x?.m(i)\n    for (const i of [7])\n      x?.m(i)\n    for (const k in { z: 1 })\n      x?.m(k.length)\n    while (c++ < 2)\n      x?.m(c)\n    do\n      x?.m(c)\n    while (c++ < 4)\n    x?.m(9)") },
  { id: "label-body", src: within("put()\n    l:\n      x?.m()\n    x?.m(1)") },
  { id: "arrow-body", src: within("put()\n    const f = () =>\n      x?.m()\n    f()\n    const g = (): string | undefined => {\n      return x?.m(1)\n    }\n    g()") },
  // Each statement list.
  { id: "switch-clauses", src: within('put()\n    switch (c) {\n      case 0:\n        x?.m()\n        x?.m(1)\n      default:\n        x?.m(2)\n        say(1)\n        x?.m(3)\n    }') },
  { id: "block", src: within("put()\n    {\n      x?.m()\n      x?.m(1)\n    }\n    try {\n      x?.m(2)\n      x?.m(3)\n    } finally {\n      x?.m(4)\n      x?.m(5)\n    }") },
  {
    id: "module",
    src: (last) => `${DECLS}\nif (!(x instanceof D1) || s !== "a") throw new Error("no")\nput()\nx?.m()\nx.m(1)\n${last}`,
  },
  {
    id: "namespace",
    src: (last) => `${DECLS}\nnamespace N {\n  if (!(x instanceof D1) || s !== "a") throw new Error("no")\n  put()\n  x?.m()\n  x.m(1)\n  ${last}\n  export const z = 1\n}\nsay(N.z)`,
  },
  {
    id: "static-block",
    src: (last) => `${DECLS}\nclass K {\n  static z = 1\n  static {\n    if (x instanceof D1 && s === "a") {\n      put()\n      x?.m()\n      x.m(1)\n      ${last}\n    }\n  }\n}\nsay(K.z)`,
  },
  {
    id: "function-after-directive",
    src: (last) => `${DECLS}\nfunction go(f = put): void {\n  if (!(x instanceof D1) || s !== "a") return\n  f()\n  const g = (): void => {\n    "use strict"\n    x?.m()\n    x?.m(1)\n  }\n  g()\n  x.m(2)\n  ${last}\n}\ngo()`,
  },
  {
    id: "loop-return",
    src: (last) => `${DECLS}\nfunction go(): void {\n  for (;;) {\n    reset()\n    if (!(x instanceof D1) || s !== "a")\n      return\n    put()\n    x?.m(c)\n    if (c++ < 1)\n      continue\n    x?.m(c)\n    ${last}\n    break\n  }\n}\ngo()`,
  },
  // Not a statement's start: `a < b, c > (…` is a generic call.
  { id: "angles", src: within("put()\n    const lo = 0, hi = 3\n    say(c < lo, hi > x.n)\n    say(c < lo, hi > x.n, x.n > hi)\n    const q = [c < lo, hi > x?.n!]\n    say(q[0], q[1])\n    say(c < 5 && hi > x.n, (c < 5) && hi > x.n)") },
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

const ON: Row[] = PLACES.map((p) => ({ id: p.id, src: p.src(USE_S), narrowingOverlay: true, overlay: { putBack: 0 } }));
const OFF: Row[] = PLACES.map((p) => ({ id: p.id, src: p.src(USE_X) }));

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`places of the overlay's text (${backend})`, () => {
    for (const row of [...NULLABLE, ...ON]) test(row.id, () => check(row, backend), 120_000);
    for (const row of OFF) test(`${row.id}, switch off`, () => check(row, backend), 120_000);
  });
}
