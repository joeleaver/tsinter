/* GH #1135: a record with a string index, filled under computed keys, in a slot
 * typed with fixed fields. The slot's type takes the layout of the record
 * (types/index-target-shape.ts), so both names hold one object; only in a
 * program refused without that (lowering/lowering-rounds.ts). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const MAKE = `type Made<A> = { [K in keyof A]: number };
const make = <A extends Record<string, string>>(a: A): Made<A> => {
  const set: Record<string, number> = {};
  let i = 0;
  for (const k of Object.keys(a)) set[k] = ++i;
  return set as Made<A>;
};
`;
/** `{ a; b }` has the layout, and `q` is of a wider type that lists its keys in
 * another order than they were made in. */
const WIDER = `${MAKE}interface AB { a: number; b: number }
interface Q { a: number; b: number; c: number }
const ab: AB = make({ b: "x", a: "y" });
const q: Q = { c: 1, b: 2, a: 3 };
`;

const UNCHECKED = JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, noUncheckedIndexedAccess: true } });

const BUILDS: Row[] = [
  {
    id: "issue",
    src: `type Made<A> = { readonly [K in keyof A]: number };
const make = <A extends Record<string, string>>(a: A): Made<A> => {
  const set: Record<string, number> = {};
  for (const k of Object.keys(a)) set[k] = 1;
  return Object.freeze(set) as Made<A>;
};
const made = make({ walk: "x" });
console.log(made.walk, made, Object.isFrozen(made));
try { (made as { walk: number }).walk = 2; } catch (e) { console.log((e as Error).name); }`,
  },
  {
    id: "one-object",
    src: `const r: Record<string, number> = { walk: 1, hop: 2 };
const f = (): { walk: number } => r as { walk: number };
const v = f();
v.walk += 4; r.walk *= 2; r.late = 7; delete r.hop;
console.log(v.walk, (v as unknown) === r, v, r, Object.keys(v), JSON.stringify(v));`,
  },
  {
    id: "order-of-the-keys",
    src: `${WIDER}console.log(ab, Object.keys(ab), JSON.stringify(ab), Object.entries(ab));
for (const k in ab) console.log(k);
const literal: AB = { b: 5, a: 6 }; console.log(literal, { ...literal }, [ab, literal]);`,
  },
  {
    id: "several-shapes",
    src: `${MAKE}const one = make({ walk: "x" }); const two = make({ run: "x", hop: "y" });
const fns: Record<string, () => number> = {}; fns.go = () => 3;
const go = (): { go: () => number } => fns as { go: () => number };
console.log(one.walk, two.run + two.hop, go().go(), one, two);`,
  },
  {
    id: "narrower-slot",
    src: `${WIDER}const n: { a: number } = ab; n.a = 9; console.log(n, ab);`,
  },
  {
    id: "destructured",
    src: `${MAKE}const v = make({ walk: "x", run: "y" });
const { walk, run: r } = v; console.log(walk, r);
const f = ({ run }: { walk: number; run: number }): number => run; console.log(f(v));`,
  },
  {
    id: "assigned-by-a-pattern",
    src: `${MAKE}const v = make({ walk: "x", run: "y" });
let a = 0; let run = 0; const o = { q: 0 }; const xs = [0];
const same = ({ walk: a } = v); ({ run } = v); console.log(a, run, same === v);
({ walk: o.q, run: xs[0] = 5 } = v); console.log(o, xs);
({ walk: a = 7, run = 8 } = v); console.log(a, run);
const none: Record<string, number> = {}; const e = (): { walk: number; run: number } => none as { walk: number; run: number };
({ walk: a = 7, run = 8 } = e()); console.log(a, run);`,
  },
  {
    id: "missing-key",
    src: `const r: Record<string, number> = {};
const v = (): { walk: number } => r as { walk: number };
console.log(v().walk, v().walk === undefined, v().walk + 1, v());
v().walk = 3; console.log(r);`,
  },
  {
    id: "unchecked-index",
    tsconfig: UNCHECKED,
    src: `${MAKE}const v = make({ walk: "x", run: "y" });
const n: number = v.walk; console.log(n, v.run + 1, v);`,
  },
  {
    // The round without the types of own modules ends at the constant; the next
    // one has them and the form.
    id: "own-module",
    src: `/// <reference path="./m.d.ts" />
import type * as M from "@x/m";
const r: Record<string, number> = { x: 8, y: 1 };
const g = (): { x: number; y: number } => r as { x: number; y: number };
export const own: typeof M.own = { press() { return g().x; }, at: { x: 1, y: 2 } };
console.log(own.press(), own.at.x, own.at, g());`,
    files: { "m.d.ts": `declare module "@x/m" { export const own: { press(): number; readonly at: { x: number; y: number } } }` },
  },
  {
    id: "spread-of-a-wider-record",
    src: `${WIDER}const s: AB = { ...q }; console.log(s, Object.keys(s));
Object.assign(ab, q); console.log(ab);`,
  },
];

/** Copied into the layout, the wider record would list its keys as its type
 * does. */
const COPY = /share its layout, and a copy into it could list its keys in another order/;
const copied = (id: string, use: string): Row => ({ id: `wider-${id}`, refuses: /SC2002/, refusesText: COPY, src: WIDER + use });

