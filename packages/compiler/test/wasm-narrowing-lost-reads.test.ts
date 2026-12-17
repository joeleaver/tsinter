/* Unit N4c of docs/design/narrowing-after-calls.md (§5.2, "Reads that lose
 * their narrowing to a widened one"): after `const c = x`, a replaced `x`
 * read at its declared type, a later read that needs its narrowing is
 * asserted and checked exactly. One row per property, on both WasmGC lanes,
 * with the overlay and without it:
 *
 *   right   the copy reads what the variable holds, and the later read, true
 *           again, is right: through a local, `this.f`, a loop, a closure, a
 *           pass, a shorthand, several reads in a row, a type derived from
 *           the asserted read, the receiver of a write;
 *   stop    the later read still holds the other arm: it stops by name
 *           (SC1100, S122) after Node's prefix, before a write through it,
 *           or is Node's TypeError at null;
 *   own     a replacement between an asserted read and the use of its value
 *           changes nothing; the next read has its own check;
 *   kept    a narrowing with no exact check (a literal, a boolean, a union
 *           of one layout, which has no tag) is put back, and answers as Node does, or stops
 *           at the copy.
 *
 * Without the overlay the copy itself stops, where its type has a check. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `type S1 = { k: 'p'; q: number }; type S2 = { k: 'r'; w: number };
type R1 = { k: 'a'; n: number; a: number; sub: S1 | S2; o?: number; own(v: number): string };
type R2 = { k: 'b'; n: number; b: number };
type T = R1 | R2;
const r1 = (): T => ({ k: 'a', n: 1, a: 3, sub: { k: 'p', q: 7 }, o: 1, own: (v: number): string => 'own' + v });
const r2 = (): T => ({ k: 'b', n: 2, b: 4 });
let x: T = r1();
const toA = (): number => { x = r1(); return 10; };
const toB = (): number => { x = r2(); return 20; };
const need = (r: R1): number => r.a;
const box = (w: { x: R1 }): number => w.x.a;
`;
const LINES = PRE.split("\n").length;

/** `body` after a copy that reads the replaced arm: line LINES + 2 on. */
const go = (body: string): string =>
  `${PRE}function go(): void { if (x.k === 'a') { toB(); const c = x; console.log(c.k, c.n);\n${body}\n} }\ngo();`;

const stop = (ref: string, assumed: string, line: number): RegExp =>
  new RegExp(`^tsinter: unsupported: '${ref}' was narrowed to '${assumed}', and a write the checker did not track .*\\[SC1100 at .*main\\.ts:${line}\\]$`);

/** The stop of a build without the overlay, at the copy. */
const COPY = /^tsinter: unsupported: a value narrowed to one member of a union holds another member/;

interface Case {
  id: string;
  src: string;
  /** The overlay's stats. */
  overlay: NonNullable<Row["overlay"]>;
  /** With the overlay: what it prints before the named stop. */
  stops?: { text: RegExp; stdout: string };
  /** Without it: what it prints before the copy stops; null when it is
   * right. */
  off: string | null;
}

const AT = LINES + 1;
/** `go` without semicolons: each asserted read starts a statement, where its
 * `(` must not continue the one before. */
const bare = (body: string): string =>
  `${PRE}class K { n = 1; hi(y = 0): void { console.log('hi', this.n, y) } }
class K1 extends K { a = 1; only(): K1 { console.log('only', this.a); return this } }
class K2 extends K { b = 2; n = 5 }
let k: K = new K1()
const to1 = (): void => { k = new K1() }, to2 = (): void => { k = new K2() }
function go(): void {
  if (k instanceof K1 && x.k === 'a') {
    to2()
    toB()
    const c = k, d = x
    c.hi(d.n)
    ${body}
  }
}
go()`;

