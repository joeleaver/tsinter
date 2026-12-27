/* What a call through a closed slot may read (SEMANTICS.md S173, GH #992,
 * frontend/types/closed-result.ts): the function's own result type, or an
 * object literal that every return writes out and that shows each field the
 * call reads, or that there is none. MATCH rows equal Node. In the REFUSED
 * rows the value has a field that the call would silently not see, or the
 * text does not show that it has none; they keep the diagnostics of the
 * lowering without closed slots. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { STRING, type IrType } from "../src/ir/nodes.js";
import { ReturnedLiterals, sameResult } from "../src/frontend/types/closed-result.js";
import type { TypeMapperCtx } from "../src/frontend/types/mapper-ctx.js";
import { mapType } from "../src/frontend/types/map-type.js";
import { loadProgram } from "../src/frontend/program.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import * as ts from "../src/frontend/ts7/adapter.js";
import { ShapeRegistry, UnionRegistry } from "../src/frontend/types/registries.js";
import { check, type Row } from "./two-lane-rows.js";

const BASE = `interface Base { id: string }
interface Item extends Base { label?: string }
const it: Item = { id: "x", label: "L" };
interface P { k: number }
const full = { k: 1, first: it };
const fulls = [full];
const table: Record<string, any> = { a: { id: "x", label: "L" }, f: (q: string) => (q === "7" ? { id: q, label: "F" } : undefined), l: () => [{ id: "a", label: "G" }] };
`;
/** One generic member `m`, whose result type is `result`. */
const store = (id: string, result: string, fn: string, use: string, more: Partial<Row> = {}): Row => ({
  id,
  src: `${BASE}interface Store { m<T extends Base>(t: string): ${result}; n: number }\nconst s = { ${fn}, n: 1 } as Store;\n${use}\nexport {};`,
  ...more,
});
const PAGE = "{ k: number; first?: T }";
const SHOW = `const r = s.m<Item>("ab"); console.log(r, r.first?.label ?? "none", "first" in r, Object.keys(r).join(), JSON.stringify(r));`;
const LABEL = `console.log(s.m<Item>("ab").first?.label ?? "none");`;
const PAGE_ANY = `console.log(s.m<Item>('{"k":1,"first":{"id":"x","label":"L"}}').first?.label ?? "none");`;
/** A `first` that may be undefined, in a type without the `?`. */
const FIRST = `m(t: string) { return { k: 1, first: t === "x" ? it : undefined }; }`;
const KEYS = "console.log(Object.keys(r).join());";
const EACH = `for (const k of ["x", "z"]) { const r = s.m<Item>(k); ${KEYS} }`;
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
/** With an array of records in the interface's type: without it the two are one
 * shape (S179), and these rows equal Node: wasm-record-families-results.test.ts. */
const noFamily = (r: Row): Row => ({ ...r, src: r.src.replace("readonly names?: N }", "readonly names?: N; readonly tags?: { t: string }[] }") });

