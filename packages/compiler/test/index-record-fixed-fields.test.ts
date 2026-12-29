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
    id: "looked-up-by-json",
    src: `const r: Record<string, () => string> = { toJSON: () => "J", x: () => "x" };
const v = ((): { toJSON: () => string } => r as { toJSON: () => string })();
const x: unknown = { v, l: [v] }; console.log(v.toJSON(), JSON.stringify(x), JSON.stringify(v as unknown));`,
  },
  {
    id: "the-fields-of-an-iterator-result",
    src: `interface Step { done: boolean; value: boolean }
const r: Record<string, boolean> = {}; r["value"] = true; r["done"] = false;
const s = ((): Step => r as { done: boolean; value: boolean })();
function* g(): Generator<boolean, boolean, unknown> { yield true; return false; }
const it = g(); console.log(it.next(), it.return(true), it.next(), s, s.done); for (const x of g()) console.log(x);`,
  },
  {
    id: "the-fields-of-a-library-type",
    src: `const r: Record<string, string> = { status: "s", value: "v" };
const v = ((): { status: string; value: string } => r as { status: string; value: string })();
interface P extends PromiseFulfilledResult<string> {}
const p = ((): P => r as unknown as P)(); console.log(p.value, p);
const main = async (): Promise<void> => { const all = await Promise.allSettled([Promise.resolve("a")]); console.log(all, v); };
void main();`,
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
 * (SEMANTICS.md S119 (a)), undefined for a key of Object.prototype, and an
 * object of an interface listed in the interface's order (S041). Not the stop
 * at a discriminant that lies: a member built from a plain `Record`'s fields
 * (`{ kind: r.kind as "a", v: r.v! }`) prints `b vv` there, where Node prints
 * `b undefined`. */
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
    gap: { issue: "#1202", stdout: "true\n" },
  },
  {
    id: "wider-through-any",
    src: `${WIDER}const x: any = q; const s: AB = x; console.log(s);`,
    gap: { issue: "S041", stdout: "{ a: 3, b: 2, c: 1 }\n" },
  },
];

const unchecked = (id: string, use: string): Row => ({
  id: `unchecked-${id}`,
  refuses: /SC1090/,
  refusesText: /under noUncheckedIndexedAccess/,
  tsconfig: UNCHECKED,
  src: `${MAKE}const v = make({ walk: "x" }); ${use} console.log(v);`,
});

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
  { id: "thenable", refuses: /SC2002/, src: `type F = (ok: (n: number) => void) => void; const r: Record<string, F> = { then: (ok) => ok(4) };
const v = ((): { then: F } => r as { then: F })(); const f = async (): Promise<unknown> => v; f().then((x) => console.log(x));` },
  unchecked("compound", "v.walk += 4;"),
  unchecked("increment", "v.walk++;"),
  { id: "rest-pattern", refuses: /SC1031/, src: `${MAKE}const { walk, ...rest } = make({ walk: "x", run: "y" }); console.log(walk, rest);` },
];

/** A JavaScript file whose records have the layout's fields, and that never
 * sees the cast value. What the layout refuses would be a stop at run time in
 * it, so the program is refused as if there were no layout; without the cast
 * the same file answers as Node. */
