/* Unit N3 of docs/design/narrowing-after-calls.md: the narrowing overlay
 * (CompileOptions.narrowingOverlay), end to end. A type TypeScript derived
 * from a stale narrowed read is the declared type's in the build, so the
 * program reads the value that is there, as Node does:
 *
 *   alias      `const y = x` after the call is the declared type;
 *   tag        so is a tag copied out (`const t = x.k`);
 *   generic    and a generic instantiated from the read (`id(x)`);
 *   callback   and a callback's parameter (`[x].forEach((v) => …)`);
 *   closure    and a closure over an alias;
 *   put back   a read whose use needs the narrowed type keeps it, and is
 *              checked: a replacement stops by name, SC1100 (S122);
 *   chain      an optional chain of a stale read (`x?.n`), with its tail,
 *              its calls and what its arguments read, is the declared
 *              type's; a deleted one stays checked;
 *   shorthand  so is a shorthand (`{ x }`), and its default in a pattern;
 *   root       of several stale reads on one access chain, the one nearest
 *              the root is widened, and the others when it is put back;
 *   none       a program with no stale narrowed read builds byte for byte
 *              as with the switch off, `as` assertions included.
 *
 * Every row equals Node (spawned at test time), or stops at the named
 * fence after printing Node's prefix, on both WasmGC lanes. The programs
 * that are right with the switch off too (BOTH) run both ways. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** The stop of a checked read of `ref`, assumed `assumed`, at `line`. */
const stop = (ref: string, assumed: string, line: number): RegExp =>
  new RegExp(
    `^tsinter: unsupported: '${ref}' was narrowed to '${assumed}', and a write the checker did not track \\(such as one inside a called function\\) replaced it with a value this use cannot read as '${assumed}' \\(SEMANTICS\\.md S122\\) \\[SC1100 at .*main\\.ts:${line}\\]$`,
  );

const CLASSES = `class B { n = 1; }
class D1 extends B { a = 11; }
class D2 extends B { b = 22; constructor() { super(); this.n = 2; } }
let x: B = new D1();
const put = (): void => { x = new D2(); };`;

const RECORDS = `type R1 = { k: 'a'; n: number; a: number };
type R2 = { k: 'b'; n: number; b: number };
let x: R1 | R2 = { k: 'a', n: 1, a: 3 };
const put = (): void => { x = { k: 'b', n: 2, b: 4 }; };`;