const MATCH: Row[] = [
  // The type of the function's result is the one the call reads.
  store("item", "T", "m(t: string) { return it; }", `console.log(s.m<Item>("").label ?? "none");`),
  store("fn-typed", "(q: string) => T | undefined", "m(t: string) { return (q: string) => (q === t ? it : undefined); }", `console.log(s.m<Item>("7")("7")?.label ?? "none");`),
  store("item-map", "Map<string, T>", "m(t: string) { return new Map([[t, it]]); }", `console.log(s.m<Item>("k").get("k")!.label ?? "none");`),
  store("item-array", "T[]", "m(t: string) { return [it]; }", `console.log(s.m<Item>("")[0]!.label ?? "none");`),
  { id: "own-type", src: `interface Api { get<T>(name: string): string | number; v: number }\nconst a: Api = { get: (name: string): string | number => name, v: 1 };\nconsole.log(a.get("k"));\nexport {};` },
  store("same-any", "T", "m(t: string): any { return table[t]; }", `console.log(s.m<any>("a").label);`),
  store("same-in-chain", "T", "m(t: string) { return it; }", `const l: (Store | undefined)[] = [s, undefined];
console.log(l[0]?.m<Item>("")?.label ?? "none", l[1]?.m<Item>("")?.label ?? "none");`),
  { id: "union-in-chain", src: `interface Api { get<T>(name: string): string | number; v: number }\nconst a: Api = { get: (name: string): string | number => (name === "" ? 1 : name), v: 1 };\nconst l: (Api | undefined)[] = [a, undefined];\nconsole.log(l[0]?.get("k"), l[0]?.get(""), l[1]?.get("k"));\nexport {};` },
  // The type TypeScript narrowed `u` to at the return says nothing (GH #1028).
  store("closure-written", "T | undefined", "m(t: string): Item | undefined { let u: Item | undefined = undefined; [it].forEach((x) => { u = x; }); return u; }", `console.log(s.m<Item>("")?.label ?? "none");`),
  // The text shows that the field is not there.
  choice("choice", `choice(name: string) { return { kind: "choice", name }; }`),
  choice("choice-annotated", `choice(name: string): Field { return { kind: "choice", name }; }`),
  choice("choice-branches", `choice(name: string) { if (name === "x") return { kind: "x", name }; return { kind: "choice", name: name + "!" }; }`),
  store("literal", PAGE, "m(t: string): { k: number } { return { k: t.length }; }", `const r = s.m<Item>("ab"); console.log(r, r.first?.label ?? "none", "first" in r, Object.keys(r), JSON.stringify(r));`),
  store("literal-nested", `{ in: ${PAGE} }`, "m(t: string): { in: { k: number } } { return { in: { k: 2 } }; }", `const r = s.m<Item>(""); console.log(r, r.in.first?.label ?? "none");`),
  { id: "recursive-type", src: `${BASE}interface Tree { v: string; next?: Tree }\ninterface Store { m<T extends Base>(t: string): { tree: Tree; first?: T }; n: number }\nconst kept: Tree = { v: "a", next: { v: "b" } };\nconst s: Store = { m(t: string) { return { tree: kept }; }, n: 1 };\nconst r = s.m<Item>("a");\nconsole.log(r.tree.next?.v, r.first?.label ?? "none");\nexport {};` },
  store("literal-parentheses", PAGE, "m(t: string) { return ({ k: t.length }); }", SHOW),
  store("literal-arrow", PAGE, "m: (t: string) => ({ k: t.length })", SHOW),
  store("literal-else", PAGE, `m(t: string) { if (t === "") { return { k: 0 }; } else { return { k: 1 }; } }`, SHOW),
  store("literal-throw", PAGE, `m(t: string) { if (t !== "") { return { k: 7 }; } throw new Error("no"); }`, SHOW),
  store("literal-loop", PAGE, "m(t: string) { for (const x of [1, 2]) { if (x > 1) return { k: x }; } return { k: 0 }; }", SHOW),
  store("literal-undefined", PAGE, "m(t: string) { return { k: 1, first: undefined }; }", SHOW),
  store("literal-inner-return", PAGE, `m(t: string) { const h = (): number => { return JSON.parse("1"); }; return { k: h() }; }`, SHOW),
  store("literal-order", "{ k: number; name: string; first?: T }", "m(t: string) { return { name: t, k: 1 }; }", SHOW),
  store("literal-array", "{ l: { k: number; first?: T }[] }", "m(t: string) { return { l: [{ k: 1 }, { k: 2 }] }; }", `const r = s.m<Item>("ab"); console.log(r, r.l[1]!.first?.label ?? "none");`),
  store("literal-tuple", "{ l: [{ k: number; first?: T }, number] }", "m(t: string): { l: [{ k: number }, number] } { return { l: [{ k: 1 }, 2] }; }", `const r = s.m<Item>("ab"); console.log(r, r.l[0].first?.label ?? "none");`),
  store("literal-or-undefined", "{ k: number; first?: T } | undefined", "m(t: string): { k: number } | undefined { return { k: 1 }; }", `console.log(s.m<Item>("a")?.k, s.m<Item>("a")?.first?.label ?? "none");`),
  store("literal-chain", PAGE, "m(t: string) { return { k: 1 }; }", `const l: (Store | undefined)[] = [s, undefined];
console.log(l[0]?.m<Item>(""), l[1]?.m<Item>(""), l[0]?.m<Item>("").k, l[1]?.m<Item>("").k, l[0]?.m<Item>("").first?.label ?? "none");`),
  store("literal-null", "{ k: number; first: T | null }", "m(t: string) { return { k: 1, first: null }; }", `const r = s.m<Item>("ab"); console.log(r, r.first?.label ?? "none");`),
  // Any other value in it has the type the call reads there.
  store("literal-item", "{ v: T; w?: T }", "m(t: string) { return { v: it }; }", `const r = s.m<Item>("ab"); console.log(r.v.label, r.v === it, r.w?.label ?? "none");`),
  store("literal-function", "{ k: number; hi: () => string; first?: T }", `m(t: string) { return { k: 1, hi: () => "hi" + t }; }`, `const r = s.m<Item>("a"); console.log(r.hi(), r.first ?? "none");`),
  // The key that holds undefined stays: the type with the `?` is read first.
  store("late-const", PAGE, FIRST, `const k = ["x", "z"][1]!; const r = s.m<Item>(k); console.log(Object.keys(r).join(), r, "first" in r);`),
  store("late-in-function", PAGE, FIRST, `function show(k: string) { const r = s.m<Item>(k); console.log(Object.keys(r).join(), r, "first" in r); }\nshow("x"); show("z");`),
  { id: "late-named-before", src: `${BASE}const early: { k: number; first?: Item } = { k: 0 };\ninterface Store { m<T extends Base>(t: string): ${PAGE}; n: number }\nconst s = { ${FIRST}, n: 1 } as Store;\n${EACH}\nconsole.log(early);\nexport {};` },
  store("late-order-kept", PAGE, `m(t: string) { return { first: { id: "q" }, k: 1 }; }`, EACH),
];

