/* What a call through a closed slot may read (SEMANTICS.md S173, GH #992,
 * frontend/types/closed-result.ts): a value that sat in a type without a
 * field is not read by a type that has it, unless the program's text shows
 * that the field does not exist. MATCH rows equal Node; in every REFUSED row
 * the value has a field that the call would silently not see, or could. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DYN, STRING, arrayOf, funcOf, type IrType } from "../src/ir/nodes.js";
import { givenByFunction, keepsAll } from "../src/frontend/types/closed-result.js";
import { loadProgram } from "../src/frontend/program.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import * as ts from "../src/frontend/ts7/adapter.js";
import { ShapeRegistry, UnionRegistry } from "../src/frontend/types/registries.js";
import { check, type Row } from "./two-lane-rows.js";

const BASE = `interface Base { id: string }
interface Item extends Base { label?: string }
const it: Item = { id: "x", label: "L" };
const table: Record<string, any> = { a: { id: "x", label: "L" }, f: (q: string) => (q === "7" ? { id: q, label: "F" } : undefined), l: () => [{ id: "a", label: "G" }] };
`;
/** One generic member `m`, whose result type is `result`. */
const store = (id: string, result: string, fn: string, use: string, more: Partial<Row> = {}): Row => ({
  id,
  src: `${BASE}interface Store { m<T extends Base>(t: string): ${result}; n: number }\nconst s = { ${fn}, n: 1 } as Store;\n${use}\nexport {};`,
  ...more,
});
const PAGE = "{ k: number; first?: T }";
const PAGE_ANY = `console.log(s.m<Item>('{"k":1,"first":{"id":"x","label":"L"}}').first?.label ?? "none");`;
const choice = (id: string, fn: string, more: Partial<Row> = {}, use = `const a = api.choice<"red" | "blue">("team"), b = api.choice("x");
console.log(a.name, a, JSON.stringify(b), Object.keys(a), "names" in a, a.names ?? "none", a === b);`): Row => ({
  id,
  src: `interface Field { readonly kind: string; readonly name: string }
const wide = { kind: "k", name: "n", names: "red" };
const kept: Field = wide;
interface Api { choice<N extends string>(name: string): Field & { readonly names?: N }; readonly version: number }
const api: Api = { ${fn}, version: 1 };
${use}
console.log(kept.kind);
export {};`,
  ...more,
});

