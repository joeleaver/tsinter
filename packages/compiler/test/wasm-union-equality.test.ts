/* Unit N4c (c) of docs/design/narrowing-after-calls.md: `===` over two
 * union-typed values whose arms don't line up (exprs/union-equality.ts),
 * and a non-null assertion on its way into a slot that takes the null it
 * stripped (exprs/non-null.ts). Each row runs on both WasmGC lanes with the
 * narrowing overlay off and on, against Node.
 *
 * EQUALITY rows: the two failing shapes of the sweep (`(x || opt) === opt`),
 * one object under different arms (a class beside its ancestor), values by
 * kind, undefined in slots without an arm for it, evaluation order, and the
 * builds that must refuse: a record copied between the two unions would
 * answer false where Node answers true.
 * ASSERTION rows: every slot that takes null, and the ones that do not. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const CLASSES = `class B { constructor(public n: number) {} } class D extends B { m = 2; } class E extends B { e = 3; }`;
const RECORDS = `type R1 = { k: "a"; n: number }; type R2 = { k: "b"; n: number; m: string };
const r1: R1 = { k: "a", n: 1 }; const r2: R2 = { k: "b", n: 2, m: "z" };`;
const NULLS = `class B { constructor(public n: number) {} }
let made = 0;
const g = (i: number): B | null => { made++; return i === 0 ? new B(1) : null; };
const num = (i: number): number | null => (i === 0 ? 7 : null);
const SH = (x: B | null): void => console.log(x === null ? "null" : x === undefined ? "undef" : "B" + x.n);`;

/** `off`: with the overlay off, a replaced value stops by name. */
type Both = Row & { off?: Row["fence"] };

