/* Unit N4c (c) of docs/design/narrowing-after-calls.md: `===` over two
 * union-typed values whose arms don't line up (exprs/union-equality.ts),
 * and a non-null assertion on its way into a slot that takes the null it
 * stripped (exprs/non-null.ts). Each row runs on both WasmGC lanes with the
 * narrowing overlay off and on, against Node.
 *
 * EQUALITY rows: the two failing shapes of the sweep (`(x || opt) === opt`),
 * one object under two arms (a class or class value beside its ancestor),
 * values by kind, undefined in slots without an arm for it, evaluation order,
 * `case`, a class named only as a type, and the builds that must refuse: arms
 * that don't compare across unions, and copies that would answer false where
 * Node answers true (which records those are: wasm-records-across-unions).
 * ASSERTION rows: every slot whose type takes null, undefined passing, and
 * the uses that still stop by name on a null (SEMANTICS.md S122). */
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
    id: "errors",
    src: `class E1 extends Error { code = 1; } const e1 = new E1("x"); const eu = (i: number): Error | string => (i === 0 ? e1 : "x"); const ev = (i: number): E1 | TypeError | undefined => (i === 0 ? e1 : i === 1 ? new TypeError("x") : undefined);
console.log(eu(0) === ev(0), eu(0) === ev(1), ev(2) === eu(1));`,
  },
  {
    id: "across-arrays",
    src: `const x = [1, 2]; const u = (i: number): number[] | null => (i === 0 ? x : null); const v = (i: number): number[] | undefined => (i === 0 ? x : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /^comparisons of union-typed values \(narrow first/,
  },
  {
    id: "across-maps",
    src: `const x = new Map<string, number>(); const u = (i: number): Map<string, number> | null => (i === 0 ? x : null); const v = (i: number): Map<string, number> | undefined => (i === 0 ? x : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /^comparisons of union-typed values \(narrow first/,
  },
  {
    id: "across-functions",
    src: `const x = (n: number): number => n; const u = (i: number): ((n: number) => number) | null => (i === 0 ? x : null); const v = (i: number): ((n: number) => number) | undefined => (i === 0 ? x : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /^comparisons of union-typed values \(narrow first/,
  },
  {
    id: "across-class-values",
    src: `class C { c = 1; } const x = C; const u = (i: number): typeof C | null => (i === 0 ? x : null); const v = (i: number): typeof C | undefined => (i === 0 ? x : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /^comparisons of union-typed values \(narrow first/,
  },
  {
    id: "across-buffers",
    src: `const x = Buffer.from("ab"); const u = (i: number): Buffer | null => (i === 0 ? x : null); const v = (i: number): Buffer | undefined => (i === 0 ? x : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /^comparisons of union-typed values \(narrow first/,
  },
  {
    id: "across-handles",
    src: `const x = new URL("http://a/"); const u = (i: number): URL | null => (i === 0 ? x : null); const v = (i: number): URL | undefined => (i === 0 ? x : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /^comparisons of union-typed values \(narrow first/,
  },
  {
    id: "across-callable-records",
    src: `type F = ((n: number) => number) & { tag: string }; const x: F = Object.assign((n: number): number => n, { tag: "t" }); const u = (i: number): F | null => (i === 0 ? x : null); const v = (i: number): F | undefined => (i === 0 ? x : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /^comparisons of union-typed values \(narrow first/,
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
    id: "two-tags-one-class-union",
    src: `${CLASSES} class G<T> { constructor(public v: T) {} }
const d = new D(1); const b: B = d; const s = new G<string>("x"); const n = new G<number>(1);
const u = (i: number): B | D | typeof B => (i === 0 ? d : i === 1 ? b : B);
console.log(u(0) === u(1), u(1) === d, u(0) === b, u(2) === B, u(2) === u(0), u(1) !== u(0));
const w = (i: number): B | D | G<string> | G<number> => (i === 0 ? d : i === 1 ? b : i === 2 ? s : n);
console.log(w(0) === w(1), w(1) === d, w(0) === b, w(2) === w(3), w(2) === s, w(3) !== n, w(0) === w(2));
const r = (i: number): B | D | { n: number } | string[] | ((x: number) => number) | null => (i === 0 ? d : i === 1 ? b : null);
console.log(r(0) === r(1), r(0) === d, r(1) === d, r(2) === d);
class E1 extends Error { c = 1; } const e1 = new E1("x"); const eb: Error = e1; const q = (i: number): Error | E1 | G<string> | string => (i === 0 ? e1 : i === 1 ? eb : i === 2 ? s : "s");
console.log(q(0) === q(1), q(0) === q(2), q(2) === s, q(1) === e1, q(3) === "s");`,
  },
  {
    id: "two-tags-one-class-value",
    src: `class B { constructor(public n: number) {} } class D extends B { m = 2; } class X extends B { constructor(public s: string) { super(1); } }
const A: typeof B = D; const c = (i: number): typeof B | typeof D | null => (i === 0 ? A : i === 1 ? D : i === 2 ? B : null);
console.log(c(0) === c(1), c(1) === A, c(0) === D, c(0) === c(2), c(2) === B, c(3) === c(0), c(0) !== c(1));
const s = (u: typeof B | typeof D | string): string => { const d = D; const b = B; switch (u) { case d: return "D"; case b: return "B"; default: return "?"; } }; console.log(s(A), s(D), s(B), s("x"));
const e = (a: typeof B | typeof X | null, b: typeof B | typeof X | null): boolean => a === b; console.log(e(X, X), e(X, B), e(A, D), e(null, X));`,
  },
  {
    id: "switch-cases",
    src: `${CLASSES}
const d = new D(1); const b: B = d;
const v = (i: number): B | D | string | number | null => (i === 0 ? d : i === 1 ? b : i === 2 ? "s" : i === 3 ? 4 : null); const o = (i: number): D | string | undefined => (i === 0 ? d : i === 1 ? "s" : undefined);
const y = o(0); const z = o(1); const none = o(2);
for (let i = 0; i < 5; i++) { const x = v(i); switch (x) { case none: console.log("none"); break; case null: console.log("null"); break; case z: console.log("z"); break; case y: console.log("y"); break; case 4: console.log(4); break; default: console.log("no"); } }
for (let i = 0; i < 3; i++) { const x = v(i); switch (x) { case "s": console.log("s"); break; case b: console.log("b"); break; default: console.log("no"); } }`,
  },
  {
    id: "same-union-references",
    src: `class C { z = 1; } type X = { a: number; b: string }; type Y = { a: number; c?: string };
const x: X = { a: 1, b: "q" }; const y: Y = { a: 2 }; const c = new C();
const u = (i: number): X | Y | string[] | null => (i === 0 ? x : i === 1 ? y : null); console.log(u(0) === u(1), u(0) === x, u(1) === y, u(2) === x);
const w = (i: number): typeof C | C | string[] | X | null => (i === 0 ? C : i === 1 ? c : i === 2 ? x : null); console.log(w(0) === w(1), w(0) === C, w(1) === c, w(2) === x, w(2) === w(0));`,
  },
  {
    id: "record-copy",
    src: `type X = { a: number; b: string }; type Y = { a: number };
const x: X = { a: 1, b: "q" };
const u = (i: number): X | string => (i === 0 ? x : "s"); const v = (i: number): Y | undefined => (i === 0 ? x : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /compares values of these types by identity/,
  },
  {
    id: "array-copy",
    src: `type W = { a: number; b: string }; type N = { a: number };
const w: W[] = [{ a: 1, b: "x" }]; const n: N[] = w;
const u = (i: number): W | string => (i === 0 ? w[0]! : "s"); const v = (i: number): N | undefined => (i === 0 ? n[0] : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /compares values of these types by identity/,
  },
  {
    id: "instance-copy",
    src: `class P { p = 1; } const p = new P();
const u = (i: number): P | string => (i === 0 ? p : "s"); const v = (i: number): { p: number } | undefined => (i === 0 ? p : undefined);
console.log(u(0) === v(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /a 'P' value where .* compares values of these types by identity/,
  },
  {
    id: "generic-instances",
    src: `class G<T> { constructor(public v: T) {} }
const s = new G<string>("x"); const n = new G<number>(1);
const u = (i: number): G<string> | string => (i === 0 ? s : "s"); const v = (i: number): G<number> | undefined => (i === 0 ? n : undefined);
console.log((u(0) as unknown as G<number> | string) === (v(0) as G<number> | undefined), (u(0) as G<string> | G<number>) === (v(0) as G<number> | undefined));`,
  },
  {
    // A class value beside a record it was never copied into: the statics
    // could fill the first record and not the second.
    id: "statics-and-records",
    src: `class Comp { name = "c"; } type Opts = { title?: string; size?: number }; const o: Opts = { title: "t" };
let cur: typeof Comp | Opts | null = null;
const set = (n: typeof Comp | Opts | null): boolean => { if (n === cur) return false; cur = n; return true; };
console.log(set(Comp), set(Comp), set(o), set(o), set(null));
class C { static x = 1; n = 1; } class D extends C { static y = 2; } class Z { static z = "s"; } const z: { z: string } = Z; const p = { x: 1 };
const f = (a: typeof C | { x: number } | null, b: typeof C | { x: number } | null): boolean => a === b;
console.log(f(C, C), f(D, D), f(C, D), f(C, p), f(p, p), f(p, { x: 1 }), z.z);`,
  },
  {
    id: "callable-records",
    src: `type F = ((n: number) => number) & { tag: string }; const f: F = Object.assign((n: number): number => n, { tag: "t" }); const g = (n: number): number => n + 1;
const u = (i: number): F | ((n: number) => number) | null => (i === 0 ? f : i === 1 ? g : null);
console.log(u(0) === u(0), u(0) === u(1), u(1) === u(1), u(1) === u(0), u(0) === f, u(0) === g, u(2) === u(0), u(1) !== u(0));
const a = u(0); const b = u(1); const c = (x: F | ((n: number) => number) | null): void => { switch (x) { case a: console.log("f"); break; case b: console.log("g"); break; default: console.log("none"); } }; c(f); c(g); c(null);`,
  },
  {
    // No class object exists for a class named only as a type; slots of its
    // type do.
    id: "type-only-class",
    src: `class Comp { n = 1; } type Opts = { title?: string; size?: number }; type U = typeof Comp | Opts | null;
let cur: U = null; const set = (n: U): boolean => { if (n === cur) return false; cur = n; return true; };
const o: Opts = { title: "t" }; console.log(set(o), set(o), set(null));
class N { n = 1; } class M extends N { m = 1; } const f = (a: typeof N | null, b: typeof N | null): boolean => a === b; console.log(f(null, null));
const h = (a: typeof N, b: typeof N): boolean => a === b; console.log([h].length, ((a: typeof N | typeof M | null, b: typeof N | typeof M | null): boolean => a !== b)(null, null));
const is = (a: typeof N | null, b: typeof N | null): boolean => Object.is(a, b); console.log(is(null, null));
const xs: (typeof N)[] = []; const ys: (typeof N | null)[] = [null]; const at = (c: typeof N | undefined): boolean => c === undefined; const ix = (c: typeof N): number => xs.indexOf(c);
console.log(at(xs[0]), ys.indexOf(null), ys.includes(null), [ix].length, new Set<typeof N>().size); const m = new Map<typeof N | null, number>(); m.set(null, 1); console.log(m.get(null), m.size);`,
  },
  {
    id: "type-only-class-arrays",
    src: `class N { n = 1; }
const xs: (typeof N)[] = []; class H { f: (typeof N)[] = xs; static s: (typeof N)[][] = [xs]; } const h = new H(); const o: { a: (typeof N)[]; b?: (typeof N)[] } = { a: xs };
const len = (a: (typeof N)[]): number => a.length; const make = (): (typeof N)[] => []; console.log(len(xs), make().length, h.f === xs, H.s[0] === xs, o.a === xs, o.b === undefined, [len].length, [make].length);
const m = new Map<string, (typeof N)[]>([["a", xs]]); m.set("b", make()); console.log(m.get("a") === xs, m.get("b")!.length, m.get("c") === undefined);
const keys = new Map<typeof N, number>(); const set = new Set<typeof N>(); const ks = [...keys.keys()]; const ss = [...set]; console.log(ks.length, ss.length, [...ks, ...ss].length, new Set<(typeof N)[]>([xs]).has(xs));
let last: (typeof N)[] | null = null; const keep = (): void => { last = ks; }; keep(); console.log(last === ks); for (const c of xs) console.log(new c().n);`,
  },
  {
    id: "class-value-arrays",
    src: `class N { n = 1; static s = "n"; } class M extends N { override n = 2; static t = 1; }
const xs: (typeof N)[] = [N, M]; class H { f: (typeof N)[] = xs; static s: (typeof N)[][] = [xs]; } const h = new H(); const o: { a: (typeof N)[] } = { a: xs };
const len = (a: (typeof N)[]): number => a.length; const make = (): (typeof N)[] => [M]; console.log(len(xs), make()[0] === M, h.f === xs, H.s[0]![1] === M, o.a[0] === N, [len].length);
const m = new Map<string, (typeof N)[]>([["a", xs]]); m.set("b", make()); console.log(m.get("a") === xs, new (m.get("b")![0]!)().n);
const keys = new Map<typeof N, number>([[N, 1], [M, 2]]); const set = new Set<typeof N>([M]); const ks = [...keys.keys()]; const ss = [...set]; console.log(ks.length, ks[0] === N, ks[1] === M, ss[0] === M, new ks[1]!().n);
for (const c of xs) console.log(new c().n, c.s, xs.indexOf(c));`,
  },
  {
    // A class value beside its statics record: comparisons with a literal.
    id: "statics-copy-elsewhere",
    src: `class C { static x = 1; n = 1; } const cfg: { x: number } = C;
const pick = (i: number): typeof C | { x: number } | "auto" | "off" => (i === 0 ? C : i === 1 ? { x: 4 } : i === 2 ? "auto" : "off");
const name = (i: number): string => { const p = pick(i); if (p === "auto") return "auto"; switch (p) { case "off": return "off"; default: return "x"; } };
console.log(name(0), name(1), name(2), name(3), cfg.x);`,
  },
  {
    id: "statics-records-two-slots",
    src: `class C { static x = 1; n = 1; } type Q = { x: number }; const w: Q = C; const z: Q = C;
const f = (i: number): Q | null => (i === 0 ? w : null); const g = (i: number): Q | undefined => (i === 0 ? z : undefined);
console.log(f(0) === g(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /the program has records of a compared type that may be copies/,
  },
  {
    id: "statics-records-one-slot",
    src: `class C { static x = 1; n = 1; } type Q = { x: number }; const w: Q = C; const z = w;
const f = (i: number): Q | null => (i === 0 ? w : null); const g = (i: number): Q | undefined => (i === 0 ? z : undefined);
console.log(f(0) === g(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /the program has records of a compared type that may be copies/,
  },
  {
    id: "statics-records-field",
    src: `class C { static x = 1; n = 1; } type Q = { x: number }; class H { r: Q = C; static s: Q = C; } const w = new H().r; const z = H.s;
const f = (i: number): Q | null => (i === 0 ? w : null); const g = (i: number): Q | undefined => (i === 0 ? z : undefined);
console.log(f(0) === g(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /the program has records of a compared type that may be copies/,
  },
  {
    id: "statics-records-parameter",
    src: `class C { static x = 1; n = 1; } type Q = { x: number }; const take = (q: Q): Q => q; const w = take(C); const z = take(C);
const f = (i: number): Q | null => (i === 0 ? w : null); const g = (i: number): Q | undefined => (i === 0 ? z : undefined);
console.log(f(0) === g(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /the program has records of a compared type that may be copies/,
  },
  {
    id: "statics-records-subclass",
    src: `class C { static x = 1; n = 1; } type Q = { x: number }; class D extends C { m = 1; } const w: Q = D; const z: Q = D;
const f = (i: number): Q | null => (i === 0 ? w : null); const g = (i: number): Q | undefined => (i === 0 ? z : undefined);
console.log(f(0) === g(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /the program has records of a compared type that may be copies/,
  },
  {
    id: "instance-copy-unknown",
    src: `class P { p = 1; y = "a"; } type Q = { p: number }; const k = new P(); const a: unknown = k; const w = a as Q; const z = a as Q;
const f = (i: number): Q | null => (i === 0 ? w : null); const g = (i: number): Q | undefined => (i === 0 ? z : undefined);
console.log(f(0) === g(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /it would be a COPY where JavaScript shares the object/,
  },
  {
    id: "record-into-class-copy",
    src: `class K { constructor(public x: number) {} } type Q = { x: number }; const r: Q = { x: 1 }; const w: K = r;
const f = (i: number): K | null => (i === 0 ? w : null); const g = (i: number): Q | undefined => (i === 0 ? r : undefined);
console.log(f(0) === g(0));`,
    refuses: /^SC1090( SC1090)*$/,
    refusesText: /^a '\{ x: number \}' value where 'K' is expected: the slot would hold a COPY/,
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
SH(o.f = g(1)!); SH(Date.now() > 0 ? g(0)! : null);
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
    // The other operand's union is the slot.
    id: "equality-operands",
    src: `${NULLS}
const b = new B(1); const x = (i: number): B | null | undefined => (i === 0 ? b : i === 1 ? null : undefined); const y = (i: number): B | null => (i === 0 ? b : null);
console.log(x(0)! === y(0), x(1)! === y(1), x(2)! === y(1), x(1)! === y(0), y(1)! === y(1), y(1) === y(1)!, x(1)! !== y(1));
const tri = (i: number): number | null | undefined => (i === 0 ? 7 : i === 1 ? null : undefined);
for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) console.log(tri(i)! === num(j), num(j) !== tri(i)!);`,
  },
  {
    // Undefined never stopped, in a slot or out of one.
    id: "undefined-passes",
    src: `import { format } from "node:util";
const s = (i: number): string | null | undefined => (i === 0 ? "q" : i === 1 ? null : undefined); const n = (i: number): number | null | undefined => (i === 0 ? 4 : i === 1 ? null : undefined);
const f = ["%O %j %o"][0]!; console.log(format(f, s(2)!, s(2)!, s(2)!)); console.log(format(f, s(0)!, n(2)!, n(0)!)); console.log(s(2)!, n(2)!, JSON.stringify(s(2)!), JSON.stringify(n(0)!));
const t = (v: number | null): string => (v === null ? "null" : v === undefined ? "undef" : "n"); console.log(t(n(2)!), t(n(1)!), n(2)! ?? 3, n(2)! || 5);`,
  },
  {
    id: "unlisted-use-stops-argument",
    src: `${NULLS}
const U = (x: unknown): void => console.log(typeof x); U(num(0)!); U(num(1)!);`,
    fence: { text: /null is not representable/, stdout: "number\n" },
  },
  {
    id: "unlisted-use-stops-print",
    src: `${NULLS}
console.log(num(0)! > 1 ? "number" : ""); console.log(num(1)!);`,
    fence: { text: /null is not representable/, stdout: "number\n" },
  },
  {
    id: "unlisted-use-stops-stringify",
    src: `${NULLS}
JSON.stringify(num(0)!); console.log("number"); console.log(JSON.stringify(num(1)!));`,
    fence: { text: /null is not representable/, stdout: "number\n" },
  },
  {
    id: "unlisted-use-stops-fallback",
    src: `${NULLS}
console.log(typeof (num(0)! ?? 3)); console.log(num(1)! ?? 3);`,
    fence: { text: /null is not representable/, stdout: "number\n" },
  },
  {
    id: "unlisted-use-stops-condition",
    src: `${NULLS}
if (num(0)!) console.log("number"); if (num(1)!) console.log("t");`,
    fence: { text: /null is not representable/, stdout: "number\n" },
  },
  {
    id: "unlisted-use-stops-ternary",
    src: `${NULLS}
const T = (x: number | string | null): void => console.log(typeof x); const c = (i: number): void => T(i > 5 ? num(0)! : num(i)!); c(0); c(1);`,
    fence: { text: /null is not representable/, stdout: "number\n" },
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
