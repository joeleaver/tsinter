/* The narrowing invalidation analysis (src/frontend/narrowing, design
 * docs/design/narrowing-after-calls.md §5.1) on small programs: each
 * `chk(e)` argument is a read whose verdict the case pins. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import * as ad from "../src/frontend/ts7/adapter.js";
import { analyzeNarrowing } from "../src/frontend/narrowing/index.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { options7 } from "./ts7/harness.js";

const PRELUDE = `
class A { a = 1; m(): number { return 1; } }
class B { b = 2; }
function chk(_v: unknown): void {}
`;

const programs: ad.Ts7Program[] = [];
afterAll(() => {
  for (const p of programs) p.dispose();
});

/** The verdicts of every `chk(…)` argument, in source order. */
function verdicts(src: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), "narrowing-"));
  const file = join(dir, "main.ts");
  writeFileSync(file, PRELUDE + src);
  const p = ad.createProgram([file, ambientDtsPath(), fallbackDtsPath()], options7());
  programs.push(p);
  const checker = p.getTypeChecker();
  const facts = analyzeNarrowing(checker, p.getSourceFiles());
  const sf = p.getSourceFile(file)!;
  const out: string[] = [];
  ad.walkPreorder(sf, (n) => {
    if (ad.isCallExpression(n) && ad.isIdentifier(n.expression) && n.expression.text === "chk") out.push(facts.verdictOf(n.arguments[0]!));
    return undefined;
  });
  if (facts.gaveUp !== null) out.push(`gave up: ${facts.gaveUp}`);
  for (const g of facts.unitsGivenUp) out.push(`unit given up: ${g.replace(/^.*main\.ts/, "main.ts")}`);
  return out;
}

