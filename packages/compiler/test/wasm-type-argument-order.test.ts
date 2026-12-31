/* GH #1438: explicit type arguments belong to the type parameters of the
 * signature the call names. A function under an annotation may name them in
 * another order, and got them by position: it read, wrote and called the
 * statics of the wrong class. They move only where the two signatures are the
 * same but for the names and the order (calls/same-signature.ts); TAO-05, 08, 10
 * and 11 have calls that stay as they are.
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
  { id: "TAO-03 a call with the function's own type parameters, and three in a ring", src: `${K}const g: Two = ${SWAPPED} => a.tag + b.tag;
function through<P, Q>(a: Ctor<P>, b: Ctor<Q>): string { return g<P, Q>(a, b); }
class C3 { static tag = "three"; static hi(): string { return "hi3"; } n = 3; }
const ring: <A, B, C>(a: Ctor<A>, b: Ctor<B>, c: Ctor<C>) => string = <B, C, A>(a: Ctor<A>, b: Ctor<B>, c: Ctor<C>): string => a.tag + b.tag + c.hi();
console.log(through(C1, C2), through<C2, C1>(C2, C1), ring<C1, C2, C3>(C1, C2, C3), ring<C3, C1, C2>(C3, C1, C2));` },
  { id: "TAO-04 parameters seen in a construct signature written out, in a union and in an optional parameter", src: `${K}const inline: <A, B>(a: { new (): A; tag: string }, b: { new (): B; tag: string }) => string = <X, Y>(a: { new (): Y; tag: string }, b: { new (): X; tag: string }): string => a.tag + b.tag;
const union: <A, B>(a: Ctor<A>, b: Ctor<B> | undefined) => string = <X, Y>(a: Ctor<Y>, b: Ctor<X> | undefined): string => a.tag + (b === undefined ? "-" : b.tag);
const optional: <A, B>(a: Ctor<A>, b?: Ctor<B>) => string = <X, Y>(a: Ctor<Y>, b?: Ctor<X>): string => a.tag + (b ? b.tag : "-");
console.log(inline<C1, C2>(C1, C2), union<C1, C2>(C1, C2), union<C1, C2>(C1, undefined), optional<C1, C2>(C1, C2), optional<C1, C2>(C1));` },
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
  { id: "TAO-08 a parameter under a union, and one that matches in part", src: `const show = (v: unknown): string => typeof v + String(v);
const g: <A, B>(a: A | undefined, b: B) => void = <X, Y>(a: Y, b: X): void => { console.log(a ?? "none", show(b)); };
g<number, number | undefined>(undefined, 5);
const n: <A, B>(a: A | null, b: B) => void = <X, Y>(a: Y, b: X): void => { console.log(a ?? "none", show(b)); };
n<number, number | null>(null, 5);
const l: <A, B>(this: void, a: (A | undefined)[], b: B) => void = <X, Y>(a: Y[], b: X): void => { for (const v of a) console.log(v ?? "none", show(b)); };
l<number, number | undefined>([undefined, 1], 5);
const part: <A, B>(a: A | null | undefined, b: B) => void = <X, Y>(a: Y | undefined, b: X): void => { console.log(a === null, show(b)); };
part<number, number | null>(null, 5);` },
  { id: "TAO-09 a module put right that the emitter refuses gives way to the one before, functions of any slots and all", src: `const g: <A, B>(a: A, b: B) => string = <X, Y>(a: Y, b: X): string => { const p = new Promise<X>(() => {}); const u: any = p; return typeof u; };
const o: { f: any } = { f: <T,>(q: T) => g<number, Uint8Array>(1, new Uint8Array(1)) };
console.log(o.f ? "has" : "no");` },
  { id: "TAO-10 a type argument left to its default, or an interface's own, that is a union with undefined", src: `const g: <A, B = number | undefined>(a: A, b?: B) => void = <Y, X>(a: X, b?: Y): void => { const y = b as Y; console.log(y ?? "none"); };
g<number | undefined>(1);
interface I<T> { m<A>(a: A, b?: T): void }
class Impl implements I<number | undefined> { m<Y, X>(a: X, b?: Y): void { const y = b as Y; console.log(y ?? "none"); } }
const i: I<number | undefined> = new Impl();
i.m<number | undefined>(1);` },
  { id: "TAO-11 a rest parameter beside a plain one inside a function type", src: `const g: <A, B>(f: (a: A[]) => void, b: B) => void = <X, Y>(f: (...r: Y[]) => void, b: X): void => { const u: any = JSON.parse("[7]"); console.log(JSON.stringify(u as Y)); };
g<number, number[]>((a) => { console.log(a.length); }, [5]);` },
  { id: "TAO-12 two calls of one signature whose bindings differ, the second right by position with those of the first", src: `const g: <A, B>(a?: A, b?: B, c?: boolean) => void = <X, Y>(a?: Y, b?: X, c?: boolean): void => { if (c) { const y = b as X; console.log(y ?? "none"); } };
g<number | undefined, number>(1, 1);
g<number, number | undefined>(1, undefined, true);` },
  { id: "TAO-13 a call of the function itself, in its own order, beside a call put right", src: `function f<X, Y>(a?: Y, b?: X, c?: boolean): void { if (c) { const y = b as X; console.log(y ?? "none"); } }
const g: <A, B>(a?: A, b?: B, c?: boolean) => void = f;
g<number | undefined, number>(1, 1);
f<number | undefined, number>(1, undefined, true);` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`GH #1438 the order of explicit type arguments: ${backend}`, () => {
    for (const row of ROWS) test.concurrent(row.id, () => check(row, backend), 240_000);
  });
}
