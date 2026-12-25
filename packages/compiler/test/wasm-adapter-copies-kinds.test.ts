/* GH #1055 (SEMANTICS.md S125 (Q)): programs that would hold a copy and its
 * original, or two copies of one original, and ask about them with something
 * whose own type does not name them: a Set's or Map's seed, a list, a tuple,
 * a promise, a closure, a generator, a class. Every one stops by name. The
 * places a value may stand in, one by one: adapter-copy-places.test.ts. */
import { defineWidthRows, type Row } from "./width-identity-rows.js";

const COPY = /only by a copy the program could tell from the object JavaScript shares, SEMANTICS\.md S125 .*\[SC1090 at a call through a function-typed slot\]/;
const STOPS = { stdout: "start\n", text: COPY };
const NAME = `type Name = string | { kind: string };`;
const GET = `type Shape = { shape: "ball"; radius: number } | { shape: "box"; size: number[] };
interface AnyShape { shape: string }
interface Api { get(n: number): AnyShape }
const ball: Shape = { shape: "ball", radius: 1 };
const api: Api = { get: (n: number): Shape => ball };
console.log("start");`;

/** `use` asks about results, all of them the one `ball`. */
const results = (id: string, use: string): Row => ({ id, src: `${GET}\n${use}\nexport {};`, stops: STOPS });
/** `body` does something with the argument `names`, twice given one array. */
const args = (id: string, state: string, body: string, end = ""): Row => ({
  id,
  src: `${NAME}
interface Api { all(names: string[]): number }
${state}
const api: Api = { all: (names: readonly Name[]) => { ${body} } };
const names = ["p"];
console.log("start");
console.log(api.all(names), api.all(names));
${end}
export {};`,
  stops: STOPS,
});

