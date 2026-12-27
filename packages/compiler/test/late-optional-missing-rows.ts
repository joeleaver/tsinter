/* The rows of wasm-late-optional.test.ts where the record is missing: a slot
 * typed as a record can hold undefined (`m[id]` of a missing key, `xs[i]!`,
 * SEMANTICS.md S119). A lowering that knows
 * the field as optional from the start gives the record a key order, which no
 * code may read of a record that is not there: these programs keep whoever
 * builds one honest (GH #1066). */
import type { Row } from "./two-lane-rows.js";

const TYPES = `interface S { k: number; first: string | undefined }
interface O { k: number; first?: string }
`;
/** Meets the type with the `?` last. */
const LAST = `for (const k of [9]) { const o: O = { k }; console.log(o, Object.keys(o).join()); }`;
const SHOW = `const show = (n: S) => console.log(n, Object.keys(n).join(), JSON.stringify(n));\n`;
/** Runs `f`; says what it threw. */
const TRY = `const attempt = (f: () => unknown) => { try { console.log(f()); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); } };\n`;
const missing = (id: string, body: string, head = "", last = LAST): Row => ({ id: `missing-${id}`, src: `${head}${TYPES}${SHOW}${TRY}${body}\n${last}\nexport {};` });
/** The same, showing no keys: for a program that stays as it was. */
const QUIET = `for (const k of [9]) { const o: O = { k }; console.log(typeof o, o.k); }`;

/** The missing record is a source of keys: it has none. */
const SOURCES: Row[] = [
  missing("array", `const xs: S[] = [{ k: 1, first: undefined }];
for (const i of [0, 1]) { const old = xs[i]!; show({ ...old, k: 7 }); }`),
  missing("find", `const xs: S[] = [{ k: 1, first: undefined }];
for (const k of [1, 5]) { const old = xs.find((x) => x.k === k)!; show({ ...old, k: 7 }); }`),
  missing("map", `const m = new Map<number, S>([[1, { k: 1, first: undefined }]]);
for (const k of [1, 5]) { const old = m.get(k)!; show({ ...old, k: 7 }); }`),
  missing("assign", `const xs: S[] = [{ k: 1, first: undefined }];
for (const i of [0, 1]) { const t: S = { k: 5, first: "t" }; show(Object.assign(t, xs[i]!)); show(t); }`),
];

/** Right as they are. Known early, the field would bring asks whether `k` is a
 * missing key, and in a program that has met both a missing key and an
 * explicit undefined such an ask stops it by name (S119 (i)): so did each of
 * these while lowerings with such asks were used. `k` is the explicit undefined, the
 * copy of a record that is not there the missing key. */
const NOTED = `const ns: number[] = [1];
const xs: S[] = [{ k: ns[5]!, first: "f" }];
`;
/** Met before the rest runs: a copy of no record. */
const GAP = `${NOTED}for (const i of [7]) { const old = xs[i]!; const g: S = { ...old, first: "g" }; console.log(g.first); }\n`;
const COPY = `const f = (n: S): number => { const s: S = { ...n, first: "s" }; return s.k; };\n`;
/** As above, with an explicit undefined only where `body` says: a proof that
 * looked for one there did not find it. */
