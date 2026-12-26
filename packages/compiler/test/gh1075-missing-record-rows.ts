/* The programs of wasm-gh1075-missing-record.test.ts. */

export interface MissingRow {
  id: string;
  src: string;
  /** Fails when the guard is taken out. */
  guarded: boolean;
  /** Stops by name where null enters the slot, after printing this much. */
  stops?: string;
}

const S = `interface S { k: number; first: string | undefined }
`;
/** A second type with S's fields, `first` optional: the two share a shape,
 * so each of its records keeps its own key order. */
const O = `interface O { k: number; first?: string }
for (const k of [1]) { const q: O = { k }; console.log("o", q.k); }
`;

const STATES = {
  undefined: "const xs: S[] = [];",
  null: "const xs: S[] = [null as unknown as S];",
  present: 'const xs: S[] = [{ k: 3, first: "a" }];',
};

const USES = {
  spread: 'const n: S = { ...old, k: 7 }; console.log(n.k, n.first ?? "none");',
  rest: 'const { k, ...r } = old; console.log(k, r.first ?? "none");',
  assign: 'const t: S = { k: 1, first: "t" }; const r = Object.assign(t, old); console.log(r.k, r.first, r === t);',
  keys: 'console.log(Object.keys(old).join(","));',
  print: "console.log(old);",
  json: "console.log(JSON.stringify(old));",
};

const program = (state: keyof typeof STATES, use: keyof typeof USES, optional: "first" | "last"): string => {
  const body = `${STATES[state]}
const old = xs[0]!;
try { ${USES[use]} } catch (e) { console.log("threw", e instanceof TypeError); }
`;
  return `${optional === "first" ? O + S + body : S + body + O}export {};`;
};

const MATRIX: MissingRow[] = (["first", "last"] as const).flatMap((optional) =>
  (Object.keys(USES) as (keyof typeof USES)[]).flatMap((use) =>
    (Object.keys(STATES) as (keyof typeof STATES)[]).map((state) => ({
      id: `${use}-${state}-${optional} the '?' type ${optional}, the record ${state}`,
      src: program(state, use, optional),
      guarded: optional === "first" && state === "undefined" && (use === "spread" || use === "assign"),
      ...(state === "null" ? { stops: optional === "first" ? "o 1\n" : "" } : {}),
    }))));

const guarded = (id: string, src: string): MissingRow => ({ id, src: `${src}\nexport {};`, guarded: true });
const SHOW = 'console.log(Object.keys(n).join(","), JSON.stringify(n));';

/** The other places that read a source's keys, and other ways to a missing
 * record. */
const FORMS: MissingRow[] = [
  guarded("keys-of-result a missing source adds no key to the result", `${O}${S}const xs: S[] = [];
const old = xs[0]!; const n: S = { ...old, k: 7 }; ${SHOW}`),
  guarded("dict a Record's missing entry", `${O}${S}const m: Record<string, S> = {};
const put = (id: string, k: number) => { const old = m[id]!; m[id] = { ...old, k }; };
put("a", 1); put("a", 2); console.log(m["a"]!.k, m["a"]!.first ?? "none");`),
  guarded("find Array.find of nothing", `${O}${S}const xs: S[] = [{ k: 1, first: "a" }];
const old = xs.find((x) => x.k === 5)!; const n: S = { ...old, k: 7 }; ${SHOW}`),
  guarded("map a Map's missing entry", `${O}${S}const m = new Map<number, S>();
const old = m.get(4)!; const n: S = { ...old, k: 7 }; ${SHOW}`),
  { guarded: false, id: "class a class that updates its store", src: `${O}${S}class Store {
  items: Record<string, S> = {};
  set(id: string, part: number) { const old = this.items[id]!; const n: S = { ...old, k: part }; this.items[id] = n; return n; }
}
const s = new Store(); console.log(s.set("a", 1).k, JSON.stringify(s.set("a", 2)));
export {};` },
  guarded("two-sources the second of two sources is missing", `${O}${S}const xs: S[] = [{ k: 1, first: "a" }];
const a = xs[0]!, b = xs[1]!; const n: S = { ...a, ...b }; ${SHOW}`),
  guarded("unordered-source the source's type has no '?', the result's has", `interface P { k: number }
interface O { k: number; first?: string }
const xs: P[] = [];
const a: O = { k: 1, first: "f" }, b = xs[0]!; const n: O = { ...a, ...b }; ${SHOW}`),
  guarded("width a missing record passed where a narrower type is wanted", `interface W { k: number; first?: string; extra: number }
interface O { k: number; first?: string }
const see = (o: O) => (o === undefined ? "missing" : o.k);
const ws: W[] = [{ k: 1, extra: 2 }];
console.log(ws[0]!.extra, see(ws[0]!)); console.log(see(ws[1]!));`),
  guarded("into-index spread into an index-signature record", `interface Q { a?: string; b?: string }
const qs: Q[] = [{ b: "1" }];
const mk = (i: number): Record<string, string | undefined> => { const q = qs[i]!; return { ...q, z: "1" }; };
console.log(JSON.stringify(mk(0)), JSON.stringify(mk(1)));`),
  guarded("assign-into-index Object.assign into an index-signature record", `interface Q { a?: string; b?: string }
const qs: Q[] = [{ b: "1" }];
const t: Record<string, string | undefined> = { y: "0" };
Object.assign(t, qs[0]!); console.log(JSON.stringify(t));
Object.assign(t, qs[1]!); console.log(JSON.stringify(t));`),
  guarded("from-index an index-signature source spread into declared fields", `interface D { a?: string; b?: string }
const ds: Record<string, string | undefined>[] = [{ b: "1" }];
const mk = (i: number): D => { const d = ds[i]!; return { ...d }; };
console.log(JSON.stringify(mk(0)), JSON.stringify(mk(1)));`),
  guarded("earlier-entry an earlier entry stays where an added key may be about (GH #307)", `class B { n = 1; s = "bs"; }
class D extends B { d: number | undefined = undefined; }
type R = { s: string; d?: number | undefined };
const f = (b: B): R => { const { n, ...r } = b; return r; };
const rs: R[] = [f(new B()), f(new D())], four: R = { s: "f", d: 4 };
for (const i of [0, 1, 2]) { const old = rs[i]!; const n: R = { ...four, ...old, s: "z" }; console.log(n.d, Object.keys(n).join(",")); }`),
];