describe("narrowing analysis", () => {
  test("a narrowing with nothing between is proven", () => {
    expect(verdicts(`function f(x: A | B) { if (x instanceof A) chk(x); }`)).toEqual(["proven"]);
  });

  test("a call that writes the variable makes the read stale", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
function f() { if (g instanceof A) { w(); chk(g); } }`),
    ).toEqual(["stale"]);
  });

  test("a call that writes something else does not", () => {
    expect(
      verdicts(`
let g: A | B = new A();
let other = 0;
function w() { other++; }
function f() { if (g instanceof A) { w(); chk(g); } }`),
    ).toEqual(["proven"]);
  });

  test("a member write through an alias replaces every path with that name (#303)", () => {
    expect(
      verdicts(`
class H { s: A | B = new A(); }
function f(h: H, o: H) { if (h.s instanceof A) { o.s = new B(); chk(h.s); } }`),
    ).toEqual(["stale"]);
  });

  test("a method that writes the member, called by name", () => {
    expect(
      verdicts(`
class H { s: A | B = new A(); reset() { this.s = new B(); } }
function f(h: H) { if (h.s instanceof A) { h.reset(); chk(h.s); } }`),
    ).toEqual(["stale"]);
  });

  test("an accessor is stale at every read", () => {
    expect(
      verdicts(`
class H { get s(): A | B { return new A(); } }
function f(h: H) { if (h.s instanceof A) chk(h.s); }`),
    ).toEqual(["stale"]);
  });

  test("the read after a stale read is not asserted", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
function f() { if (g instanceof A) { w(); chk(g); chk(g); } }`),
    ).toEqual(["stale", "afterStale"]);
  });

  test("a test after the call proves the next read", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
function f() { w(); if (g instanceof A) chk(g); }`),
    ).toEqual(["proven"]);
  });

  test("a callback the library calls now writes the variable", () => {
    expect(
      verdicts(`
function f(xs: number[]) {
  let g: A | B = new A();
  if (g instanceof A) { xs.forEach(() => { g = new B(); }); chk(g); }
}`),
    ).toEqual(["stale"]);
  });

  test("a function runs on while the async closure it started is suspended", () => {
    const body = (after: string): string => `
const h = (x0: A | B): void => { let x = x0; const f = async () => { if (x instanceof A) { await 0; chk(x); } }; void f(); ${after} };`;
    expect(verdicts(body("x = new B();"))).toEqual(["stale"]);
    // Nothing but its declaration writes it.
    expect(verdicts(body(""))).toEqual(["proven"]);
  });

  test("await lets anything run", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
const h = w;
async function f() { if (g instanceof A) { await 0; chk(g); } }`),
    ).toEqual(["stale"]);
  });

  test("a loop's back edge carries the write to the next round", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
function f(n: number) {
  if (!(g instanceof A)) return;
  for (let i = 0; i < n; i++) { chk(g); w(); }
}`),
    ).toEqual(["stale"]);
  });

  test("a catch handler starts from any state the block threw from", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); throw new Error("x"); }
function f() {
  if (!(g instanceof A)) return;
  try { w(); } catch { chk(g); }
}`),
    ).toEqual(["stale"]);
  });

  test("a captured constant keeps the narrowing it was created under", () => {
    expect(
      verdicts(`
function f(x: A | B) {
  if (x instanceof A) { const k = () => chk(x); k(); }
}`),
    ).toEqual(["proven"]);
  });

  test("a captured variable reassigned elsewhere does not", () => {
    expect(
      verdicts(`
function f(x: A | B) {
  if (x instanceof A) { const k = () => chk(x); k(); }
  x = new B();
}`),
    ).toEqual(["stale"]);
  });

  test("a conversion runs toString", () => {
    expect(
      verdicts(`
let g: A | B = new A();
class S { toString() { g = new B(); return ""; } }
function f(s: S) { if (g instanceof A) { const t = \`\${s}\`; chk(g); } }`),
    ).toEqual(["stale"]);
  });

  test("a getter run by a read writes the variable", () => {
    expect(
      verdicts(`
let g: A | B = new A();
class S { get v() { g = new B(); return 1; } }
function f(s: S) { if (g instanceof A) { const t = s.v; chk(g); } }`),
    ).toEqual(["stale"]);
  });

  test("an aliased condition on a member written outside the constructor", () => {
    expect(
      verdicts(`
class H { readonly s: A | B = new A(); }
function f(h: H) { const ok = h.s instanceof A; if (ok) chk(h.s); }
function g(h: H) { (h as { s: A | B }).s = new B(); }`),
    ).toEqual(["stale"]);
  });

  test("eval gives the whole program up", () => {
    expect(verdicts(`function f(x: A | B) { eval("1"); if (x instanceof A) chk(x); }`)).toEqual([
      "stale",
      "gave up: the program uses `eval`",
    ]);
  });

  test("a finally runs on the way out of a return", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
function f() {
  for (;;) {
    if (!(g instanceof A)) return;
    try { if (Math.random() > 0.5) break; } finally { w(); }
  }
  chk(g);
}`),
    ).toEqual(["stale"]);
  });

  test("an optional chain's short circuit joins", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); return 1; }
function f(o: { m(): number } | undefined) {
  if (g instanceof A) { o?.m(w()); chk(g); }
}`),
    ).toEqual(["stale"]);
  });

  test("at the top level, a call that writes the variable", () => {
    expect(
      verdicts(`
type U = { k: "a"; v: number } | { k: "b"; s: string };
let u: U = { k: "a", v: 1 };
function w(): void { u = { k: "b", s: "q" }; }
if (u.k === "a") { w(); chk(u); }`),
    ).toEqual(["stale"]);
  });

  test("at the top level, a type predicate's read after output", () => {
    expect(
      verdicts(`
class P { p = 1; }
class C extends P { c = 2; }
function isC(x: P): x is C { return true; }
const v: P = new P();
console.log("before");
if (isC(v)) chk(v);`),
    ).toEqual(["proven"]);
  });

  // A member call reaches the program's methods by name; a property holds
  // whatever function reached it, so the call may run any escaped one.
  test("a call through an array element may run an escaped function", () => {
    expect(
      verdicts(`
let g: A | B = new A();
const fs: (() => void)[] = [() => { g = new B(); }];
function f() { if (g instanceof A) { fs[0]!(); chk(g); } }`),
    ).toEqual(["stale"]);
  });

  test("a call through a tuple element, and through a local's array", () => {
    expect(
      verdicts(`
let g: A | B = new A();
const t: [() => void] = [() => { g = new B(); }];
function f() { if (g instanceof A) { t[0](); chk(g); } }
function h(x: A | B) { const w = () => { x = new B(); }; const ws = [w]; if (x instanceof A) { ws[0]!(); chk(x); } }`),
    ).toEqual(["stale", "stale"]);
  });

  test("a call through a parameter property or a field", () => {
    expect(
      verdicts(`
let g: A | B = new A();
class H { constructor(public cb: () => void) {} }
const h = new H(() => { g = new B(); });
const w = () => { g = new B(); };
class K { cb = w; }
const k = new K();
function f() { if (g instanceof A) { h.cb(); chk(g); } }
function f2() { if (g instanceof A) { k.cb(); chk(g); } }`),
    ).toEqual(["stale", "stale"]);
  });

  test("a call of a method declaration runs only the methods of that name", () => {
    expect(
      verdicts(`
let g: A | B = new A();
const fs: (() => void)[] = [() => { g = new B(); }];
class M { m(): number { return 1; } }
function f(o: M) { if (g instanceof A) { o.m(); chk(g); } }`),
    ).toEqual(["proven"]);
  });

  // A method declaration on the static type does not bound what the object
  // holds: a subclass's field, or a structurally typed object's field or
  // parameter property, may hold any function under the method's name.
  test("a field or parameter property under a method's name", () => {
    const pre = `
let g: A | B = new A();
const w = () => { g = new B(); };
class M { m(): void {} }
function f(o: M) { if (g instanceof A) { o.m(); chk(g); } }`;
    expect(verdicts(`${pre}\nclass S extends M { m = w; }\nf(new S());`)).toEqual(["stale"]);
    expect(verdicts(`${pre}\nclass P { constructor(public m: () => void) {} }\nf(new P(w));`)).toEqual(["stale"]);
    expect(verdicts(`${pre}\nclass P { m = w; }\nf(new P());`)).toEqual(["stale"]);
    expect(
      verdicts(`
let g: A | B = new A();
const w = () => { g = new B(); };
class T { m(): void {} run() { if (g instanceof A) { this.m(); chk(g); } } }
class U extends T { m = w; }`),
    ).toEqual(["stale"]);
  });

  test("an object literal's computed method name is part of its unit", () => {
    expect(
      verdicts(`
function f(x: A | B) {
  const it = { [Symbol.iterator]() { return [1][Symbol.iterator](); } };
  if (x instanceof A) chk(x);
  return it;
}`),
    ).toEqual(["proven"]);
  });
  // What may stand behind m at `o.m()` (calls.ts, program.ts): every way a
  // function gets under the name m, the program's or the library's.
  describe("what a member call may run", () => {
    const pre = `
let g: A | B = new A();
function w() { g = new B(); }
class M { m(): void {} }
function f(o: M) { if (g instanceof A) { o.m(); chk(g); } }`;

    test("a plain method call on a program class stays proven", () => {
      expect(verdicts(`${pre}\nf(new M());`)).toEqual(["proven"]);
    });

    test("a getter under the name returns a function", () => {
      expect(verdicts(`${pre}\nclass P { get m() { return w; } }\nf(new P());`)).toEqual(["stale"]);
      expect(verdicts(`${pre}\nfunction pick(): () => void { return w; }\nclass P { get m(): () => void { return pick(); } }\nf(new P());`)).toEqual(["stale"]);
    });

    test("a store whose value the sweep does not see as a function", () => {
      const q = `const q: { m: () => void } = { m() {} };`;
      expect(verdicts(`${pre}\n${q}\nq.m ||= w;\nf(q);`)).toEqual(["stale"]);
      expect(verdicts(`${pre}\n${q}\nq.m ??= w;\nf(q);`)).toEqual(["stale"]);
      expect(verdicts(`${pre}\n${q}\nfor (q.m of [w]) {}\nf(q);`)).toEqual(["stale"]);
      expect(verdicts(`${pre}\n${q}\n({ m: q.m } = { m: w });\nf(q);`)).toEqual(["stale"]);
    });

    test("a shorthand property of a function declaration", () => {
      expect(verdicts(`${pre}\nfunction m() { w(); }\nf({ m });`)).toEqual(["stale"]);
    });

    test("the global object holds a script's functions", () => {
      expect(verdicts(`${pre}\nfunction m() { w(); }\nf(globalThis);`)).toEqual(["stale"]);
    });

    test("a module's namespace object holds its exports", () => {
      // The file's own top level is given up (an import clause is not walked
      // yet): only f's read counts here.
      expect(verdicts(`import * as self from "./main";\n${pre}\nexport function m() { w(); }\nf(self);`)[0]).toBe("stale");
    });

    test("a library object where a program class is expected", () => {
      const each = `
let g: A | B = new A();
function w() { g = new B(); }
class M { forEach(_cb: () => void): void {} }
function f(o: M) { if (g instanceof A) { o.forEach(w); chk(g); } }`;
      expect(verdicts(`${each}\nf([1]);`)).toEqual(["stale"]);
      expect(verdicts(`${each}\nf(new Map<number, number>());`)).toEqual(["stale"]);
      expect(
        verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
class M { toString(): string { return ""; } }
function f(o: M) { if (g instanceof A) { o.toString(); chk(g); } }
class E extends Error { override get message(): string { w(); return ""; } }
f(new E());`),
      ).toEqual(["stale"]);
      expect(
        verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
class M { call(_t: unknown): void {} }
function f(o: M) { if (g instanceof A) { o.call(null); chk(g); } }
f(w);`),
      ).toEqual(["stale"]);
    });

    test("an object built from entries", () => {
      expect(verdicts(`${pre}\nf(Object.fromEntries([["m", w]]) as unknown as M);`)).toEqual(["stale"]);
    });

    test("a function bound through the library escapes", () => {
      expect(
        verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
function f() { const h = w.bind(null); if (g instanceof A) { h(); chk(g); } }`),
      ).toEqual(["stale"]);
    });
  });

  // A store's static type rules a function out only for a primitive or a
  // class type with a private member: a function passes for any other
  // object type, structurally or through Object.assign.
  describe("a function stored where the type is not callable", () => {
    const pre = `
let g: A | B = new A();
function w() { g = new B(); }
interface Named { name: string }`;
    test("passed as a structural type, then tested or cast", () => {
      expect(
        verdicts(`${pre}
const q: { m: Named } = { m: { name: "" } };
function put(v: Named) { q.m = v; }
put(w);
function f() { if (g instanceof A) { if (typeof q.m === "function") q.m(); chk(g); } }
function f2() { if (g instanceof A) { (q.m as unknown as () => void)(); chk(g); } }
function f3() { if (g instanceof A) { (q as unknown as { m(): void }).m(); chk(g); } }`),
      ).toEqual(["stale", "stale", "stale"]);
    });

    test("built by Object.assign", () => {
      expect(
        verdicts(`${pre}
const x: { tag: number } = Object.assign(() => w(), { tag: 1 });
const q = { m: x };
function f() { if (g instanceof A) { (q as unknown as { m(): void }).m(); chk(g); } }`),
      ).toEqual(["stale"]);
    });

    test("a class with a private member, built by a base that returns a function", () => {
      expect(
        verdicts(`${pre}
class Base { constructor() { return Object.assign(() => w(), {}); } }
class P extends Base { #x = 1; }
const q = { m: new P() };
function f() { if (g instanceof A) { (q.m as unknown as () => void)(); chk(g); } }`),
      ).toEqual(["stale"]);
    });
  });

  describe("a library function called through a value", () => {
    const pre = `
let g: A | B = new A();
function w() { g = new B(); }
const al = { length: 1, get 0() { w(); return 1; } };`;
    test("on the program's object as its receiver", () => {
      expect(
        verdicts(`${pre}
function f() { if (g instanceof A) { Array.prototype.includes.call(al, 1); chk(g); } }
function f2() { if (g instanceof A) { [].indexOf.call(al, 1); chk(g); } }
const inc = Array.prototype.includes;
function f3() { if (g instanceof A) { inc.call(al, 1); chk(g); } }`),
      ).toEqual(["stale", "stale", "stale"]);
    });

    // Each case alone: one that reads a library function as a value would
    // make every call through a value reach anything.
    test("read by element access", () => {
      expect(verdicts(`${pre}\nfunction f() { if (g instanceof A) { Array.prototype["includes"].call(al, 1); chk(g); } }`)).toEqual(["stale"]);
      expect(verdicts(`${pre}\nconst at = "s"["at"];\nfunction f() { if (g instanceof A) { at.call(al, 0); chk(g); } }`)).toEqual(["stale"]);
      expect(verdicts(`${pre}\nconst inc = Array.prototype["includes"];\nfunction f() { if (g instanceof A) { inc.call(al, 1); chk(g); } }`)).toEqual(["stale"]);
    });

    test("bound to the program's object", () => {
      expect(verdicts(`${pre}\nconst b = Array.prototype.includes.bind(al);\nfunction f() { if (g instanceof A) { b(1); chk(g); } }`)).toEqual(["stale"]);
    });

    test("a reflective call by element access", () => {
      expect(
        verdicts(`
let g: A | B = new A();
function w() { g = new B(); }
const o: { m?: number } = {};
Object["defineProperty"](o, "m", { get() { w(); return 1; } });
function f() { if (g instanceof A) { const t = o.m; chk(g); } }`),
      ).toEqual(["stale", "gave up: `defineProperty` with accessors or keys the program does not spell"]);
    });
  });

  test("a function called where it is written runs its calls", () => {
    expect(
      verdicts(`
function outer() {
  let x: A | null = new A();
  const put = () => { x = null; };
  function go() { if (x !== null) { (() => put())(); chk(x); } }
  function no() { if (x !== null) { (function () { return 1; })(); chk(x); } }
  go(); no();
}`),
    ).toEqual(["stale", "proven"]);
  });

  test("a conditional expression is followed, not given up", () => {
    expect(
      verdicts(`
let g: A | B = new A();
function w() { g = new B(); return 1; }
function f(c: boolean) { if (g instanceof A) { const t = c ? 1 : 2; chk(g); } }
function h(c: boolean) { if (g instanceof A) { const t = c ? w() : 2; chk(g); } }`),
    ).toEqual(["proven", "stale"]);
  });

  // TypeScript narrows an assigned reference to the value's type: a value
  // read under a stale narrowing hands that narrowing on (N0's
  // `subnull-null|copy-T|asg|call`, where c was null).
  describe("a narrowing copied from a stale read", () => {
    const W = `
let g: A | null = new A();
function w() { g = null; }
function id<Q>(v: Q): Q { return v; }
`;
    test("by a declaration with the declared type", () => {
      expect(verdicts(`${W}function f() { if (g instanceof A) { w(); const c: A | null = g; chk(c); } }`)).toEqual(["afterStale"]);
    });
    test("by an assignment, a generic call and a value built from it", () => {
      expect(
        verdicts(`${W}
function f() { let c: A | null = null; if (g instanceof A) { w(); c = g; chk(c); } }
function h() { if (g instanceof A) { w(); const c: A | null = id(g); chk(c); } }
function k() { let c: A | null = null; if (g instanceof A) { w(); c = c ?? g; chk(c); } }`),
      ).toEqual(["afterStale", "afterStale", "afterStale"]);
    });
    test("by a destructuring", () => {
      expect(verdicts(`${W}function f() { if (g instanceof A) { w(); const { c }: { c: A | null } = { c: g }; chk(c); } }`)).toEqual(["afterStale"]);
    });
    test("by a destructuring default", () => {
      expect(verdicts(`${W}function k() { if (g instanceof A) { w(); const { c = g }: { c?: A | null } = {}; chk(c); } }`)).toEqual(["afterStale"]);
    });
    test("by a comparison, a switch's case and a type predicate", () => {
      expect(
        verdicts(`
type U = { k: "a"; v: number } | { k: "b"; s: string };
let tag: "a" | "b" = "a";
function w() { tag = "b"; }
function isK<K extends U["k"]>(u: U, k: K): u is Extract<U, { k: K }> { return u.k === k; }
function f(u: U) { if (tag === "a") { w(); if (u.k === tag) chk(u); } }
function h(u: U) { if (tag === "a") { w(); switch (u.k) { case tag: chk(u); } } }
function k(u: U) { if (tag === "a") { w(); if (isK(u, tag)) chk(u); } }
function m(u: U) { if (tag === "a") { if (u.k === tag) { w(); chk(u); } } }`),
      ).toEqual(["afterStale", "afterStale", "afterStale", "proven"]);
    });
    test("a copy of a fresh read stays proven", () => {
      expect(verdicts(`${W}function f() { if (g instanceof A) { const c: A | null = g; w(); chk(c); } }`)).toEqual(["proven"]);
    });
  });
});