const JS_CONFIG = JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, allowJs: true, allowImportingTsExtensions: true, noEmit: true } });
const CAST = `const r: Record<string, number> = { w: 1, h: 2 };
const v = ((): { w: number; h: number } => r as { w: number; h: number })(); console.log(v.w);
`;
const JS_LIBS: [id: string, files: Record<string, string>, dynamic?: true][] = [
  ["jsdoc-parameter", { "lib.js": `/** @param {{w: number, h: number}} s */
const of = (s) => s.w * s.h;
export const go = () => { const box = { w: 2, h: 3, d: 4 }; return of(box); };` }],
  ["jsdoc-array", { "lib.js": `/** @param {{w: number, h: number}[]} xs */
const sum = (xs) => { let t = 0; for (const x of xs) t += x.w * x.h; return t; };
export const go = () => { const boxes = [{ w: 2, h: 3, d: 4 }]; return sum(boxes); };` }],
  ["rest-and-in", { "lib.js": `/** @param {{w: number, h: number}} x */
const take = (x) => { const { w, ...rest } = x; return [w, rest, "w" in x]; };
export const go = () => take({ w: 1, h: 2 });` }],
  ["class", { "lib.js": `class P { constructor() { this.w = 1; this.h = 2; } }
/** @param {{w: number, h: number}} x @returns {number} */
const f = (x) => x.w + x.h;
export const go = () => f(new P());` }],
  ["untyped-spread", { "lib.js": `const area = ({ w, h }) => w * h;
export const go = () => { const b = { w: 2, h: 3 }; const c = { ...b, d: 1 }; return area(b) + area(c); };` }],
  ["never-called", { "lib.js": `/** @param {{w: number, h: number}} s */
const of = (s) => s.w * s.h;
export const never = () => { const box = { w: 2, h: 3, d: 4 }; return of(box); };
export const go = () => 6;` }],
  ["through-javascript", { "lib.js": `export { go } from "./deep.js";`, "deep.js": `/** @param {{w: number, h: number}} s */
const of = (s) => s.w * s.h;
export const go = () => { const box = { w: 2, h: 3, d: 4 }; return of(box); };` }],
  ["dynamic", { "lib.js": `/** @param {{w: number, h: number}} s */
const of = (s) => s.w * s.h;
export const go = () => { const box = { w: 2, h: 3, d: 4 }; return of(box); };` }, true],
];
const jsRow = ([id, files, dynamic]: (typeof JS_LIBS)[number], cast: boolean): Row => ({
  id: `js-${id}${cast ? "" : "-alone"}`,
  src: `import { go } from "./lib.js";\n${cast ? CAST : ""}console.log(go());`,
  tsconfig: JS_CONFIG,
  files: { "package.json": '{"type":"module"}', ...files },
  ...(dynamic ? { dynamic } : {}),
  ...(cast ? { refuses: /SC2002/ } : {}),
});

/** `x.a += 1` on a plain Record under noUncheckedIndexedAccess, with no cast in
 * the program: what the layout refuses by name there ("unchecked-compound") is
 * no business of a Record, least of all in a JavaScript file, where it would be
 * a stop in a program the compiler refuses. */
const plainCompound = (id: string, of: string, value: string, step: string, rest: Partial<Row>): Row => ({
  id: `plain-record-${id}`,
  src: `import { f } from "./lib.js"; const v: Record<string, ${of}> = { a: ${value} }; console.log("before"); f(v); console.log(v);`,
  tsconfig: JSON.stringify({ compilerOptions: { ...JSON.parse(JS_CONFIG).compilerOptions, noUncheckedIndexedAccess: true } }),
  files: { "package.json": '{"type":"module"}', "lib.js": `/** @param {Record<string, ${of}>} x */\nexport const f = (x) => { ${step} };` },
  ...rest,
});
const PLAIN_COMPOUND: Row[] = [
  plainCompound("number", "number", "1", "x.a += 1;", { refuses: /SC9001/, refusesText: /expected f64, got union/ }),
  plainCompound("increment", "number", "1", "x.a++;", { refuses: /SC9001/, refusesText: /expected f64, got union/ }),
  plainCompound("bigint", "bigint", "5n", "x.a += 1n;", { fence: { text: /union types must match exactly/, stdout: "before\n" } }),
];

/** A list spread into another one's push(), the elements converted
 * (wasm-push-spread-convert.test.ts), beside a shape with the layout. */
