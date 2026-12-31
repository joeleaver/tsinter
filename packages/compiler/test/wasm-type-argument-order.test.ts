/* GH #1438: explicit type arguments belong to the type parameters of the
 * signature the call names. A function under an annotation may name them in
 * another order, and got them by position: it read, wrote and called the
 * statics of the wrong class (calls/generic-bindings.ts, typeArgumentSources).
 *
 * Each row runs on both lanes against Node. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const K = `class C1 { static tag = "one"; static hi(): string { return "hi1"; } n = 1; }
class C2 { static tag = "two"; static hi(): string { return "hi2"; } n = 2; }
type Ctor<I> = { new (): I; tag: string; hi(): string };
type Two = <A, B>(a: Ctor<A>, b: Ctor<B>) => string;
`;
const SWAPPED = "<X, Y>(a: Ctor<Y>, b: Ctor<X>): string";

const ROWS: Row[] = [
  { id: "TAO-01 statics read, called and written, with and without type arguments", src: `${K}const g: Two = ${SWAPPED} => { const was = a.tag + b.tag + a.hi() + b.hi(); a.tag = "a"; b.tag = "b"; return was; };
console.log(g<C1, C2>(C1, C2), C1.tag, C2.tag);
console.log(g<C2, C1>(C2, C1), C1.tag, C2.tag, g(C1, C2), g<C1, C1>(C1, C1));` },
  { id: "TAO-02 under a call signature, an alias, a class field, an interface's and an overridden method", src: `${K}interface Call { <A, B>(a: Ctor<A>, b: Ctor<B>): string }
const c: Call = ${SWAPPED} => a.tag + b.tag;
function g0${SWAPPED} { return a.tag + b.tag; }
const g: Two = g0;
interface M { m<A, B>(a: Ctor<A>, b: Ctor<B>): string }
class Impl implements M { m${SWAPPED} { return a.tag + b.tag; } }
const i: M = new Impl();
class Base { m<A, B>(a: Ctor<A>, b: Ctor<B>): string { return "base"; } }
class Sub extends Base { f: Two = ${SWAPPED} => a.hi() + b.hi(); override m${SWAPPED} { return a.tag + b.tag; } }
const s: Base = new Sub();
console.log(c<C1, C2>(C1, C2), g<C1, C2>(C1, C2), g0<C1, C2>(C2, C1), i.m<C1, C2>(C1, C2), s.m<C1, C2>(C1, C2), new Sub().f<C1, C2>(C1, C2));` },
  { id: "TAO-03 another number of type parameters, a default, and a call with the function's own", src: `${K}const fewer: <A, B>(a: number, b: Ctor<B>) => string = <X,>(a: number, b: Ctor<X>): string => b.tag;
const more: <A>(p: Ctor<C2>, a: Ctor<A>) => string = <X, Y>(p: Ctor<X>, a: Ctor<Y>): string => p.tag + a.tag;
const byDefault: <A, B = C2>(a: Ctor<A>, b: Ctor<B>) => string = ${SWAPPED} => a.tag + b.tag;
const g: Two = ${SWAPPED} => a.tag + b.tag;
function through<P, Q>(a: Ctor<P>, b: Ctor<Q>): string { return g<P, Q>(a, b); }
console.log(fewer<C1, C2>(1, C2), more<C1>(C2, C1), byDefault<C1>(C1, C2), through(C1, C2), through<C2, C1>(C2, C1));` },
  { id: "TAO-04 parameters seen only in construct signatures, in unions and in a type predicate", src: `${K}type N = { n: number };
const g: <A extends N, B extends N>(a: new () => A, b: new () => B) => string = <X extends N, Y extends N>(a: new () => Y, b: new () => X): string => new a().n + "|" + new b().n;
const u: <A, B>(a: A | A[], b: B | B[]) => void = <X, Y>(a: Y | Y[], b: X | X[]): void => { const l: Y[] = Array.isArray(a) ? a : [a]; const m: X[] = Array.isArray(b) ? b : [b]; console.log(l, m); };
const is: <A, B>(a: Ctor<A>, v: unknown) => v is B = <X, Y>(a: Ctor<Y>, v: unknown): v is X => a.tag === "one" && typeof v === "string";
console.log(g<C1, C2>(C1, C2)); u<number, string>(1, ["x"]);
const v: unknown = "s"; if (is<C1, string>(C1, v)) console.log(v.length);` },
  { id: "TAO-05 casts to the type parameters, and one that no parameter mentions keeps its position", src: `const g: <A, B>(a: A, b: B) => void = <X, Y>(a: Y, b: X): void => { console.log(JSON.parse("5") as Y, JSON.parse('"s"') as X, a, b); };
g<number, string>(1, "x");
const free: <A, B>(a: A) => void = <X, Y>(a: Y): void => { console.log(JSON.parse("5") as X); };
free<number, string>(1);` },
  { id: "TAO-06 a function left out for a call that is refused stays left out, beside a call put right", src: `${K}const bad = (): void => { const a: any = "x"; const n: number = a; };
const refused: <A, B>(a: A, b: B) => number = <X, Y>(a: Y, b: X): number => { const l: Y[] = [a]; const m: X[] = [b]; return l.length + m.length; };
const g: Two = ${SWAPPED} => a.tag + b.tag;
const o: { f: any } = { f: <T,>(q: T) => { refused<number, string>(1, "x"); return g<C1, C2>(C1, C2); } };
if (o.f) bad();
console.log(g<C1, C2>(C1, C2));` },
  { id: "TAO-07 a call that names the instance of another by its keys", src: `type O = { a: string; b: number };
const o: O = { a: "A", b: 2 };
function p0<X extends keyof O, Y extends keyof O>(o: O, a: Y, b: X): string { const v: O[Y] = o[a]; const w: O[X] = o[b]; return typeof v + typeof w + String(v) + String(w); }
const p: <A extends keyof O, B extends keyof O>(o: O, a: A, b: B) => string = p0;
console.log(p0<"a", "b">(o, "b", "a"), p<"a", "b">(o, "a", "b"));` },
]; }
const p: <A extends keyof O, B extends keyof O>(o: O, a: A, b: B) => string = p0;
console.log(p0<"a", "b">(o, "b", "a"), p<"a", "b">(o, "a", "b"));` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`GH #1438 the order of explicit type arguments: ${backend}`, () => {
    for (const row of ROWS) test.concurrent(row.id, () => check(row, backend), 240_000);
  });
}