const refused = { refuses: /SC1090|SC2002/, refusesWith: /^(?!.*its one function gives)/s };
const REFUSED: Row[] = [
  // A value that a callback wrote, where TypeScript has narrowed the variable
  // to undefined (GH #1028, B1).
  store("narrowed", "{ k: number; first?: T } | undefined", "m(t: string): P | undefined { let f: P | undefined = undefined; fulls.forEach((x) => { f = x; }); return f; }", `console.log(s.m<Item>("a")?.first?.label ?? "none");`, refused),
  store("narrowed-element", "({ k: number; first?: T } | undefined)[]", "m(t: string): (P | undefined)[] { let f: P | undefined = undefined; fulls.forEach((x) => { f = x; }); return [f]; }", `console.log(s.m<Item>("a")[0]?.first?.label ?? "none");`, refused),
  store("narrowed-field", "{ in: { k: number; first?: T } | undefined }", "m(t: string): { in: P | undefined } { let f: P | undefined = undefined; fulls.forEach((x) => { f = x; }); return { in: f }; }", `console.log(s.m<Item>("a").in?.first?.label ?? "none");`, refused),
  store("narrowed-field-inferred", PAGE, "m(t: string) { let u: Item | undefined = undefined; [it].forEach((x) => { u = x; }); return { k: 1, first: u }; }", LABEL, refused),
  // The function's own result inside the literal (B2).
  { id: "self-field", src: `interface Node1 { name: string; next?: Node1 }
interface Store { build<T>(d: number): { name: string; next?: { name: string; tag?: T } }; n: number }
const s: Store = { build: function build(d: number): Node1 { return d === 0 ? ({ name: "leaf", tag: "TAG" } as Node1) : { name: "n" + d, next: build(d - 1) }; }, n: 1 };
console.log(s.build<string>(1).next?.tag ?? "none");
export {};`, ...refused },
  { id: "self-field-literals", src: `interface Node1 { name: string; next?: Node1 }
interface Store { build<T>(d: number): { name: string; next?: { name: string; tag?: T } }; n: number }
const s: Store = { build: function build(d: number): Node1 { if (d === 0) { return { name: "leaf" }; } return { name: "n" + d, next: build(d - 1) }; }, n: 1 };
console.log(s.build<string>(1).next?.tag ?? "none");
export {};`, ...refused },
  { id: "self-element", src: `interface Tree { name: string; all: Tree[] }
interface Store { build<T>(d: number): { name: string; all: { name: string; tag?: T }[] }; n: number }
const leaf = { name: "leaf", tag: "TAG", all: [] };
const s: Store = { build: function build(d: number): Tree { if (d === 0) return leaf; return { name: "n" + d, all: [build(d - 1)] }; }, n: 1 };
console.log(s.build<string>(1).all[0]!.tag ?? "none");
export {};`, ...refused },
  // An `any` read at another type: a field it inherits would be lost (B3).
  ...([["required", "T", "new C()", ""], ["nested", "{ v: T }", "{ v: new C() }", ".v"], ["element", "T[]", "[new C()]", "[0]!"]] as const).map(([id, result, value, read]): Row => ({
    id: `inherited-${id}`,
    src: `interface Item { id: string; label: string }
class C { id = "c"; get label() { return "G"; } }
interface Store { m<T extends { id: string }>(t: string): ${result}; n: number }
const s: Store = { m(t: string): any { return ${value}; }, n: 1 };
console.log(s.m<Item>("a")${read}.label);
export {};`,
    ...refused,
  })),
  { id: "any-field", src: `interface Item { id: string; label: string }
class C { id = "c"; get label() { return "G"; } }
interface Store { m<T extends { id: string }>(t: string): { v: T; w?: T }; n: number }
const c: any = new C();
const s: Store = { m(t: string) { return { v: c }; }, n: 1 };
console.log(s.m<Item>("a").v.label);
export {};`, ...refused },
  store("item-partial", "Partial<T> & { tags?: { t: string }[] }", "m(t: string) { return it; }", `console.log(s.m<Item>("").label ?? "none");`, refused),
  store("any-number", "{ v: number; w?: T }", `m(t: string) { return { v: JSON.parse("3") }; }`, `console.log(s.m<Item>("").v + 1);`, refused),
  store("fn-union", "(q: string) => T | undefined", "m(t: string) { return table[t]; }", `const f = s.m<Item>("f"); console.log(f("7")?.label ?? "none", f("8")?.label ?? "none");`, refused),
  store("fn-array", "() => T[]", "m(t: string) { return table[t]; }", `console.log(s.m<Item>("l")()[0]!.id);`, refused),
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
  noFamily(choice("choice-any", `choice(name: string): Field { return JSON.parse(name); }`, refused, `console.log(api.choice<"red">('{"kind":"k","name":"n","names":"red"}').names ?? "none");`)),
  noFamily(choice("choice-kept", `choice(name: string): Field { return kept; }`, refused, `console.log(api.choice<"red">("").names ?? "none");`)),
  // A typed value in a smaller type, inside other types.
  store("base-tuple", "(T | number)[]", "m(t: string) { const p: [number, Base] = [1, it]; return p; }", `const r = s.m<Item>("")[1]!; console.log(typeof r === "number" ? r : r.label ?? "none");`, refused),
  store("base-fn", "(q: string) => T | undefined", "m(t: string) { const b: Base = it; return (q: string) => (q === t ? b : undefined); }", `console.log(s.m<Item>("7")("7")?.label ?? "none");`, refused),
  store("small-field", "{ v: T; w?: T }", "m(t: string): { v: Base } { return { v: it }; }", `console.log(s.m<Item>("ab").v.label ?? "none");`, refused),
  store("small-field-plain", "{ v: { id: string; label?: string }; w?: T }", "m(t: string): { v: Base } { return { v: it }; }", `console.log(s.m<Item>("ab").v.label ?? "none");`, refused),
  store("small-element", "{ l: { k: number; first?: T }[] }", "m(t: string): { l: P[] } { const f: P = full; return { l: [f] }; }", `console.log(s.m<Item>("ab").l[0]!.first?.label ?? "none");`, refused),
  store("small-spread-element", "{ l: { k: number; first?: T }[] }", "m(t: string): { l: P[] } { return { l: [...fulls] }; }", `console.log(s.m<Item>("ab").l[0]!.first?.label ?? "none");`, refused),
  store("small-promise", "{ p: Promise<{ k: number; first?: T }>; first?: T }", "m(t: string): { p: Promise<P> } { return { p: Promise.resolve(full) }; }", `console.log((await s.m<Item>("a").p).first?.label ?? "none");`, refused),
  store("base-any", "T", "m(t: string) { const b: Base = it; return b; }", `const a: any = s.m<any>(""); console.log(a.label ?? "none");`, refused),
  // (`tags`, an array of records: without it the two are one shape, S179, wasm-record-families.test.ts.)
  { id: "base-free", src: `${BASE}interface Item { tags?: { t: string }[] }\ninterface Store { m<T>(t: string): T; n: number }\nconst s = { m(t: string) { const b: Base = it; return b; }, n: 1 } as Store;\nconsole.log(s.m<Item>("").label ?? "none");\nexport {};`, ...refused },
  // A class instance read as a record.
  { id: "no-rule", src: `${BASE}class C { id = "c"; }\nclass D extends C { label = "D"; }\ninterface Store { m<T extends Base>(): T; n: number }\nconst s = { m() { const c: C = new D(); return c; }, n: 1 } as Store;\nconsole.log(s.m<Item>().label ?? "none");\nexport {};`, ...refused },
  // No literal at every return, though Node has no such field either.
  store("tuple-array", "(T | number)[]", "m(t: string) { const p: [number, any] = [1, JSON.parse(t)]; return p; }", `const r = s.m<Item>('{"id":"x","label":"L"}')[1]!; console.log(typeof r === "number" ? r : r.label ?? "none");`, refused),
  store("literal-conditional", PAGE, `m(t: string): { k: number } { return t === "" ? { k: 0 } : { k: t.length }; }`, `console.log(s.m<Item>("ab").k, s.m<Item>("").first?.label ?? "none");`, refused),
  store("literal-mapped", `${PAGE}[]`, "m(t: string) { return [1, 2].map((k) => ({ k })); }", `const r = s.m<Item>(""); console.log(r[1]!.k, r[1]!.first?.label ?? "none");`, refused),
  store("literal-recursive", PAGE, `m: function g(t: string): { k: number } { return t.length > 3 ? { k: t.length } : g(t + "x"); }`, `console.log(s.m<Item>("a").k, s.m<Item>("a").first ?? "none");`, refused),
  noFamily(choice("choice-const", `choice(name: string) { const f = { kind: "choice", name }; return f; }`, refused)),
  noFamily(choice("choice-const-given", `choice(name: string): Field { const f = { kind: "choice", name }; Object.assign(f, { names: "red" }); return f; }`, refused, `console.log(api.choice<"red">("").names ?? "none");`)),
  noFamily(choice("choice-const-kept", `choice(name: string): Field { const f = { kind: "choice", name }; put({ f }); return f; }`, refused, `function put(o: any): void { o.f.names = "red"; }\nconsole.log(api.choice<"red">("").names ?? "none");`)),
  store("const-written", `{ in: ${PAGE} }`, "m(t: string) { const o = { in: { k: 1 } }; o.in = JSON.parse(t); return o; }", `console.log(s.m<Item>('{"k":1,"first":{"id":"x"}}').in.first?.id ?? "none");`, refused),
  store("literal-finally", PAGE, `m(t: string) { try { return { k: 7 }; } finally { console.log("f"); } }`, SHOW, refused),
  store("falls-off", "{ k: number; first?: T } | undefined", `m(t: string): { k: number } | undefined { if (t === "") return { k: 1 }; }`, `console.log(s.m<Item>("a")?.k);`, refused),
  store("empty-return", "{ k: number; first?: T } | undefined", `m(t: string) { if (t === "") return; return { k: 1 }; }`, `console.log(s.m<Item>("")?.k);`, refused),
  // Literals that do not spell out all they have, or have more.
  store("literal-accessor", PAGE, "m(t: string) { return { get k() { return 4; } }; }", SHOW, refused),
  store("literal-method", "{ k: number; hi(): string; first?: T }", `m(t: string) { return { k: 1, hi() { return "hi"; } }; }`, `console.log(s.m<Item>("a").hi());`, refused),
  store("literal-computed", PAGE, `m(t: string): P { return { k: 1, ["fir" + "st"]: it }; }`, SHOW, refused),
  store("literal-proto", PAGE, "m(t: string) { return { k: 1, __proto__: { first: it } }; }", SHOW, refused),
  store("literal-more", PAGE, "m(t: string) { return { k: 1, more: it }; }", `console.log(s.m<Item>("a").k);`, refused),
  store("literal-less", "{ k: number; first: T }", "m(t: string) { return { k: 1 }; }", `console.log(s.m<Item>("").first);`, refused),
  // Outside the rule before its result is looked at.
  store("async", "Promise<{ k: number; first?: T }>", "async m(t: string) { return { k: 1 }; }", `console.log((await s.m<Item>("a")).k);`, refused),
  store("generator", "Generator<{ k: number; first?: T }>", "*m(t: string) { yield { k: 1 }; }", `for (const x of s.m<Item>("a")) console.log(x.k);`, refused),
  store("optional-call", PAGE, "m(t: string) { return { k: 1 }; }", `console.log(s.m?.<Item>("a").k);`, refused),
  store("element-call", PAGE, "m(t: string) { return { k: 1 }; }", `console.log(s["m"]<Item>("a").k);`, refused),
  store("member-value", PAGE, "m(t: string) { return { k: 1 }; }", `const f = s.m; console.log(f<Item>("a").k);`, { refuses: /SC2005/ }),
  { id: "in-generic", src: `${BASE}interface Store { m<T>(t: string): ${PAGE}; n: number }\nfunction mk<X>(x: X): Store { return { m(t: string) { return { k: 1 }; }, n: 1 }; }\nconsole.log(mk(1).m<Item>("a").k);\nexport {};`, ...refused },
];