const CASES: Case[] = [
  { id: "bare-call", src: bare("to1()\n    k.only()\n    k.only().only()\n    k.hi(k.a)"), overlay: { asserted: 3 }, off: "" },
  { id: "bare-write", src: bare("toA()\n    x.a = 7\n    x.a++\n    const q = x\n    x.a += q.n\n    console.log(x.a)"), overlay: { asserted: 4 }, off: "" },
  { id: "bare-bodies", src: bare("to1()\n    if (c.n > 9)\n      k.only()\n    else\n      k.only()\n    for (const i of [1, 2])\n      k.only()\n    const f = to1\n    k.only() // one\n    /* two */ k.only()"), overlay: { asserted: 5 }, off: "" },
  { id: "bare-stop", src: bare("k.a = 4\n    c.hi()"), overlay: { asserted: 1 }, stops: { text: /^tsinter: unsupported: 'k' was narrowed to 'K1', /, stdout: "hi 5 2\n" }, off: "" },
  { id: "member", src: go("toA(); console.log(x.a);"), overlay: { widened: 1, asserted: 1 }, off: "" },
  {
    id: "several",
    src: go("toA(); console.log(x.a); console.log(x.a); const y = x.a + x.n; console.log(y);"),
    overlay: { widened: 1, asserted: 3 },
    off: "",
  },
  {
    id: "several-stop",
    src: go("toA(); console.log(x.a);\ntoB(); console.log(x.n);\nconst y = x.a + x.n; console.log(y);"),
    overlay: { asserted: 2 },
    stops: { text: stop("x", "R1", AT + 2), stdout: "b 2\n3\n2\n" },
    off: "",
  },
  { id: "pass", src: go("toA(); console.log(need(x)); const d: R1 = x; console.log(d.a, box({ x }));"), overlay: { widened: 1, asserted: 3 }, off: "" },
  { id: "member-stop", src: go("console.log(x.a);"), overlay: { asserted: 1 }, stops: { text: stop("x", "R1", AT), stdout: "b 2\n" }, off: "" },
  { id: "pass-stop", src: go("console.log(need(x));"), overlay: { asserted: 1 }, stops: { text: stop("x", "R1", AT), stdout: "b 2\n" }, off: "" },
  {
    id: "derived",
    src: go("toA(); if (x.sub.k === 'p') console.log(x.sub.q); else console.log(x.sub.w);\nconst t = x.a; if (t) console.log(t); const s = x.sub; if (s.k === 'p') console.log(s.q);"),
    overlay: { widened: 1, asserted: 7 },
    off: "",
  },
  {
    id: "own",
    src: go("const f = (p: number, q: number): void => console.log(p, q);\ntoA(); f(x.a, toB()); toA(); console.log(x.own(toB())); toA(); console.log(x.a + (toB(), x.n));\ntoA(); console.log(x.a + (toB(), x.a));"),
    overlay: {},
    stops: { text: stop("x", "R1", AT + 2), stdout: "b 2\n3 20\nown20\n5\n" },
    off: "",
  },
  {
    id: "write",
    src: go("toA(); x.a = 5; console.log(x.a); x.a++; console.log(x.a); x.a += 2; console.log(x.a); delete x.o; console.log(x.o);"),
    overlay: { widened: 1 },
    off: "",
  },
  {
    // Found by PR e: the error at `x.n`, possibly null, put the pass back too.
    id: "nullable",
    src: `${PRE}let y: T | null = r1(); const toY = (): void => { y = r2(); };
const show = (v: T | null): void => console.log(v === null ? 'null' : v.k);
if (y !== null && y.k === 'a') { toY(); show(y);\nconsole.log(y.n); }`,
    overlay: { widened: 1, putBack: 0, asserted: 1 },
    stops: { text: stop("y", "R1", LINES + 3), stdout: "b\n" },
    off: "",
  },
  ...(["x.a = 5;", "x.a++;", "delete x.o;"] as const).map(
    (w, i): Case => ({ id: `write-stop-${i}`, src: go(`${w} console.log('after');`), overlay: { asserted: 1 }, stops: { text: stop("x", "R1", AT), stdout: "b 2\n" }, off: "" }),
  ),
  {
    id: "loop",
    src: `${PRE}if (x.k === 'a') { for (let i = 0; i < 3; i++) { console.log(x.a); console.log(x.a + x.n); toB(); const c = x; console.log(c.k, c.n); toA(); } }`,
    overlay: { widened: 1, asserted: 2 },
    off: "3\n4\n",
  },
  {
    id: "loop-stop",
    src: `${PRE}if (x.k === 'a') { for (let i = 0; i < 3; i++) {\nconsole.log(x.a); toB(); const c = x; console.log(c.k, c.n); if (i < 1) toA(); } }`,
    overlay: { asserted: 1 },
    stops: { text: stop("x", "R1", LINES + 1), stdout: "3\nb 2\n3\nb 2\n" },
    off: "3\n",
  },
  {
    id: "closure",
    src: go("const g = (): void => { if (x.k === 'a') { toB(); const d = x; console.log(d.n); toA(); console.log(x.a); } }; toA(); g(); console.log(x.a);"),
    overlay: { asserted: 2 },
    off: "",
  },
  {
    id: "field",
    src: `${PRE}class W { f: T = r1(); B(): void { this.f = r2(); } A(): void { this.f = r1(); }
go(): void { if (this.f.k === 'a') { this.B(); const c = this.f; console.log(c.k, c.n); this.A();
console.log(this.f.a); console.log(this.f.a); const y = this.f.a + this.f.n; console.log(y);
for (let i = 0; i < 2; i++) { console.log(this.f.a); this.B(); const d = this.f; console.log(d.k); this.A(); }
this.f.a = 5; console.log(this.f.a); this.B(); console.log(this.f.n);
console.log(this.f.a); } } }
new W().go();`,
    overlay: {},
    stops: { text: stop("this.f", "R1", LINES + 5), stdout: "b 2\n3\n3\n4\n3\nb\n3\nb\n5\n2\n" },
    off: "",
  },
  {
    id: "class",
    src: `class B { n = 1; } class D extends B { a = 3; own(v: number): string { return 'own' + v + this.a; } } class E extends B { b = 4; }
let x: B = new D();
const toA = (): number => { x = new D(); return 1; }; const toB = (): number => { x = new E(); x.n = 2; return 2; };
if (x instanceof D) { toB(); const c = x; console.log(c.n, c instanceof D); toA(); console.log(x.a, x.own(toB())); toA(); x.a = 9; console.log(x.a); }`,
    overlay: { widened: 1 },
    off: null,
  },
  {
    id: "null",
    src: `${PRE}let z: R1 | null = r1() as R1; const toN = (): void => { z = null; }; const toR = (): void => { z = r1() as R1; };
function go(): void { if (z !== null) { toN(); const c = z; console.log(c === null); toR(); console.log(z.a); toN(); console.log(z.a); } }
try { go(); } catch (e) { console.log((e as Error).message); }`,
    overlay: { widened: 1, asserted: 2 },
    off: "",
  },
  {
    id: "chain-stop",
    src: `type R = { s: string };
let z: R | null = { s: 'a' } as R | null;
const toN = (): void => { z = null; }; const toR = (): void => { z = { s: 'z' }; };
const take = (v: string): void => console.log('take', v);
function go(): void { if (z !== null) { toN(); const c = z; console.log(c === null); toR(); take(z?.s); toN();
take(z?.s); } }
go();`,
    overlay: { widened: 1, asserted: 2 },
    stops: { text: stop("z", "R", 6), stdout: "true\ntake z\n" },
    off: "",
  },
  {
    id: "literal",
    src: `let s: string = 'a'; let y: string = 'p';
const toB = (): void => { s = 'b'; y = 'q'; };
const take = (v: 'a'): void => console.log(v, v === 'a');
if (s === 'a' && y === 'p') { toB(); const c = s; const d = y; console.log(c, c === 'a', d, d === 'p'); take(s); take(s); const e: 'a' = s; console.log(e === 'a'); }`,
    overlay: { widened: 1, asserted: 0 },
    off: null,
  },
  {
    id: "boolean",
    src: `let s: boolean = true;
const toB = (): void => { s = false; };
const take = (v: true): void => console.log(v, !v);
if (s) { toB(); const c = s; console.log(c, !c); take(s); }`,
    overlay: { asserted: 0 },
    off: null,
  },
  {
    id: "layout",
    src: `type L1 = { k: 'a'; n: number }; type L2 = { k: 'b'; n: number };
let s: L1 | L2 = { k: 'a', n: 1 };
const toB = (): void => { s = { k: 'b', n: 2 }; };
const take = (v: L1): void => { const t: 'a' = v.k; console.log(t, v.n); };
if (s.k === 'a') { toB(); const c = s; console.log(c.k, c.n); take(s); }`,
    overlay: { asserted: 0 },
    off: null,
  },
  {
    // Every arm has the member: the stop comes before its value, as the code
    // was checked for "a".
    id: "tag-stop",
    src: go("const t: 'a' = x.k; console.log(t, t === 'a');"),
    overlay: { asserted: 1 },
    stops: { text: stop("x", "R1", AT), stdout: "b 2\n" },
    off: "",
  },
  {
    // A tag two members share does not decide between them, their literal
    // does: the copy runs, and the asserted read stops.
    id: "shared-tag",
    src: `type L1 = { k: 'a'; n: number }; type L2 = { k: 'b'; n: number };
let s: L1 | L2 | string | null = { k: 'a', n: 1 } as L1 | L2 | string | null;
const toB = (): void => { s = { k: 'b', n: 2 }; }; const toS = (): void => { s = 'str'; };
const take = (v: L1): void => { const t: 'a' = v.k; console.log(t, v.n); };
if (s !== null && typeof s !== 'string' && s.k === 'a') { console.log('in'); toS();
const c = s; console.log(typeof c); toB(); take(s); }`,
    overlay: { asserted: 1 },
    stops: { text: stop("s", "L1", 6), stdout: "in\nstring\n" },
    off: "in\n",
  },
  {
    // A type without a name is the declared arm, not one declared anew.
    id: "inline-record",
    src: `type U = { k: 'a'; n: number; a: { p: number } } | { k: 'b'; n: number; b: number } | null;
let s: U = { k: 'a', n: 1, a: { p: 3 } } as U;
const toB = (): void => { s = { k: 'b', n: 2, b: 4 }; }; const toA = (): void => { s = { k: 'a', n: 1, a: { p: 3 } }; };
function go(): void { if (s !== null && s.k === 'a') { toB();
const c = s; console.log(c === null); toA(); console.log(s.a.p, s.a); const { a, n } = s; console.log(a, n); toB();
console.log(s.a); } }
go();`,
    overlay: {},
    stops: { text: /^tsinter: unsupported: 's' was narrowed to '\{ k: "a"; .*main\.ts:6\]$/, stdout: "false\n3 { p: 3 }\n{ p: 3 } 1\n" },
    off: "",
  },
  {
    id: "inline-function",
    src: `let s: ((v: number) => number) | null = ((v: number): number => v + 1) as ((v: number) => number) | null;
const toN = (): void => { s = null; }; const toF = (): void => { s = (v) => v + 2; };
function go(): void { if (s !== null) { console.log('in', s(1)); toN();
const c = s; console.log(c === null); toF(); console.log(s(1)); } }
go();`,
    overlay: { widened: 1 },
    off: "in 2\n",
  },
  {
    // `s.t`'s own type is asked of the narrowed `s`, which is lost, too.
    id: "inline-nested",
    src: `class W { s: { k: 'q'; t: { u: string } | null } | string = { k: 'q', t: { u: 'z' } };
B(): void { this.s = 'str'; } A(): void { this.s = { k: 'q', t: { u: 'y' } }; }
go(): void { if (typeof this.s !== 'string') { this.B(); const d = this.s; console.log(typeof d); this.A();
if (this.s.t !== null) console.log(this.s.t.u); } } }
new W().go();`,
    overlay: { widened: 1 },
    off: "",
  },
  ...(
    [
      ["null", "type U = { a: number } | null;\nlet s: U = { a: 1 } as U;", "s = null;", "s = { a: 2 };", "s !== null", "c === null", "s.a, s"],
      ["array", "type U = { a: number }[] | null;\nlet s: U = [{ a: 1 }] as U;", "s = null;", "s = [{ a: 2 }];", "s !== null", "c === null", "s.length, s[0]!.a, s.map((e) => e.a + 1)"],
      ["generic", "class Box<T> { v: T; constructor(v: T) { this.v = v; } }\nlet s: Box<{ n: number }> | null = new Box({ n: 1 }) as Box<{ n: number }> | null;", "s = null;", "s = new Box({ n: 2 });", "s !== null", "c === null", "s.v.n, s.v"],
      ["const", "const all = [{ k: 'a', n: 1 }, { k: 'b', m: 'z' }] as const;\nlet s: (typeof all)[number] = all[0] as (typeof all)[number];", "s = all[1];", "s = all[0];", "s.k === 'a'", "c.k", "s.n, s.k, s"],
    ] as const
  ).map(
    ([id, decl, toB, toA, test, copy, use]): Case => ({
      id: `inline-${id}`,
      src: `${decl}
const toB = (): void => { ${toB} }; const toA = (): void => { ${toA} };
function go(): void { if (${test}) { console.log('in'); toB();
const c = s; console.log(${copy}); toA(); console.log(${use}); } }
go();`,
      // An array's `length` is read at its declared type, too.
      overlay: { widened: id === "array" ? 2 : 1 },
      off: "in\n",
    }),
  ),
  {
    // `typeof h!.s` is no type: the read is not asserted.
    id: "inline-bang",
    src: `type U = { k: 'a'; n: number; a: { p: number } } | { k: 'b'; n: number; b: number };
const h: { s: U } | null = { s: { k: 'a', n: 1, a: { p: 3 } } } as { s: U } | null;
const toB = (): void => { h!.s = { k: 'b', n: 2, b: 4 }; }; const toA = (): void => { h!.s = { k: 'a', n: 1, a: { p: 3 } }; };
let y: U = { k: 'a', n: 1, a: { p: 5 } } as U; const toY = (): void => { y = { k: 'b', n: 6, b: 7 }; };
function go(): void { if (h!.s.k === 'a' && y.k === 'a') { console.log('in'); toY(); const d = y; console.log(d.k); toB();
const c = h!.s; console.log(c.k); toA(); console.log(h!.s.a); } }
go();`,
    overlay: { widened: 1, asserted: 0 },
    stops: { text: /^tsinter: unsupported: .* was narrowed to '\{ k: "a"; .*main\.ts:6\]$/, stdout: "in\nb\n" },
    off: "in\n",
  },
  {
    id: "own-extract",
    src: `type Extract<T, U> = T | U | string;
type U = { k: 'a'; n: number; a: number } | { k: 'b'; n: number; b: number };
let s: U = { k: 'a', n: 1, a: 3 } as U; const e: Extract<number, boolean> = 1;
const toB = (): void => { s = { k: 'b', n: 2, b: 4 }; }; const toA = (): void => { s = { k: 'a', n: 1, a: 3 }; };
function go(): void { if (s.k === 'a') { console.log('in', e); toB();
const c = s; console.log(c.k); toA(); console.log(s.a); } }
go();
export {};`,
    overlay: { asserted: 0 },
    stops: { text: /^tsinter: unsupported: 's' was narrowed to '\{ k: "a"; .*main\.ts:6\]$/, stdout: "in 1\n" },
    off: null,
  },
  {
    // Generated program 0169: an error at `this.f` put `y` back.
    id: "other-variable",
    src: `${PRE}class W { f: string = 'a'; put(): void { this.f = 'b'; toB(); }
go(take: (v: 'a') => void): void { if (this.f === 'a' && x.k === 'a') { this.put(); const c = this.f; const d = x; console.log(c, d.k, d.n); take(this.f); } } }
new W().go((v) => console.log(v));`,
    overlay: { widened: 1, asserted: 0 },
    off: "",
  },
  {
    // Generated program 0413: two errors at `s` put `x` back.
    id: "two-errors",
    src: `${PRE}let s: string = 'a'; const put = (): void => { s = 'b'; toB(); };
const take = (v: 'a'): void => console.log(v);
function go(): void { if (s === 'a' && x.k === 'a') { put(); const c = s; const d = x; console.log(c, d.k, d.n); take(s); take(s); } }
go();`,
    overlay: { widened: 1, asserted: 0 },
    off: "",
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`N4c lost reads (${backend})`, () => {
    for (const c of CASES) {
      test(c.id, () => check({ id: c.id, src: c.src, narrowingOverlay: true, overlay: c.overlay, fence: c.stops }, backend), 120_000);
      test(`${c.id}, no overlay`, () => check({ id: `${c.id}-off`, src: c.src, fence: c.off === null ? undefined : { text: COPY, stdout: c.off } }, backend), 120_000);
    }
  });
}
