/* GH #1055 (SEMANTICS.md S125, S122): a method called through an interface
 * whose types differ from its own by a copy. It converts, as a plain call
 * does, where nothing in the program could tell the copy from the object
 * JavaScript shares; elsewhere the call stops by name. */
import { defineWidthRows, type Row } from "./width-identity-rows.js";

const KIND = `type Name = string | { kind: string };
const text = (n: Name): string => (typeof n === "string" ? n : n.kind);`;
const SHAPES = `type Shape = { shape: "ball"; radius: number } | { shape: "box"; size: number[] };
interface AnyShape { shape: string }`;
const COPY = /only by a copy the program could tell from the object JavaScript shares, SEMANTICS\.md S125 .*\[SC1090 at a call through a function-typed slot\]/;

const ROWS: Row[] = [
  // ── arguments that convert ────────────────────────────────────────
  {
    id: "AC-01-array",
    src: `${KIND}
interface Api { all(names: readonly string[]): string }
const api: Api = { all: (names: readonly Name[]) => names.map(text).join() + names.length };
console.log(api.all(["p", "q"]), api.all([]));`,
  },
  {
    id: "AC-02-record-field",
    src: `${KIND}
interface Api { query(q: { readonly inc: readonly string[]; n?: number }): string }
const api: Api = { query: (q: { readonly inc: readonly Name[]; n?: number }) => q.inc.map(text).join("+") + (q.n ?? "none") };
console.log(api.query({ inc: ["p", "q"] }), api.query({ inc: [], n: 1 }));`,
  },
  {
    id: "AC-03-optional-field",
    src: `${KIND}
interface Api { query(q: { readonly inc?: readonly string[]; n?: number }): string }
const api: Api = {
  query(q: { readonly inc?: readonly Name[]; n?: number }) {
    return JSON.stringify([q.inc === undefined ? "none" : q.inc.map(text), "inc" in q, Object.keys(q)]) + JSON.stringify(q);
  },
};
console.log("start");
console.log(api.query({ inc: ["p"] }), api.query({}), api.query({ n: 1 }), api.query({ inc: [] }));`,    stops: { stdout: "start\n", text: COPY },
  },

  {
    id: "AC-04-optional-field-printed",
    src: `${KIND}
interface Api { show(q: { readonly inc?: readonly string[] }): void }
const api: Api = { show(q: { readonly inc?: readonly Name[] }) { console.log(q, Object.keys(q)); } };
console.log("start");
api.show({});
api.show({ inc: ["p"] });
api.show({ inc: undefined });`,    stops: { stdout: "start\n", text: COPY },
  },

  {
    id: "AC-05-pair",
    src: `${KIND}
interface Api { between(pair: readonly [string, string]): string; q(o: { contactsBetween?: readonly [string, string] }): string }
const api: Api = {
  between: (pair: readonly Name[]) => pair.map(text).join("-"),
  q: (o: { contactsBetween?: readonly Name[] }) => (o.contactsBetween ?? []).map(text).join("/") + (o.contactsBetween === undefined),
};
console.log(api.between(["a", "b"]), api.q({ contactsBetween: ["c", "d"] }), api.q({}));`,
  },
  {
    id: "AC-06-optional-parameter",
    src: `${KIND}
interface Api { all(names?: readonly string[]): string }
const api: Api = { all: (names?: readonly Name[]) => (names === undefined ? "none" : names.length + text(names[0] ?? "-")) };
console.log(api.all(["p", "q"]), api.all([]), api.all());`,
  },
  {
    id: "AC-07-several-in-one-slot",
    src: `${KIND}
interface Api { all(names: readonly string[]): string }
const make = (long: boolean): Api => long
  ? sel({ all: (names: readonly Name[]) => names.map(text).join(" and ") })
  : sel({ all: (names: readonly Name[]) => String(names.length) });
function sel(a: Api): Api { return a; }
const exact: Api = { all: (names) => names[0] ?? "-" };
for (const a of [make(true), make(false), exact]) console.log(a.all(["p", "q"]), a.all([]));`,
  },
  {
    id: "AC-08-written-before-and-after-the-call",
    src: `${KIND}
interface Api { all(names: readonly string[]): string }
const api: Api = { all: (names: readonly Name[]) => { let s = ""; for (const n of names) s += text(n); return s; } };
const names: string[] = [];
names.push("p");
console.log(api.all(names));
names.push("q");
console.log(api.all(names));`,
  },
  {
    id: "AC-09-nothing-returned-as-unknown",
    src: `${KIND}
interface Api { all(names: readonly string[]): unknown }
const api: Api = { all(names: readonly Name[]): void { console.log(names.map(text).join()); } };
console.log(api.all(["p", "q"]));`,
  },
  {
    id: "AC-10-optional-fields-read",
    src: `${KIND}
interface Q { readonly inc?: readonly string[]; readonly exc?: readonly string[]; n?: number }
interface Api { query(q: Q): string }
const api: Api = {
  query(q: { readonly inc?: readonly Name[]; readonly exc?: readonly Name[]; n?: number }) {
    const { inc, exc = [] } = q;
    const all = [...(inc ?? []), ...exc];
    if (!q.inc) return "none" + all.length + (q.n ?? "-");
    let s = "";
    for (const n of q.inc) s += text(n);
    for (let i = 0; i < q.inc.length; i++) s += text(q.inc[i]!) + (q.exc?.includes("z") ? "z" : "-") + q.inc.indexOf("p");
    return s + all.map(text).join("+");
  },
};
console.log(api.query({ inc: ["p", "q"], exc: ["z"] }), api.query({}), api.query({ n: 1 }), api.query({ inc: [] }), api.query({ inc: undefined, exc: ["y"] }));`,
  },
  {
    id: "AC-11-pair-in-a-literal-query",
    src: `${KIND}
interface World { contacts(q: { between: readonly [string, string]; near?: readonly string[] }): number }
const world: World = {
  contacts({ between, near }: { between: readonly Name[]; near?: readonly Name[] }) {
    let n = 0;
    for (const b of between) n += text(b).length;
    near?.forEach((b) => { n += text(b).length * between.length; });
    return n;
  },
};
console.log(world.contacts({ between: ["ab", "c"] }), world.contacts({ between: ["a", "b"], near: ["xyz"] }));`,
  },
  // ── results that convert ──────────────────────────────────────────
  {
    id: "AC-20-union-result",
    src: `${SHAPES}
interface Api { ball(r: number): AnyShape; make(k: number): AnyShape }
const seen: Api = {
  ball: (radius: number): Shape => ({ shape: "ball", radius }),
  make: (k: number): Shape => (k > 0 ? { shape: "ball", radius: k } : { shape: "box", size: [k] }),
};
console.log(seen.ball(1).shape, seen.make(2).shape, seen.make(0).shape);`,
  },
  {
    id: "AC-21-record-result",
    src: `interface Api { ball(r: number): { shape: string } }
const api: Api = { ball: (radius: number): { shape: string; radius: number } => ({ shape: "ball", radius }) };
const s = api.ball(3);
console.log(s.shape, s.shape.length);`,
  },
  {
    id: "AC-22-kept-result-listed",
    src: `${SHAPES}
const kept: Shape = { shape: "ball", radius: 2 };
interface Api { get(): AnyShape }
const api: Api = { get: (): Shape => kept };
console.log("start");
const all = [api.get(), api.get()];
console.log(all.map((s) => s.shape).join());`,    stops: { stdout: "start\n", text: COPY },
  },

  {
    id: "AC-23-fresh-result-written",
    src: `${SHAPES}
interface Api { get(k: number): AnyShape }
const api: Api = { get: (k: number): Shape => (k ? { shape: "ball", radius: 2 } : { shape: "box", size: [] }) };
console.log("start");
const s = api.get(1);
s.shape = "other";
console.log(s.shape, api.get(1).shape, api.get(0).shape);`,    stops: { stdout: "start\n", text: COPY },
  },

  {
    id: "AC-24-both",
    src: `${KIND}
${SHAPES}
interface Api { of(names: readonly string[]): AnyShape }
const api: Api = { of: (names: readonly Name[]): Shape => ({ shape: "box", size: names.map((n) => text(n).length) }) };
console.log(api.of(["a", "bc"]).shape);`,
  },
  {
    // Read at once: whoever else holds the original cannot have run.
    id: "AC-25-kept-result-read-at-once",
    src: `interface Item { id: number }
interface Row { id: number; name: string }
const row: Row = { id: 1, name: "a" };
interface Api { get(): Item }
const api: Api = { get: (): Row => row };
const was = api.get().id;
row.id = 2;
console.log(was, api.get().id, api.get().id === api.get().id);`,
  },
  {
    id: "AC-26-kept-result-held-over-a-write",
    src: `interface Item { id: number }
interface Row { id: number; name: string }
const row: Row = { id: 1, name: "a" };
interface Api { get(): Item }
const api: Api = { get: (): Row => row };
console.log("start");
const it = api.get();
row.id = 2;
console.log(it.id);`,
    stops: { stdout: "start\n", text: COPY },
  },
  // ── a copy the program could tell: the call stops by name ─────────
  {
    id: "AC-40-callee-writes",
    src: `interface Api { add(names: string[]): number }
const api: Api = { add: (names: (string | number)[]) => names.push(1) };
const names = ["p"];
console.log("start");
console.log(api.add(names), names.length);`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-41-callee-keeps-caller-writes",
    src: `${KIND}
interface Api { keep(names: string[]): void; size(): number }
let kept: readonly Name[] = [];
const api: Api = { keep(names: readonly Name[]) { kept = names; }, size: () => kept.length };
const names = ["p"];
console.log("start");
api.keep(names);
names.push("q");
console.log(api.size());`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-42-callee-returns-compared",
    src: `${KIND}
interface Api { same(names: readonly string[]): boolean }
let kept: readonly Name[] = [];
const api: Api = { same(names: readonly Name[]) { const was = kept === names; kept = names; return was; } };
const names: readonly string[] = ["p"];
console.log("start");
console.log(api.same(names), api.same(names));`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-43-record-field-written",
    src: `interface Api { fill(q: { n: number; extra: string }): void }
const api: Api = { fill(q: { n: number }) { q.n = 7; } };
const q = { n: 1, extra: "x" };
console.log("start");
api.fill(q);
console.log(q.n);`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-44-one-of-several-keeps",
    src: `${KIND}
interface Api { all(names: string[]): number }
let kept: readonly Name[] = [];
const apis: Api[] = [{ all: (names: readonly Name[]) => names.length }, { all: (names: readonly Name[]) => { kept = names; return -1; } }];
const names = ["p"];
console.log("start");
for (const a of apis) { console.log(a.all(names)); names.push("q"); }
console.log(kept.length);`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-45-async-callee",
    src: `${KIND}
interface Api { all(names: string[]): Promise<void> }
const api: Api = { async all(names: readonly Name[]) { await null; console.log(names.length); } };
const names = ["p"];
console.log("start");
void api.all(names);
names.push("q");`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-46-result-printed",
    src: `${SHAPES}
interface Api { get(): AnyShape }
const api: Api = { get: (): Shape => ({ shape: "ball", radius: 2 }) };
console.log("start");
console.log(api.get());`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-47-result-keys",
    src: `${SHAPES}
interface Api { get(): AnyShape }
const api: Api = { get: (): Shape => ({ shape: "ball", radius: 2 }) };
console.log("start");
const s = api.get();
console.log("radius" in s, Object.keys(s).length);`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-48-result-compared",
    src: `${SHAPES}
const kept: Shape = { shape: "ball", radius: 2 };
interface Api { get(): AnyShape }
const api: Api = { get: (): Shape => kept };
console.log("start");
console.log(api.get() === api.get());`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-49-kept-result-written",
    src: `${SHAPES}
const kept: Shape = { shape: "ball", radius: 2 };
interface Api { get(): AnyShape }
const api: Api = { get: (): Shape => kept };
console.log("start");
const s = api.get();
s.shape = "other";
console.log(kept.shape);`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-50-copy-of-a-copy-printed",
    src: `${KIND}
interface Api { show(q: { inc: string[] }): void }
const api: Api = { show(q: { inc: readonly Name[] }) { console.log(q); } };
const wide = { inc: ["p"], extra: 1 };
console.log("start");
api.show(wide);`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-51-result-given-a-field-back",
    src: `${SHAPES}
interface Api { get(): AnyShape }
const api: Api = { get: (): Shape => ({ shape: "ball", radius: 2 }) };
const read = (s: { shape: string; radius?: number }): number => s.radius ?? -1;
console.log("start");
console.log(read(api.get()));`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-52-argument-handed-back",
    src: `interface Api { id(q: { n: number; extra: string }): { n: number } }
const api: Api = { id: (q: { n: number }) => q };
const q = { n: 1, extra: "x" };
const same = (a: unknown, b: unknown): boolean => a === b;
console.log("start");
console.log(same(api.id(q), q));`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-53-original-written-during-the-call",
    src: `${KIND}
const names = ["p"];
interface Api { all(ns: string[]): number }
const api: Api = { all(ns: readonly Name[]) { names.push("q"); return ns.length; } };
console.log("start");
console.log(api.all(names));`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-54-original-written-by-a-callback",
    src: `${KIND}
const names = ["p"];
let grow = (): void => { names.push("q"); };
interface Api { all(ns: string[]): number }
const api: Api = { all(ns: readonly Name[]) { grow(); return ns.length; } };
console.log("start");
console.log(api.all(names));
grow = () => {};`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-55-generator-callee",
    src: `${KIND}
const names = ["p"];
interface Api { all(ns: string[]): Generator<number> }
const api: Api = { *all(ns: readonly Name[]) { yield ns.length; yield ns.length; } };
console.log("start");
const it = api.all(names);
names.push("q");
console.log(it.next().value, it.next().value);`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-56-function-not-written-there",
    src: `${KIND}
let kept: readonly Name[] = [];
const fns = [(ns: readonly Name[]): number => ns.length, (ns: readonly Name[]): number => { kept = ns; return 0; }];
interface Api { all(ns: string[]): number }
const names = ["p"];
const apis: Api[] = fns.map((all): Api => ({ all }));
console.log("start");
for (const a of apis) a.all(names);
names.push("q");
console.log(kept.length);`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-57-closure-over-the-argument",
    src: `${KIND}
interface Api { later(ns: string[]): () => number }
const api: Api = { later: (ns: readonly Name[]) => () => ns.length };
const names = ["p"];
console.log("start");
const f = api.later(names);
names.push("q");
console.log(f());`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-58-result-spread",
    src: `${SHAPES}
interface Api { get(): AnyShape }
const api: Api = { get: (): Shape => ({ shape: "ball", radius: 2 }) };
console.log("start");
const s = api.get();
console.log(JSON.stringify({ ...s, n: 1 }));`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-59-result-read-as-unknown",
    src: `${SHAPES}
interface Api { get(): AnyShape }
const api: Api = { get: (): Shape => ({ shape: "ball", radius: 2 }) };
const radius = (s: unknown): unknown => (s as { radius?: unknown }).radius;
console.log("start");
console.log(radius(api.get()));`,
    stops: { stdout: "start\n", text: COPY },
  },
  {
    id: "AC-39-undefined-beside-the-union",
    src: `${SHAPES}
interface Api { get(n: number): AnyShape | undefined }
const api: Api = { get: (n: number): Shape | undefined => (n ? { shape: "ball", radius: 1 } : undefined) };
console.log(api.get(1)?.shape, api.get(0)?.shape);`,
  },
  {
    // A library that knows its own objects by identity and reads them whole
    // when they come back.
    id: "AC-62-result-recognised-by-identity",
    src: `${SHAPES}
const made = new WeakSet<object>();
const isMade = (s: unknown): s is Shape => typeof s === "object" && s !== null && made.has(s);
interface Api { ball(radius: number): AnyShape }
const api: Api = {
  ball(radius: number): Shape {
    const s: Shape = { shape: "ball", radius };
    made.add(s);
    return s;
  },
};
console.log("start");
console.log(isMade(api.ball(2)));`,
    stops: { stdout: "start\n", text: COPY },
  },
  // ── what never converts, and what is never called ─────────────────
  {
    id: "AC-60-callback-result",
    src: `${KIND}
interface Api { on(name: string, d: { inc?: readonly string[] }, body: (t: number) => void): string }
const api: Api = { on: (name: string, d: { inc?: readonly Name[] }, body: (t: number) => unknown) => { const r = body(1); return name + (d.inc ?? []).map(text).join() + typeof r; } };
console.log("start");
console.log(api.on("a", { inc: ["p"] }, (t) => { void t; }));`,
    stops: { stdout: "start\n", text: /\(parameter 3 cannot convert from '.*' to '.*' — the assignment type-checks, but the call has no exact lowering\)/ },
  },
  {
    id: "AC-61-observing-but-never-called",
    src: `interface Api { add(names: string[]): number; n: number }
const api: Api = { add: (names: (string | number)[]) => names.push(1), n: 4 };
const names = ["p"];
names.push("q");
console.log(api.n, names);`,
  },
];

defineWidthRows("GH #1055 adapters that copy", ROWS);
