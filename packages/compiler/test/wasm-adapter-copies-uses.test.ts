/* GH #1055 (SEMANTICS.md S125 (Q)), continued from wasm-adapter-copies.test.ts:
 * the uses that tell a copy from its original although no program text names
 * the copy there (an array loop's last argument, a rest object,
 * Object.assign), and that an adapter which does not convert leaves nothing
 * behind in the rest of the program. */
import { defineWidthRows, type Row } from "./width-identity-rows.js";

const KIND = `type Name = string | { kind: string };
const text = (n: Name): string => (typeof n === "string" ? n : n.kind);`;
const KEPT = `${KIND}
interface Api { all(names: string[]): number }
let kept: readonly Name[] = [];`;
const SHAPES = `type Shape = { shape: "ball"; radius: number } | { shape: "box"; size: number[] };
interface AnyShape { shape: string }
interface Api { get(n: number): AnyShape }
const api: Api = { get: (n: number): Shape => (n > 0 ? { shape: "ball", radius: n } : { shape: "box", size: [n] }) };`;
const COPY = /only by a copy the program could tell from the object JavaScript shares, SEMANTICS\.md S125 .*\[SC1090 at a call through a function-typed slot\]/;
const STOPS = { stdout: "start\n", text: COPY };

/** `body` is what the method does with `names`; the caller then changes them. */
const keeps = (id: string, body: string): Row => ({
  id,
  src: `${KEPT}
const api: Api = { all: (names: readonly Name[]) => { ${body} return 0; } };
const names = ["p", "a"];
console.log("start");
api.all(names);
names.push("q");
console.log(kept.length);`,
  stops: STOPS,
});
/** `body` writes to the array the loop passes. */
const writes = (id: string, body: string): Row => ({
  id,
  src: `${KEPT}
const api: Api = { all: (names: readonly Name[]) => { ${body} return names.length; } };
const names = ["p"];
console.log("start");
console.log(api.all(names), names.join(), kept.length);`,
  stops: STOPS,
});
/** `use` looks at a result. */
const looks = (id: string, use: string): Row => ({ id, src: `${SHAPES}\nconsole.log("start");\n${use}`, stops: STOPS });

const PAIR = `interface Api { between(pair: [string, string]): string; n: number }
const api: Api = { between: (pair: string[]) => pair.join("-"), n: 4 };`;