const MATCH: Row[] = [
  // A function out of an `any`: converted at the call, to the call's type.
  store("fn-union", "(q: string) => T | undefined", "m(t: string) { return table[t]; }", `const f = s.m<Item>("f"); console.log(f("7")?.label ?? "none", f("8")?.label ?? "none");`),
  store("fn-array", "() => T[]", "m(t: string) { return table[t]; }", `console.log(s.m<Item>("l")()[0]!.id);`),
  store("fn-typed", "(q: string) => T | undefined", "m(t: string) { return (q: string) => (q === t ? it : undefined); }", `console.log(s.m<Item>("7")("7")?.label ?? "none");`),
  // A tuple for an array: every element.
  store("tuple-array", "(T | number)[]", "m(t: string) { const p: [number, any] = [1, JSON.parse(t)]; return p; }", `const r = s.m<Item>('{"id":"x","label":"L"}')[1]!; console.log(typeof r === "number" ? r : r.label ?? "none");`),
  // A typed value stays in its own type.
  store("item", "T", "m(t: string) { return it; }", `console.log(s.m<Item>("").label ?? "none");`),
  store("item-partial", "Partial<T>", "m(t: string) { return it; }", `console.log(s.m<Item>("").label ?? "none");`),
  store("item-map", "Map<string, T>", "m(t: string) { return new Map([[t, it]]); }", `console.log(s.m<Item>("k").get("k")!.label ?? "none");`),
  store("item-array", "T[]", "m(t: string) { return [it]; }", `console.log(s.m<Item>("")[0]!.label ?? "none");`),
  { id: "own-annotation", src: `interface Api { get<T>(name: string): string | number; v: number }\nconst a: Api = { get: (name: string): string => name, v: 1 };\nconsole.log(a.get("k"));\nexport {};` },
  // The text shows that the field is not there.
  choice("choice", `choice(name: string) { return { kind: "choice", name }; }`),
  choice("choice-annotated", `choice(name: string): Field { return { kind: "choice", name }; }`),
  choice("choice-const", `choice(name: string) { const f = { kind: "choice", name }; return f; }`),
  choice("choice-branches", `choice(name: string) { if (name === "x") return { kind: "x", name }; return { kind: "choice", name: name + "!" }; }`),
  store("literal", PAGE, "m(t: string): { k: number } { return { k: t.length }; }", `const r = s.m<Item>("ab"); console.log(r, r.first?.label ?? "none", "first" in r, Object.keys(r), JSON.stringify(r));`),
  store("literal-nested", `{ in: ${PAGE} }`, "m(t: string): { in: { k: number } } { return { in: { k: 2 } }; }", `const r = s.m<Item>(""); console.log(r, r.in.first?.label ?? "none");`),
  store("literal-conditional", PAGE, `m(t: string): { k: number } { return t === "" ? { k: 0 } : { k: t.length }; }`, `console.log(s.m<Item>("ab").k, s.m<Item>("").first?.label ?? "none");`),
  { id: "recursive-type", src: `${BASE}interface Tree { v: string; next?: Tree }\ninterface Store { m<T extends Base>(t: string): { tree: Tree; first?: T }; n: number }\nconst kept: Tree = { v: "a", next: { v: "b" } };\nconst s: Store = { m(t: string) { return { tree: kept }; }, n: 1 };\nconst r = s.m<Item>("a");\nconsole.log(r.tree.next?.v, r.first?.label ?? "none");\nexport {};` },
  store("literal-mapped", `${PAGE}[]`, "m(t: string) { return [1, 2].map((k) => ({ k })); }", `const r = s.m<Item>(""); console.log(r[1]!.k, r[1]!.first?.label ?? "none");`),
  store("literal-recursive", PAGE, `m: function g(t: string): { k: number } { return t.length > 3 ? { k: t.length } : g(t + "x"); }`, `console.log(s.m<Item>("a").k, s.m<Item>("a").first ?? "none");`),
];

