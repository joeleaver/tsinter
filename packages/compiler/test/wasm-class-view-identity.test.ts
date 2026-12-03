/* GH #300: a class instance seen through `unknown`/`any` (a class-instance
 * view, class-views.ts) answers for its RUN-TIME class, never its layout.
 * Wasm struct types canonicalize by structure, so D1 and D2 below (one
 * number field each) are one struct type, and so are S1 and S2 under B.
 * Both directions of the view read the same test:
 *
 *   instanceof   `u instanceof D1` is Node's answer (the corpus programs
 *                2967/2968 pin the full matrix; the rows here keep one of
 *                each shape beside the stops);
 *   unview       a dynamic value leaving into a class slot unwraps only an
 *                instance of that class (subclasses included); an instance
 *                of another class of the same layout stops by name
 *                (SEMANTICS.md S115) instead of being read as the slot's
 *                class.
 *
 * A method read through a view takes its `this` from the call. A `this`
 * of another class runs the method when it is an instance of the shared
 * ancestor that declares every member the body uses on `this` (a copy of
 * the body lowered against it, this-uses.ts; S115 (iv)). Any other `this`
 * stops by name.
 *
 * Every row equals Node (spawned at test time), or stops at the named
 * fence after printing Node's prefix, on both lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** The S115 stop of a dynamic value leaving into a `cls` slot. */
const unviewStop = (cls: string): RegExp =>
  new RegExp(`^tsinter: unsupported: Cannot store object into a '${cls}' slot \\(it holds only '${cls}' instances\\) \\(SEMANTICS\\.md S115\\)`);

/** The S115 stop of a view's method called with a foreign `this`. */
const thisStop = (method: string, cls: string): RegExp =>
  new RegExp(`^tsinter: unsupported: calling the method '${method}' of a '${cls}' instance shared with dynamic code with a 'this' that is no '${cls}' instance`);

const STANDALONE = `class D1 { a = 11; }
class D2 { b = 22; }`;

const HIERARCHY = `class B { }
class S1 extends B { x = 1; }
class S2 extends B { y = 2; }`;

const ROWS: Row[] = [
  {
    id: "instanceof-standalone-unknown",
    src: `${STANDALONE}\nconst mk = (): unknown => new D2();\nconst u = mk();\nconsole.log(u instanceof D1, u instanceof D2);`,
  },
  {
    id: "instanceof-standalone-any",
    src: `${STANDALONE}\nconst mk = (): any => new D2();\nconst u = mk();\nconsole.log(u instanceof D1, u instanceof D2);`,
  },
  {
    id: "instanceof-record-of-the-layout",
    src: `${STANDALONE}\nconst id = (x: unknown): unknown => x;\nconst r: { a: number } = { a: 5 };\nconsole.log(id(r) instanceof D1);`,
  },
  {
    id: "instanceof-subclasses-unknown",
    src: `${HIERARCHY}\nconst mk = (): unknown => new S2();\nconst u = mk();\nconsole.log(u instanceof S1, u instanceof S2, u instanceof B);`,
  },
  {
    id: "unview-standalone-own-class",
    src: `${STANDALONE}\nconst bag: any[] = [new D1(), new D2()];\nconst d: D1 = bag[0];\nconsole.log(d.a);`,
  },
  {
    id: "unview-standalone-other-class",
    src: `${STANDALONE}\nconst bag: any[] = [new D1(), new D2()];\nconst d: D1 = bag[1];\nconsole.log('read');\nconsole.log(d.a);`,
    fence: { text: unviewStop("D1"), stdout: "" },
  },
  {
    id: "unview-subclass-into-sibling",
    src: `${HIERARCHY}\nconst bag: any[] = [new S1(), new S2()];\nconst s: S1 = bag[1];\nconsole.log('read');\nconsole.log(s.x);`,
    fence: { text: unviewStop("S1"), stdout: "" },
  },
  {
    id: "unview-subclass-into-base",
    src: `${HIERARCHY}\nconst bag: any[] = [new S2()];\nconst b: B = bag[0];\nconsole.log(b instanceof S2, b instanceof S1);`,
  },
  {
    // The body reads, writes and calls members A declares, inside an
    // arrow function too: it runs on the sibling E through A's layout
    // and vtable.
    id: "call-this-sibling-shared-ancestor",
    src: `class A { n = "A"; tag(): string { return "A"; } }
class D extends A {
  n = "D";
  tag(): string { return "D"; }
  make(sep: string): string { const f = () => this.n + sep + this.tag(); this.n = this.n + "!"; return f(); }
}
class E extends A { n = "E"; tag(): string { return "E"; } }
const d: any = new D();
const e: any = new E();
console.log(d.make.call(e, "/"), e.n, d.make("-"), d.n);`,
  },
  {
    // An async method: the copy's call answers the method's promise.
    id: "call-this-async-method",
    src: `class A { n = "A"; }
class D extends A { n = "D"; async make(): Promise<string> { return this.n + "?"; } }
class E extends A { n = "E"; }
const d: any = new D();
const e: any = new E();
d.make().then((v: any) => console.log("got", v));
d.make.call(e).then((v: any) => console.log("got", v));`,
  },
  {
    // `d` is D's own: no ancestor has it, so the sibling stops by name
    // (Node reads undefined off E).
    id: "call-this-member-only-the-declarer-has",
    src: `class A { a = 1; }
class D extends A { d = 20; make(): number { return this.d + this.a; } }
class E extends A { e = 30; }
const o: any = new D();
const e: any = new E();
console.log(o.make());
console.log(o.make.call(e));`,
    fence: { text: thisStop("make", "D"), stdout: "21\n" },
  },
  {
    // `this` passed on as a value: only the declarer's own instances run
    // the body.
    id: "call-this-passed-as-a-value",
    src: `class A { n = "A"; }
const seen: A[] = [];
class D extends A { n = "D"; keep(): string { seen.push(this); return this.n + seen.length; } }
class E extends A { n = "E"; }
const o: any = new D();
const e: any = new E();
console.log(o.keep());
console.log(o.keep.call(e));`,
    fence: { text: thisStop("keep", "D"), stdout: "D1\n" },
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`GH #300 class-view identity (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