/** A `?` that the shape gets only after the code that makes or walks its
 * records was compiled: the program is lowered again with it known, and used
 * only if that gives the same code (record-order/late-rounds.ts). Else a key
 * could be lost, and it is refused. */
const OWN = "{ k: number; first: Item | undefined }";
const late = { ...refused, refusesHint: /at main\.ts:\d+ the key 'first' of a record could be lost or out of place/ };
const PAGE_Z = "{ k: number; z?: number; first?: T }";
const OWN_Z = "{ k: number; z?: number; first: Item | undefined }";
/** Another optional field gives the records a key order from the start. */
const LATE_SAME: Row[] = [
  store("late-same-code", PAGE_Z, `m(t: string): ${OWN_Z} { const f: Item | undefined = [it].find((i) => i.id === t); return { first: f, k: 1 }; }`, EACH),
];
const LATE: Row[] = [
  store("late-loop", PAGE, FIRST, EACH),
  store("late-loop-find", PAGE, "m(t: string) { return { k: 1, first: [it].find((i) => i.id === t) }; }", EACH),
  store("late-loop-local", PAGE, "m(t: string) { const f = [it].find((i) => i.id === t); return { k: 1, first: f }; }", EACH),
  store("late-loop-count", PAGE, FIRST, `for (let i = 0; i < 2; i++) { const r = s.m<Item>("z"); ${KEYS} }`),
  store("late-loop-only-z", PAGE, FIRST, `for (const k of ["z"]) { const r = s.m<Item>(k); ${KEYS} }`),
  store("late-callback", PAGE, FIRST, `console.log(["x", "z"].map((k) => { const r = s.m<Item>(k); return Object.keys(r).join(); }).join(" "));`),
  store("late-loop-print", PAGE, FIRST, `for (const k of ["x", "z"]) { const r = s.m<Item>(k); console.log(r); }`),
  store("late-loop-in", PAGE, FIRST, `for (const k of ["x", "z"]) { const r = s.m<Item>(k); console.log("first" in r); }`),
  // The other ways to make a record or to change its keys.
  store("late-write", PAGE, `m(t: string) { const o: ${OWN} = { k: 1, first: it }; if (t === "z") o.first = undefined; return o; }`, EACH),
  store("late-delete", PAGE, `m(t: string) { const o: { first: Item | undefined; k: number } = { first: it, k: 1 }; delete o.first; o.first = it; return o; }`, EACH),
  store("late-rest", PAGE, `m(t: string) { const w = { z: 1, k: 1, first: t === "x" ? it : undefined }; const { z, ...o } = w; return o; }`, EACH),
  // (A rest of an instance does not store its keys: record-order/makers.ts.)
  store("late-class-rest", PAGE, "m(t: string) { const { z, ...o } = new C(t); return o; }", `class C { z = 1; k = 1; first: Item | undefined; constructor(t: string) { this.first = t === "x" ? it : undefined; } }\n${EACH}`),
  store("late-assign", PAGE, `m(t: string) { const o: ${OWN} = { k: 1, first: it }; const u: { first: Item | undefined } = { first: undefined }; Object.assign(o, u); return o; }`, EACH),
  // Keys in another order than the shape's.
  store("late-order", PAGE, `m(t: string): ${OWN} { return { first: { id: "q" }, k: 1 }; }`, EACH),
  // Code that walks the keys, compiled before the `?`.
  store("late-reader", PAGE, `m(t: string) { return { k: 1, first: { id: "q" } }; }`, `function show(x: ${OWN}) { return Object.keys(x).join(); }
console.log(show({ k: 1, first: { id: "q" } }));
for (const k of ["x"]) { const r = s.m<Item>(k); const e: typeof r = { k: 2, first: undefined }; console.log(Object.keys(e).join()); }`),
  store("late-reader-in", PAGE, `m(t: string) { return { k: 1, first: { id: "q" } }; }`, `function show(x: ${OWN}, k: string) { console.log("first" in x, Object.hasOwn(x, k), Object.entries(x).length); }
show({ k: 1, first: { id: "q" } }, "first");
for (const q of ["first", "k"]) { const r = s.m<Item>(q); const e: typeof r = { k: 2, first: undefined }; console.log("first" in e, Object.hasOwn(e, q), Object.entries(e).length); }`),
  // Another optional field, and still other code: a literal in another order.
  store("late-other-code", PAGE_Z, `m(t: string): ${OWN_Z} { return { first: { id: "q" }, k: 1 }; }`, EACH),
].map((r) => ({ ...r, ...late }));

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  for (const [kind, rows] of [["match", MATCH], ["refused", REFUSED], ["late", [...LATE_SAME, ...LATE]]] as const) {
    test.each(rows.map((r) => ({ ...r, id: `result-${kind}-${r.id}` })))("$id", (r) => check(r, backend));
  }
});