const marks = (id: string, body: string): Row => ({ id: `missing-marks-${id}`, src: `${TYPES}const ns: number[] = [1]; const xs: S[] = [{ k: 1, first: "f" }];
for (const i of [7]) { const old = xs[i]!; const g: S = { ...old, first: "g" }; console.log(g.first); }
${COPY}${body}\n${QUIET}\nexport {};` });
const MARKS: Row[] = [
  // One copy for both records, the missing one first.
  missing("marks-copy", `${NOTED}for (const i of [7, 0]) { const old = xs[i]!; const c = { ...old, first: "s" }; console.log(c.k, c.first); }`, "", QUIET),
  // ... and the missing one between two that are there: the first ask is harmless.
  missing("marks-copy-between", `${NOTED}for (const i of [0, 7, 0]) { const old = xs[i]!; const c = { ...old, first: "s" }; console.log(c.k, c.first); }`, "", QUIET),
  // A copy elsewhere, in a function, of a record that is there.
  missing("marks-copy-typed", `${GAP}${COPY}console.log(f(xs[0]!));`, "", QUIET),
  // ... where the end shows the late type's keys. (Without SHOW, whose reader
  // of an S would lose them without the known field.)
  { id: "missing-marks-copy-typed-keys", src: `${TYPES}${GAP}${COPY}console.log(f(xs[0]!));\n${LAST}\nexport {};` },
  // A copy that is made and whose keys nobody asks for in this run.
  missing("marks-copy-unasked", `${GAP}const f = (n: S, on: boolean): string => { const c: S = { ...n }; return on ? Object.keys(c).join() : "off"; }; console.log(f(xs[0]!, xs.length > 3));`, "", QUIET),
  // A write, which makes the record's key order out of the keys it has.
  missing("marks-write", `${GAP}const s = xs[0]!; s.first = undefined; s.k = 4; console.log(s.k); s.first = "x"; console.log(s.first, Object.keys(s).join());`, "", QUIET),
  // The explicit undefined comes through `new`, a call by a method's name, a
  // setter, or a dynamic call of a function that another one gave.
  marks("super-natural", `class Shape { state: S; constructor(k: number, first: string) { this.state = { k, first }; } }
class Unit extends Shape { constructor() { super(1, "unit"); } }
const sizes = new Map<string, number>([["a", 4]]); const make = (id: string): Shape => new Shape(sizes.get(id)!, id);
console.log(f(new Unit().state), f(make("a").state), f(make("zz").state));`),
  marks("super-new", `class B { r: S; constructor(k: number) { this.r = { k, first: "b" }; } }
class D extends B { constructor() { super(1); } }
console.log(f(new D().r)); console.log(f(new B(ns[5]!).r));`),
  marks("super-method", `class B { m(k: number): S { return { k, first: "b" }; } }
class D extends B { m(k: number): S { return super.m(1); } }
const bs: B[] = [new D(), new B()]; for (const b of bs) console.log(f(b.m(ns[5]!)));`),
  marks("super-setter", `class C { r: S = { k: 0, first: "c" }; set v(k: number) { this.r = { k, first: "b" }; } }
class E extends C { set v(k: number) { super.v = 1; } get v(): number { return 0; } }
const e = new E(); e.v = 3; const c = new C(); c.v = ns[5]!; console.log(f(e.r), f(c.r));`),
  marks("boxed-result", `const h = (): ((r: S) => number) => f; const d: any = h; console.log(d()({ k: undefined, first: "z" }));`),
  marks("boxed-result-missing", `const h = (): ((r: S) => number) => f; const d: any = h; console.log(d()({ first: "z" })); console.log(d()({ k: undefined, first: "z" }));`),
  marks("boxed-result-deeper", `const h = () => (): ((r: S) => number) => f; const d: any = h; console.log(d()()({ k: undefined, first: "z" }));`),
];

/** Node throws a TypeError for these, after the value has run. */
const WRITES: Row[] = [
  missing("element-write", `const xs: S[] = [{ k: 1, first: "a" }];
const value = (s: string | undefined) => { console.log("value", s); return s; };
for (const i of [0, 1]) {
  const old = xs[i]!;
  attempt(() => { old["first"] = value("v"); return 1; });
  attempt(() => { old["first"] = value(undefined); return 2; });
  attempt(() => { old["k"] = 3; return 3; });
  attempt(() => { old.first = value("w"); return 4; });
}
console.log(xs);`, "", QUIET),
  { id: "missing-keyed-write", src: `interface A { a: string | undefined; b: string | undefined }
const as: A[] = [{ a: "x", b: undefined }];
${TRY}const put = (o: A, k: string) => { o[k as keyof A] = "q"; return o; };
// @ts-ignore: a plain string key has a path of its own
const any = (o: A, k: string, v: string) => { o[k] = v; return o; };
const value = (s: string) => { console.log("value", s); return s; };
for (const i of [0, 1]) { attempt(() => put(as[i]!, "b")); attempt(() => any(as[i]!, "a", value("w"))); }
for (const b of ["z"]) { const o: { a?: string; b: string | undefined } = { b }; console.log(o); }
export {};` },
];

