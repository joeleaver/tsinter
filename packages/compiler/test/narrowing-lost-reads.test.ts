/* The reads that lose their narrowing to a widened one before them (unit N4c
 * of docs/design/narrowing-after-calls.md, §5.2), on small programs: which
 * reads the overlay asserts and which it widens, what is derived from each,
 * and, where no assertion can be checked, which reads go back. `assertions:
 * false` is a lowering that can check none. */
import { describe, expect, test } from "vitest";
import { CLASSES, overlayOf, RECORDS } from "./overlay-program.js";

const back = `const back = (): void => { x = { k: "a", n: 1, a: 3 }; };\n`;

describe("the copy is widened, the read after it asserted", () => {
  test("a member of one arm", () => {
    const r = overlayOf(`${RECORDS}${back}if (x.k === "a") { put(); const c = x; back(); console.log(x.a, c); }`);
    expect([r.widened, r.asserted]).toEqual([["x:6"], ["x:6"]]);
    expect(r.types["c"]).toEqual(["R1", "R1 | R2"]);
  });

  test("every one of several reads", () => {
    const r = overlayOf(`${RECORDS}${back}if (x.k === "a") { put(); const c = x; back();\nx.a;\nx.a;\nconst y = x.a + x.n; console.log(c, y); }`);
    expect(r.widened[0]).toBe("x:6");
    expect(r.asserted).toEqual(["x:7", "x:8", "x:9"]);
    expect(r.types["y"]).toEqual(["number", "number"]);
  });

  test("a property of this", () => {
    const r = overlayOf(`${CLASSES}class W { f: B = new D1(); put(): void { this.f = new D2(); }
go(): void { if (this.f instanceof D1) { this.put(); const c = this.f;
console.log(this.f.a, c); } } }`);
    expect([r.widened, r.asserted]).toEqual([["this.f:7"], ["this.f:8"]]);
    expect(r.types["c"]).toEqual(["D1", "B"]);
  });

  test("a read before it in a loop", () => {
    const r = overlayOf(`${CLASSES}if (x instanceof D1) { for (let i = 0; i < 2; i++) {\nconsole.log(x.a);\nput(); const c = x; console.log(c); } }`);
    expect(r.widened).toEqual(["x:8"]);
    expect(r.types["c"]).toEqual(["D1", "B"]);
    expect(r.asserted).toEqual(["x:7"]);
  });

  test("what a test of the asserted read narrowed is an error of its own", () => {
    const r = overlayOf(`type S1 = { k: "p"; q: number }; type S2 = { k: "r"; w: number };
type R1 = { k: "a"; s: S1 | S2 }; type R2 = { k: "b"; b: number };
let x: R1 | R2 = { k: "a", s: { k: "p", q: 1 } } as R1 | R2;
const put = (): void => { x = { k: "b", b: 4 }; };
if (x.k === "a") { put(); const c = x; console.log(c);
if (x.s.k === "p")
console.log(x.s.q); }`);
    expect(r.widened).toEqual(["x:5"]);
    // The second line's x.s is S1 again, not S1 | S2.
    expect(r.asserted).toContain("x:6");
    expect(r.asserted).toContain("x.s:7");
  });

  test("an optional chain is asserted at its root, never at a link", () => {
    const r = overlayOf(`type R = { s: string; t: { u: string } | null };
let x: R | null = { s: "a", t: { u: "b" } } as R | null;
const put = (): void => { x = null; };
const need = (v: string): string => v;
if (x !== null && x.t !== null) { put(); const c = x; console.log(c);
need(x?.t.u); }`);
    expect(r.widened).not.toContain("x:5");
    expect(r.asserted).not.toContain("x?.t:6");
  });
});

describe("no assertion can be checked: the wide put-back keeps to the variable", () => {
  const two = `let x: string = "a";
let y: string = "p";
const put = (): void => { x = "b"; y = "q"; };
const need = (v: "a"): void => console.log(v);
`;

  test("a property of this takes no other variable's reads (generated program 0169)", () => {
    const r = overlayOf(
      `let y: string = "p";
class W { f: string = "a"; put(): void { this.f = "b"; y = "q"; }
go(need: (v: "a") => void): void { if (this.f === "a" && y === "p") { this.put(); const c = this.f; const d = y; console.log(c, d);
need(this.f); } } }`,
      { assertions: false },
    );
    expect(r.widened).toEqual(["y:3"]);
    expect(r.types["c"]).toEqual(['"a"', '"a"']);
    expect(r.types["d"]).toEqual(['"p"', "string"]);
  });

  test("nor do two errors at one variable in a round (generated program 0413)", () => {
    const r = overlayOf(`${two}if (x === "a" && y === "p") { put(); const c = x; const d = y; console.log(c, d);\nneed(x);\nneed(x); }`, { assertions: false });
    expect(r.widened).toEqual(["y:5"]);
    expect(r.types["d"]).toEqual(['"p"', "string"]);
  });

  test("nor does an argument beside the failing one", () => {
    const r = overlayOf(`${two}if (x === "a" && y === "p") { put(); const c = x; console.log(c);\n[need(x), y]; }`, { assertions: false });
    expect(r.widened).toEqual(["y:6"]);
  });

  test("a type that came through other bindings finds its variable", () => {
    const r = overlayOf(`${RECORDS}let y: string = "p";
const toQ = (): void => { y = "q"; };
if (x.k === "a" && y === "p") { put(); toQ(); const c = x; const d = y;
const { e } = { e: c };
const f = () => e;
console.log(d, f().a); }`);
    expect(r.widened).toEqual(["y:7"]);
    expect(r.types["c"]).toEqual(["R1", "R1"]);
    expect(r.types["d"]).toEqual(['"p"', "string"]);
  });
});
