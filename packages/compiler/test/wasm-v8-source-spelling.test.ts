/* GH #734: the source V8 names in "<src> is not iterable" (a for...of head)
 * and "Cannot destructure property 'a' of '<src>' as it is undefined." (an
 * object pattern's source), as its CallPrinter prints it
 * (calls/v8-spelling.ts, v8SourceSpelling / v8ForOfMessage), on every path
 * that throws them: a dynamic value, a typed slot holding undefined, and a
 * value an array predicate narrowed. Each row equals Node on both WasmGC
 * lanes.
 *
 *   dyn-*      over `any`: for...of heads, declarations and assignments,
 *              over one list of source shapes;
 *   typed-*    over typed arrays, records and tuples whose slot holds
 *              undefined;
 *   narrowed-* over values `Array.isArray` narrowed (the issue's two
 *              programs among them). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `const t = (f: () => unknown): void => { try { console.log(f()); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); } };
`;

/** Source shapes over `o: any`, each spelled as V8 prints it. */
const DYN_SOURCES = [
  "o.q", "o.w.q", "o.w['q']", "o.w[`q`]", "o.w[i]", "o.q!", "(o.q as any)", "o.u[0]", "(o.u)[0]", "o[9]", "o[0x10]", "o[1_0]",
  "o[1.50]", "o[-1]", "o[i + 1]", "o[i++]", "o[o.k2]", "o[f()]", "g()[0]", "h(1)(2)", "o.f()", "(o?.f)()",
  "o?.q", "(o?.q)", "o?.[0]", "o.u[0]?.q", "o.w.q?.r.s", "o[o?.k2]", "o?.f()",
  "(c ? o : o).q", "(c ? o.q : o.q)", "o[c ? 1 : 2]", "o.x || o.q", "o.n ?? o.q", "o.x && o.q", "(i++, o.q)", "([1] as any)[5]",
  "([1, 2] as any)[5]", "new F().q", "o[[1][0]]",
];

const DYN_PRE = `const o: any = { q: undefined, x: 1, n: null, u: [], w: {}, f: () => undefined, k2: 'zz' };
let i: any = 3; const c: any = true; const f: any = () => undefined; const h: any = () => () => undefined; const g: any = () => []; const F: any = function () {};
`;

const dynRow = (id: string, use: (s: string) => string, sources = DYN_SOURCES): Row => ({
  id,
  src: DYN_PRE + sources.map((s) => `console.log(${JSON.stringify(s)}); ${use(s)}`).join("\n"),
});

/** A declaration pattern over a method call's result on `any` still
 * refuses (SC2011, before and after #734), so those rows leave it out. */
const DECL_SOURCES = DYN_SOURCES.filter((s) => s !== "o.f()");

/** V8's parser folds literals before CallPrinter prints them (review
 * of #787, B1): arithmetic, bitwise and unary `+ - ~ !` on literals and
 * string concatenation, never comparisons; a run of one operator prints as
 * one n-ary operation. */
const FOLD_SOURCES = [
  "o.u[1 + 2]", "o.u[+1]", "o.u[~1]", "o.u[-(1)]", "o.u[- -1]", "o.u[!true as any]", "o.u[!0 as any]",
  "o.u[2 ** 3 * 1.5]", "o.u[7 / 2]", "o.u[7 % 4]", "o.u[1 / 0]", "o.u[-8 >>> 1]", "o.u[1 << 3 | 1]", "o.u[0.1 + 0.2]", "o.u[(1 + 2) * 3]",
  "o.u['a' + 'b']", "o.u['' + 'a']", "o.u['a' + 'b' + 'c']", "o.u['a' + ('b' + 'c')]", "o.u['a' + 1]", "o.u[1 + 2 + i]",
  "o.u[i + 1 + 2]", "o.u[(i + 1) + 2]", "o.u[i * 2 + 1]", "o.u[i - 1 + 2]", "o.u[(i !== 1) as any]",
  "o.u[(1 < 2) as any]", "o.u[i || 1 || 2]", "o.u[!(1 < 2) as any]", "o.u[(i ** 2 ** 3)]",
];

