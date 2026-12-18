/* Programs whose read the overlay once widened from before it (review 3 of
 * PR #650, and the handover after it): each equals Node on both WasmGC lanes,
 * with the overlay on and off, unless the row says otherwise. A read right
 * after a `>` is written in an object literal at its own place
 * (src/frontend/overlay/place.ts operandAfterAngle), and a JavaScript
 * statement's place before it has only its comment between the two: no
 * normal place widens anything but the read, so nothing here is owed a check
 * of its whole type (docs/design/narrowing-after-calls.md §5.2). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PROGRAMS: Row[] = [
  // A use left of the operator that needs the narrowing, then a callback whose parameter loses its type with it.
  { id: "f2", src: `let n = 0
const tick = (): void => { n++ }
type Msg = { kind: "in"; at: number; from: string } | { kind: "out"; at: number; from: string }
let msg = { kind: "in", at: 5, from: "x" } as Msg
const next = (): void => { if (n > 99) msg = { kind: "out", at: 6, from: "y" } }
const dirs = { in: [1, 2, 3, 4] }
if (msg.kind === "in") {
  next()
  if (dirs[msg.kind].filter((t) => t < 3).length > msg.at) console.log("late"); else console.log("early")
}` },
  // `unknown`, narrowed by Array.isArray; nothing left of the operator names it.
  { id: "a2", src: `let v: unknown = [1]
let n = 0
const note = (): void => { n++; if (n > 5) v = 3 }
const xs = [1, 2, 3]
if (Array.isArray(v)) {
  note()
  if (xs.filter((w) => w < 3).length > v.length) console.log("more", n)
}` },
  // A method of one member, called with an argument only that member takes.
  { id: "a3", src: `type P = { k: "a"; cap(k: "a"): number } | { k: "b"; cap(k: "b"): number }
let p = { k: "a", cap: () => 1 } as P
let n = 0
const note = (): void => { n++; if (n > 5) p = { k: "b", cap: () => 2 } }
const xs = [1, 2, 3]
if (p.k === "a") {
  note()
  if (xs.filter((v) => v < 3).length > p.cap("a")) console.log("more", n)
}` },
  // `unknown`, `any` and a union of primitives, narrowed and replaced.
  { id: "h5", src: `class B { n = 1; m(): number { console.log("m", this.n); return this.n } }
class D1 extends B { a = 1 }
class D2 extends B { b = 1; constructor() { super(); this.n = 2 } }
const xs = [1, 2, 3]
const big = (n: number): boolean => xs.filter((v) => v < 3).length > n
let u: unknown = new D1(); let a: any = new D1()
const go = () => { u = new D2(); a = new D2() }
if (u instanceof B && a instanceof B) { go(); console.log(xs.filter((v) => v < 3).length > u.n, xs.filter((v) => v < 3).length > a.n) }
let k: string | number = 1 as string | number
const gk = () => { k = 2 }
if (typeof k === "number") { gk(); console.log(xs.filter((v) => v < 3).length > k, xs.length < 4 && xs.length > k - 1) }` },
  // Replaced by a value that suits the use but not the narrowed type.
  { id: "g1", src: `type Mode = "view" | "edit" | null
let mode: Mode = "view" as Mode
const toggle = (): void => { mode = "edit" }
const xs = [1, 2, 3]
if (mode === "view") {
  toggle()
  console.log(xs.filter((q) => q < 3).length > mode.length)
}` },
  // One member of a union with `null`, replaced by the other.
  { id: "b7", src: `class B { n = 1; l = [1, 2, 3]; m(): number { return this.n } }
class D1 extends B { a = 1 }
class D2 extends B { b = 1; constructor() { super(); this.n = 2 } }
type U = { t: "a"; n: number } | { t: "b"; z: string; n: number } | null
const xs = [1, 2, 3]
let u = { t: "a", n: 1 } as U
const put = () => { u = { t: "b", z: "", n: 2 } }
if (u !== null && u.t === "a") { put(); console.log(xs.filter((v) => v < 3).length > u.n, xs.filter((v) => v < 3).length > u!.n) }` },
  // A literal, replaced by another; the checker reports the operator's error at its left operand.
  { id: "c1", src: `let k: 1 | 2 | string = 1 as 1 | 2 | string
const put = (): void => { k = 2 }
const put3 = (): void => { if (k === "z") k = "y" }
const xs = [1, 2, 3, 4]
let lo = 1, hi = 2
const f = (a: boolean, b: boolean): string => a + " " + b
if (k === 1) { put(); console.log(xs.filter((q) => q < 3).length > k) }` },
  // The same after a `<`.
  { id: "c2", src: `let k: 1 | 2 | string = 1 as 1 | 2 | string
const put = (): void => { k = 2 }
const put3 = (): void => { if (k === "z") k = "y" }
const xs = [1, 2, 3, 4]
let lo = 1, hi = 2
const f = (a: boolean, b: boolean): string => a + " " + b
if (k === 1) { put(); console.log(f(lo < hi, xs.length > k)) }` },
  // Replaced inside the left operand, read once more there.
  { id: "s1", src: `let k = "a" as "a" | "z"
const names = { a: "p" }
const bump = (): number => { k = "z"; return 1 }
let lo = 1, hi = 2
const f = (a: boolean, b: boolean): string => a + " " + b
if (k === "a") { console.log(f(lo < hi, names[(bump(), k)] > k)) }` },
  // Replaced inside the left operand, read before it as an argument that needs the narrowing.
  { id: "s2", src: `let k = "a" as "a" | "z"
const names = { a: "p" }
const at = (q: "a", n: number): "a" => q
const bump = (): number => { k = "z"; return 1 }
let lo = 1, hi = 2
const f = (a: boolean, b: boolean): string => a + " " + b
if (k === "a") { console.log(f(lo < hi, names[at(k, bump())] > k)) }` },
  // The same with a number literal.
  { id: "s3", src: `let k = 1 as 1 | 9
const names = { a: 5 }
const at = (q: 1, n: number): "a" => "a"
const bump = (): number => { k = 9; return 1 }
let lo = 1, hi = 2
const f = (a: boolean, b: boolean): string => a + " " + b
if (k === 1) { console.log(f(lo < hi, names[at(k, bump())] > k)) }` },
  // A getter left of the operator replaces the value; two kinds of one generic class.
  { id: "getter", src: `class Box<K extends "a" | "b"> {
  k: K
  v: number
  constructor(k: K, v: number) { this.k = k; this.v = v }
  get key(): K { put(); return this.k }
}
let p = new Box("a", 1) as Box<"a"> | Box<"b">
function put(): void { p = new Box("b", 2) }
const only = { a: 5 }
const lo = 1, hi = 3
const f = (a: boolean, b: boolean): void => { console.log(a, b) }
if (p.k === "a") f(lo < hi, only[p.key] > p.v)` },
  // A doc comment before a statement that starts with the read: a generic class.
  { id: "js-a4", entry: "main.mjs", src: `class Shape { name = "s" }
/** @template T */
class Stack extends Shape { /** @type {T[]} */ items = []; /** @returns {number} */ open() { console.log("open"); return this.items.length } }
/** @type {Shape} */
let shape = new Stack()
let n = 0
const note = () => { n++; if (n > 5) shape = new Shape() }
if (shape instanceof Stack) {
  note()
  /** Open it. */
  shape.open()
  console.log("done", n)
}` },
  // The same: `unknown`, narrowed by Array.isArray.
  { id: "js-a5", entry: "main.mjs", src: `/** @type {unknown} */