const PUSHED: Row[] = [
  {
    id: "both-forms-in-a-program",
    src: `${WIDER}interface Wall { kind: string; at: number[]; along: number[] }
interface Piece { kind: string; at: number[] }
const walls: Wall[] = [{ kind: "a", at: [1], along: [3] }]; const ps: Piece[] = [];
ps.push(...walls); console.log(ps.length, ps[0]!.kind, ab.a, ab);`,
  },
  {
    id: "elements-with-a-field-of-the-layout",
    src: `${WIDER}interface Wide { on: AB; tag: string }
const ws: Wide[] = [{ on: ab, tag: "x" }]; const ss: { on: AB }[] = [];
ss.push(...ws); ss[0]!.on.a = 9; console.log(ss.length, ab);`,
  },
  {
    id: "a-cast-list",
    src: `${WIDER}const r: Record<string, number> = { b: 1, a: 2 }; const rs = [r, r];
const out: AB[] = [ab]; out.push(...(rs as { a: number; b: number }[]));
out[1]!.a = 9; console.log(out, r, (out[2] as unknown) === r);`,
  },
  // Such a push alone does not give the shape the layout.
  { id: "only-a-cast-list", refuses: /SC1090/, refusesText: /push/, src: `const r: Record<string, number> = { b: 1, a: 2 }; const rs = [r, r];
const out: { a: number; b: number }[] = []; out.push(...(rs as { a: number; b: number }[])); console.log(out);` },
  { ...copied("list-pushed-by-a-spread", "const qs: Q[] = [q]; const out: AB[] = [ab]; out.push(...qs); console.log(out);"), refuses: /SC1090/, refusesText: /push/ },
  { id: "pushed-into-a-narrower-list", refuses: /SC1090/, refusesText: /push/, src: `${WIDER}const l = [ab]; const out: { a: number }[] = []; out.push(...l); console.log(out[0]!.a);` },
];

/** The layout lets a program read a key the record does not have. What a missing
 * Map, Set, bigint, Error, RegExp or array does then is GH #1199. */
const missing = (id: string, of: string, use: string): Row => ({
  id,
  src: `type T = { y: ${of} }; const r: Record<string, ${of}> = {}; const v = ((): T => r as T)();
try { ${use} } catch (e) { console.log((e as Error).message); }`,
});
const A_MAP = `type T = { x: Map<string, number>; y: Map<string, number> }; const r: Record<string, Map<string, number>> = { x: new Map([["k", 1]]) };\n`;
const MISSING: Row[] = [
  {
    id: "map-var",
    src: `${A_MAP}const v = ((): T => r as T)(); console.log(v.x.get("k"), v.y === undefined);
try { console.log(v.y.get("k")); } catch (e) { console.log((e as Error).message); }`,
  },
  { id: "map-get", src: `${A_MAP}const f = (): T => r as T; try { console.log(f().y.get("k")); } catch (e) { console.log((e as Error).message); }` },
  { id: "map-iter", src: `${A_MAP}const f = (): T => r as T; try { for (const [k] of f().y) console.log(k); } catch (e) { console.log((e as Error).message); }` },
  missing("map-size", "Map<string, number>", "console.log(v.y.size);"),
  missing("set", "Set<number>", "console.log(v.y.has(1));"),
  missing("big-plus", "bigint", "console.log(v.y + 1n);"),
  missing("big-inc", "bigint", "v.y += 1n; console.log(v);"),
  missing("big-print", "bigint", "console.log(v.y);"),
  missing("big-eq", "bigint", "console.log(v.y === 1n);"),
  missing("err-msg", "Error", "console.log(v.y.message);"),
  missing("err-name", "Error", "console.log(v.y.name);"),
  missing("err-print", "Error", "console.log(v.y);"),
  missing("re-src", "RegExp", "console.log(v.y.source);"),
  missing("re-replace", "RegExp", `console.log("a".replace(v.y, "b"));`),
  missing("arr-len", "number[]", "v.y.length = 0;"),
  missing("arr-sort", "number[]", "console.log(v.y.sort());"),
];

for (const lane of ["wasm", "wasm-native"] as const) {
  describe(`an index record in a slot with fixed fields (${lane})`, () => {
    test.each(BUILDS)("$id", (row) => check(row, lane), 120_000);
    test.each(AS_A_RECORD)("as a Record: $id", (row) => check(row, lane), 120_000);
    test.each(REFUSED)("refused: $id", (row) => check(row, lane), 120_000);
    test.each(PUSHED)("with a spread push: $id", (row) => check(row, lane), 120_000);
    test.each(JS_LIBS.flatMap((lib) => [jsRow(lib, true), jsRow(lib, false)]))("with JavaScript: $id", (row) => check(row, lane), 120_000);
    test.each(MISSING)("a missing value: $id", (row) => check(row, lane), 120_000);
    test.each(PLAIN_COMPOUND)("without the layout: $id", (row) => check(row, lane), 120_000);
  });
}