const ROWS: Row[] = [
  // ── an adapter that does not convert changes nothing elsewhere ─────
  {
    id: "AC-70-never-called-pair-beside-a-tuple-copy",
    src: `${PAIR}
type Name = string | { kind: string };
let kept: readonly Name[] = [];
function keep(ns: readonly Name[]): void { kept = ns; }
const pairs: [string, string][] = [["a", "b"]];
keep(pairs[0]!);
const list: string[] = [];
function grow(): void { list.push("z"); }
grow();
console.log(api.n, kept.length, pairs[0]![0], list.length);`,
  },
  {
    id: "AC-71-never-called-pair-beside-an-element-write",
    src: `${PAIR}
type Name = string | { kind: string };
let kept: readonly Name[] = [];
function keep(ns: readonly Name[]): void { kept = ns; }
const pairs: [string, string][] = [["a", "b"]];
keep(pairs[0]!);
const a = ["v"];
a[0] = "w";
console.log(api.n, kept.length, pairs[0]![0], a[0]);`,
  },
  {
    id: "AC-72-called-pair-beside-a-tuple-copy",
    src: `${PAIR}
type Name = string | { kind: string };
let kept: readonly Name[] = [];
function keep(ns: readonly Name[]): void { kept = ns; }
const pairs: [string, string][] = [["a", "b"]];
keep(pairs[0]!);
console.log(api.between(["x", "y"]), kept.length, pairs[0]![0]);`,
  },
  {
    // The slot's type holds a generic function (S165) the copy's does not name.
    id: "AC-73-never-called-beside-a-generic-member",
    src: `${KIND}
interface Api { all(q: { id: unknown; inc: string[] }): string; n: number }
const held: { id: any; inc: string[] } = { id: <T,>(x: T): T => x, inc: ["p"] };
const api: Api = { all: (q: { inc: readonly Name[] }) => q.inc.map(text).join(), n: 4 };
console.log(api.n, typeof held.id, held.inc.length);`,
  },
  // ── the array a loop hands its callback ───────────────────────────
  keeps("AC-74-forEach-array-kept", "names.forEach((n, i, a) => { kept = a; });"),
  keeps("AC-75-map-array-kept", "names.map((n, i, a) => { kept = a; return i; });"),
  keeps("AC-76-filter-array-kept", "names.filter((n, i, a) => { kept = a; return true; });"),
  keeps("AC-77-some-array-kept", "names.some((n, i, a) => { kept = a; return true; });"),
  keeps("AC-78-every-array-kept", "names.every((n, i, a) => { kept = a; return true; });"),
  keeps("AC-79-reduce-array-kept", "names.reduce((sum, n, i, a) => { kept = a; return sum + i; }, 0);"),
  keeps("AC-80-reduceRight-array-kept", "names.reduceRight((sum, n, i, a) => { kept = a; return sum + i; }, 0);"),
  keeps("AC-81-flatMap-array-kept", "names.flatMap((n, i, a) => { kept = a; return [i]; });"),
  keeps("AC-82-named-callback-keeps-array", "const cb = (n: Name, i: number, a: readonly Name[]): void => { kept = a; }; names.forEach(cb);"),
  keeps("AC-83-findIndex-array-kept", "names.findIndex((n, i, a) => { kept = a; return true; });"),
  writes("AC-84-forEach-array-written", `names.forEach((n, i, a) => { if (i === 0) (a as Name[]).push("w"); });`),
  writes("AC-85-map-array-written", `names.map((n, i, a) => { if (i === 0) (a as Name[]).push("w"); return i; });`),
  writes("AC-86-filter-array-written", `names.filter((n, i, a) => { if (i === 0) (a as Name[]).push("w"); return true; });`),
  {
    id: "AC-87-array-argument-named",
    src: `${KIND}
interface Api { all(names: readonly string[]): string }
const api: Api = {
  all: (names: readonly Name[]) => {
    let seen = 0;
    names.forEach((n, i, a) => { seen += a.length + i; });
    return names.map((n, i, a) => text(n) + text(a[a.length - 1 - i]!)).join() + names.reduce((sum, n, i, a) => sum + a.length, 0) + seen;
  },
};
console.log("start");
console.log(api.all(["p", "q"]));`,    stops: STOPS,
  },

  {
    // A typed array moves as it is; only the array beside it is copied.
    id: "AC-88-typed-array-beside-a-copy",
    src: `${KIND}
interface Api { all(q: { data: Uint8Array; names: string[] }): number }
let data: Uint8Array = new Uint8Array(0);
const api: Api = { all: (q: { data: Uint8Array; names: readonly Name[] }) => { data = q.data; return q.names.map(text).length; } };
const bytes: Uint8Array = new Uint8Array([1, 2]);
console.log(api.all({ data: bytes, names: ["p"] }), data === bytes);
bytes[0] = 9;
console.log(data[0]);`,
  },
  // ── object rest, spread and Object.assign read every key ──────────
  looks("AC-90-result-rest", "const { shape, ...rest } = api.get(1);\nconsole.log(shape, JSON.stringify(rest));"),
  looks("AC-91-result-rest-assigned", "let shape = \"\";\nlet rest: object = {};\n({ shape, ...rest } = api.get(1));\nconsole.log(shape, JSON.stringify(rest));"),
  looks("AC-92-result-rest-nested", "const box = { inner: api.get(1) };\nconst { inner: { shape, ...rest } } = box;\nconsole.log(shape, JSON.stringify(rest));"),
  looks("AC-93-result-rest-parameter", "const show = ({ shape, ...rest }: AnyShape): string => shape + JSON.stringify(rest);\nconsole.log(show(api.get(1)));"),
  looks("AC-94-result-assigned-from", "const o: Record<string, unknown> = {};\nObject.assign(o, api.get(-2));\nconsole.log(Object.keys(o).join());"),
  looks("AC-95-result-assigned-to", "const o = Object.assign(api.get(1), { shape: \"x\" });\nconsole.log(JSON.stringify(o));"),
  looks("AC-96-result-spread-and-overwritten", "const s = api.get(1);\nconst o = { ...s, shape: \"x\" };\nconsole.log(JSON.stringify(o));"),
  looks("AC-97-result-entries", "for (const [k] of Object.entries(api.get(1))) console.log(k);"),
  {
    id: "AC-98-argument-rest-printed",
    src: `${KIND}
interface Api { f(q: { inc: string[]; n: number }): number }
const api: Api = { f: ({ inc, ...rest }: { inc: readonly Name[] }) => { console.log(rest); return inc.length; } };
console.log("start");
api.f({ inc: ["p"], n: 7 });`,
    stops: STOPS,
  },
  {
    id: "AC-99-argument-assigned-from",
    src: `${KIND}
interface Api { f(q: { inc: string[]; n: number }): string }
const api: Api = { f: (q: { inc: readonly Name[] }) => { const o: Record<string, unknown> = {}; Object.assign(o, q); return Object.keys(o).join(); } };
console.log("start");
console.log(api.f({ inc: ["p"], n: 7 }));`,
    stops: STOPS,
  },
  // ── undefined where the type names a value (SEMANTICS.md S119) ────
  {
    id: "AC-100-undefined-inside",
    src: `${KIND}
interface Api { all(names: readonly string[]): string; one(q: { inc: string[] }): string }
const api: Api = {
  all: (names: readonly Name[]) => names.map((n) => typeof n).join(),
  one: (q: { inc: readonly Name[] }) => (q === undefined ? "none" : "one") + String(q?.inc.length),
};
const list = ["p"];
const lists: { inc: string[] }[] = [];
console.log(api.all([list[0]!, list[3]!]), api.one(lists[2]!), api.one({ inc: ["p"] }));`,
  },
  {
    id: "AC-101-a-type-inside-itself",
    src: `interface Tree { name: string; kids: Tree[] }
interface Wide { name: string | number; kids: Wide[] }
interface Api { size(t: Tree): number; n: number }
const size = (t: Wide): number => t.kids.reduce((n, k) => n + size(k), 1);
const api: Api = { size, n: 4 };
const loop: Tree = { name: "a", kids: [] };
console.log("start");
console.log(api.size({ name: "b", kids: [loop] }));`,
    stops: { stdout: "start\n", text: /\[SC1090 at a call through a function-typed slot\]/ },
  },
  {
    // Every node kind the judgement meets is looked up by name, toString too.
    id: "AC-108-rendered-values",
    src: `${KIND}
interface Api { all(names: readonly string[], n: number): string }
const api: Api = { all: (names: readonly Name[], n: number) => \`\${n}:\${names.map(text).join()}\` + String(n) + n.toString() };
console.log(api.all(["p"], 2), \`\${api.all([], 1)}\`);`,
  },
  // ── the issue's programs ──────────────────────────────────────────
  {
    id: "AC-102-issue-program-2",
    src: `type Name = string | { kind: string };
interface B { reg(l: readonly string[]): string }
const b: B = { reg(l: readonly Name[]) { return l.map((x) => (typeof x === "string" ? x : x.kind)).join(); } };
console.log(b.reg(["p", "q"]));`,
  },
  {
    id: "AC-103-issue-program-3",
    src: `type Shape = { shape: "ball"; radius: number } | { shape: "box"; size: number[] };
interface C { ball(r: number): { shape: string } }
const c: C = { ball(r: number): Shape { return r > 0 ? { shape: "ball", radius: r } : { shape: "box", size: [r] }; } };
console.log(c.ball(1).shape, c.ball(-1).shape);`,
  },
  // ── what the call runs ────────────────────────────────────────────
  {
    id: "AC-104-original-written-by-a-method-of-a-class",
    src: `${KIND}
const names = ["p"];
class Base { grow(): void {} }
class Grower extends Base { override grow(): void { names.push("q"); } }
const growers: Base[] = [new Base(), new Grower()];
interface Api { all(ns: string[]): number }
const api: Api = { all(ns: readonly Name[]) { for (const g of growers) g.grow(); return ns.length; } };
console.log("start");
console.log(api.all(names));`,
    stops: STOPS,
  },
  {
    id: "AC-105-original-written-by-a-getter",
    src: `${KIND}
const names = ["p"];
const more = { get size(): number { names.push("q"); return 0; } };
interface Api { all(ns: string[]): number }
const api: Api = { all(ns: readonly Name[]) { return more.size + ns.length; } };
console.log("start");
console.log(api.all(names));`,
    stops: STOPS,
  },
  {
    id: "AC-106-original-written-by-a-comparator",
    src: `${KIND}
const names = ["p"];
interface Api { all(ns: string[]): number }
const api: Api = { all(ns: readonly Name[]) { const order = [2, 1].sort((a, b) => { names.push("q"); return a - b; }); return order[0]! + ns.length; } };
console.log("start");
console.log(api.all(names));`,
    stops: STOPS,
  },
  {
    id: "AC-107-pair-with-an-optional-element",
    src: `type Name = string | undefined | { kind: string };
interface Api { count(p: [string, string?]): number }
const api: Api = { count: (p: readonly Name[]) => p.length };
console.log("start");
console.log(api.count(["a"]));`,
    stops: { stdout: "start\n", text: /\[SC1090 at a call through a function-typed slot\]/ },
  },
];

defineWidthRows("GH #1055 what tells an adapter's copy", ROWS);