const ROWS: Row[] = [
  {
    id: "alias-record",
    src: `${RECORDS}\nfunction go(): void { if (x.k === 'a') { put(); const y = x; console.log(y.k, y.n, 'b' in y); } }\ngo();`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "alias-class",
    src: `${CLASSES}\nif (x instanceof D1) { put(); const y = x; console.log(y instanceof D1, y.n); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "tag",
    src: `${RECORDS}\nfunction go(): void { if (x.k === 'a') { put(); const t = x.k; console.log(t, t === 'a'); } }\ngo();`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "generic",
    src: `${CLASSES}\nfunction id<T>(v: T): T { return v; }\nif (x instanceof D1) { put(); const y = id(x); console.log(y instanceof D1, y.n); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "callback",
    src: `${CLASSES}\nif (x instanceof D1) { put(); [x].forEach((v) => console.log(v instanceof D1, v.n)); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "closure",
    src: `${CLASSES}\nif (x instanceof D1) { put(); const y = x; const g = (): boolean => y instanceof D1; console.log(g(), y.n); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "put-back",
    src: `${CLASSES}\nfunction need(d: D1): number { return d.a; }\nif (x instanceof D1) { put(); console.log(need(x)); }`,
    overlay: { widened: 0, putBack: 1 },
    fence: { text: stop("x", "D1", 7), stdout: "" },
  },
  {
    id: "put-back-member",
    src: `${CLASSES}\nif (x instanceof D1) { put(); console.log(x.n); console.log(x.a); }`,
    fence: { text: stop("x", "D1", 6), stdout: "2\n" },
  },
  {
    id: "none",
    src: `${CLASSES}\nif (x instanceof D1) { const y = x; console.log(y.a, y.n); }`,
    overlay: { widened: 0, putBack: 0 },
  },
];

/** Records and classes whose value `put` replaces while `on`; `run` runs a
 * body on a replaced value, then on an unreplaced one. */
const REC = `type S = { t: number };
type R1 = { k: "a"; n: number; s: S; q?: S; a: number };
type R2 = { k: "b"; n: number; s: S; q?: S; b: number };
type T = R1 | R2;
const r1 = (): T => ({ k: "a", n: 1, s: { t: 5 }, q: { t: 50 }, a: 3 });
const r2 = (): T => ({ k: "b", n: 2, s: { t: 6 }, b: 4 });
let x: T = r1();
let on = true;
const put = (): number => { if (on) x = r2(); return 1; };
const run = (f: () => void): void => { for (const v of [true, false]) { on = v; x = r1(); f(); } };
`;
const CLS = `class B {
  n = 1;
  s: string | null = "bs";
  o: { v?: B } = {};
  m(y: number): string { return "B" + this.n + y; }
  get g(): number { console.log("get"); return this.n * 10; }
}
class D1 extends B { a = 11; override m(y: number): string { return "D1" + this.n + y; } }
class D2 extends B { b = 22; constructor() { super(); this.n = 2; this.s = null; } override m(y: number): string { return "D2" + this.n + y; } }
let x: B = new D1();
let on = true;
const put = (): number => { if (on) x = new D2(); return 1; };
const run = (f: () => void): void => { for (const v of [true, false]) { on = v; x = new D1(); f(); } };
`;
const rec = (body: string): string => `${REC}run(() => { if (x.k === "a") { put(); ${body} } });`;
const cls = (body: string): string => `${CLS}run(() => { if (x instanceof D1) { put(); ${body} } });`;

/** Right with the overlay on and off. */
const BOTH: Row[] = [
  { id: "chain-record", src: rec("console.log(x?.n, x?.k, x?.k === 'a');"), overlay: { widened: 1, putBack: 0 } },
  { id: "chain-record-tail", src: rec("console.log(x?.s.t, x?.s?.t, x.s?.t, x?.q?.t, (x?.s).t);"), overlay: { putBack: 0 } },
  { id: "chain-record-nonnull", src: rec("console.log(x?.n!.toFixed(1)); try { console.log(x?.q!.t); } catch (e) { console.log((e as Error).message); }"), overlay: { putBack: 0 } },
  { id: "chain-record-index", src: rec("console.log(x?.['n'], x?.['s']['t']);"), overlay: { putBack: 0 } },
  { id: "chain-closure", src: rec("const f = (): number | undefined => x?.n; console.log(f(), [1, 2].map((i) => x?.n + i).join());") },
  { id: "chain-class", src: cls("console.log(x?.n, x?.s, x?.s?.length, x?.g);"), overlay: { putBack: 0 } },
  { id: "chain-class-nested", src: cls("console.log(x?.o.v?.n, x?.o?.v?.m(1)); x.o.v = x; console.log(x?.o.v?.n, x?.o?.v?.m(3));"), overlay: { putBack: 0 } },
  { id: "chain-class-loop", src: cls("for (let i = 0; i < 2; i++) { console.log(x?.n); if (i === 0) x = new D1(); }") },
  { id: "shorthand-record", src: rec("const o = { x }; console.log(o.x.k, o.x.n, o.x === x);"), overlay: { widened: 1, putBack: 0 } },
  { id: "shorthand-twice", src: rec("const { x: z } = { x }; console.log(z.k); for (const w of [{ x }, { x }]) console.log(w.x.n);"), overlay: { putBack: 0 } },
  { id: "shorthand-argument", src: rec("const h = (w: { x: T }): string => w.x.k; console.log(h({ x }));"), overlay: { widened: 1, putBack: 0 } },
  {
    id: "shorthand-default",
    src: rec("let v: T = r1(); const q: { v?: T } = {}; ({ v = x } = q); console.log(v.k, v.n); ({ v = x } = { v: r1() } as { v?: T }); console.log(v.k);"),
    overlay: { putBack: 0 },
  },
  { id: "shorthand-target", src: rec("const y: T = r1(); ({ x } = { x: y }); console.log(x.k);") },
  {
    // `?.` over a union with no null or undefined arm, written out: each
    // arm's own member, the receiver evaluated once.
    id: "union-chain-written-out",
    src: `${REC}let c = 0;
const g = (): T => { c++; return c % 2 === 1 ? r1() : r2(); };
console.log(g()?.n, g()?.s.t, g()?.q?.t, g()?.k, c);
class C { n = 1; get g(): number { console.log("g"); return this.n; } }
class D { z = 1; n = 2; get g(): number { return 9; } }
const mk = (i: number): C | D => (i === 1 ? new C() : new D());
console.log(mk(1)?.n, mk(0)?.n, mk(1)?.g, mk(0)?.g);`,
  },
  {
    // An index past the end: the element type has no undefined, the value is.
    id: "union-chain-out-of-range",
    src: `${REC}const xs: T[] = [r1(), r2()];
for (let i = 0; i < 3; i++) console.log(xs[i]?.n, xs[i]?.s.t, xs[i]?.k);`,
  },
  {
    // `string | null` is no index: `q` is put back, and the element widened.
    id: "root-element-index",
    src: `const d: Record<string, number> = { a: 1, b: 2 };
let q: string | null = "a";
const next = (): void => { q = "b"; };
if (q !== null) { next(); console.log(d[q], d[q]! + 1); }`,
    overlay: { widened: 1, putBack: 1 },
  },
];

/** Right with the overlay only. */
const CHAINS: Row[] = [
  { id: "chain-arguments", src: cls("console.log(x?.m(1), x?.m(put()), x?.m(x?.n), x?.m(x.n).length);"), overlay: { putBack: 0 } },
  {
    id: "chain-null",
    src: `${CLASSES}
let m = 0;
let y: B | null = null;
const swap = (): void => { y = m === 0 ? null : m === 1 ? new D2() : new D1(); };
for (m = 0; m < 3; m++) {
  y = new D1();
  if (y instanceof D1) { swap(); console.log(y?.n, y?.n === undefined); }
  y = new D1();
  if (y instanceof D1) { swap(); const o = { y }; console.log(o.y === null); }
}`,
    overlay: { widened: 2, putBack: 0 },
  },
  {
    // The narrowed read is the chain itself.
    id: "chain-read",
    src: `type W = { v?: { u: string | number; l?: { z: string | null } } };
let w: W | undefined;
const fresh = (): void => { w = { v: { u: "q", l: { z: "zz" } } }; };
function f(g: () => void): void {
  fresh();
  if (typeof w?.v?.u === "string") { g(); const t = w?.v?.u; console.log(t, typeof t); }
  fresh();
  if (w?.v?.l?.z) { g(); console.log(w?.v?.l?.z, w?.v?.l?.z?.length); }
}
f(() => { w = { v: { u: 7 } }; });
f(() => { w = undefined; });
f(() => {});`,
    overlay: { putBack: 0 },
  },
  {
    // The narrowing `x!.q = …` gives `x?.q` is hidden behind the chain's own
    // undefined: the read counts as narrowed, and both are widened.
    id: "chain-narrowed-behind-undefined",
    src: `type X = { q?: string };
let x: X | undefined;
const put = (): void => { x = {}; };
function go(): void { x!.q = "v"; put(); console.log(x?.q); const t = x!.q; console.log(t === undefined, typeof t); }
x = {};
go();`,
    overlay: { widened: 2, putBack: 0 },
  },
  {
    // The tail of a chain whose start was replaced by undefined answers
    // undefined: the read per arm sits inside the chain's guard.
    id: "chain-tail-per-arm",
    src: `type S = { t: number };
type R1 = { k: "a"; s: S; f(): S; a: number };
type R2 = { k: "b"; s: S; f(): S; b: number };
const r1 = (): R1 | R2 => ({ k: "a", s: { t: 5 }, f: () => ({ t: 50 }), a: 1 });
const r2 = (): R1 | R2 => ({ k: "b", s: { t: 6 }, f: () => ({ t: 60 }), b: 1 });
let o: { p?: R1 | R2 } | undefined;
let m = 0;
const put = (): void => {
  if (m === 1 && o) o.p = r2();
  if (m === 2 && o) o.p = undefined;
  if (m === 3) o = undefined;
};
const run = (f: () => void): void => {
  for (m = 0; m < 4; m++) {
    o = { p: r1() };
    try { f(); } catch (e) { console.log("threw", (e as Error).message); }
  }
};
run(() => { if (o && o.p && o.p.k === "a") { put(); console.log(o?.p.s?.t); } });
run(() => { if (o && o.p && o.p.k === "a") { put(); console.log(o?.p.s.t); } });
run(() => { if (o && o.p && o.p.k === "a") { put(); const s = o?.p.s; console.log(s === undefined); } });`,
  },
  { id: "shorthand-json", src: rec("const o = { x, n: 1, y: { x } }; console.log(o.y.x.k, JSON.stringify(o));"), overlay: { putBack: 0 } },
  { id: "shorthand-class", src: cls("const o = { x }; console.log(o.x instanceof D1, o.x.n); const p = { o: { x } }; console.log(p.o.x.m(4));"), overlay: { putBack: 0 } },
  {
    id: "shorthand-export",
    src: `export let e: string | null = "e";
const clear = (): void => { e = null; };
if (e !== null) { clear(); const o = { e }; console.log(o.e, o); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  { id: "chain-put-back", src: `${CLASSES}\nif (x instanceof D1) { put(); console.log(x?.a); }`, overlay: { widened: 0, putBack: 1 }, fence: { text: stop("x", "D1", 6), stdout: "" } },
  { id: "chain-deleted", src: `${REC}if (x.k === "a") {\nput(); delete x?.q; }`, overlay: { widened: 0, putBack: 0 }, fence: { text: stop("x", "R1", 12), stdout: "" } },
  {
    id: "shorthand-put-back",
    src: `${CLASSES}\nconst need = (w: { x: D1 }): number => w.x.a;\nif (x instanceof D1) { put(); console.log(need({ x })); }`,
    overlay: { widened: 0, putBack: 1 },
    fence: { text: stop("x", "D1", 7), stdout: "" },
  },
  {
    id: "root-members",
    src: `type V = { t: string | number };
class P { s: V = { t: "p" }; n = 1; }
class P1 extends P { a = 1; }
class P2 extends P { b = 1; constructor() { super(); this.n = 2; this.s = { t: 4 }; } }
let m = 0;
let o: P = new P1();
const put = (): void => { if (m === 1) o = new P2(); if (m === 2) o.s = { t: 9 }; if (m === 3) o.s.t = 8; };
class W {
  s: P = new P1();
  go(): void { if (this.s instanceof P1 && typeof this.s.s.t === "string") { this.set(); const u = this.s.s.t; console.log(u, typeof u, this.s.n); } }
  set(): void { if (m === 1) this.s = new P2(); if (m === 2) this.s.s = { t: 7 }; }
}
for (m = 0; m < 4; m++) {
  o = new P1();
  if (o instanceof P1 && typeof o.s.t === "string") { put(); const z = o.s.t; console.log(z, typeof z, z === "p"); }
  new W().go();
}`,
  },
  {
    // Put back at the root (only a P1 has \`s\`), the member still widens.
    id: "root-put-back",
    src: `class P { n = 1; }
class P1 extends P { s: { t: string | number } = { t: "p" }; }
let x: P = new P1();
const put = (): void => { const y = new P1(); y.s.t = 5; x = y; };
if (x instanceof P1 && typeof x.s.t === "string") { put(); const y = x.s.t; console.log(y, typeof y); }`,
    overlay: { widened: 1, putBack: 1 },
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`N3 narrowing overlay (${backend})`, () => {
    for (const row of [...ROWS, ...BOTH, ...CHAINS]) test(row.id, () => check({ ...row, narrowingOverlay: true }, backend), 120_000);
    for (const { overlay: _, ...row } of BOTH) test(`${row.id}, switch off`, () => check(row, backend), 120_000);
  });
}

/** Programs with no stale narrowed read: one whose narrowings are fresh,
 * and one whose only bridges are `as` assertions, which are no narrowing
 * of a reference (an IteratorResult's `value`): neither is checked. */
const NO_STALE: Record<string, string> = {
  fresh: `${CLASSES}\nif (x instanceof D1) { const y = x; console.log(y.a, y.n); }\nput();\nconsole.log(x.n);\n`,
  assertions: `function* g(): Generator<number, number, unknown> { yield 1; return 42; }
const it = g();
const a = it.next();
console.log(a.done === true, a.value as number);
const b = it.next();
console.log(b.done === true, b.value as number);
`,
};

describe("N3 narrowing overlay: no stale narrowed read", () => {
  test.each(Object.keys(NO_STALE))("the build is the same, byte for byte: %s", async (name) => {
    const dir = mkdtempSync(join(tmpdir(), "overlay-bytes-"));
    const entry = join(dir, "main.ts");
    writeFileSync(entry, NO_STALE[name]!);
    const build = async (narrowingOverlay: boolean): Promise<Buffer> => {
      const out = join(dir, `p-${narrowingOverlay}.wasm`);
      const r = await compile(entry, { outPath: out, outDir: dir, backend: "wasm", narrowingOverlay });
      if (!r.ok) throw new Error(r.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
      if (narrowingOverlay) expect(r.narrowingOverlay).toMatchObject({ stale: 0, rounds: 0 });
      // Assert mode's counts are assert mode's only.
      expect(r.narrowingAssert).toBeUndefined();
      return readFileSync(r.binaryPath);
    };
    expect((await build(true)).equals(await build(false))).toBe(true);
  }, 120_000);
});
