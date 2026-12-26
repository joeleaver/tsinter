/* The rows of wasm-late-optional.test.ts where the record is missing: a slot
 * typed as a record can hold undefined (`m[id]` of a missing key, `xs[i]!`,
 * SEMANTICS.md S119). Known as optional from the start, the field gives the
 * record a key order, which no code may read of a record that is not there. */
import type { Row } from "./two-lane-rows.js";

const TYPES = `interface S { k: number; first: string | undefined }
interface O { k: number; first?: string }
`;
/** Meets the type with the `?` last. */
const LAST = `for (const k of [9]) { const o: O = { k }; console.log(o, Object.keys(o).join()); }`;
const SHOW = `const show = (n: S) => console.log(n, Object.keys(n).join(), JSON.stringify(n));\n`;
/** Runs `f`; says what it threw. */
const TRY = `const attempt = (f: () => unknown) => { try { console.log(f()); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); } };\n`;
const missing = (id: string, body: string, head = ""): Row => ({ id: `missing-${id}`, src: `${head}${TYPES}${SHOW}${TRY}${body}\n${LAST}\nexport {};` });

/** The missing record is a source of keys: it has none. */
const SOURCES: Row[] = [
  missing("dict", `const m: Record<string, S> = {};
const put = (id: string, k: number) => { const old = m[id]!; m[id] = { ...old, k }; };
put("a", 1); show(m["a"]!); m["a"]!.first = undefined; put("a", 2); show(m["a"]!);`),
  missing("array", `const xs: S[] = [{ k: 1, first: undefined }];
for (const i of [0, 1]) { const old = xs[i]!; show({ ...old, k: 7 }); }`),
  missing("find", `const xs: S[] = [{ k: 1, first: undefined }];
for (const k of [1, 5]) { const old = xs.find((x) => x.k === k)!; show({ ...old, k: 7 }); }`),
  missing("map", `const m = new Map<number, S>([[1, { k: 1, first: undefined }]]);
for (const k of [1, 5]) { const old = m.get(k)!; show({ ...old, k: 7 }); }`),
  missing("class-store", `class Store {
  private items: Record<string, S> = {};
  set(id: string, k: number): S { const old = this.items[id]!; const n: S = { ...old, k }; this.items[id] = n; return n; }
}
const s = new Store(); show(s.set("a", 1)); show(s.set("a", 2));`),
  missing("assign", `const xs: S[] = [{ k: 1, first: undefined }];
for (const i of [0, 1]) { const t: S = { k: 5, first: "t" }; show(Object.assign(t, xs[i]!)); show(t); }`),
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
console.log(xs);`),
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
const QUESTIONS: Row[] = [
  missing("questions", `const xs: S[] = [{ k: 1, first: undefined }];
for (const i of [0, 1]) {
  const old = xs[i]!;
  attempt(() => "first" in old); attempt(() => Object.hasOwn(old, "first")); attempt(() => Object.keys(old).join());
  attempt(() => Object.entries(old).length); attempt(() => { let s = ""; for (const k in old) s += k; return s; });
  attempt(() => { const { k, ...r } = old; return r; }); attempt(() => structuredClone(old)); attempt(() => Object.isFrozen(old));
  console.log(old, [old], JSON.stringify({ old }));
}`),
];

/** What the test before a source must not hide: a missing target is an error
 * in Node whatever the source is, a missing one too. */
const TARGETS: Row[] = [
  missing("assign-target", `const xs: S[] = [{ k: 1, first: undefined }];
for (const i of [0, 1]) for (const j of [0, 1]) attempt(() => { Object.assign(xs[i]!, xs[j]!); return [i, j]; });
show(xs[0]!);`),
];

/** `k in r` where `k` no longer holds the literal its type names. */
const OTHER_KEY = missing("other-key", `const xs: S[] = [{ k: 1, first: undefined }];
let key: "k" = "k"; const set = (s: string) => { key = s as "k"; }; set("first");
for (const i of [0, 1]) { const old = xs[i]!; try { console.log(key in old); } catch (e) { console.log(e instanceof TypeError); } }`);

export const MISSING: Row[] = [...SOURCES, ...TARGETS, ...WRITES, { ...DEEP, nodeTypes: true }, ...QUESTIONS, OTHER_KEY];