/* What the text shows, without the other rules a refused row may meet. */
describe("the proof", () => {
  /** What `use` says of `(t: string) => { body }` and the type `target`. */
  async function proved<T>(body: string, target: string, use: (literals: ReturnedLiterals | null, target: IrType) => T): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), "tsinter-closed-result-"));
    try {
      const entry = join(dir, "text.ts");
      await writeFile(entry, `interface Item { id: string; label?: string }
interface Rec { id: string; next?: Rec }
const outer = { id: "a" };
const f = function self(t: string): any { ${body} };
const target: ${target} = f("");
console.log(outer, target);
export {};
`);
      return await withSourceWorld(async () => {
        const load = loadProgram(entry);
        try {
          const checker = load.program.getTypeChecker();
          const [fn, to] = load.entry.statements.filter(ts.isVariableStatement).slice(-2).map((v) => v.declarationList.declarations[0]!);
          const ctx: TypeMapperCtx = {
            checker, shapes: new ShapeRegistry(), unions: new UnionRegistry(), classNamer: () => "C",
            isStdlibFile: (sf) => load.program.isSourceFileDefaultLibrary(sf), isNpmFile: () => false,
            dynamic: true, engine: false, sharedDynamic: true, // as the wasm lanes set it
          };
          const read = mapType(checker.getTypeAtLocation(to!.name), ctx);
          if (read === null) throw new Error(`no compiled type for ${target}`);
          return use(ReturnedLiterals.of(fn!.initializer as ts.FunctionExpression, ctx), read);
        } finally {
          load.dispose();
        }
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  const WIDE = "{ id: string; label?: string }";
  const U = "let u: Item | undefined = undefined; [t].forEach((id) => { u = { id }; });";
  test.each<[body: string, target: string, fits: boolean]>([
    ["return { id: t };", WIDE, true],
    ["return ({ id: `<${t}>` });", WIDE, true],
    ["return { id: t, label: undefined };", WIDE, true],
    ["return { id: t, label: 'l' };", WIDE, true],
    ["if (t) return { id: t }; else throw new Error(t);", WIDE, true],
    ["if (t) return { id: t }; return { id: t, label: 'l' };", WIDE, true],
    ["return { id: t };", `${WIDE} | null`, true],
    ["return {};", "{ label?: string }", true],
    ["return { n: 1, b: true, z: null };", "{ n: number; b: boolean; z: string | null }", true],
    ["return { in: { id: t } };", `{ in: ${WIDE} }`, true],
    ["return { in: [{ id: t }] };", `{ in: ${WIDE}[] }`, true],
    ["return { in: [{ id: t }, 2] };", `{ in: [${WIDE}, number] }`, true],
    ["const v: Item = { id: t }; return { in: v };", "{ in: Item }", true],
    // Not every return is a literal.
    ["throw new Error(t);", WIDE, false],
    ["return JSON.parse(t);", WIDE, false],
    ["return outer;", WIDE, false],
    ["return t ? { id: t } : { id: '' };", WIDE, false],
    ["return { id: t } as Item;", WIDE, false],
    ["return { id: t }!;", WIDE, false],
    ["if (t) return { id: t }; return outer;", WIDE, false],
    ["if (t) return; return { id: t };", `${WIDE} | undefined`, false],
    ["if (t) return { id: t };", `${WIDE} | undefined`, false],
    ["if (t) return { id: t }; else console.log(t);", `${WIDE} | undefined`, false],
    // The literal does not say all.
    ["return { ...outer };", WIDE, false],
    ["return { id: t, ['la' + 'bel']: t };", WIDE, false],
    ["return { id: t, __proto__: { label: t } };", WIDE, false],
    ["return { id: t, '__proto__': { label: t } };", WIDE, false],
    ["return { get id() { return t; } };", WIDE, false],
    ["return { id: t, label() { return t; } };", "{ id: string; label: () => string }", false],
    ["return { in: { ...outer } };", `{ in: ${WIDE} }`, false],
    ["return { in: [...[outer]] };", `{ in: ${WIDE}[] }`, false],
    ["return { in: [, { id: t }] };", `{ in: ${WIDE}[] }`, false],
    // The target has more, or less.
    ["return { id: t };", "{ id: string; label: string }", false],
    ["return { id: t };", "{ id: string; toString?: () => string }", false],
    ["return { id: t, more: 1 };", WIDE, false],
    ["return { in: [{ id: t }] };", `{ in: [${WIDE}, number] }`, false],
    ["return { id: t };", "Record<string, string>", false],
    ["return { id: t };", "{ id: string } | { label: string }", false],
    // A value the text does not show.
    ["return { in: outer };", `{ in: ${WIDE} }`, false],
    ["return { in: [outer] };", `{ in: ${WIDE}[] }`, false],
    ["return { id: JSON.parse(t) };", WIDE, false],
    ["return { in: JSON.parse(t) };", `{ in: ${WIDE} }`, false],
    [`${U} return { in: u };`, `{ in: ${WIDE} | undefined }`, false],
    [`${U} return { in: u };`, "{ in: undefined }", false],
    ["const undefined = JSON.parse(t); return { id: t, label: undefined };", WIDE, false],
    ["if (t) return { id: t }; return { id: t, next: self('') };", "Rec", false],
    ["return { id: t };", "any", false],
    ["return { in: { id: t } };", "{ in: any }", false],
  ])("%s as %s: %s", async (body, target, fits) => {
    expect(await proved(body, target, (literals, to) => literals?.fit(to) ?? false)).toBe(fits);
  });

  test("the same result, and a chain's own undefined", () => {
    const unions = new UnionRegistry(), shapes = new ShapeRegistry();
    const union = (...arms: IrType[]): IrType => ({ kind: "union", unionId: unions.intern(arms) });
    const [undef, f64] = [{ kind: "undefinedT" }, { kind: "f64" }] as const;
    const id: IrType = { kind: "record", shapeId: shapes.intern([{ name: "id", type: STRING }]) };
    expect(sameResult(unions, id, id, false)).toBe(true);
    expect(sameResult(unions, id, union(id, undef), true)).toBe(true);
    expect(sameResult(unions, id, union(id, undef), false)).toBe(false);
    expect(sameResult(unions, union(STRING, f64), union(STRING, f64, undef), true)).toBe(true);
    expect(sameResult(unions, STRING, union(STRING, f64, undef), true)).toBe(false);
    expect(sameResult(unions, { kind: "dyn" }, union(id, undef), true)).toBe(false);
    expect(sameResult(unions, { kind: "dyn" }, id, false)).toBe(false);
  });
});