const refused = { refuses: /SC1090|SC2002/ };
const REFUSED: Row[] = [
  // The function names a smaller type than the interface; the value has more.
  store("page-any", PAGE, "m(t: string): { k: number } { return JSON.parse(t); }", PAGE_ANY, refused),
  store("page-any-base", PAGE, "m(t: string): { k: number } { return JSON.parse(t); }", `console.log(s.m<Base>('{"k":1,"first":{"id":"x"}}').first?.id ?? "none");`, refused),
  store("page-typed", PAGE, "m(t: string): { k: number } { const w = { k: 1, first: it }; return w; }", PAGE_ANY, refused),
  store("page-one-branch", PAGE, `m(t: string): { k: number } { return t === "" ? { k: 0 } : JSON.parse(t); }`, PAGE_ANY, refused),
  store("page-spread", PAGE, "m(t: string): { k: number } { const w = { k: 1, first: it }; return { ...w }; }", PAGE_ANY, refused),
  store("page-assign", PAGE, "m(t: string): { k: number } { return Object.assign({ k: 1 }, { first: it }); }", PAGE_ANY, refused),
  store("page-cast", PAGE, "m(t: string): { k: number } { return { k: 1, first: it } as { k: number }; }", PAGE_ANY, refused),
  store("page-nested", `{ in: ${PAGE} }`, "m(t: string): { in: { k: number } } { return { in: JSON.parse(t) }; }", `console.log(s.m<Item>('{"k":1,"first":{"id":"x"}}').in.first?.id ?? "none");`, refused),
  store("page-recursive-any", PAGE, `m: function g(t: string): { k: number } { return t.length > 90 ? JSON.parse(t) : g(t + " "); }`, PAGE_ANY, refused),
  store("page-inherited", "{ k: number; toString?: () => string }", "m(t: string) { return { k: 1 }; }", `console.log(typeof s.m<Item>("").toString);`, refused),
  choice("choice-any", `choice(name: string): Field { return JSON.parse(name); }`, refused, `console.log(api.choice<"red">('{"kind":"k","name":"n","names":"red"}').names ?? "none");`),
  choice("choice-kept", `choice(name: string): Field { return kept; }`, refused, `console.log(api.choice<"red">("").names ?? "none");`),
  // A typed value in a smaller type, inside other types.
  store("base-tuple", "(T | number)[]", "m(t: string) { const p: [number, Base] = [1, it]; return p; }", `const r = s.m<Item>("")[1]!; console.log(typeof r === "number" ? r : r.label ?? "none");`, refused),
  store("base-fn", "(q: string) => T | undefined", "m(t: string) { const b: Base = it; return (q: string) => (q === t ? b : undefined); }", `console.log(s.m<Item>("7")("7")?.label ?? "none");`, refused),
  // Refused without the proof as well, by the rules for the conversions
  // themselves. The proof's own answers for them are tested below.
  store("page-mapped-any", `${PAGE}[]`, "m(t: string): { k: number }[] { return [1].map((k) => JSON.parse(t)); }", `console.log(s.m<Item>('{"k":1,"first":{"id":"x"}}')[0]!.first?.id ?? "none");`, refused),
  choice("choice-const-given", `choice(name: string): Field { const f = { kind: "choice", name }; Object.assign(f, { names: "red" }); return f; }`, refused, `console.log(api.choice<"red">("").names ?? "none");`),
  choice("choice-const-kept", `choice(name: string): Field { const f = { kind: "choice", name }; put({ f }); return f; }`, refused, `function put(o: any): void { o.f.names = "red"; }\nconsole.log(api.choice<"red">("").names ?? "none");`),
  store("const-written", `{ in: ${PAGE} }`, "m(t: string) { const o = { in: { k: 1 } }; o.in = JSON.parse(t); return o; }", `console.log(s.m<Item>('{"k":1,"first":{"id":"x"}}').in.first?.id ?? "none");`, refused),
  store("base-any", "T", "m(t: string) { const b: Base = it; return b; }", `const a: any = s.m<any>(""); console.log(a.label ?? "none");`, refused),
  { id: "base-free", src: `${BASE}interface Store { m<T>(t: string): T; n: number }\nconst s = { m(t: string) { const b: Base = it; return b; }, n: 1 } as Store;\nconsole.log(s.m<Item>("").label ?? "none");\nexport {};`, ...refused },
  // A class instance read as a record: no rule covers the pair.
  { id: "no-rule", src: `${BASE}class C { id = "c"; }\nclass D extends C { label = "D"; }\ninterface Store { m<T extends Base>(): T; n: number }\nconst s = { m() { const c: C = new D(); return c; }, n: 1 } as Store;\nconsole.log(s.m<Item>().label ?? "none");\nexport {};`, ...refused },
];

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  for (const [kind, rows] of [["match", MATCH], ["refused", REFUSED]] as const) {
    test.each(rows.map((r) => ({ ...r, id: `result-${kind}-${r.id}` })))("$id", (r) => check(r, backend));
  }
});

