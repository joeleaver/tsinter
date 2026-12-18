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

const ROWS: Row[] = ([
  dynRow("dyn-for-of", (s) => `t(() => { for (const z of ${s}) return z; return 0; });`),
  dynRow("dyn-declaration", (s) => `t(() => { const { a } = ${s}; return a; });`, DECL_SOURCES),
  dynRow("dyn-assignment", (s) => `t(() => { let a: any; ({ a } = ${s}); return a; });`),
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

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`V8's spelling of a not-iterable or destructured source (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