/** A string key prints its cooked value; a string operand prints quoted,
 * its characters as they are (B2). */
const ESCAPE_SOURCES = [
  String.raw`o.u["a\"b"]`, String.raw`o.u["a\nb"]`, String.raw`o.u["\u00e9"]`, String.raw`o.u["a\\b"]`, String.raw`o.u['it\'s']`,
  "o.u[\"é\"]", String.raw`o.u["\x41"]`, String.raw`o.u["a\"b" + i]`, "o.u[\"é\" + i]", String.raw`o.u["a\tb" + "c"]`,
];

/** Sources the printer once left unrendered (B4): an assignment prints as
 * its target, an object literal as one "(intermediate value)" per
 * property, a function or a spread as CallPrinter visits it. */
const ASSIGN_SOURCES = [
  "(x = o.q)", "(o.u[0] = o.q)", "o.u[x = 1]", "{ q: o.q }.q", "{ q: o.q, r: 1 }.q", "[o.q][0]",
  "o.u[[...o.u] as any]", "o.u[`a${i}`]",
];

const MORE_PRE = "let x: any;\n";

const ROWS: Row[] = ([
  dynRow("dyn-for-of", (s) => `t(() => { for (const z of ${s}) return z; return 0; });`),
  dynRow("dyn-declaration", (s) => `t(() => { const { a } = ${s}; return a; });`, DECL_SOURCES),
  dynRow("dyn-assignment", (s) => `t(() => { let a: any; ({ a } = ${s}); return a; });`),
  ...([["fold", FOLD_SOURCES], ["escape", ESCAPE_SOURCES], ["assign", ASSIGN_SOURCES]] as const).flatMap(([name, list]) => [
    dynRow(`dyn-for-of-${name}`, (s) => `t(() => { for (const z of ${s}) return z; return 0; });`, [...list]),
    dynRow(`dyn-declaration-${name}`, (s) => `t(() => { const { a } = ${s}; return a; });`, [...list]),
    dynRow(`dyn-assignment-${name}`, (s) => `t(() => { let a: any; ({ a } = ${s}); return a; });`, [...list]),
  ].map((r) => ({ ...r, src: MORE_PRE + r.src }))),
  {
    // The review's two programs (#787): an optional chain ending in a call
    // and a key holding a lone surrogate, over values that iterate.
    id: "dyn-for-of-review-787",
    src: String.raw`const o: any = { f() { return { g() { return [1, 2]; } }; } };
for (const z of o?.f().g()) console.log(z);
const d: any = { "\uD800": [3] };
for (const z of d["\uD800"]) console.log(z);`,
  },
  {
    // A head the printer does not render (the lone surrogate) stops by name
    // where its value is not iterable, rather than say the value's kind
    // (S017).
    id: "dyn-for-of-unspelled",
    src: String.raw`const o: any = { u: [] }; console.log(1); t(() => { for (const z of o.u["\uD800"]) return z; return 0; });`,
    fence: { text: /for\.\.\.of over a dynamic value that is not iterable.*S017.*\[SC1090 at .*main\.ts:2\]/, stdout: "1\n" },
  },
  {
    // A call ending an optional chain names its callee link by link, a
    // call inside it as `(...)` (review of #787).
    id: "dyn-for-of-optional-calls",
    src: `const mk = (v: any): any => ({ f() { return { g() { return v; }, z: () => () => v }; } });
const k = (): string => "g";
for (const z of mk([1, 2])?.f().g()) console.log(z);
for (const v of [5, undefined, null, {}]) {
  const o = mk(v); const n: any = v === null ? null : undefined;
  t(() => { for (const z of o?.f().g()) return z; return 0; });
  t(() => { for (const z of o?.f()[k()]()) return z; return 0; });
  t(() => { for (const z of o?.f().z()()) return z; return 0; });
  t(() => { for (const z of o?.["f"]().g()) return z; return 0; });
  t(() => { for (const z of n?.f().g()) return z; return 0; });
}`,
  },
  {
    // ... and an object pattern over one stops by name on a nullish value.
    id: "dyn-declaration-unspelled",
    src: String.raw`const o: any = { u: [] }; console.log(1); t(() => { const { a } = o.u["\uD800"]; return a; });`,
    fence: { text: /S017/, stdout: "1\n" },
  },
  {
    // B1, B4 on typed slots; B3: a head V8 describes says which nullish.
    id: "typed-review-787",
    src: `type C = { a: number };
type O = { xs?: number[] | string[] | null };
const cs: C[] = []; const zs: number[][] = []; let x: C | undefined;
const on: O = { xs: null }; const ou: O = {};
t(() => { const { a } = cs[0 + 1]!; return a; });
t(() => { for (const z of zs[1 + 2]!) return z; return 0; });
t(() => { const { a } = (x = cs[0])!; return a; });
t(() => { let a = 0; ({ a } = (x = cs[0])!); return a; });
t(() => { for (const v of on?.xs!) return v; return 0; });
t(() => { for (const v of ou?.xs!) return v; return 0; });
t(() => { for (const v of on.xs!) return v; return 0; });`,
  },
  {
    id: "typed-slots",
    src: `type C = { a: number };
type R = { list?: number[]; c?: C; inner?: { list?: number[]; c?: C } };
const xs: number[][] = [[1]]; const cs: C[] = []; const r: R = {}; const rr = undefined as R | undefined; const i = 3;
t(() => { for (const z of xs[5]) return z; return 0; });
t(() => { for (const z of xs[i]) return z; return 0; });
t(() => { for (const z of xs[i + 1]) return z; return 0; });
t(() => { for (const z of xs[0x10]) return z; return 0; });
t(() => { for (const z of r.list!) return z; return 0; });
t(() => { for (const z of (r.list as number[])) return z; return 0; });
t(() => { for (const z of rr?.list!) return z; return 0; });
t(() => { const { a } = cs[5]; return a; });
t(() => { const { a } = cs[i + 1]; return a; });
t(() => { const { a } = cs?.[0]; return a; });
t(() => { const { a } = r.c!; return a; });
t(() => { const { a } = rr?.c!; return a; });
t(() => { const {} = cs[0x10]; return 1; });
t(() => { let a = 0; ({ a } = cs[5]); return a; });
t(() => { let a = 0; ({ a } = cs?.[5]!); return a; });`,
  },
  {
    id: "narrowed-734",
    src: `type C = { a: number };
const i = 3;
const go = (p: readonly C[] | string, q: readonly [number[], number[]] | number): void => {
  if (!Array.isArray(p)) return;
  t(() => { const { a } = p?.[0]; return a; });
  t(() => { const { a } = p[0]; return a; });
  t(() => { const { a } = p[i + 1]; return a; });
  t(() => { let a = 0; ({ a } = p?.[0]!); return a; });
  if (!Array.isArray(q)) return;
  t(() => { for (const z of q[9]) return z; return 0; });
  t(() => { for (const z of q[i]) return z; return 0; });
  t(() => { for (const z of q?.[9]) return z; return 0; });
  t(() => { for (const z of q[i + 6]) return z; return 0; });
};
go([], [[1], [2]]);
const nullable = (p: readonly C[] | null, q: readonly [number[], number[]] | null): void => {
  if (Array.isArray(p)) t(() => { const { a } = p?.[0]; return a; });
  if (Array.isArray(q)) t(() => { for (const z of q[9]) return z; return 0; });
};
nullable([], [[1], [2]]);`,
  },
] satisfies Row[]).map((r) => ({ ...r, src: PRE + r.src }));

// A JavaScript file alike: the loop runs, the stop waits for a value that
// is not iterable.
ROWS.push({
  id: "dyn-for-of-unspelled-js",
  entry: "main.js",
  src: String.raw`const d = JSON.parse('{"b":5}'); d["\uD800"] = [3];
for (const z of d["\uD800"]) console.log(z);
console.log(1);
try { for (const z of d["\uDC00"]) console.log(z); } catch (e) { console.log(e.message); }`,
  fence: { text: /for\.\.\.of over a dynamic value that is not iterable.*S017.*\[SC1090 at .*main\.js:4\]/, stdout: "3\n1\n" },
});

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`V8's spelling of a not-iterable or destructured source (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
