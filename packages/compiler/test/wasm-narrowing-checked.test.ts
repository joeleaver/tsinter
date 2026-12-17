/* Unit N2 of docs/design/narrowing-after-calls.md: the checked residual.
 * A narrowed read that a write the checker did not track (here, a call)
 * may have replaced, whose use still needs the narrowed type, is checked:
 *
 *   exact      the test is the union's tag or the run-time class, never
 *              the layout (D1 and D2 below have the same fields);
 *   member     a member read asks only for a class (or arms) that has the
 *              member, so a replacement that still has it reads like Node;
 *   dispatch   a method called on it dispatches from the class that
 *              declares the method, so an override below runs;
 *   no folds   an answer the narrowed type would decide (`x === null`) is
 *              never folded away: the read stays checked in front of it;
 *   TypeError  a member read of a value now null throws Node's own
 *              catchable TypeError;
 *   stop       anything else stops at the line, naming the reference and
 *              the type the code assumed.
 *
 * Until N3 only narrowing assert mode builds these checks (on the reads its
 * analysis calls stale), so every row here is built in that mode and its
 * stops carry SC9004. Every row equals Node (spawned at test time), or
 * stops at the named fence after printing Node's prefix, on both lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** The stop of a checked read of `ref`, assumed `assumed`, at `line`. */
const stop = (ref: string, assumed: string, line: number): RegExp =>
  new RegExp(
    `^tsinter: unsupported: '${ref}' was narrowed to '${assumed}', and a write the checker did not track \\(such as one inside a called function\\) replaced it with a value this use cannot read as '${assumed}' \\(SEMANTICS\\.md S122\\) \\[SC9004 at .*main\\.ts:${line}\\]$`,
  );

const CLASSES = `class B { n = 1; m(): string { return 'B' + this.n; } }
class D1 extends B { a = 11; override m(): string { return 'D1' + this.n; } }
class D2 extends B { a = 22; override m(): string { return 'D2' + this.n; } constructor() { super(); this.n = 2; } }
let x: B = new D1();
const put = (): void => { x = new D2(); };`;

const RECORDS = `type R1 = { k: 'a'; n: number; s: string; a: number };
type R2 = { k: 'b'; n: number; s: string; b: number };
type R3 = { k: 'c'; z: number };
let x: R1 | R2 | R3 = { k: 'a', n: 1, s: 'p', a: 3 };
const put = (): void => { x = { k: 'b', n: 2, s: 'q', b: 4 }; };`;

const NULLABLE = `class C { n = 5; }
let x: C | null = new C();
const put = (): void => { x = null; };`;

const ARMS = `class A { n = 1; m(): string { return 'A' + this.n; } }
class A2 extends A { override m(): string { return 'A2' + this.n; } }
class X { n = 7; m(): string { return 'X' + this.n; } }
let x: A | X = new X();
const put = (): void => { x = new A2(); };`;