/** What a plain `Record` does too: the stops at a missing function or array
 * (SEMANTICS.md S119 (a)) and at a discriminant that lies, undefined for a key
 * of Object.prototype, and an object of an interface listed in the interface's
 * order (S041). */
const AS_A_RECORD: Row[] = [
  {
    id: "missing-function",
    src: `const r: Record<string, () => number> = {};
const f = (): { walk: () => number } => r as { walk: () => number };
const w = f().walk; try { console.log(w()); } catch (e) { console.log((e as Error).message); }
try { f().walk(); } catch { console.log("caught"); }`,
    fence: { text: /calling a function-typed value holding undefined .*S119/, stdout: "w is not a function\n" },
  },
  {
    id: "missing-array",
    src: `const r: Record<string, number[]> = {};
const f = (): { list: number[] } => r as { list: number[] };
const v = f(); try { for (const x of v.list) console.log(x); } catch (e) { console.log((e as Error).message); }
try { for (const x of f().list) console.log(x); } catch { console.log("caught"); }`,
    fence: { text: /for\.\.\.of over an array-typed value holding undefined .*S119/, stdout: "v.list is not iterable\n" },
  },
  {
    id: "lied-discriminant",
    src: `type A = { kind: "a"; v: string }; type U = A | { kind: "b"; n: string };
const r: Record<string, string> = { kind: "b", v: "vv" };
const mk = (): A => r as A;
const f = (u: U): void => { console.log("in"); if (u.kind === "a") console.log("a", u.v); else console.log("b", u.n); };
console.log(mk().v); f(mk());`,
    fence: { text: /narrowed to one member of a union holds another member/, stdout: "vv\nin\n" },
  },
  {
    id: "inherited-key",
    src: `const r: Record<string, number> = { walk: 1 };
const f = (): { walk: number } => r as { walk: number };
const k: string = "toString"; console.log((f() as unknown as Record<string, number>)[k] === undefined);`,
    gap: { issue: "#899", stdout: "true\n" },
  },
  {
    id: "wider-through-any",
    src: `${WIDER}const x: any = q; const s: AB = x; console.log(s);`,
    gap: { issue: "S041", stdout: "{ a: 3, b: 2, c: 1 }\n" },
  },
];

const REFUSED: Row[] = [
  copied("assigned", "let s: AB = ab; s = q; console.log(s);"),
  copied("argument", "const f = (s: AB): void => console.log(s); f(q);"),
  copied("returned", "const f = (): AB => q; console.log(f());"),
  copied("default", "const f = (s: AB = q): void => console.log(s); f();"),
  copied("in-an-array", "const xs: AB[] = [q, ab]; console.log(xs);"),
  { ...copied("in-a-union", "const f = (u: AB | string): void => console.log(u); f(q);"), refuses: /SC2003/, refusesText: /union/ },
  { ...copied("array-in-a-union", "const f = (u: AB[] | string): void => console.log(u); f([q]);"), refuses: /SC2003/, refusesText: /union/ },
  { ...copied("from-a-function", "const f = (g: () => AB): void => console.log(g()); const h = (): Q => q; f(h);"), refusesText: /=> \{ a: number; b: number; c: number \}/ },
  { ...copied("into-a-function", "const f = (g: (x: Q) => void): void => g(q); f((x: AB) => console.log(x));"), refusesText: /=> void/ },
  copied("generic", "const f = <T extends AB>(t: T): AB => t; console.log(f(q));"),
  { id: "class-instance", refuses: /SC2002/, src: `${WIDER}class C { b = 2; a = 3; }\nconst s: AB = new C(); console.log(s);` },
  { id: "array-of-wider", refuses: /SC2002/, src: `${WIDER}const w = [q]; const xs: AB[] = w; console.log(xs);` },
  { id: "optional-field", refuses: /SC2002/, src: `const r: Record<string, number> = { walk: 1 };\nconst f = (): { walk?: number } => r as { walk?: number }; console.log(f().walk);` },
  { id: "two-types", refuses: /SC2002/, src: `const r: Record<string, number | string> = { n: 1, s: "a" };\nconst f = (): { n: number; s: string } => r as { n: number; s: string }; console.log(f().n);` },
  { id: "inherited-name", refuses: /SC2002/, src: `const r: Record<string, string> = {};\nconst f = (): { constructor: string } => r as unknown as { constructor: string }; console.log(f().constructor);` },
  { id: "unchecked-compound", refuses: /SC2002/, tsconfig: UNCHECKED, src: `${MAKE}const v = make({ walk: "x" }); v.walk += 4; console.log(v);` },
  { id: "rest-pattern", refuses: /SC1031/, src: `${MAKE}const { walk, ...rest } = make({ walk: "x", run: "y" }); console.log(walk, rest);` },
];

for (const lane of ["wasm", "wasm-native"] as const) {
  describe(`an index record in a slot with fixed fields (${lane})`, () => {
    test.each(BUILDS)("$id", (row) => check(row, lane), 120_000);
    test.each(AS_A_RECORD)("as a Record: $id", (row) => check(row, lane), 120_000);
    test.each(REFUSED)("refused: $id", (row) => check(row, lane), 120_000);
  });
}