const ROWS: Row[] = [
  results("AK-01-set-seed", "const s = new Set([api.get(1), api.get(2)]);\nconsole.log(s.size);"),
  results("AK-02-map-seed", "const m = new Map([[api.get(1), 1], [api.get(2), 2]]);\nconsole.log(m.size);"),
  results("AK-03-set-seed-variable", `const list: AnyShape[] = [];
for (const n of [1, 2, 3]) list.push(api.get(n));
const uniq = Array.from(new Set(list));
console.log(uniq.length, uniq[0]!.shape);`),
  {
    id: "AK-04-set-seed-kept-arguments",
    src: `${NAME}
interface Api { all(names: string[]): number }
let kept: readonly Name[] = [];
const all: (readonly Name[])[] = [];
const api: Api = { all: (names: readonly Name[]) => { all.push(names); return all.length; } };
const names = ["p"];
console.log("start");
api.all(names);
api.all(names);
console.log([...new Set(all)].length);
export {};`,
    stops: STOPS,
  },
  {
    id: "AK-05-one-array-given-twice",
    src: `${NAME}
interface Api { two(a: string[], b: string[]): number }
const api: Api = { two: (a: readonly Name[], b: readonly Name[]) => new Set([a, b]).size };
const names = ["p"];
console.log("start");
console.log(api.two(names, names));
export {};`,
    stops: STOPS,
  },
  {
    id: "AK-06-set-of-found-rows",
    src: `interface Item { id: number }
interface Row { id: number; name: string }
interface Store { find(id: number): Item }
const rows: Row[] = [{ id: 1, name: "a" }, { id: 2, name: "b" }];
const store: Store = { find: (id: number): Row | { id: number; none: true } => rows.find((r) => r.id === id) ?? { id: 0, none: true } };
console.log("start");
const seen = new Set([1, 2, 1].map((id) => store.find(id)));
console.log(seen.size);
export {};`,
    stops: STOPS,
  },
  // ── what a plain call prints wrong on these lanes stays a stop here ─
  {
    id: "AK-07-key-order-of-an-argument",
    src: `${NAME}
interface Q { inc: string[]; n: number }
interface Api { f(q: Q): number }
const api: Api = { f: (q: { inc: readonly Name[]; n: number }) => { console.log(JSON.stringify(q)); return 1; } };
console.log("start");
api.f({ n: 7, inc: ["p"] });
export {};`,
    stops: STOPS,
  },
  {
    id: "AK-08-key-order-of-a-result",
    src: `interface R { a: string; b: number }
interface W { a: string | number; b: number }
interface Api { get(n: number): W }
const api: Api = { get: (n: number): R => ({ b: n, a: "x" }) };
console.log("start");
console.log(JSON.stringify(api.get(1)));
export {};`,
    stops: STOPS,
  },
  {
    id: "AK-09-regexp-match",
    src: `${NAME}
interface Api { all(names: string[]): number }
const api: Api = { all: (names: readonly Name[]) => { console.log(names); return names.length; } };
const m = "abc".match(/b/)!;
console.log("start");
api.all(m);
export {};`,
    stops: STOPS,
  },
  // ── the same question by other ways ───────────────────────────────
  results("AK-10-tuple", "const t: [AnyShape, AnyShape] = [api.get(1), api.get(2)];\nconsole.log(t[0] === t[1]);"),
  results("AK-11-record-fields", "const o = { a: api.get(1), b: api.get(2) };\nconsole.log(o.a === o.b);"),
  results("AK-12-index-of-a-list", "const list = [api.get(1), api.get(2)];\nconsole.log(list.indexOf(list[1]!));"),
  results("AK-13-map-key", "const m = new Map<AnyShape, number>();\nm.set(api.get(1), 1);\nconsole.log(m.get(api.get(2)));"),
  results("AK-14-map-values", "const m = new Map([[1, api.get(1)], [2, api.get(2)]]);\nconsole.log(new Set(m.values()).size);"),
  results("AK-15-weak-map", "const w = new WeakMap<object, number>();\nw.set(api.get(1), 1);\nconsole.log(w.has(api.get(2)));"),
  results("AK-16-promise", "const [a, b] = await Promise.all([Promise.resolve(api.get(1)), Promise.resolve(api.get(2))]);\nconsole.log(a === b);"),
  results("AK-17-closures", "const of = (n: number) => { const s = api.get(n); return () => s; };\nconsole.log(of(1)() === of(2)());"),
  results("AK-18-generator", "function* all(): Generator<AnyShape> { yield api.get(1); yield api.get(2); }\nconst it = all();\nconst a = it.next().value;\nconst b = it.next().value;\nconsole.log(a === b);"),
  results("AK-19-class-field", "class Box { constructor(readonly s: AnyShape) {} }\nconsole.log(new Box(api.get(1)).s === new Box(api.get(2)).s);"),
  results("AK-20-object-is", "console.log(Object.is(api.get(1), api.get(2)) ? \"same\" : \"other\");"),
  results("AK-21-method-handed-on", "const via = (f: (n: number) => AnyShape): AnyShape => f(1);\nconsole.log(via(api.get) === via(api.get));"),
  results("AK-22-called-by-map", "console.log(new Set([1, 2].map(api.get)).size);"),
  results("AK-23-includes-in-a-generic", "const has = <T,>(l: T[], x: T): boolean => l.includes(x);\nconsole.log(has([api.get(1)], api.get(2)));"),
  results("AK-24-called-under-another-type", "const f = api.get as (n: number) => unknown;\nconsole.log(f(1) === f(2));"),
  args("AK-30-tuple-kept", "const seen: [number, readonly Name[]][] = [];", "seen.push([1, names]); return new Set(seen.map((s) => s[1])).size;"),
  args("AK-31-record-kept", "const seen: { names: readonly Name[] }[] = [];", "seen.push({ names }); return seen.findIndex((s) => s.names === names);"),
  args("AK-32-map-value-kept", "const seen = new Map<number, readonly Name[]>();", "const n = seen.size; seen.set(n, names); return seen.get(0) === names ? 1 : 0;"),
  args("AK-33-closure-kept", "const seen: (() => readonly Name[])[] = [];", "seen.push(() => names); return seen.length;", "names.push(\"q\");\nconsole.log(seen[0]!().length);"),
  args("AK-34-field-of-a-class-kept", "class Last { names: readonly Name[] = []; }\nconst last = new Last();", "const same = last.names === names; last.names = names; return same ? 1 : 0;"),
  args("AK-35-handed-to-a-helper", "const seen = new Set<unknown>();\nconst note = (x: unknown): number => seen.add(x).size;", "return note(names);"),
  args("AK-36-frozen", "", "return Object.isFrozen(Object.freeze(names)) ? 1 : 0;", "console.log(Object.isFrozen(names));"),
  {
    id: "AK-38-written-through-the-other-parameter",
    src: `${NAME}
interface Api { two(a: string[], b: string[]): number }
const api: Api = { two: (a: readonly Name[], b: string[]) => { b.push("q"); return a.length; } };
const names = ["p"];
console.log("start");
console.log(api.two(names, names));
export {};`,
    stops: STOPS,
  },
  args("AK-37-list-of-lists", "const seen: (readonly Name[])[] = [];", "seen.push([names, names][seen.length]!); return new Set(seen).size;"),
  // ── a copy that would not equal its original ──────────────────────
  {
    id: "AK-40-lengthened-pair",
    src: `${NAME}
interface Api { count(pair: [string, string]): number }
const api: Api = { count: (pair: readonly Name[]) => pair.length };
const pair: [string, string] = ["a", "b"];
const list: string[] = pair;
list.push("c");
console.log("start");
console.log(api.count(pair));
export {};`,
    stops: STOPS,
  },
  {
    id: "AK-41-array-with-a-hole",
    src: `${NAME}
interface Api { all(names: string[]): number }
const api: Api = { all: (names: readonly Name[]) => { let n = 0; names.forEach(() => { n++; }); return n; } };
const names: string[] = [];
names[2] = "p";
console.log("start");
console.log(api.all(names));
export {};`,
    stops: { stdout: "start\n", text: /a copy for a method's argument or result/ },
  },
];

defineWidthRows("GH #1055 a copy beside its original", ROWS);
