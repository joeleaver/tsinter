/* S125 for a tuple headed for a slot that still COPIES it. A tuple held as
 * a plain array is that array (SEMANTICS.md S164), so the programs of
 * wasm-width-identity, wasm-s125-reach (J) and wasm-s125-m (B) that used to
 * refuse now match Node there. A union arm (`number[] | null`, an optional
 * parameter) still rebuilds the tuple, and the same judgements — a write
 * that runs after the copy, a write through a cast alias, a const arrow's
 * fresh result — still decide whether a program could see it. */
import { defineRows } from "./u3u4-rows.js";

const COPY = /SC1090 .*COPY.*S125/;

const MODES = `const MODES = ["a", "b"] as const;
type Mode = (typeof MODES)[number];
const names: string[] = ["x"];
names.push("y");
`;

defineRows("S125 tuple copies: writes to the original", [
  { id: "TC-01 a copy nothing writes is exact", entry: "main.ts",
    src: `const t: [number, number] = [1, 2];
const a: number[] | null = t;
console.log(a![0], t);` },
  { id: "TC-02 written in a promise callback queued before it", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
Promise.resolve().then(() => { t[0] = 9; });
const a: number[] | null = t;
Promise.resolve().then(() => {}).then(() => console.log(a![0]));` },
  { id: "TC-03 written in a later turn of the loop", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
let a: number[] | null = [];
for (let i = 0; i < 2; i++) {
  if (i === 1) t[0] = 9;
  if (i === 0) a = t;
}
console.log(a![0]);` },
  { id: "TC-04 written in a generator started before it", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
function* g() { yield 0; t[0] = 9; }
const it = g();
it.next();
const a: number[] | null = t;
it.next();
console.log(a![0]);` },
  { id: "TC-05 written in an inline generator started before it", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
const it = (function* () { yield 0; t[0] = 9; })();
it.next();
const a: number[] | null = t;
it.next();
console.log(a![0]);` },
  { id: "TC-06 written after a try that throws", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
let a: number[] | null = [];
try { a = t; throw new Error("x"); } catch { }
t[0] = 9;
console.log(a![0]);` },
  { id: "TC-07 written in a static block", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
const a: number[] | null = t;
class K { static { t[0] = 9; } }
console.log(a![0]);` },
  { id: "TC-08 written after a top-level await", entry: "main.ts", refused: COPY,
    src: `export {};
const t: [number, number] = [1, 2];
const a: number[] | null = t;
await null;
t[1] = 8;
console.log(a![1]);` },
  { id: "TC-09 written in a namespace body", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
const a: number[] | null = t;
namespace N { t[0] = 9; }
console.log(a![0]);` },
  { id: "TC-10 written in a callback a method hands on", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
class Svc { show(xs: number[] | null, f: (v: number) => void) { [1].forEach(f); console.log(xs![0]); } }
new Svc().show(t, (v) => { t[0] = 9 + v; });` },
  { id: "TC-11 written in an async function a method starts", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
async function later() { await null; t[0] = 9; }
function kick() { later(); }
class Svc { show(xs: number[] | null) { kick(); return xs; } }
const r = new Svc().show(t);
setTimeout(() => console.log(r![0]), 5);` },
  { id: "TC-12 written in a callback the callee runs", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
function each(xs: number[] | null, f: () => void) { f(); console.log(xs![0]); }
each(t, () => { t[0] = 9; });` },
  { id: "TC-13 written by the next statement", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2];
const a: number[] | null = t;
t[0] = 5;
console.log(a![0], a);` },
  { id: "TC-14 written through the copy", entry: "main.ts", refused: COPY,
    src: `const t: [number, number] = [1, 2]; const a: number[] | null = t; a![0] = 9; console.log(t[0]);` },
]);

defineRows("S125 tuple copies: writes through a cast alias", [
  { id: "TC-15 a generic callee that only reads its optional parameter is exact", entry: "main.ts",
    src: MODES + `function g<T extends string>(xs: readonly T[] | undefined): number { return xs!.length; }
console.log(g<Mode>(MODES), MODES.length, names);` },
  { id: "TC-16 the slot's binding", entry: "main.ts", refused: COPY,
    src: MODES + `const ro: readonly string[] | undefined = process.argv.length > 0 ? MODES : undefined;
(ro as string[]).push("z");
console.log(ro!.length, MODES.length);` },
  { id: "TC-17 a generic, recursive callee", entry: "main.ts", refused: COPY,
    src: MODES + `function g<T extends string>(xs: readonly T[] | undefined, n: number): number { if (n > 0) return g(xs, n - 1); (xs as T[]).push("z" as T); return xs!.length; }
console.log(g<Mode>(MODES, 1), MODES.length);` },
  { id: "TC-18 a constructor parameter property", entry: "main.ts", refused: COPY,
    src: MODES + `class C<T extends string> { constructor(readonly xs: readonly T[] | undefined) {} }
const c = new C<Mode>(MODES);
(c.xs as string[]).push("z");
console.log(c.xs!.length, MODES.length);` },
  { id: "TC-19 a method", entry: "main.ts", refused: COPY,
    src: MODES + `class K { run<T extends string>(xs: readonly T[] | undefined): number { (xs as T[]).push("z" as T); return xs!.length; } }
console.log(new K().run<Mode>(MODES), MODES.length);` },
  { id: "TC-20 an async function", entry: "main.ts", refused: COPY,
    src: MODES + `async function g<T extends string>(xs: readonly T[] | undefined): Promise<number> { await 0; (xs as T[]).push("z" as T); return xs!.length; }
void g<Mode>(MODES).then((n) => console.log(n, MODES.length));` },
  { id: "TC-21 a callback", entry: "main.ts", refused: COPY,
    src: MODES + `function g<T extends string>(xs: readonly T[] | undefined, cb: (x: readonly T[] | undefined) => void): number { cb(xs); return xs!.length; }
console.log(g<Mode>(MODES, (x) => { (x as string[]).push("z"); }), MODES.length);` },
  { id: "TC-22 a function called through a const alias", entry: "main.ts", refused: COPY,
    src: MODES + `function w(xs: readonly string[] | undefined): number { (xs as string[]).push("z"); return xs!.length; }
const g = w;
console.log(g(MODES), MODES.length);` },
  { id: "TC-23 three calls deep", entry: "main.ts", refused: COPY,
    src: MODES + `function f3<T extends string>(xs: readonly T[] | undefined): number { (xs as T[]).push("z" as T); return xs!.length; }
function f2<T extends string>(xs: readonly T[] | undefined): number { return f3(xs); }
function f1<T extends string>(xs: readonly T[] | undefined): number { return f2(xs); }
console.log(f1<Mode>(MODES), MODES.length);` },
  { id: "TC-24 a returned alias", entry: "main.ts", refused: COPY,
    src: MODES + `function keep<T extends string>(xs: readonly T[] | undefined): readonly T[] | undefined { return xs; }
const k = keep<Mode>(MODES);
(k as Mode[]).push("a");
console.log(k!.length, MODES.length);` },
]);

defineRows("S125 tuple copies: a tuple-returning call", [
  { id: "TC-25 a const arrow's fresh result is exact", entry: "main.ts",
    src: `type V3 = [number, number, number];
const mk = (): V3 => [1, 2, 3];
function enc(overlap: boolean): number[] {
  const out: number[] = [];
  const got: number[] | string = overlap ? "" : mk();
  if (typeof got !== "string") for (const v of got) out.push(v);
  return out;
}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
  { id: "TC-26 a let arrow", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
let mk = (): V3 => [1, 2, 3];
function enc(overlap: boolean): number[] {
  const out: number[] = [];
  const got: number[] | string = overlap ? "" : mk();
  if (typeof got !== "string") for (const v of got) out.push(v);
  return out;
}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
  { id: "TC-27 a const arrow answering a module-level tuple", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const shared: V3 = [1, 2, 3];
const mk = (): V3 => shared;
function enc(overlap: boolean): number[] {
  const out: number[] = [];
  const got: number[] | string = overlap ? "" : mk();
  if (typeof got !== "string") for (const v of got) out.push(v);
  return out;
}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
]);

defineRows("S125 tuple copies: a tuple spread where it is copied", [
  { id: "TC-28 into a literal that is then written", entry: "main.ts",
    src: `const t: [number, number] = [1, 2];
const b: number[] = [0, ...(t as readonly number[])];
b[0] = 4;
b.push(3);
console.log(b, t);` },
  { id: "TC-29 between calls that write it", entry: "main.ts",
    src: `const t: [number, number] = [1, 2];
const f = (): number => { t[0] = 50; return 3; };
const b: number[] = [...(t as readonly number[]), f(), ...(t as readonly number[])];
b[0] = 7;
console.log(b, t);` },
  { id: "TC-30 into a push", entry: "main.ts",
    src: `const t: [number, number] = [1, 2];
const b: number[] = [0];
b.push(...(t as readonly number[]));
b[1] = 7;
console.log(b, t);` },
  { id: "TC-31 its elements shared, one written through the new array", entry: "main.ts",
    src: `const t: [number[], number[]] = [[1], [2]];
const b: number[][] = [[0], ...(t as readonly number[][])];
b[1]![0] = 9;
b.push([4]);
console.log(b, t);` },
  { id: "TC-32 its tuple elements copied and one written", entry: "main.ts", refused: COPY,
    src: `const t: [[number, number], [number, number]] = [[1, 2], [3, 4]];
const b: number[][] = [...(t as unknown as readonly number[][])];
b[0]![0] = 9;
console.log(b, t);` },
  { id: "TC-33 its record elements copied and one written", entry: "main.ts", refused: COPY,
    src: `const t: [{ n: number; m: number }, { n: number; m: number }] = [{ n: 1, m: 1 }, { n: 2, m: 2 }];
const b: { n: number }[] = [...(t as readonly { n: number }[])];
b[0]!.n = 9;
console.log(t[0].n, b.length);` },
]);
