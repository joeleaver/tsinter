/* A further compilation asked for by an object rest of a class instance (GH
 * #307) or by a copy of a family's record (SEMANTICS.md S179) is checked for a
 * `?` that came late like the ones before it (S173, GH #1140): none is taken
 * because it knew the `?` from its start. */
import { describe, expect, test } from "vitest";
import { ShapeRegistry } from "../src/frontend/types/registries.js";
import { check, type Row } from "./two-lane-rows.js";

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};\n`, ...more });

/** Needs a closed slot; `first` gets its `?` late, and nothing depends on it. */
const STORE = `interface Base { id: string }
interface Item extends Base { label?: string }
const it: Item = { id: "x", label: "L" };
async function f(x: boolean): Promise<string | undefined> { return x ? "a" : undefined; }
interface Store { m<T extends Base>(t: string): { k: number; z?: number; first?: T }; n: number }
const s = { m(t: string): { k: number; z?: number; first: Item | undefined } { const f: Item | undefined = [it].find((i) => i.id === t); return { first: f, k: 1 }; }, n: 1 } as Store;
`;
const USE = `for (const k of ["x", "z"]) console.log(s.m<Item>(k));\n`;
/** `value` gets its `?` after the settled results took it for a key of each. */
const SETTLED = `async function main() {
  const rs = await Promise.allSettled([f(true), f(false)]);
  for (const r of rs) { console.log(r); if (r.status === "fulfilled") console.log(Object.keys(r).join()); }
  for (const status of ["fulfilled"] as const) { const q: { status: "fulfilled"; value?: string } = { status }; console.log(q); }
}
main();`;
const CLASS_REST = `class C1 { n = 1; a = 1 }
class C2 extends C1 { b = 2 }
const c0: C1 = [new C1(), new C2()][it.id.length]!;
const { n, ...r0 } = c0;
console.log(r0);
`;
const FAMILY = `interface A { w: number; k: number }
interface B { w: number; k: number; s?: string }
const a: A = { w: 1, k: 2 };
const list: B[] = [];
list.push(a);
list[0]!.s = "S";
`;
const REST = `const { w, ...r1 } = a;\nconsole.log(r1);\n`;
/** One literal takes `first` for a key; a type brings the `?` later. */
const LITERAL = `function mk(k: number) { return { k, first: ["x"].find((x) => x === "y") }; }
console.log(mk(1), Object.keys(mk(1)), a);
for (const k of [9]) { const o: { k: number; first?: string } = { k }; console.log(o); }`;

const refused: Partial<Row> = { refuses: /SC1090|SC2002/ };
const lost: Partial<Row> = { ...refused, refusesHint: /the key '\w+' of a record could be lost or out of place/ };

/** All but the last lost the key `value` or `first`, without
 * an error. In the last one the further compilation differs with the `?` known,
 * so it may not be kept for knowing it. */
const REFUSED: Row[] = [
  row("class-rest-and-settled", STORE + CLASS_REST + USE + SETTLED, lost),
  row("class-rest-and-family-rest-and-settled", FAMILY + STORE + CLASS_REST + REST + USE + SETTLED, refused),
  row("family-rest-and-settled", FAMILY + STORE + REST + USE + SETTLED, refused),
  row("family-spread-and-settled", `${FAMILY}${STORE}const c = { ...a, z: 1 };\nconsole.log(c);\n${USE}${SETTLED}`, refused),
  row("family-assign-and-settled", `${FAMILY}${STORE}const c = Object.assign({ z: 1 }, a);\nconsole.log(c);\n${USE}${SETTLED}`, refused),
  row("family-rest-and-settled-alone", FAMILY + STORE + REST + SETTLED, refused),
  row("family-and-late-literal", FAMILY + LITERAL, refused),
  row("family-without-a-closed-slot", `${FAMILY}async function f(x: boolean): Promise<string | undefined> { return x ? "a" : undefined; }\n${REST}${SETTLED}`, refused),
  row("family-rest-and-late-literal", FAMILY + REST + LITERAL, refused),
  row("family-rest-and-late-recursive", `${FAMILY}${REST}interface Rec { k: number; first: string | undefined; kids: Rec[] }
const mk = (k: number): Rec => ({ k, first: ["x"].find((x) => x === "y"), kids: [] });
console.log(mk(1), Object.keys(mk(1)));
for (const k of [9]) { const o: { k: number; first?: string; kids: Rec[] } = { k, kids: [] }; console.log(o); }`, refused),
  // Only the type of `o` in Tree has the `?`, and Tree is not mapped again:
  // printed `p: undefined` for the key that is not there.
  row("family-rest-and-field-of-a-recursive", `${FAMILY}${REST}interface Tree { kids: Tree[]; o: { q: number; p?: string } }
const o = { q: 1 };
const t: Tree = { kids: [], o };
console.log(t);`, refused),
];

/** The further compilation is the same with the `?` known: they still build. */
const RIGHT: Row[] = [
  row("class-rest", STORE + CLASS_REST + USE),
  row("class-rest-copied-on", `${STORE}${CLASS_REST}const r1 = { ...r0, q: 1 };\nconst { a, ...r2 } = r1;\nconsole.log(r1, r2, { r2, ...r2 });\n${USE}`),
  row("class-rest-and-family-rest", FAMILY + STORE + CLASS_REST + REST + USE),
  row("family-rest", FAMILY + STORE + REST + USE),
  // A recursive type is mapped once, so nothing brings its own `?`s again.
  row("family-rest-and-recursive", `${FAMILY}interface Tree { v?: string; kids: { n?: Tree; p?: string; q: number }[] }
const root: Tree = { kids: [{ q: 1, p: undefined }, { q: 2, n: { kids: [] } }] };
${REST}console.log(root, JSON.stringify(root));
for (const kid of root.kids) console.log(Object.keys(kid), "p" in kid, "n" in kid, { ...kid });`),
  row("class-rest-and-recursive", `${STORE}${USE}${CLASS_REST}interface Tree { v?: string; kids: { n?: Tree; p?: string }[] }
const leaf: Tree = { kids: [] };
const root: Tree = { kids: [{ n: leaf }, { p: undefined }], v: undefined };
console.log(root, Object.keys(root), Object.keys(root.kids[0]!), JSON.stringify(root));`),
];

describe.each(["wasm", "wasm-native"] as const)("a late optional field and a further compilation on %s", (backend) => {
  test.each(RIGHT)("$id matches Node", (r) => check(r, backend), 180_000);
  test.each(REFUSED)("$id is refused", (r) => check(r, backend), 180_000);
});

test("an adopted shape has a `?` again when a type brings it, or when the pass is over", () => {
  const field = (name: string, optional = false) => ({ name, type: { kind: "f64" } as const, ...(optional ? { optional: true as const } : {}) });
  const from = new ShapeRegistry();
  const id = from.intern([field("k"), field("v")]);
  from.intern([field("k"), field("v", true)]);
  from.get(id)!.fields.push({ ...field("x", true), added: true });
  const optional = (s: ShapeRegistry): string[] => s.get(id)!.fields.filter((f) => f.optional === true).map((f) => f.name);
  const plain = new ShapeRegistry(), unmet = new ShapeRegistry(), over = new ShapeRegistry();
  plain.adopt(from);
  unmet.adopt(from, true);
  over.adopt(from, true);
  expect(optional(plain)).toEqual(["v", "x"]);
  expect(optional(unmet)).toEqual(["x"]);
  unmet.intern([field("k"), field("v", true)]);
  over.recallOptional();
  expect([optional(unmet), optional(over)]).toEqual([["v", "x"], ["v", "x"]]);
});