let v = [1]
let n = 0
const note = () => { n++; if (n > 5) v = 3 }
if (Array.isArray(v)) {
  note()
  /** Add one. */
  v.push(2)
  console.log(v.length, n)
}` },
  // The same: replaced by a value that suits the use.
  { id: "js-g2", entry: "main.mjs", src: `/** @typedef {"view" | "edit" | null} Mode */
let mode = /** @type {Mode} */ ("view")
const toggle = () => { mode = "edit" }
if (mode === "view") {
  toggle()
  /** Show it. */
  mode.split("").forEach((c) => console.log(c))
}` },
  // The same: `this.msg`, written and read in one statement.
  { id: "js-g3", entry: "main.mjs", src: `/** @typedef {{ kind: "in", at: number, from: string } | { kind: "out", at: number, from: string }} Msg */
const ports = { in: ["a"] }
class Hub {
  constructor() {
    /** @type {Msg} */
    this.msg = { kind: "in", at: 5, from: "x" }
    this.n = 0
  }
  tick() { if (this.n++ > 9) this.msg = { kind: "out", at: 1, from: "z" } }
  go() {
    if (this.msg.kind === "in") {
      this.tick()
      /** Move it. */
      this.msg.at = ports[this.msg.kind].length
      console.log(this.msg.at)
    }
  }
}
new Hub().go()` },
  // A method call after a `>`: the copy takes the whole operand, call
  // included, so the object literal is not the method's `this`. The
  // lowering puts the read back and checks the call per member, as with the
  // overlay on before; off, it stops as on develop.
  { id: "this-call", src: `class A { n = 1; get(): number { return this.n } }
class B { n = 5; m = 0; get(): number { return this.n * 2 } }
let q: A | B = new A()
const put = (): void => { q = new B() }
const lo = 1, hi = 7
const f = (a: boolean, b: boolean): void => { console.log(a, b) }
if (q instanceof A) { put(); f(lo < hi, hi > q.get()) }`, overlay: { putBack: 1, putBackByLowering: 1 } },
];

// With the overlay off, main's typing trusts the stale narrowing, and the
// union's check stops it (S122).
const OFF: Record<string, Partial<Row>> = {
  b7: { fence: { stdout: "", text: /a value narrowed to one member of a union holds another member/ } },
  "this-call": { fence: { stdout: "", text: /a value narrowed to one member of a union holds another member/ } },
};

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`early places (${backend})`, () => {
    for (const row of PROGRAMS) {
      test(row.id, () => check({ ...row, narrowingOverlay: true }, backend), 120_000);
      test(`${row.id}, switch off`, () => check({ ...row, overlay: undefined, ...OFF[row.id] }, backend), 120_000);
    }
  });
}