const TARGETS = `const ts: Record<string, number>[] = [{ z: 0 }];
const ps: { a: number }[] = [{ a: 1 }], bs: { b: number }[] = [{ b: 2 }], ds: Record<string, number>[] = [{ d: 3 }];`;
/** `Object.assign(<target>, <sources>)` with target `ts[t]` and sources number
 * `s`, each there (0) and missing (1), what it throws, and the target after. */
const assigns = (sources: string, target = "ts[t]!"): string => `for (const t of [0, 1]) for (const s of [0, 1]) {
  try { Object.assign(${target}, ${sources}); console.log(t, s, JSON.stringify(ts[t])); }
  catch (e) { console.log(t, s, "threw", e instanceof TypeError, (e as Error).message, JSON.stringify(ts[t])); }
}`;

/** Object.assign into an index-signature record that is missing itself: Node
 * throws once every argument is evaluated, before it reads a source. */
const MISSING_TARGETS: MissingRow[] = [
  guarded("target-dict a Record's missing entry as the target, its source missing too", `const m: Record<string, Record<string, number>> = {};
const d: Record<string, { hp: number; mp: number }> = {};
const merge = (id: string): string => { try { Object.assign(m[id]!, d[id]!); return "merged"; } catch { return "no such " + id; } };
m["a"] = {}; d["a"] = { hp: 1, mp: 2 };
console.log(merge("a"), JSON.stringify(m["a"])); console.log(merge("b"));`),
  guarded("target-one one source", `${TARGETS}\n${assigns("ps[s]!")}`),
  guarded("target-index-source an index-signature source", `${TARGETS}\n${assigns("ds[s]!")}`),
  guarded("target-ordered-source a source that keeps its own key order", `interface Q { a?: string; b: string }
const ts: Record<string, string | undefined>[] = [{ z: "0" }];
const qs: Q[] = [{ b: "1", a: "2" }];
${assigns("qs[s]!")}`),
  guarded("target-several several sources", `${TARGETS}\n${assigns("ps[s]!, ds[s]!, bs[s]!")}`),
  guarded("target-several-mixed the last of several sources is there", `${TARGETS}\n${assigns("ps[s]!, bs[0]!")}`),
  guarded("target-after-arguments every argument is evaluated first", `${TARGETS}
const target = (t: number) => { console.log("target"); return ts[t]!; };
const source = (s: number) => { console.log("source", s); return ps[s]!; };
${assigns("source(s), source(0)", "target(t)")}`),
  guarded("target-argument-throws an argument that throws comes before the target's error", `${TARGETS}
const source = (s: number) => { if (s === 1) throw new RangeError("argument"); return ps[s]!; };
${assigns("source(s), bs[0]!")}`),
];

export const ROWS: MissingRow[] = [...MATRIX, ...FORMS, ...MISSING_TARGETS];