const ROWS: Row[] = [
  // exact: D2 has D1's layout, and is not a D1.
  {
    id: "exact-class",
    src: `${CLASSES}\nfunction need(d: D1): number { return d.a; }\nif (x instanceof D1) { put(); console.log(need(x)); }`,
    fence: { text: stop("x", "D1", 7), stdout: "" },
  },
  {
    id: "exact-union",
    src: `${RECORDS}\nfunction need(r: R1): number { return r.n; }\nfunction go(): void { if (x.k === 'a') { put(); console.log(need(x)); } }\ngo();`,
    fence: { text: stop("x", "R1", 7), stdout: "" },
  },
  // member: B declares `n`, and both R1 and R2 have it.
  { id: "member-class", src: `${CLASSES}\nif (x instanceof D1) { put(); console.log(x.n); }` },
  { id: "member-union", src: `${RECORDS}\nfunction go(): void { if (x.k === 'a') { put(); console.log(x.n, x.s); } }\ngo();` },
  // ...and a member only the narrowed type has stops by name.
  {
    id: "member-class-own",
    src: `${CLASSES}\nif (x instanceof D1) { put(); console.log(x.n); console.log(x.a); }`,
    fence: { text: stop("x", "D1", 6), stdout: "2\n" },
  },
  {
    id: "member-union-own",
    src: `${RECORDS}\nfunction go(): void { if (x.k === 'a') { put(); console.log(x.n); console.log(x.a); } }\ngo();`,
    fence: { text: stop("x", "R1", 6), stdout: "2\n" },
  },
  // ...a third member without `n` whose own field is in its place: no arm
  // of those that answer, so it stops (R3 in the rows above has another
  // layout, and takes nothing from the two that have `n`).
  {
    id: "member-union-lacks",
    src: `type R1 = { k: 'a'; n: number };\ntype R2 = { k: 'b'; n: number };\ntype R3 = { k: 'c'; z: number };\nlet x: R1 | R2 | R3 = { k: 'a', n: 1 };\nfunction go(v: R1 | R2 | R3): void { const put = (): void => { x = v; }; x = { k: 'a', n: 1 } as R1 | R2 | R3; if (x.k === 'a') { put(); console.log(x.n); } }\ngo({ k: 'b', n: 2 }); go({ k: 'c', z: 7 });`,
    fence: { text: stop("x", "R1", 5), stdout: "2\n" },
  },
  // ...nor does a member of another literal type answer where the literal
  // is what the use goes by: the member test's own stop (GH #660).
  {
    id: "member-union-literal",
    src: `const m = { p: 1 };\ntype R1 = { k: 'a'; n: 'p' };\ntype R2 = { k: 'b'; n: 'q' };\ntype R3 = { k: 'c'; z: number };\nlet x: R1 | R2 | R3 = { k: 'a', n: 'p' };\nconst put = (): void => { x = { k: 'b', n: 'q' }; };\nfunction go(): void { if (x.k === 'a') { put(); console.log(x.n); const t = x.n; console.log(m[t]); } }\ngo();`,
    fence: { text: new RegExp(stop("x", "R1", 7).source.replace("SC9004", "SC1100")), stdout: "q\n" },
  },
  // ...and a class without the method leaves the others' calls alone.
  {
    id: "dispatch-union-lacks",
    src: `${ARMS.replace("let x: A | X =", "class Z { z = 1; }\nlet x: A | X | Z =")}\nfunction go(): void { if (x instanceof X) { put(); console.log(x.m(), x.n); } }\ngo();`,
  },
  // dispatch: from B, which declares m; and per arm, from A.
  { id: "dispatch-class", src: `${CLASSES}\nif (x instanceof D1) { put(); console.log(x.m()); }` },
  { id: "dispatch-union", src: `${ARMS}\nfunction go(): void { if (x instanceof X) { put(); console.log(x.m(), x.n); } }\ngo();` },
  // ...getters too: B declares g, both subclasses override it.
  {
    id: "dispatch-getter",
    src: `class B { n = 1; get g(): string { return 'B' + this.n; } }\nclass D1 extends B { override get g(): string { return 'D1'; } }\nclass D2 extends B { override get g(): string { return 'D2'; } }\nlet x: B = new D1();\nconst put = (): void => { x = new D2(); };\nif (x instanceof D1) { put(); console.log(x.g, x.n); }`,
  },
  {
    id: "member-union-getter",
    src: `class P { get g(): string { return 'P'; } p = 1; }\nclass Q { get g(): string { return 'Q'; } q = 2; }\nlet x: P | Q = new P();\nconst put = (): void => { x = new Q(); };\nfunction go(): void { if (x instanceof P) { put(); console.log(x.g); } }\ngo();`,
  },
  // A private name is each class's own: C's #x is not A's, so a C where an
  // A was narrowed stops (Node throws) rather than reading C's field.
  {
    id: "member-union-private",
    src: `class C { #x = 2; tag = "c"; }\nclass A {\n  #x = 1; tag = "a";\n  static show(): void { if (cur instanceof A) { swap(); console.log(cur.tag); try { console.log(cur.#x); } catch (e) { console.log(String(e)); } } }\n}\nlet cur: A | C = new A();\nfunction swap(): void { cur = new C(); }\nA.show();`,
    fence: { text: stop("cur", "A", 4), stdout: "c\n" },
  },
  // no folds: the narrowed type says x is not null; Node reads the value.
  {
    id: "no-fold",
    src: `${NULLABLE}\nfunction go(): void { if (x !== null) { put(); console.log(x === null); } }\ngo();`,
    fence: { text: stop("x", "C", 4), stdout: "" },
  },
  // TypeError: Node's own, caught by the program.
  {
    id: "typeerror-read",
    src: `${NULLABLE}\nfunction go(): void { if (x !== null) { put(); try { console.log(x.n); } catch (e) { console.log(String(e)); } } }\ngo();`,
  },
  {
    id: "typeerror-call",
    src: `${NULLABLE.replace("class C { n = 5; }", "class C { n = 5; m(): number { return this.n; } }")}\nfunction go(): void { if (x !== null) { put(); try { console.log(x.m()); } catch (e) { console.log(String(e)); } } }\ngo();`,
  },
  // (undefined passes the bridge as S119 has it, and the call on it throws
  // Node's TypeError by itself: a row for the behavior, not for N2's guard.)
  {
    id: "typeerror-call-undefined",
    src: `class C { m(): number { return 5; } }\nlet x: C | undefined = new C();\nconst put = (): void => { x = undefined; };\nfunction go(): void { if (x !== undefined) { put(); try { console.log(x.m()); } catch (e) { console.log(String(e)); } } }\ngo();`,
  },
  // Left alone, every narrowed read is what it was narrowed to.
  { id: "kept-class", src: `${CLASSES}\nfunction need(d: D1): number { return d.a; }\nif (x instanceof D1) { console.log(need(x), x.n, x.a, x.m()); }` },
  { id: "kept-union", src: `${RECORDS}\nfunction go(): void { if (x.k === 'a') { console.log(x.n, x.a); } }\ngo();` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`N2 checked narrowing (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check({ ...row, narrowingAssert: true }, backend), 120_000);
  });
}