const EQUALITY: Both[] = [
  {
    id: "records-or-nullish",
    src: `${RECORDS}
const opt = (i: number): R1 | R2 | undefined => (i === 0 ? r1 : i === 1 ? r2 : undefined);
const row = (x: R1 | R2, y: R1 | R2 | null): void => {
  for (let i = 0; i < 3; i++) {
    const o = opt(i);
    console.log((x || o) === o, (x ?? o) === o, o === (x || o), (x || o) !== o, (y || o) === o, (y ?? o) !== o);
  }
};
row(r1, null); row(r2, r1);`,
  },
  {
    id: "replaced-record",
    src: `${RECORDS}
class H { x: R1 | R2 = r1; clr(): void { this.x = r2; } same(o: R1 | R2 | undefined): void { if (this.x.k === "a") { this.clr(); console.log((this.x || o) === o, (this.x ?? o) === o); } } }
new H().same(r2); new H().same(r1); new H().same(undefined);`,
    off: { text: /narrowed to one member of a union holds another member/, stdout: "" },
  },
  {
    id: "class-and-ancestor",
    src: `${CLASSES}
const d = new D(1); const e = new E(1); const b = new B(1);
const asBase = (i: number): B | string => (i === 0 ? d : i === 1 ? e : i === 2 ? b : "s");
const asLeaf = (i: number): D | E | undefined => (i === 0 ? d : i === 1 ? e : undefined);
for (let i = 0; i < 4; i++) { let line = ""; for (let j = 0; j < 3; j++) line += (asBase(i) === asLeaf(j)) + " " + (asLeaf(j) !== asBase(i)) + " "; console.log(line); }
const dAsB: B = d; const both = (i: number): B | D | null => (i === 0 ? dAsB : i === 1 ? d : null);
console.log(both(0) === both(1), both(1) === both(0), both(0) === both(2), both(2) === both(2));
const plain: B = d;
console.log(asLeaf(0) === plain, plain === asLeaf(1), plain !== asLeaf(2), plain === both(1));`,
  },
  {
    id: "unrelated-classes",
    src: `class P { p = 1; } class Q { p = 1; } class S { p = 1; }
const p = new P(); const q = new Q();
const u = (i: number): P | Q => (i === 0 ? p : q); const v = (i: number): Q | S | null => (i === 0 ? q : i === 1 ? new S() : null);
console.log(u(0) === v(0), u(1) === v(0), u(1) === v(1), u(1) === v(2));`,
  },
  {
    id: "scalars",
    src: `const u = (i: number): number | string | null => [NaN, 0, -0, 1, "1", "", "ab", null][i]!;
const v = (i: number): string | boolean | number | undefined => { const xs: (string | boolean | number | undefined)[] = [NaN, 0, -0, 1, "1", "", "a" + "b", undefined, true, false]; return xs[i]; };
for (let i = 0; i < 8; i++) { let line = ""; for (let j = 0; j < 10; j++) line += u(i) === v(j) ? "T" : u(i) !== v(j) ? "." : "!"; console.log(line); }
const bi = (i: number): bigint | string => (i === 0 ? 5n : "5"); const bj = (i: number): bigint | number => (i === 0 ? 2n + 3n : i === 1 ? 6n : 5);
console.log(bi(0) === bj(0), bi(0) === bj(1), bi(0) === bj(2), bi(1) === bj(0));
const s = Symbol("s"); const sa = (i: number): symbol | string => (i === 0 ? s : "s"); const sb = (i: number): symbol | null => (i === 0 ? s : i === 1 ? Symbol("s") : null);
console.log(sa(0) === sb(0), sa(0) === sb(1), sa(1) === sb(0), sa(0) === sb(2));`,
  },
  {
    id: "units",
    src: `const a = (i: number): string | null | undefined => (i === 0 ? "x" : i === 1 ? null : undefined);
const b = (i: number): number | null => (i === 0 ? 1 : null); const c = (i: number): number | undefined => (i === 0 ? 1 : undefined);
console.log(a(1) === b(1), a(2) === b(1), a(1) === c(1), a(2) === c(1), b(1) === c(1), a(0) === b(0));
// A slot whose type has no undefined holds it all the same (S119).
const xs: (string | number)[] = []; const ys: (number | boolean)[] = [];
console.log(xs[0] === ys[0], xs[3] === a(2), xs[0] === a(1), xs[0] === b(1));
const zs: string[] = []; console.log(b(1) !== xs[0], (zs[0] as string) === a(2));`,
  },
  {
    id: "references",
    src: `const arr = [1, 2]; const m = new Map<string, number>(); const f = (n: number): number => n; const f2 = (n: number): number => n;
const u = (i: number): number[] | ((n: number) => number) | null => (i === 0 ? arr : i === 1 ? f : null);
const v = (i: number): number[] | ((n: number) => number) | string => (i === 0 ? arr : i === 1 ? [1, 2] : i === 2 ? f : i === 3 ? f2 : "s");
for (let i = 0; i < 3; i++) { let line = ""; for (let j = 0; j < 5; j++) line += u(i) === v(j) ? "T" : "."; console.log(line); }
const mu = (i: number): Map<string, number> | null => (i === 0 ? m : null); const mv = (i: number): Map<string, number> | undefined => (i === 0 ? m : i === 1 ? new Map<string, number>() : undefined);
console.log(mu(0) === mv(0), mu(0) === mv(1), mu(1) === mv(2), mv(2) === mu(0));
// A function adapted to another signature is still that function.
const wide: (a: number, b: string) => void = f; const fu = (i: number): ((n: number) => number) | null => (i === 0 ? f : null); const fv = (i: number): ((a: number, b: string) => void) | undefined => (i === 0 ? wide : undefined);
console.log(fu(0) === fv(0), fv(0) === fu(0), fu(1) === fv(1), fv(0) === f, fu(0) === wide);
class A { a = 1; } class C extends A { c = 1; }
const cu = (i: number): typeof A | string => (i === 0 ? A : i === 1 ? C : "s"); const cv = (i: number): typeof C | null => (i === 0 ? C : null);
console.log(cu(0) === cv(0), cu(1) === cv(0), cu(2) === cv(1));
const buf = Buffer.from("ab"); const bu = (i: number): Buffer | string => (i === 0 ? buf : "ab"); const bv = (i: number): Uint8Array | null => (i === 0 ? buf : null);
console.log(bu(0) === bv(0), bu(1) === bv(0));
class E1 extends Error { code = 1; } const e1 = new E1("x"); const eu = (i: number): Error | string => (i === 0 ? e1 : "x"); const ev = (i: number): E1 | TypeError | undefined => (i === 0 ? e1 : i === 1 ? new TypeError("x") : undefined);
console.log(eu(0) === ev(0), eu(0) === ev(1), ev(2) === eu(1));`,
  },
  {
    id: "order-and-once",
    src: `${RECORDS}
let log = "";
const a = (): R1 | R2 => { log += "a"; return r1; }; const b = (): R1 | R2 | undefined => { log += "b"; return r1; };
console.log(a() === b(), log); console.log(b() !== a(), log);
let x = r1 as R1 | R2; const swap = (): R1 | R2 | undefined => { x = r2; return r1; };
console.log(x === swap()); console.log(swap() === x);
const boom = (): R1 | R2 | undefined => { throw new Error("boom"); };
try { console.log(a() === boom()); } catch (e) { console.log((e as Error).message, log); }
class G { n = 0; get v(): R1 | R2 | undefined { this.n++; return r2; } } const h = new G();
const y = (): R1 | R2 => x;
console.log(y() === h.v, h.n, [1, 2, 3].filter((i) => (i > 1 ? y() : a()) === b()).length, log);`,
  },
  {
    id: "generic-and-nested",
    src: `${RECORDS}
function same<T, U>(t: T | U, u: U | undefined): boolean { return t === (u as T | U | undefined); }
console.log(same<string, number>("a", 1), same<string, number>(1, 1), same<R1, R2>(r2, r2));
const o = (i: number): R1 | R2 | undefined => (i === 0 ? r1 : i === 1 ? r2 : undefined); const p = (i: number): R1 | R2 | null => (i === 0 ? r1 : i === 1 ? r2 : null);
console.log((o(0) === p(0)) === (o(1) === p(1)), !(o(2) === p(2)), o(0) === p(0) ? "yes" : "no");
let n = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (o(i) === p(j)) n++;
console.log(n);`,
  },
  {
    id: "record-copy",
    src: `type W = { a: number; b: string }; type N = { a: number };
const w: W = { a: 1, b: "x" }; const n: N = w;
const u = (i: number): W | string => (i === 0 ? w : "s"); const v = (i: number): N | undefined => (i === 0 ? n : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
  },
  {
    id: "array-copy",
    src: `type W = { a: number; b: string }; type N = { a: number };
const w: W[] = [{ a: 1, b: "x" }]; const n: readonly N[] = w;
const u = (i: number): W[] | string => (i === 0 ? w : "s"); const v = (i: number): readonly N[] | undefined => (i === 0 ? n : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
  },
  {
    id: "dynamic-arm",
    src: `class G<T> { constructor(public v: T) {} }
const s = new G<string>("x"); const n = new G<number>(1);
const u = (i: number): G<string> | string => (i === 0 ? s : "s"); const v = (i: number): G<number> | undefined => (i === 0 ? n : undefined);
console.log((u(0) as unknown as G<number> | string) === (v(0) as G<number> | undefined), (u(0) as G<string> | G<number>) === (v(0) as G<number> | undefined));`,
    refuses: /^SC/,
  },
];

const ASSERTION: Row[] = [
  {
    id: "typed-slots",
    src: `${NULLS}
SH(g(1)!); SH(g(0)!); SH((g(1))!); SH((g(1)!)); SH(g(1)!!); SH(g(1)! as B | null); SH(g(1)! satisfies B);
const ret = (i: number): B | null => g(i)!; function fret(i: number): B | null { return g(i)!; }
SH(ret(1)); SH(fret(1)); SH(fret(0));
let v: B | null = g(1)!; const rv = (): void => SH(v); rv(); v = g(0)!; rv(); v = (g(1)!); rv();
const o: { f: B | null } = { f: g(1)! }; const ro = (): void => SH(o.f); ro(); o.f = g(0)!; ro(); o.f = g(1)!; ro();
const a: (B | null)[] = [g(1)!, g(0)!]; const ra = (i: number): void => SH(a[i]!); ra(0); ra(1); a.push(g(1)!); ra(2); a[1] = g(1)!; ra(1);
class H { f: B | null = g(1)!; constructor(public q: B | null = g(1)!) {} set(x: B | null): void { this.f = x; } }
const h = new H(); const rh = (): void => { SH(h.f); SH(h.q); }; rh(); h.set(g(0)!); rh(); h.set(g(1)!); h.q = g(0)!; rh();
SH(o.f = g(1)!); SH(Date.now() > 0 ? g(1)! : g(0)!); SH(Date.now() > 0 ? g(0)! : null);
console.log(made);`,
  },
  {
    id: "other-unions",
    src: `${NULLS}
const u = (i: number): B | null | undefined => { made++; return i === 0 ? new B(2) : i === 1 ? null : undefined; };
const W = (x: B | string | null): void => console.log(x === null ? "null" : x === undefined ? "undef" : typeof x === "string" ? x : "B" + x.n);
W(u(0)!); W(u(1)!); W(u(2)!); console.log(made);
const N = (x: number | string | null): void => console.log(x); N(num(0)!); N(num(1)!);
const rest = (...xs: (number | null)[]): void => console.log(xs.length, xs[0] === null, xs[1]); rest(num(1)!, num(0)!);
const m = new Map<string, number | null>(); m.set("c", num(1)!); console.log(m.get("c") === null, new Set<number | null>().add(num(1)!).has(null));
const t: [number | null, string] = [num(1)!, "q"]; console.log(t[0], t[1]);
async function later(): Promise<number | null> { return num(1)!; } later().then((x) => console.log(x));
function* gen(): Generator<number | null> { yield num(1)!; yield num(0)!; } for (const x of gen()) console.log(x);`,
  },
  {
    id: "dynamic-slots",
    src: `${NULLS}
const U = (x: unknown): void => console.log(x === null, x); U(num(1)!); U(num(0)!);
const A = (x: any): void => console.log(x === null, x); A(num(1)!); A(num(0)!);
const r: Record<string, unknown> = { k: num(1)! }; r["z"] = num(1)!; r.y = num(0)!; console.log(r);
const xs: unknown[] = [num(1)!, num(0)!]; xs.push(num(1)!); console.log(xs);
const j: any = { a: num(1)!, b: [num(1)!, num(0)!] }; j.c = num(1)!; console.log(j.a, j.b[0], j.b[1], j.c);
const un = (i: number): unknown => (i === 0 ? null : undefined); const q1: unknown = un(0) ?? num(1)!; const q2: unknown = un(1) || num(1)!; const q3: unknown = un(1) || num(0)!; console.log(q1, q2, q3);
const made2 = new Array(num(1)!, num(0)!) as unknown[]; console.log(made2);
const rec = (i: number): { a: number } | null => (i === 0 ? { a: 1 } : null); const k = rec(0); const live: any = k!; live.a = 5; console.log(k!.a);
console.log(num(1)!); console.log(num(0)!, num(1)!, g(1)!, rec(0)!); console.log("%d", num(0)!);
const fmt = (i: number): string | null => (i === 0 ? "a%db" : null); console.log(fmt(0)!, num(0)!);`,
  },
  {
    id: "dynamic-kinds",
    src: `const U = (x: unknown): void => console.log(x); const A = (x: any): void => console.log(x);
const go = (nm: (() => number) | null): void => { U(nm!); A(nm!); const r: any = { h: nm! }; console.log(r.h === nm); };
const nm = (): number => 1; go(nm);
const none = (i: number): (() => number) | null => (i === 0 ? nm : null); U(none(1)!); A(none(1)!);
const buf = (i: number): Buffer | null => (i === 0 ? Buffer.from("ab") : null); U(buf(0)!); A(buf(0)!); console.log(buf(0)!); U(buf(1)!);
const re = (i: number): RegExp | null => (i === 0 ? /a/g : null); U(re(0)!); U(re(1)!); console.log(re(0)!, re(1)!);
const e = (i: number): Error | null => (i === 0 ? new TypeError("q") : null); const E = (x: unknown): void => console.log(x instanceof TypeError, String(x)); E(e(0)!); E(e(1)!);`,
  },
  {
    id: "class-union-slot",
    src: `class A { a = 1; } class D extends A { d = 2; } class E extends D { e = 3; } class F { f = 4; }
const g = (i: number): E | null => (i === 0 ? new E() : null);
const T = (x: A | F | null): void => console.log(x === null ? "null" : x instanceof E, x instanceof F); T(g(0)!); T(g(1)!);
const T2 = (x: A | D | null): void => console.log(x === null ? "null" : x instanceof E); T2(g(0)!); T2(g(1)!);`,
  },
  {
    id: "width-into-null-slot",
    src: `type W = { a: number; b: number }; type N = { a: number };
const mk = (i: number): W | null => (i === 0 ? { a: 1, b: 2 } : null);
const T = (x: N | null): void => console.log(x === null ? "null" : x.a); T(mk(0)!); T(mk(1)!); const q: N | null = mk(0)!; console.log(q.a);`,
  },
  {
    id: "member",
    src: `${NULLS}\nconst T = (x: number | null): void => console.log(x); T(g(0)!.n); try { T(g(1)!.n); } catch (e) { console.log(String(e)); }`,
  },
  {
    id: "plain-slot-stops",
    src: `${NULLS}\nconst T = (x: B): void => console.log(typeof x); T(g(0)!); T(g(1)!);`,
    fence: { text: /null is not representable/, stdout: "object\n" },
  },
  {
    id: "union-without-null-stops",
    src: `${NULLS}\nconst T = (x: B | string | undefined): void => console.log(typeof x); T(g(0)!); T(g(1)!);`,
    fence: { text: /null is not representable/, stdout: "object\n" },
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const at = ({ off, ...r }: Both): Row => (overlay ? { ...r, id: `${r.id}-overlay`, narrowingOverlay: true } : { ...r, fence: off ?? r.fence });
    describe(`N4c (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const row of EQUALITY) test(`equality: ${row.id}`, () => check(at(row), backend), 120_000);
      for (const row of ASSERTION) test(`assertion: ${row.id}`, () => check(at(row), backend), 120_000);
    });
  }
}
