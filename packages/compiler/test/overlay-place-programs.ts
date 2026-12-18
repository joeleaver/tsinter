/* Programs with a widened read in every place its overlay text may stand
 * (wasm-narrowing-overlay-places.test.ts, and with the rules for those
 * places switched off, wasm-narrowing-overlay-net.test.ts).
 *
 * Each narrows two variables, replaces both in a call, and then uses the
 * first in the place under test, the second, narrowed to a literal, in the
 * last line. */

const DECLS = `class B {
  n = 1
  o: { b?: B } = {}
  l: string | null = "l"
  ns = [1, 2, 3]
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

export const USE_S = `const o = { a: 1, b: 2 }
    console.log(o[s], s)`;
export const USE_X = `console.log(x?.n)`;

/** `body` after the narrowing, in a function. */
const within = (body: string) => (last: string): string => `${DECLS}
function go(): void {
  if (x instanceof D1 && s === "a") {
    ${body}
    ${last}
  }
}
go()`;

export interface Place {
  id: string;
  /** The reads that must keep their narrowing: the operator needs it. */
  putBack?: number;
  /** Wrong with the switch off, whatever its last line: it trusts a stale
   * class narrowing there. */
  overlayOnly?: true;
  src(last: string): string;
}

export const PLACES: Place[] = [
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
  // The operator right before the read ends in the `>` of type arguments.
  { id: "shifts", src: within("put()\n    const lo = 1, hi = 3, i = 0\n    say(lo < hi, lo < hi >> x.n)\n    say(i < hi, lo < (hi >> x.n))\n    const q = [lo < hi, lo < hi >> x.n, lo < hi >>> x.n]\n    say(q[0], q[1], q[2])\n    say(i < lo, hi > lo >> x.n, i < lo)\n    say(lo < hi, hi > lo + x.n, hi > x.n + lo)") },
  { id: "shift-kept", putBack: 1, src: within("let k: number | string = 1\n    const swap = (): void => { k = 2 }\n    put(); swap()\n    const lo = 1, hi = 3\n    say(lo < hi, lo < hi >>> k)\n    say(x.n)") },
  // Two rewrites that start at one token, after a statement without its `;`.
  { id: "same-start", src: within("put()\n    x.ns.filter((v) => v < 3).length > x.n ? say(3) : say(4)\n    x?.ns.filter((v) => v < 3).length! > x.n ? say(5) : say(6)") },
];

/** JavaScript: a comment in front of a statement types what it assigns. */
const jsWithin = (body: string) => (last: string): string => `class B { n = 1; l = [1, 2, 3]; add = (/** @type {number} */ a) => a; constructor() { /** @type {number | undefined} */ this.k = 1 } }
class D1 extends B { a = 1 }
class D2 extends B { b = 1; constructor() { super(); this.n = 2 } }
/** @type {B} */
let x = new D1()
/** @type {"a" | "b"} */
let s = "a"
const put = () => { x = new D2(); s = "b" }
if (x instanceof D1 && s === "a") {
  ${body}
  ${last}
}`;

export const JS_PLACES: Place[] = [
  { id: "js-param", src: jsWithin("put();\n  /** Adds one.\n   * @param {number} a the number */\n  x.add = (a) => a + 1;\n  console.log(x.n, x.add(4));") },
  { id: "js-param-returns", src: jsWithin("put()\n  /**\n   * @param {number} a the number\n   * @returns {number} one more */\n  x.add = (a) => { return a + 1 }\n  console.log(x.n, x.add(4))") },
  { id: "js-type", src: jsWithin("put()\n  /** @type {number} */\n  x.n = 5\n  console.log(x.n)") },
  { id: "js-body", src: jsWithin("put()\n  if (s)\n    /** @param {number} a the number */\n    x.add = (a) => a + 1\n  console.log(x.n, x.add(4))") },
  { id: "js-angles", src: jsWithin("put()\n  console.log(1 < 2, /** @type {number} */ (3) > x.n)\n  const c = 3\n  console.log(1 < 2, c > x.n, /** @type {number} */ (c) >> x.n)") },
  { id: "js-same-start", src: jsWithin("put()\n  x.l.filter((v) => v < 3).length > x.n ? console.log(1) : console.log(2)") },
  // An assignment to a member can declare it: the rewrite's must not.
  { id: "js-member", overlayOnly: true, src: (last) => `class B { n = 1 }
class D1 extends B { a = 1 }
class D2 extends B { constructor() { super(); this.n = 2 } }
class H {
  constructor() {
    /** @type {B} */
    this.x = new D1()
    /** @type {"a" | "b"} */
    this.s = "a"
  }
  put() { this.x = new D2(); this.s = "b" }
  go() {
    if (this.x instanceof D1 && this.s === "a") {
      this.put()
      /** Set it. */
      this.x.n = this.x.n + 1
      const x = this.x, s = this.s
      ${last}
      console.log(x.n)
    }
  }
}
new H().go()` },
];