const DEEP = missing("deep-equal", `const xs: S[] = [{ k: 1, first: undefined }];
const old = xs[1]!, one = xs[0]!;
console.log(isDeepStrictEqual(old, one), isDeepStrictEqual(one, old), isDeepStrictEqual(old, xs[2]!));
console.log(isDeepStrictEqual(one, { k: 1, first: undefined } as S), isDeepStrictEqual([old], [one]));`, `import { isDeepStrictEqual } from "node:util";\n`);

/** The questions that ask a missing record for its keys: what they threw
 * without the `?`, or undefined's own answer. */
const QUESTIONS = missing("questions", `const xs: S[] = [{ k: 1, first: undefined }];
for (const i of [0, 1]) {
  const old = xs[i]!;
  attempt(() => "first" in old); attempt(() => Object.hasOwn(old, "first")); attempt(() => Object.keys(old).join());
  attempt(() => Object.entries(old).length); attempt(() => { let s = ""; for (const k in old) s += k; return s; });
  attempt(() => { const { k, ...r } = old; return r; }); attempt(() => structuredClone(old)); attempt(() => Object.isFrozen(old));
  console.log(old, [old], JSON.stringify({ old }));
}`);

/** What the test before a source must not hide: a missing target is an error
 * in Node whatever the source is, a missing one too. */
const TARGET = missing("assign-target", `const xs: S[] = [{ k: 1, first: undefined }];
for (const i of [0, 1]) for (const j of [0, 1]) attempt(() => { Object.assign(xs[i]!, xs[j]!); return [i, j]; });
show(xs[0]!);`);

/** `k in r` where `k` no longer holds the literal its type names. */
const OTHER_KEY = missing("other-key", `const xs: S[] = [{ k: 1, first: undefined }];
let key: "k" = "k"; const set = (s: string) => { key = s as "k"; }; set("first");
for (const i of [0, 1]) { const old = xs[i]!; try { console.log(key in old); } catch (e) { console.log(e instanceof TypeError); } }`);

/** A late field and a nested rest of a missing record, where not throwing gives
 * Node's output: the further lowering must not change it. */
const nested = (id: string, body: string): Row => missing(`nested-${id}`, `interface W { s: S; n: number }
const xs: S[] = [{ k: 1, first: "a" }]; const ws: W[] = [{ s: xs[0]!, n: 1 }, { s: xs[1]!, n: 2 }];
${body}`, "", QUIET);
/** How much a generator gives, one that throws at the call giving nothing. */
const COUNT = `function* none(): Generator<string> {}
const count = (make: () => Generator<string>): number => { let it = none(); try { it = make(); } catch {} let n = 0; for (const v of it) n += v.length; return n; };
`;
const NESTED: Row[] = [
  nested("parameter", `const name = ({ s: { ...r } }: W): string => r.first ?? "none"; for (const w of ws) { let o = "none"; try { o = name(w); } catch {} console.log(o); }`),
  nested("generator", `${COUNT}function* f({ s: { ...r } }: W): Generator<string> { if (r.first === "a") yield r.first; }
const e = function* ({ s: { ...r } }: W): Generator<string> { if (r.first === "a") yield r.first; };
class C { *#m({ s: { ...r } }: W): Generator<string> { if (r.first === "a") yield r.first; } run(w: W): Generator<string> { return this.#m(w); } }
for (const w of ws) console.log(count(() => f(w)), count(() => e(w)), count(() => new C().run(w)));`),
  nested("generator-inner", `${COUNT}function* a([{ ...r }]: S[]): Generator<string> { if (r.first === "a") yield r.first; }
function* d({ w: { s: { ...r } } = ws[1]! }: { w?: W }): Generator<string> { if (r.first === "a") yield r.first; }
console.log(count(() => a(xs)), count(() => a([xs[1]!])), count(() => d({ w: ws[0]! })), count(() => d({})));`),
  nested("generator-loop", `function* g(): Generator<W> { try { yield* ws; } finally { console.log("closed"); } }
function* p(): Generator<[number, S]> { try { for (const w of ws) yield [w.n, w.s]; } finally { console.log("closed"); } }
class C { *[Symbol.iterator](): Generator<W> { try { yield* ws; } finally { console.log("closed"); } } }
let n = 0; try { for (const { s: { ...r } } of g()) { if (r.first !== "a") break; n++; } } catch {} console.log(n);
try { for (const [i, { ...r }] of p()) { if (r.first !== "a") break; n += i; } } catch {} console.log(n);
try { for (const { s: { ...r } } of new C()) { if (r.first !== "a") break; n++; } } catch {} console.log(n);`),
];