describe("the proof", () => {
  const shapes = new ShapeRegistry(), unions = new UnionRegistry();
  const rec = (...names: string[]): IrType => ({ kind: "record", shapeId: shapes.intern(names.map((name) => ({ name, type: STRING }))) });
  const narrow = rec("id"), wide = rec("id", "label");
  const keeps = (from: IrType, to: IrType): boolean => keepsAll({ shapes, unions }, from, to, null);

  test("a pair of types it has no rule for is refused", () => {
    const gen = (yieldT: IrType): IrType => ({ kind: "generator", yieldT, retT: STRING, nextT: STRING });
    for (const [a, b] of [[gen(narrow), gen(narrow)], [narrow, narrow]] as const) expect(keeps(a, b)).toBe(true);
    expect(keeps(gen(narrow), gen(wide))).toBe(false);
    expect(keeps(gen(DYN), gen(wide))).toBe(false);
    expect(keeps({ kind: "object", className: "C" }, wide)).toBe(false);
    expect(keeps({ kind: "url" }, wide)).toBe(false);
    expect(keeps(narrow, { kind: "map", key: STRING, value: STRING })).toBe(false);
    expect(keeps({ ...funcOf([], narrow), rest: true } as IrType, funcOf([], wide))).toBe(false);
    expect(keeps(arrayOf(narrow), { kind: "set", elem: narrow })).toBe(false);
  });

  test("a field only the target has is refused, wherever it is", () => {
    expect(keeps(wide, narrow)).toBe(true);
    for (const wrap of [
      (t: IrType): IrType => t,
      (t: IrType): IrType => arrayOf(t),
      (t: IrType): IrType => ({ kind: "promise", inner: t }),
      (t: IrType): IrType => ({ kind: "map", key: STRING, value: t }),
      (t: IrType): IrType => funcOf([], arrayOf(t)),
      (t: IrType): IrType => funcOf([funcOf([t], STRING)], STRING),
    ]) expect(keeps(wrap(narrow), wrap(wide))).toBe(false);
    // What a caller hands to the function goes the other way.
    expect(keeps(funcOf([narrow], STRING), funcOf([wide], STRING))).toBe(true);
    expect(keeps(funcOf([wide], STRING), funcOf([narrow], STRING))).toBe(false);
    expect(keeps(narrow, DYN)).toBe(false);
    expect(keeps(DYN, wide)).toBe(true);
  });

  test("a tuple goes into an array with every element", () => {
    const tuple = (...ts: IrType[]): IrType => ({ kind: "record", shapeId: shapes.intern(ts.map((type, i) => ({ name: String(i), type })), true) });
    expect(keeps(tuple(wide, wide), arrayOf(wide))).toBe(true);
    expect(keeps(tuple(wide, narrow), arrayOf(wide))).toBe(false);
  });

  // Each function returns something of the type `{ id }`, or `{ in: { id } }`.
  // Is it shown that there is no `label` beside the `id`?
  test.each<[body: string, shown: boolean, form?: "in" | "array"]>([
    ["return { id: t };", true],
    ["return t ? { id: t } : null;", true],
    ["throw new Error(t);", true],
    ["const o = { id: t }; o.id = 'b'; return o;", true],
    ["return JSON.parse(t);", false],
    ["if (t) return { id: t }; return JSON.parse(t);", false],
    ["return { ...JSON.parse(t) };", false],
    ["return { id: t, ['la' + 'bel']: t };", false],
    ["return { id: t, __proto__: { label: t } };", false],
    ["return { id: t, label: t };", false],
    ["const o = { id: t }; Object.assign(o, { label: t }); return o;", false],
    ["const o = { id: t }; put(o); return o;", false],
    ["const o = { id: t }; put({ o }); return o;", false],
    ["const o = { id: t }; const p: any = o; p.label = t; return o;", false],
    ["let o = { id: t }; o = JSON.parse(t); return o;", false],
    ["return outer;", false],
    ["return { in: { id: t } };", true, "in"],
    ["return { in: JSON.parse(t) };", false, "in"],
    ["const o = { in: { id: t } }; o.in = JSON.parse(t); return o;", false, "in"],
    ["return [t].map((id) => ({ id }));", true, "array"],
    ["return [t].map((id) => JSON.parse(id));", false, "array"],
    ["return [{ id: t }, JSON.parse(t)];", false, "array"],
  ])("%s shows it: %s", async (body, shown, form) => {
    const dir = await mkdtemp(join(tmpdir(), "tsinter-closed-result-"));
    try {
      const entry = join(dir, "text.ts");
      await writeFile(entry, `function put(o: any): void { console.log(o); }\nconst outer = { id: "a" };\nconst f = (t: string) => { ${body} };\nput(f("") + String(outer));\nexport {};\n`);
      await withSourceWorld(async () => {
        const load = loadProgram(entry);
        try {
          const last = load.entry.statements.filter(ts.isVariableStatement).at(-1)!.declarationList.declarations[0]!;
          const fn = last.initializer as ts.ArrowFunction;
          const at = (t: IrType): IrType => (form === "array" ? arrayOf(t) : form === "in" ? { kind: "record", shapeId: shapes.intern([{ name: "in", type: t }]) } : t);
          expect(keepsAll({ shapes, unions }, at(narrow), at(wide), givenByFunction(load.program.getTypeChecker(), fn))).toBe(shown);
        } finally {
          load.dispose();
        }
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