/** A nested rest of a missing record inside a loop over a generator, or in a
 * function called there. Node leaves the loop by the error and closes the
 * generator. A throw does not close it here (S040), so a check that threw
 * would lose the `finally`: the loop goes on to its `break` or its end. */
const closes = (id: string, loop: string, head = "", second = ""): Row => ({ id: `missing-closes-${id}`, src: `interface S { k: number${second && "; z: number"} } interface W { s: S } const xs: S[] = [{ k: 1${second} }];
function* g(): Generator<W> { try { yield { s: xs[4]! }; } finally { console.log('closed'); } }
${head}const f = (): void => { try { for (const x of g()) { ${loop} } } catch { } };
f(); console.log('end');
export {};` });
const Z = ", z: 2";
const CLOSES: Row[] = [
  closes("body-rest", "const { s: { ...r } } = x; void r; break;"),
  closes("body-call", "h(x); break;", "const h = ({ s: { ...r } }: W): void => { void r; };\n"),
  closes("body-array", "const [{ s: { ...r } }] = [x]; void r; break;"),
  closes("inner-loop", "for (const y of [x]) { const { s: { ...r } } = y; void r; } break;", "", Z),
  closes("callback", "[x].forEach(({ s: { ...r } }) => { void r; }); break;", "", Z),
  closes("no-break", "const { s: { ...r } } = x; void r;", "", Z),
];

/** The two walkers of the emitter that ask for the order themselves test the
 * record for null first, and the conversion of a dynamic value asks for the
 * order of the record it has just made (RecordThere, assembler/state.ts). The
 * `?` is there from the start, so nothing but those reasons protects them. */
export const REASONS: Row[] = [
  { id: "reason-json", src: `interface O { k: number; first?: string | undefined }
const xs: O[] = [{ first: undefined, k: 1 }, { first: "a", k: 2 }]; console.log(JSON.stringify([xs[0]!, xs[5]!, xs[1]!]));
export {};` },
  { id: "reason-box", src: `interface O { k: number; first?: string | undefined }
const xs: O[] = [{ first: undefined, k: 1 }]; const get: any = (i: number): O => xs[i]!;
for (const i of [0, 5]) { const a = get(i); console.log(a); }
export {};` },
  { id: "reason-checked", src: `interface I { k: number; [x: string]: number }
function load(t: string): I { return JSON.parse(t) as I; }
for (const t of ['{"b":1,"k":2,"a":3}', '{"k":4}']) { const o = load(t); console.log(o, Object.keys(o).join()); o.k = 9; console.log(JSON.stringify(o)); }
export {};` },
];

export const MISSING: Row[] = [...SOURCES, ...MARKS, ...WRITES, { ...DEEP, nodeTypes: true }, ...NESTED, ...CLOSES, ...REASONS];
/** What throws in Node throws here too. */
export const MISSING_STAYS: (Row & { stdout: string })[] = [
  { ...TARGET, stdout: [
    "[ 0, 0 ]",
    "[ 0, 1 ]",
    "true Cannot convert undefined or null to object",
    "true Cannot convert undefined or null to object",
    "{ k: 1, first: undefined } k {\"k\":1}",
    "{ k: 9, first: undefined } k",
  ].join("\n") + "\n" },
  { ...QUESTIONS, stdout: [
    "false",
    "false",
    "k",
    "1",
    "k",
    "{ first: undefined }",
    "{ k: 1 }",
    "false",
    "{ k: 1, first: undefined } [ { k: 1, first: undefined } ] {\"old\":{\"k\":1}}",
    "true Cannot use 'in' operator to search for 'first' in undefined",
    "true Cannot convert undefined or null to object",
    "true Cannot convert undefined or null to object",
    "true Cannot convert undefined or null to object",
    "",
    "true Cannot destructure property 'k' of 'old' as it is undefined.",
    "undefined",
    "true",
    "undefined [ undefined ] {}",
    "{ k: 9, first: undefined } k",
  ].join("\n") + "\n" },
  { ...OTHER_KEY, stdout: [
    "false",
    "true",
    "{ k: 9, first: undefined } k",
  ].join("\n") + "\n" },
];
